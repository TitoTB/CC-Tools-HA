import test from 'node:test';
import assert from 'node:assert/strict';
import { runApiLottery, parseApiLotteryPrize } from '../src/apiLottery.js';
import { tryApiBoost } from '../src/apiBoost.js';

test('registra almacenamiento como premio y Sin premio solo ante el estado explícito', () => {
  assert.equal(parseApiLotteryPrize({ lotteryStatus: 1, winLottery: { awardName: '1GB Cloud Storage', prizeType: 5 } }), '1GB Cloud Storage');
  assert.equal(parseApiLotteryPrize({ lotteryStatus: 2 }), 'Sin premio');
  assert.equal(parseApiLotteryPrize({ lotteryStatus: 1, winLottery: {} }), 'Premio no identificado');
  assert.equal(parseApiLotteryPrize({}), null);
});

test('un sorteo con respuesta perdida no consume un segundo boleto', async () => {
  let draws = 0;
  const result = await runApiLottery(5, async (endpoint) => {
    if (endpoint.endsWith('getBoostLottery')) return { ok: true, result: { id: 'activity' } };
    if (endpoint.endsWith('getMyLotteryTimes')) return { ok: true, result: { myLotteryTimes: 2 } };
    draws++;
    return { ok: false, reason: 'NETWORK_ERROR' };
  }, async () => ({ ok: true, result: { dtcSite: { site: 'ES' } } }));
  assert.equal(draws, 1);
  assert.equal(result.status, 'draw_failed');
  assert.deepEqual(result.prizes, []);
});

test('boost API conserva premio de lotería y confirma la acción sin navegador', async () => {
  const paths = [];
  const result = await tryApiBoost([{ id: 'local', modelGroupId: '000000000000000000000001', title: 'Model', url: 'https://www.crealitycloud.com/es/model-detail/example' }], 'self', {
    markBoosted: async () => ({ id: 'local', title: 'Model' }),
    verify: (raffle) => ({ status: raffle.status === 'completed' ? 'lottery_completed' : 'lottery_unverified' }),
    raffle: async () => ({ status: 'completed', channel: 'api', prizes: ['1GB Cloud Storage'] }),
    post: async (endpoint) => {
      paths.push(endpoint);
      if (endpoint.endsWith('/boost/list')) return { ok: true, result: { count: 2 } };
      if (endpoint.endsWith('modelGroupDetail')) return { ok: true, result: { groupItem: { id: '000000000000000000000001', userId: 'other' } } };
      if (endpoint.endsWith('checkPermission')) return { ok: true, result: { failType: 0 } };
      return { ok: true, result: { list: null } };
    }
  });
  assert.equal(result.success, true);
  assert.equal(result.details.execution.channel, 'api');
  assert.equal(result.details.boostConsumed, true);
  assert.deepEqual(result.details.raffle.prizes, ['1GB Cloud Storage']);
  assert.equal(paths.filter((path) => path.endsWith('/boost/boost')).length, 1);
});
