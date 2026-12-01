import test from 'node:test';
import assert from 'node:assert/strict';
import { readApiPointsSummary } from '../src/pointsCounter.js';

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
