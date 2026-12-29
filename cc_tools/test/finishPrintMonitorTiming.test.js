import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-print-monitor-timing-'));
process.env.CCTOOLS_DATA_DIR = directory;
const { readConfig, writeConfig, readRuns, readDesigns } = await import('../src/storage.js');
const { rememberApiSession, clearApiSession } = await import('../src/apiSession.js');
const { startFinishPrintMonitor, stopFinishPrintMonitor, checkPendingFinishPrint } = await import('../src/finishPrintMonitor.js');
const { writePrintIntent, readPrintIntent } = await import('../src/apiPrintIntents.js');
after(async () => { stopFinishPrintMonitor(); await fs.rm(directory, { recursive: true, force: true }); });

const base = Date.parse('2026-12-28T15:00:00Z');
const printId = 'a'.repeat(24), gcodeId = 'b'.repeat(24), groupId = 'c'.repeat(24), profileId = 'd'.repeat(24);

async function setup(t, respond) {
  t.mock.timers.enable({ apis: ['Date'], now: base });
  let tick, handle;
  t.mock.method(globalThis, 'setInterval', (callback, interval) => {
    assert.equal(interval, 30000);
    tick = callback;
    handle = { unref() {} };
    return handle;
  });
  const cleared = [];
  t.mock.method(globalThis, 'clearInterval', timer => { cleared.push(timer); });
  t.after(() => { stopFinishPrintMonitor(); clearApiSession(); });
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const endpoint = new URL(url).pathname;
    const body = JSON.parse(options.body || '{}');
    calls.push({ endpoint, body, at: Date.now() });
    const result = await respond(endpoint, body);
    return new Response(JSON.stringify(result), { headers: { 'Content-Type': 'application/json' } });
  });
  rememberApiSession({ __cxy_token_: 'fixture-token', __cxy_uid_: 'fixture-user' });
  const config = await readConfig();
  config.telegram.enabled = false;
  config.automationHealth.state = 'active';
  config.tasks.finishPrint.pendingVerification = { printId, deviceName: 'fixture-device', file: { id: gcodeId, name: 'fixture.gcode' },
    nextCheckAt: new Date(base + 300000).toISOString(), startedAt: new Date(base - 60000).toISOString(),
    source: 'manual', manualSelection: true, rewardBefore: { found: true, done: 0, valid: 10, completed: false } };
  await writeConfig(config);
  return { calls, tick: () => tick(), handle: () => handle, cleared };
}

test('una consulta que tarda doce segundos no hace saltar el siguiente vencimiento cinco minutos más', async t => {
  const f = await setup(t, endpoint => {
    if (endpoint.endsWith('getDeviceDetail')) return { code: 0, result: { deviceName: 'fixture-device', iotAttr: [
      { key: 'state', value: 1 }, { key: 'printId', value: printId }
    ] } };
    assert.ok(endpoint.endsWith('/print/record/detail'));
    t.mock.timers.setTime(Date.now() + 12000); // Simulate API latency without waiting.
    return { code: 0, result: { id: printId, printState: 1, printErr: 0, printStartTime: 100, printEndTime: 0 } };
  });
  assert.equal((await startFinishPrintMonitor()).status, 'waiting');
  assert.equal(f.calls.length, 0);
  t.mock.timers.setTime(base + 299999);
  assert.equal((await f.tick()).status, 'waiting');
  assert.equal(f.calls.length, 0);
  t.mock.timers.setTime(base + 300000);
  assert.equal((await f.tick()).status, 'printing');
  const nextAt = Date.parse((await readConfig()).tasks.finishPrint.pendingVerification.nextCheckAt);
  assert.equal(nextAt, base + 612000);
  t.mock.timers.setTime(base + 600000); // The former five-minute tick arrived too early.
  assert.equal((await f.tick()).status, 'waiting');
  assert.equal(f.calls.filter(c => c.endpoint.endsWith('/print/record/detail')).length, 1);
  t.mock.timers.setTime(base + 630000); // The next local poll is only 18 seconds late.
  assert.equal((await f.tick()).status, 'printing');
  const recordCalls = f.calls.filter(c => c.endpoint.endsWith('/print/record/detail'));
  assert.equal(recordCalls.length, 2);
  assert.ok(recordCalls[1].at - nextAt <= 30000);
  const timer = f.handle();
  stopFinishPrintMonitor();
  assert.ok(f.cleared.includes(timer));
});

