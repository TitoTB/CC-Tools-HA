import crypto from 'node:crypto';

const allowed = /^__cxy_(?:token|uid|session|duid|app_id|app_ver|platform|os_ver|brand|app_ch|timezone|os_lang)_$/i;
let headers = null;

export function rememberApiSession(requestHeaders = {}) {
  const selected = Object.fromEntries(Object.entries(requestHeaders)
    .filter(([key, value]) => allowed.test(key) && value)
    .map(([key, value]) => [key.toLowerCase(), String(value)]));
  if (!selected.__cxy_token_ || !selected.__cxy_uid_) return false;
  headers = selected;
  return true;
}

export function clearApiSession() { headers = null; }

export async function apiPost(path, body = {}, { signal } = {}) {
  if (!headers) return { ok: false, reason: 'NO_SESSION' };
  try {
    const response = await fetch(`https://api.crealitycloud.com${path}`, {
      method: 'POST',
      headers: { ...headers, __cxy_requestid_: crypto.randomUUID(), 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000)
    });
    const payload = await response.json();
    if (payload?.code === 4) { clearApiSession(); return { ok: false, reason: 'LOGIN_REQUIRED' }; }
    if (!response.ok || payload?.code !== 0) return { ok: false, reason: 'API_ERROR', code: payload?.code, httpStatus: response.status };
    return { ok: true, result: payload.result };
  } catch {
    return { ok: false, reason: 'NETWORK_ERROR' };
  }
}

export async function apiGet(path, params = {}) {
  if (!headers) return { ok: false, reason: 'NO_SESSION' };
  const url = new URL(path, 'https://api.crealitycloud.com');
  for (const [key, value] of Object.entries(params)) if (value !== '' && value !== null && value !== undefined) url.searchParams.set(key, String(value));
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { ...headers, __cxy_platform_: '4', __lottery_ch_: '1', __cxy_requestid_: crypto.randomUUID() },
      signal: AbortSignal.timeout(15000)
    });
    const payload = await response.json();
    if (payload?.code === 4) { clearApiSession(); return { ok: false, reason: 'LOGIN_REQUIRED' }; }
    if (!response.ok || payload?.code !== 0) return { ok: false, reason: 'API_ERROR', code: payload?.code, httpStatus: response.status };
    return { ok: true, result: payload.result };
  } catch { return { ok: false, reason: 'NETWORK_ERROR' }; }
}
