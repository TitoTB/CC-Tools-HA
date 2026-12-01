import test from 'node:test';
import assert from 'node:assert/strict';
import { dailyPrintRewardCount, mergePointsState, readApiPointsSummary } from '../src/pointsCounter.js';

test('lee saldo clásico, pagina todo el historial y conserva signo y zona horaria', async () => {
  const pages = [];
  const now = new Date('2026-11-30T12:00:00Z');
  const record = (index) => ({ kwbeans: index === 100 ? 10 : 1, isDeduct: index === 100, createTime: (now.getTime() / 1000) - index, isReceived: true, fromDesc: 'Finish a Print' });
  const snapshot = await readApiPointsSummary({ timezone: 'Europe/Madrid', fullHistory: true, now }, async (endpoint, body) => {
    if (endpoint.endsWith('getInfo')) return { ok: true, result: { walletUserInfo: { kwbeans: 43948 }, memberUserInfo: { availablePoints: 999 } } };
    pages.push(body.page);
    return { ok: true, result: { count: 101, list: body.page === 1 ? Array.from({ length: 100 }, (_, index) => record(index)) : [record(100)] } };
  });
  assert.deepEqual(pages, [1, 2]);
  assert.equal(snapshot.total, 43948);
  assert.equal(snapshot.earnedToday, 100);
  assert.equal(snapshot.historyComplete, true);
  assert.equal(snapshot.transactions.length, 101);
  assert.ok(snapshot.transactions.some((item) => item.time === '13:00:00'));
  assert.equal(snapshot.transactions.find((item) => item.amount < 0).amount, -10);
});

test('una página de historial fallida no devuelve una carga parcial como completa', async () => {
  const snapshot = await readApiPointsSummary({ fullHistory: true }, async (endpoint) => endpoint.endsWith('getInfo')
    ? { ok: true, result: { walletUserInfo: { kwbeans: 42 } } }
    : { ok: false, reason: 'NETWORK_ERROR' });
  assert.equal(snapshot, null);
});

test('cancela la paginación de puntos al agotarse el tiempo de sincronización', async () => {
  const controller = new AbortController();
  const now = new Date('2026-12-01T10:00:00Z');
  const pages = [];
  const snapshot = await readApiPointsSummary({ now, signal: controller.signal }, async (endpoint, body, options) => {
    assert.equal(options.signal, controller.signal);
    if (endpoint.endsWith('getInfo')) return { ok: true, result: { walletUserInfo: { kwbeans: 1000 } } };
    pages.push(body.page);
    controller.abort();
    return { ok: true, result: { count: 1000, list: Array.from({ length: 100 }, () => ({
      createTime: now.getTime(), kwbeans: 1, isDeduct: false
    })) } };
  });
  assert.equal(snapshot, null);
  assert.deepEqual(pages, [1]);
});

test('cuenta recompensas de impresión recibidas hoy y distingue sus IDs aunque coincidan hora e importe', async () => {
  const now = new Date('2026-12-01T10:00:00Z');
  const record = (id, fields = {}) => ({
    id, createTime: now.getTime(), kwbeans: 5, isDeduct: false,
    isReceived: true, fromDesc: 'Finish a Print', ...fields
  });
  const records = [
    record('print-1'), record('print-2'), record('print-1'),
    record('print-3', { fromDesc: 'Completar una impresión' }),
    record('checkin', { fromDesc: 'Consecutive Check-in' }),
    record('boost', { fromDesc: 'Boost' }),
    record('unrelated', { fromDesc: 'Upload a Print' }),
    record('deducted', { isDeduct: true }),
    record('pending', { isReceived: false }),
    record('yesterday', { createTime: now.getTime() - 86400000 })
  ];
  const snapshot = await readApiPointsSummary({ timezone: 'Europe/Madrid', now }, async endpoint =>
    endpoint.endsWith('getInfo')
      ? { ok: true, result: { walletUserInfo: { kwbeans: 999 } } }
      : { ok: true, result: { list: records, count: records.length } }
  );
  assert.equal(snapshot.printRewards.count, 3);
  assert.equal(snapshot.printRewards.date, '2026-12-01');
  assert.equal(snapshot.transactions.filter(item => item.id === 'print-1').length, 1);
  assert.equal(snapshot.transactions.filter(item => ['print-1', 'print-2'].includes(item.id)).length, 2);
  const persisted = mergePointsState({}, snapshot);
  assert.equal(dailyPrintRewardCount(persisted, { timezone: 'Europe/Madrid', now }, 0), 3);
  assert.equal(mergePointsState(persisted, snapshot).transactions.length, persisted.transactions.length);
});

test('un historial sin recompensas de impresión confirma cero y no utiliza el contador local', async () => {
  const now = new Date('2026-12-01T10:00:00Z');
  const snapshot = await readApiPointsSummary({ timezone: 'Europe/Madrid', now }, async endpoint =>
    endpoint.endsWith('getInfo')
      ? { ok: true, result: { walletUserInfo: { kwbeans: 100 } } }
      : { ok: true, result: { list: [], count: 0 } }
  );
  assert.equal(dailyPrintRewardCount(mergePointsState({}, snapshot), { now }, 4), 0);
});

test('el día de la recompensa respeta la zona horaria en el cambio de fecha', async () => {
  const now = new Date('2026-12-01T23:30:00Z');
  const snapshot = await readApiPointsSummary({ timezone: 'Europe/Madrid', now }, async endpoint =>
    endpoint.endsWith('getInfo')
      ? { ok: true, result: { walletUserInfo: { kwbeans: 100 } } }
      : { ok: true, result: { count: 1, list: [{
        id: 'print-midnight', createTime: now.getTime(), kwbeans: 5,
        isDeduct: false, fromDesc: 'Finish a Print'
      }] } }
  );
  assert.equal(snapshot.printRewards.date, '2026-12-02');
  assert.equal(dailyPrintRewardCount(mergePointsState({}, snapshot), { timezone: 'Europe/Madrid', now }), 1);
});
