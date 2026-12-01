import test from 'node:test';
import assert from 'node:assert/strict';
import { rememberApiSession, clearApiSession } from '../src/apiSession.js';
import { runApiLottery } from '../src/apiLottery.js';

test('lotería usa POST para región y GET con región e identificadores para el sorteo', async () => {
  const original = globalThis.fetch;
  const calls = [];
  try {
    rememberApiSession({ __cxy_token_: 'test-only', __cxy_uid_: 'test-user' });
    globalThis.fetch = async (input, options) => {
      const url = new URL(input);
      calls.push([url.pathname, options.method]);
      let result;
      if (url.pathname.endsWith('getIntegratedUserSite')) {
        assert.equal(options.method, 'POST');
        result = { dtcSite: { site: 'ES' } };
      } else {
        assert.equal(options.method, 'GET');
        assert.equal(options.body, undefined);
        if (url.pathname.endsWith('getBoostLottery')) {
          assert.equal(url.searchParams.get('site'), 'ES');
          assert.equal(url.searchParams.get('lotteryType'), '5');
          result = { id: 'activity' };
        } else if (url.pathname.endsWith('getMyLotteryTimes')) {
          assert.equal(url.searchParams.get('lotteryId'), 'activity');
          result = { myLotteryTimes: 1 };
        } else {
          assert.equal(url.searchParams.get('id'), 'activity');
          result = { lotteryStatus: 1, winLottery: { awardName: '200 points', prizeType: 3 } };
        }
      }
      return { ok: true, json: async () => ({ code: 0, result }) };
    };
    const result = await runApiLottery(5);
    assert.deepEqual(result.prizes, ['200 points']);
    assert.equal(result.status, 'completed');
    assert.equal(calls.length, 4);
  } finally { globalThis.fetch = original; clearApiSession(); }
});
