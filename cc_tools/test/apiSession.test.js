import test from 'node:test';
import assert from 'node:assert/strict';
import { rememberApiSession, clearApiSession, apiPost } from '../src/apiSession.js';

test('sesión API: filtra cabeceras, invalida credenciales y no reintenta mutaciones', async () => {
  const originalFetch = globalThis.fetch;
  try {
    clearApiSession();
    assert.equal((await apiPost('/api/example')).reason, 'NO_SESSION');
    rememberApiSession({ __CXY_TOKEN_: 'test-only', __CXY_UID_: 'test-user', Cookie: 'must-not-forward' });
    let calls = 0;
    globalThis.fetch = async (url, options) => {
      calls++;
      assert.equal(new URL(url).hostname, 'api.crealitycloud.com');
      assert.equal(options.headers.Cookie, undefined);
      assert.equal(options.headers.__cxy_token_, 'test-only');
      return { ok: true, json: async () => ({ code: 4 }) };
    };
    assert.equal((await apiPost('/api/example')).reason, 'LOGIN_REQUIRED');
    assert.equal((await apiPost('/api/example')).reason, 'NO_SESSION');
    assert.equal(calls, 1);
    rememberApiSession({ __cxy_token_: 'test-only', __cxy_uid_: 'test-user' });
    globalThis.fetch = async () => { calls++; throw new Error('simulated timeout'); };
    assert.equal((await apiPost('/api/mutation')).reason, 'NETWORK_ERROR');
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = originalFetch;
    clearApiSession();
  }
});
