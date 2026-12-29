import test from 'node:test';
import assert from 'node:assert/strict';
import { refreshPointsFromApi, createDeferredPointsSync } from '../src/pointsSync.js';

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

test('recoge Add a make acreditado después de la valoración sin repetir la publicación ni duplicar puntos', async () => {
  let config = { points: { total: 105, date: snapshot.date, transactions: [] } };
  let credited = false;
  const timers = [];
  const refresh = () => refreshPointsFromApi({ logger, loadConfig: async () => structuredClone(config), saveConfig: async next => { config = next; },
    readSnapshot: async () => ({ ...snapshot, total: credited ? 160 : 105,
      updatedAt: credited ? '2026-12-01T10:00:15Z' : snapshot.updatedAt,
      earnedToday: credited ? 55 : 0,
      transactions: credited ? [{ date:snapshot.date,time:'11:00:01',amount:55,type:'Valoración',sourceType:'Add Make' }] : [] }) });
  await refresh();
  assert.equal(config.points.total,105);
  const deferred = createDeferredPointsSync({ refresh, setTimer: (callback, delay) => { const t={callback,delay};timers.push(t);return t; }, clearTimer() {} });
  deferred.schedule('make:rating');
  assert.deepEqual(timers.map(t=>t.delay),[15000,60000]);
  credited = true;
  await timers[0].callback();
  assert.equal(config.points.total,160);
  assert.equal(config.points.transactions[0].type,'Valoración');
  await timers[1].callback();
  assert.equal(config.points.transactions.length,1);
  assert.equal(config.points.total,160);
});

test('agrupa valoraciones cercanas y cancela las consultas pendientes al detenerse', async () => {
  const timers=[],cleared=[];let calls=0;
  const deferred=createDeferredPointsSync({refresh:async()=>{calls++;},setTimer:(callback,delay)=>{const t={callback,delay};timers.push(t);return t;},clearTimer:t=>cleared.push(t)});
  deferred.schedule('first');deferred.schedule('second');
  assert.equal(cleared.length,2);
  await timers[0].callback();assert.equal(calls,0);
  await timers[2].callback();assert.equal(calls,1);
  deferred.cancel();await timers[3].callback();assert.equal(calls,1);
});
