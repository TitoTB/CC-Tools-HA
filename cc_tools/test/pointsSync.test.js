import test from 'node:test';
import assert from 'node:assert/strict';
import { refreshPointsFromApi } from '../src/pointsSync.js';

const snapshot = {
  status: 'current', total: 105, earnedToday: 5, transactionCount: 1,
  date: '2026-12-01', updatedAt: '2026-12-01T10:00:00Z', historyComplete: false,
  transactions: [{ date: '2026-12-01', time: '11:00:00', amount: 5, sourceType: 'Finish a Print' }]
};
const logger = { info() {}, warn() {} };

test('sincroniza saldo y desglose sin borrar el historial ni cambios de configuración concurrentes', async () => {
  let config = {
    timezone: 'Europe/Madrid', tasks: { comments: { enabled: false } },
    points: { total: 100, earnedToday: 0, date: snapshot.date, historyComplete: true, transactions: [
      { date: '2026-11-30', time: '10:00:00', amount: 20, sourceType: 'Consecutive Check-in' }
    ] }
  };
  const result = await refreshPointsFromApi({
    logger,
    loadConfig: async () => structuredClone(config),
    readSnapshot: async options => {
      assert.equal(options.timezone, 'Europe/Madrid');
      assert.equal(options.fullHistory, false);
      assert.equal(options.signal.aborted, false);
      config.tasks.comments.enabled = true;
      return snapshot;
    },
    saveConfig: async value => { config = value; }
  });
  assert.equal(result.status, 'current');
  assert.equal(config.points.total, 105);
  assert.equal(config.points.earnedToday, 5);
  assert.equal(config.points.transactions.length, 2);
  assert.equal(config.points.historyComplete, true);
  assert.equal(config.tasks.comments.enabled, true);
});

test('una consulta no disponible, inválida o fallida conserva los puntos anteriores', async () => {
  for (const readSnapshot of [async () => null, async () => ({ ...snapshot, total: null }), async () => { throw new Error('red'); }]) {
    let writes = 0;
    const config = { points: { total: 100, transactions: [] } };
    const result = await refreshPointsFromApi({
      logger, readSnapshot, loadConfig: async () => config, saveConfig: async () => { writes++; }
    });
    assert.equal(result.status, 'unavailable');
    assert.equal(writes, 0);
    assert.equal(config.points.total, 100);
  }
});

test('una consulta bloqueada tiene límite y su respuesta tardía no modifica la configuración', async () => {
  let resolveSnapshot;
  let signal;
  let writes = 0;
  const result = await refreshPointsFromApi({
    logger, timeoutMs: 20, loadConfig: async () => ({}),
    readSnapshot: options => {
      signal = options.signal;
      return new Promise(resolve => { resolveSnapshot = resolve; });
    },
    saveConfig: async () => { writes++; }
  });
  assert.equal(result.status, 'unavailable');
  assert.equal(signal.aborted, true);
  resolveSnapshot(snapshot);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(writes, 0);
});

test('una respuesta anterior no sustituye un saldo actualizado por otra operación', async () => {
  const result = await refreshPointsFromApi({
    logger, loadConfig: async () => ({ points: { total: 110, updatedAt: '2026-12-01T10:01:00Z' } }),
    readSnapshot: async () => snapshot,
    saveConfig: async () => assert.fail('No debe guardar una respuesta anterior')
  });
  assert.equal(result.status, 'superseded');
});

test('un fallo de almacenamiento no se propaga al resultado de la tarea', async () => {
  const result = await refreshPointsFromApi({
    logger, loadConfig: async () => ({}), readSnapshot: async () => snapshot,
    saveConfig: async () => { throw new Error('disco'); }
  });
  assert.equal(result.status, 'unavailable');
});
