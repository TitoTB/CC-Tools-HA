import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { rememberApiSession } from './apiSession.js';
import { selectApiClientMetadata, completeApiClientMetadata } from './apiClientMetadata.js';

const CLIENT_ID = 'f9c302ecc29c59a0a6e921ff39a073ca';
const REDIRECT = 'https://www.crealitycloud.com/es/workbench-beta/?type=1';
const authPath = () => path.join(process.env.CCTOOLS_DATA_DIR || path.resolve('data'), 'api-remembered-account.json');
let recovery = null;

export function selectRememberedApiAccount(accounts, expectedUserId = '') {
  const valid = (Array.isArray(accounts) ? accounts : []).filter((item) =>
    /^\d+$/.test(String(item?.userId || '')) && typeof item.token === 'string' && item.token.length > 0
    && item.isNeedBindPhone !== true && item.isNeedBindPhone !== 'true');
  const selected = expectedUserId ? valid.find((item) => String(item.userId) === String(expectedUserId)) : valid.length === 1 ? valid[0] : null;
  return selected ? { userId: String(selected.userId), token: selected.token } : null;
}

// Only the credentials already remembered by the identity site are retained.
// This file stays in the private add-on data directory, never config/status/logs.
export async function captureRememberedApiAccount(state, enabled, expectedUserId = '', file = authPath(), { requestHeaders = {}, timezone = '', now } = {}) {
  if (!enabled) { await fs.rm(file, { force: true }); return false; }
  const identity = state?.origins?.find((item) => item.origin === 'https://id.creality.com');
  const stored = identity?.localStorage?.find((item) => item.name === 'id-application-user')?.value;
  let accounts;
  try { accounts = JSON.parse(stored || 'null'); } catch { return false; }
  const account = selectRememberedApiAccount(accounts, expectedUserId);
  if (!account) return false;
  const uuidCookie = state?.cookies?.find((item) => item.name === 'id-uuid' && ['id.creality.com', '.creality.com'].includes(item.domain));
  let previous;
  try { previous = JSON.parse(await fs.readFile(file, 'utf8')); } catch { /* First capture. */ }
  const sameAccount = String(previous?.userId || '') === account.userId;
  const normalized = Object.fromEntries(Object.entries(requestHeaders).map(([name, value]) => [name.toLowerCase(), value]));
  const verifiedMetadata = String(normalized.__cxy_uid_ || '') === account.userId ? selectApiClientMetadata(normalized) : {};
  const clientMetadata = completeApiClientMetadata({ ...(sameAccount ? selectApiClientMetadata(previous.clientMetadata) : {}), ...verifiedMetadata }, {
    duid: (sameAccount ? previous.duid : '') || uuidCookie?.value,
    timezone: timezone || (sameAccount ? previous.timezone : '') || undefined, now
  });
  await saveRememberedAccount(file, { ...account, duid: clientMetadata.__cxy_duid_, clientMetadata,
    timezone: timezone || (sameAccount ? previous.timezone : '') || process.env.TZ || 'Europe/Madrid' });
  return true;
}

export async function recoverApiSession({ enabled, expectedUserId = '', file = authPath(), fetcher = fetch, timezone, now } = {}) {
  if (enabled !== true) return { authenticated: false, reason: 'AUTO_LOGIN_DISABLED' };
  // Recovery is shared only for the same account; never return another account's result.
  if (recovery) return recovery.userId === String(expectedUserId) ? recovery.promise : { authenticated: false, reason: 'LOGIN_IN_PROGRESS' };
  const promise = recover({ expectedUserId, file, fetcher, timezone, now });
  recovery = { userId: String(expectedUserId), promise };
  try { return await promise; } finally { if (recovery?.promise === promise) recovery = null; }
}

async function recover({ expectedUserId, file, fetcher, timezone, now }) {
  let saved;
  try { saved = JSON.parse(await fs.readFile(file, 'utf8')); } catch { return { authenticated: false, reason: 'REMEMBERED_ACCOUNT_NOT_FOUND' }; }
  const account = selectRememberedApiAccount([saved], expectedUserId);
  if (!account) return { authenticated: false, reason: 'REMEMBERED_ACCOUNT_MISMATCH' };
  const clientTimezone = timezone || saved.timezone || process.env.TZ || 'Europe/Madrid';
  const metadata = completeApiClientMetadata(saved.clientMetadata, { duid: saved.duid, timezone: clientTimezone, now });
  async function request(url, options, headers = metadata) {
    const response = await fetcher(url, { ...options, headers: { ...headers, __cxy_requestid_: crypto.randomUUID(), 'content-type': 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (!response.ok) return null;
    const payload = await response.json();
    return payload?.code === 0 ? payload.result : null;
  }
  try {
    const url = new URL('https://id.creality.com/api/cxy/oauth2/authorize');
    url.search = new URLSearchParams({ lang: 'es-ES', client_id: CLIENT_ID, app_id: 'cxy-gen2', redirect_uri: REDIRECT, platform: '-100', back_url: 'https://www.crealitycloud.com/oauth', response_type: 'code', timestamp: String(Date.now()), uid: crypto.randomUUID() }).toString();
    const authorized = await request(url, { method: 'GET' }, { ...metadata, __cxy_token_: account.token, __cxy_uid_: account.userId });
    if (!authorized?.location || authorized.error) return { authenticated: false, reason: 'MANUAL_LOGIN_REQUIRED' };
    const location = new URL(authorized.location);
    const expected = new URL(REDIRECT);
    const code = location.searchParams.get('code');
    if (location.origin !== expected.origin || location.pathname !== expected.pathname || !code) return { authenticated: false, reason: 'OAUTH_RESPONSE_UNRECOGNIZED' };
    const login = await request('https://api.crealitycloud.com/api/cxy/account/v2/oauthLogin', { method: 'POST', body: JSON.stringify({ code, clientId: CLIENT_ID, redirecturi: REDIRECT }) });
    if (!login?.token || String(login.userId || '') !== account.userId || login.isNeedBindPhone === true || login.isNeedBindPhone === 'true') return { authenticated: false, reason: 'OAUTH_ACCOUNT_UNVERIFIED' };
    const headers = { ...metadata, __cxy_token_: login.token, __cxy_uid_: account.userId };
    const profile = await request('https://api.crealitycloud.com/api/cxy/v3/user/getInfo', { method: 'POST', body: '{}' }, headers);
    if (String(profile?.profileUserInfo?.base?.userId || '') !== account.userId) return { authenticated: false, reason: 'OAUTH_ACCOUNT_UNVERIFIED' };
    // Upgrade old private snapshots only after the account has been verified.
    // Keep the remembered identity token, never the temporary API access token.
    await saveRememberedAccount(file, { ...account, duid: metadata.__cxy_duid_, clientMetadata: metadata, timezone: clientTimezone });
    rememberApiSession(headers);
    return { attempted: true, authenticated: true, userId: account.userId, channel: 'api' };
  } catch { return { authenticated: false, reason: 'API_LOGIN_UNAVAILABLE' }; }
}

async function saveRememberedAccount(file, account) {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, JSON.stringify(account), { mode: 0o600, flag: 'wx' });
    await fs.rename(temporary, file);
  } finally { await fs.rm(temporary, { force: true }).catch(() => {}); }
}
