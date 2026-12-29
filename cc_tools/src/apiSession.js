import crypto from 'node:crypto';
import { buildApiDiagnostic } from './apiDiagnostics.js';
import { completeApiClientMetadata } from './apiClientMetadata.js';

const allowed = /^__cxy_(?:token|uid|session|duid|app_id|app_ver|platform|os_ver|brand|app_ch|timezone|os_lang)_$/i;
let headers = null;
const webCheckinPaths = new Set(['/api/cxy/v2/task/getLastCheckin', '/api/cxy/v2/task/checkinV2', '/api/cxy/v2/task/checkinV2History']);

export function rememberApiSession(requestHeaders = {}) {
  const selected = Object.fromEntries(Object.entries(requestHeaders)
    .filter(([key, value]) => allowed.test(key) && value)
    .map(([key, value]) => [key.toLowerCase(), String(value)]));
  if (!selected.__cxy_token_ || !selected.__cxy_uid_) return false;
  headers = { ...selected, ...completeApiClientMetadata(selected) };
  return true;
}

export function clearApiSession() { headers = null; }
export function apiSessionState() { return { available: Boolean(headers), userId: String(headers?.__cxy_uid_ || '') }; }

export async function apiPost(path, body = {}, { signal, web = false } = {}) {
  const webCheckin = webCheckinPaths.has(path);
  const gala = path.startsWith('/api/rest/lottery/annualGala/');
  const endpoint = `${web || webCheckin || gala ? 'https://www.crealitycloud.com' : 'https://api.crealitycloud.com'}${path}`;
  if (!headers) return { ok: false, reason: 'NO_SESSION', diagnostic: buildApiDiagnostic({ endpoint, reason: 'NO_SESSION' }) };
  const sessionHeaders = headers;
  let stage = 'request';
  let httpStatus = null;
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { ...sessionHeaders, __cxy_requestid_: crypto.randomUUID(), 'content-type': 'application/json; charset=utf-8',
        ...(gala ? { __cxy_app_id_: 'cxy-gen2', __cxy_app_ver_: '7.3.28', __cxy_platform_: '2' } : {}),
        ...(web ? { __cxy_app_id_: 'cxy-gen2', __cxy_app_ver_: '7.4.0', __cxy_platform_: '2', __cxy_app_ch_: 'creality', origin: 'https://www.crealitycloud.com' } : {}),
        ...(webCheckin ? { origin: 'https://www.crealitycloud.com' } : {}) },
      ...(web || webCheckin || gala ? { redirect: 'error' } : {}),
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000)
    });
    httpStatus = response.status;
    stage = 'response-json';
    const payload = await response.json();
    const reason = payload?.code === 4 ? 'LOGIN_REQUIRED' : !response.ok || payload?.code !== 0 ? 'API_ERROR' : '';
    const diagnostic = buildApiDiagnostic({ endpoint, httpStatus, payload, reason }, { sessionHeaders, body });
    if (reason === 'LOGIN_REQUIRED') clearApiSession();
    if (reason) return { ok: false, reason, code: payload?.code, httpStatus, message: diagnostic.serverMessage, diagnostic };
    return { ok: true, result: payload.result, diagnostic };
  } catch (error) {
    return { ok: false, reason: 'NETWORK_ERROR', diagnostic: buildApiDiagnostic({ endpoint, httpStatus, reason: 'NETWORK_ERROR',
      errorType: ['AbortError', 'TimeoutError'].includes(error?.name) ? 'timeout' : stage === 'response-json' ? 'invalid-json' : 'network' }) };
  }
}

export async function apiGet(path, params = {}, { signal } = {}) {
  if (!headers) return { ok: false, reason: 'NO_SESSION', diagnostic: buildApiDiagnostic({ endpoint: path, method: 'GET', reason: 'NO_SESSION' }) };
  const sessionHeaders = headers;
  let stage = 'request';
  let httpStatus = null;
  const url = new URL(path, 'https://api.crealitycloud.com');
  if (!['https://api.crealitycloud.com', 'https://www.crealitycloud.com', 'https://share.crealitycloud.com'].includes(url.origin)
    || url.username || url.password) throw new Error('Servidor API no permitido.');
  const gala = url.pathname.startsWith('/api/rest/lottery/annualGala/');
  const eventLottery = url.origin === 'https://share.crealitycloud.com' && url.pathname.startsWith('/api/rest/lottery/tLottery/');
  for (const [key, value] of Object.entries(params)) if (value !== '' && value !== null && value !== undefined) url.searchParams.set(key, String(value));
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { ...sessionHeaders, __cxy_platform_: '4', __lottery_ch_: '1', __cxy_requestid_: crypto.randomUUID(),
        ...(gala ? { __cxy_app_id_: 'cxy-gen2', __cxy_app_ver_: '7.3.28', __cxy_platform_: '2' } : {}),
        ...(eventLottery ? { __cxy_app_id_: 'creality_model' } : {}) },
      ...(gala || eventLottery ? { redirect: 'error' } : {}),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000)
    });
    httpStatus = response.status;
    stage = 'response-json';
    const payload = await response.json();
    const reason = payload?.code === 4 ? 'LOGIN_REQUIRED' : !response.ok || payload?.code !== 0 ? 'API_ERROR' : '';
    const diagnostic = buildApiDiagnostic({ endpoint: path, method: 'GET', httpStatus, payload, reason }, { sessionHeaders, params });
    if (reason === 'LOGIN_REQUIRED') clearApiSession();
    if (reason) return { ok: false, reason, code: payload?.code, httpStatus, message: diagnostic.serverMessage, diagnostic };
    return { ok: true, result: payload.result, diagnostic };
  } catch (error) { return { ok: false, reason: 'NETWORK_ERROR', diagnostic: buildApiDiagnostic({ endpoint: path, method: 'GET', httpStatus,
    reason: 'NETWORK_ERROR', errorType: ['AbortError', 'TimeoutError'].includes(error?.name) ? 'timeout' : stage === 'response-json' ? 'invalid-json' : 'network' }) }; }
}