test('el primer sondeo vencido acredita, valora una sola vez y cierra sin solaparse con otra comprobación', async t => {
  let ratings = 0;
  const f = await setup(t, (endpoint, body) => {
    if (endpoint.endsWith('/print/record/detail')) return { code: 0, result: {
      id: printId, gcodeId, deviceName: 'fixture-device', id3mf: profileId, modelGroupId: groupId,
      printState: 2, printErr: 0, printStartTime: (base - 60000) / 1000, printEndTime: base / 1000
    } };
    if (endpoint.endsWith('/comment/postComment')) {
      ratings++;
      assert.equal(body.printId, printId);
      assert.equal(body.item.avgScore, 5);
      return { code: 0, result: { id: 'published-rating', printId, id3mf: profileId, avgScore: 5 } };
    }
    if (endpoint.endsWith('/task/taskResponse')) return { code: 0, result: { list: [{ taskId: 'finish-print', taskName: 'Finish a Print', doneTimes: 1, validTimes: 10 }] } };
    if (endpoint.endsWith('/user/getInfo')) return { code: 0, result: { walletUserInfo: { kwbeans: 105 } } };
    if (endpoint.endsWith('/kwbeans/recordListPage')) return { code: 0, result: { count: 0, list: [] } };
    assert.fail(`Unexpected endpoint: ${endpoint}`);
  });
  const config = await readConfig();
  const pending = config.tasks.finishPrint.pendingVerification;
  pending.nextCheckAt = new Date(base + 100).toISOString();
  pending.flowSlicer = { profileId, modelGroupId: groupId, originPrinterInternalName: 'F001', rating: 5 };
  await writeConfig(config);
  await writePrintIntent({ payload: { deviceName: pending.deviceName, gcodeId, taskName: pending.file.name },
    startedAt: pending.startedAt, accepted: { printId, taskId: 'accepted-task' }, flowSlicer: pending.flowSlicer });
  assert.equal((await startFinishPrintMonitor()).status, 'waiting');
  assert.equal(f.calls.length, 0);
  t.mock.timers.setTime(base + 30000);
  const [result, parallel] = await Promise.all([f.tick(), checkPendingFinishPrint()]);
  assert.equal(result.status, 'credited');
  assert.equal(parallel.status, 'busy');
  assert.equal(ratings, 1);
  assert.equal((await readConfig()).tasks.finishPrint.pendingVerification, null);
  assert.equal(await readPrintIntent('fixture-device'), null);
  const final = (await readRuns()).find(r => r.details?.printId === printId && r.details?.printPhase === 'result');
  assert.equal(final.details.flowRating.status, 'published');
  assert.equal(final.details.flowRating.score, 5);
  const ratedDesign = (await readDesigns()).find(d => d.modelGroupId === groupId);
  assert.equal(ratedDesign.makeCompleted, true);
  assert.equal(ratedDesign.makeScore, 5);
  assert.equal(ratedDesign.makeRatings[0].printId, printId);
  assert.equal(final.details.rewardVerification.status, 'credited');
  assert.ok(Date.parse(final.finishedAt) - (base + 100) < 30000);
  assert.equal((await f.tick()).status, 'idle');
  assert.equal(ratings, 1);
});

test('no consulta durante sondeos tempranos o pausa; en reposo sincroniza puntos cada cinco minutos', async t => {
  const f = await setup(t, endpoint => {
    if (endpoint.endsWith('/user/getInfo')) return { code: 0, result: { walletUserInfo: { kwbeans: 160 } } };
    if (endpoint.endsWith('/kwbeans/recordListPage')) return { code: 0, result: { count: 1, list: [{ fromDesc: 'Add Make', kwbeans: 55, isDeduct: false, isReceived: true, createTime: (base + 1000) / 1000 }] } };
    assert.fail(`Unexpected remote request: ${endpoint}`);
  });
  await startFinishPrintMonitor();
  for (const offset of [30000, 60000, 90000]) {
    t.mock.timers.setTime(base + offset);
    assert.equal((await f.tick()).status, 'waiting');
  }
  const config = await readConfig();
  config.automationHealth.state = 'paused';
  await writeConfig(config);
  t.mock.timers.setTime(base + 330000);
  assert.equal((await f.tick()).status, 'paused');
  assert.equal(f.calls.length, 0);
  config.automationHealth.state = 'active';
  config.tasks.finishPrint.pendingVerification = null;
  await writeConfig(config);
  assert.equal((await f.tick()).status, 'idle');
  assert.equal(f.calls.length, 2);
  const points = (await readConfig()).points;
  assert.equal(points.total, 160);
  assert.equal(points.transactions.find(t => t.sourceType === 'Add Make').type, 'Valoración');
  t.mock.timers.setTime(base + 360000);
  assert.equal((await f.tick()).status, 'idle');
  assert.equal(f.calls.length, 2);
  t.mock.timers.setTime(base + 630000);
  assert.equal((await f.tick()).status, 'idle');
  assert.equal(f.calls.length, 4);
});
