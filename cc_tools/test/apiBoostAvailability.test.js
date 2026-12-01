import test from 'node:test';
import assert from 'node:assert/strict';
import { rememberApiSession, clearApiSession } from '../src/apiSession.js';
import { readApiBoostAvailability } from '../src/apiBoostAvailability.js';

test('consulta exclusivamente boosts disponibles y agrupa peticiones simultáneas', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  try {
    rememberApiSession({ __cxy_token_: 'test-only', __cxy_uid_: 'test-user' });
    globalThis.fetch = async (url, options) => {
      calls++;
      assert.equal(new URL(url).pathname, '/api/cxy/v2/boost/list');
      assert.equal(JSON.parse(options.body).state, 1);
      return { ok: true, json: async () => ({ code: 0, result: { count: 2, list: [{}] } }) };
    };
    const results = await Promise.all([readApiBoostAvailability(), readApiBoostAvailability()]);
    assert.equal(results[0].ticketsAvailable, 2);
    assert.equal(results[1].ticketsAvailable, 2);
    assert.equal(calls, 1);
  } finally { globalThis.fetch = original; clearApiSession(); }
});
