import test from 'node:test';
import assert from 'node:assert/strict';
import { rememberApiSession, clearApiSession, apiPost, apiGet } from '../src/apiSession.js';

test('FlowSlicer web transport preserves authentication and leaves other API clients unchanged', async () => {
  const originalFetch = globalThis.fetch;
  try {
    rememberApiSession({ __cxy_token_: 'test-flow-token', __cxy_uid_: 'test-flow-user', __cxy_app_id_: 'mobile-app' });
    const calls = [];
    globalThis.fetch = async (url, options) => { calls.push({ url, options }); return { ok: true, status: 200, json: async () => ({ code: 0, result: {} }) }; };
    await apiPost('/api/cxy/v3/model/3mfDetail', { id: 'test' }, { web: true });
    await apiPost('/api/ordinary', {});
    assert.equal(new URL(calls[0].url).hostname, 'www.crealitycloud.com');
    assert.equal(calls[0].options.headers.__cxy_token_, 'test-flow-token');
    assert.equal(calls[0].options.headers.__cxy_app_id_, 'cxy-gen2');
    assert.equal(calls[0].options.redirect, 'error');
    assert.equal(new URL(calls[1].url).hostname, 'api.crealitycloud.com');
    assert.equal(calls[1].options.headers.__cxy_app_id_, 'mobile-app');
  } finally { globalThis.fetch = originalFetch; clearApiSession(); }
});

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

test('Made to Shine transport follows HAR hosts/client headers without forwarding credentials to other hosts', async () => {
  const originalFetch = globalThis.fetch;
  try {
    rememberApiSession({ __cxy_token_: 'test-only', __cxy_uid_: 'owner', __cxy_app_id_: 'old-client' });
    const calls = [];
    globalThis.fetch = async (url, options) => {
      calls.push({ url: new URL(url), options });
      return { ok: true, status: 200, json: async () => ({ code: 0, result: 1 }) };
    };
    await apiPost('/api/rest/lottery/annualGala/vote/submit', { year: 2026 });
    await apiGet('https://www.crealitycloud.com/api/rest/lottery/annualGala/info', { year: 2026 });
    await apiGet('https://share.crealitycloud.com/api/rest/lottery/tLottery/lottery', { id: 178 });
    assert.deepEqual(calls.map(c => c.url.hostname), ['www.crealitycloud.com', 'www.crealitycloud.com', 'share.crealitycloud.com']);
    for (const call of calls) assert.equal(call.options.redirect, 'error');
    assert.equal(calls[0].options.headers.__cxy_platform_, '2');
    assert.equal(calls[1].options.headers.__cxy_app_id_, 'cxy-gen2');
    assert.equal(calls[2].options.headers.__cxy_app_id_, 'creality_model');
    assert.equal(calls[2].options.headers.__cxy_platform_, '4');
    assert.equal(calls[2].options.headers.__lottery_ch_, '1');
    assert.equal((await apiGet('https://share.crealitycloud.com/api/rest/lottery/tLottery/getMyLotteryTimes', { lotteryId: 178 })).diagnostic.serviceHost, 'share.crealitycloud.com');
    await assert.rejects(apiGet('https://example.com/api/leak'));
    assert.equal(calls.length, 4);
  } finally { globalThis.fetch = originalFetch; clearApiSession(); }
});
