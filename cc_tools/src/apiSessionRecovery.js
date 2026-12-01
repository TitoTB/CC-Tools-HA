import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { rememberApiSession } from './apiSession.js';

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
export async function captureRememberedApiAccount(state, enabled, expectedUserId = '', file = authPath()) {
  if (!enabled) { await fs.rm(file, { force: true }); return false; }
  const identity = state?.origins?.find((item) => item.origin === 'https://id.creality.com');
  const stored = identity?.localStorage?.find((item) => item.name === 'id-application-user')?.value;
  let accounts;
  try { accounts = JSON.parse(stored || 'null'); } catch { return false; }
  const account = selectRememberedApiAccount(accounts, expectedUserId);
  if (!account) return false;
  const uuidCookie = state?.cookies?.find((item) => item.name === 'id-uuid' && ['id.creality.com', '.creality.com'].includes(item.domain));
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, JSON.stringify({ ...account, duid: uuidCookie?.value || crypto.randomUUID() }), { mode: 0o600, flag: 'wx' });
    await fs.rename(temporary, file);
  } finally { await fs.rm(temporary, { force: true }).catch(() => {}); }
  return true;
}

export async function recoverApiSession({ enabled, expectedUserId = '', file = authPath(), fetcher = fetch } = {}) {
  if (enabled !== true) return { authenticated: false, reason: 'AUTO_LOGIN_DISABLED' };
  // Recovery is shared only for the same account; never return another account's result.
  if (recovery) return recovery.userId === String(expectedUserId) ? recovery.promise : { authenticated: false, reason: 'LOGIN_IN_PROGRESS' };
  const promise = recover({ expectedUserId, file, fetcher });
  recovery = { userId: String(expectedUserId), promise };
  try { return await promise; } finally { if (recovery?.promise === promise) recovery = null; }
}

async function recover({ expectedUserId, file, fetcher }) {
  let saved;
  try { saved = JSON.parse(await fs.readFile(file, 'utf8')); } catch { return { authenticated: false, reason: 'REMEMBERED_ACCOUNT_NOT_FOUND' }; }
  const account = selectRememberedApiAccount([saved], expectedUserId);
  if (!account) return { authenticated: false, reason: 'REMEMBERED_ACCOUNT_MISMATCH' };
  const metadata = { __cxy_app_id_: 'cxy-gen2', __cxy_app_ver_: '0.0.1', __cxy_platform_: '2', __cxy_duid_: saved.duid || crypto.randomUUID(), __cxy_os_lang_: '7' };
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
    rememberApiSession(headers);
    return { attempted: true, authenticated: true, userId: account.userId, channel: 'api' };
  } catch { return { authenticated: false, reason: 'API_LOGIN_UNAVAILABLE' }; }
}
