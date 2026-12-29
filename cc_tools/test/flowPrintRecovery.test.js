import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-flow-recovery-'));
process.env.CCTOOLS_DATA_DIR = directory;
const { readConfig, writeConfig, readRuns, readDesigns } = await import('../src/storage.js');
const { rememberApiSession, clearApiSession } = await import('../src/apiSession.js');
const { writePrintIntent, readPrintIntent, printIntentsDirectory } = await import('../src/apiPrintIntents.js');
const { checkPendingFinishPrint, stopFinishPrintMonitor, recoverStalePendingFinishPrint } = await import('../src/finishPrintMonitor.js');
after(async () => { stopFinishPrintMonitor(); await fs.rm(directory, { recursive: true, force: true }); });
const printId = 'a'.repeat(24), gcodeId = 'b'.repeat(24), profileId = 'c'.repeat(24), groupId = 'd'.repeat(24), taskId = 'e'.repeat(24);
const base = Date.parse('2026-12-29T13:00:00Z'), deviceName = 'virtual-v3';

async function setup(t, overrides = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: base });
  stopFinishPrintMonitor();
  await fs.rm(printIntentsDirectory(), { recursive: true, force: true });
  const config = await readConfig();
  config.telegram.enabled = false;
  config.automationHealth.state = 'active';
  config.tasks.finishPrint.pendingVerification = null;
  await writeConfig(config);
  rememberApiSession({ __cxy_token_: 'fixture-token', __cxy_uid_: 'fixture-user' });
  t.after(() => { stopFinishPrintMonitor(); clearApiSession(); });
  let ratings = 0;
  const calls = [];
  const raw = { id: printId, deviceName, gcodeId, id3mf: profileId, modelGroupId: groupId, printState: 2, printErr: 0,
    printStartTime: (base - 1200000) / 1000, printEndTime: (base - 1000) / 1000 };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const endpoint = new URL(url).pathname, body = JSON.parse(options.body || '{}');
    calls.push({ endpoint, body });
    let result;
    if (overrides.read) result = await overrides.read(endpoint, body, raw);
    if (result === undefined) {
      if (endpoint.endsWith('queryPrintTask')) result = { taskInfo: { taskId, gcodeId }, printInfo: { id: printId } };
      else if (endpoint.endsWith('/print/record/detail')) result = raw;
      else if (endpoint.endsWith('/comment/postComment')) {
        ratings++; assert.equal(body.printId, printId); assert.equal(body.item.avgScore, 5);
        result = { id: 'rating', printId, id3mf: profileId, avgScore: 5 };
      } else if (endpoint.endsWith('/task/taskResponse')) result = { list: [{ taskId: 'finish-print', taskName: 'Finish a Print', doneTimes: 1, validTimes: 10 }] };
      else if (endpoint.endsWith('/user/getInfo')) result = { walletUserInfo: { kwbeans: 155 } };
      else if (endpoint.endsWith('/kwbeans/recordListPage')) result = { count: 0, list: [] };
      else assert.fail(`Unexpected endpoint: ${endpoint}`);
    }
    return new Response(JSON.stringify({ code: 0, result }), { headers: { 'Content-Type': 'application/json' } });
  });
  const intent = { payload: { deviceName, gcodeId: 'f'.repeat(24), taskName: 'Cassette.gcode' },
    startedAt: new Date(base - 1200000).toISOString(), accepted: { taskId },
    rewardBefore: { found: true, done: 0, valid: 10, completed: false },
    flowSlicer: { profileId, modelGroupId: groupId, beforePrintId: '0'.repeat(24), plateIndex: 3,
      title: 'Cassette', rating: 5, printTime: 1200, originPrinterInternalName: 'F001' } };
  await writePrintIntent(intent);
  return { calls, ratings: () => ratings, intent };
}

test('upgrading a 1.0.65 orphan journal recovers, verifies points and rates once without submitting', async t => {
  const f = await setup(t);
  const result = await checkPendingFinishPrint();
  assert.equal(result.status, 'credited');
  assert.equal(f.ratings(), 1);
  assert.equal((await readConfig()).tasks.finishPrint.pendingVerification, null);
  assert.equal(await readPrintIntent(deviceName), null);
  const runs = await readRuns();
  assert.ok(runs.some(r => r.source === 'recovery' && r.details?.printId === printId));
  const final = runs.find(r => r.details?.printPhase === 'result' && r.details?.printId === printId);
  assert.equal(final.details.rewardVerification.status, 'credited');
  assert.equal(final.details.flowRating.status, 'published');
  assert.equal((await readDesigns()).find(d => d.modelGroupId === groupId).makeScore, 5);
  assert.equal(f.calls.some(c => /generalSlice|createConvenientPrint|3mfDownload/.test(c.endpoint)), false);
  await checkPendingFinishPrint();
  assert.equal(f.ratings(), 1);
});

test('temporary rating lookup timeout preserves the exact print and later publishes once', async t => {
  let fail = true;
  const f = await setup(t, { read: endpoint => {
    if (fail && endpoint.endsWith('/print/record/detail')) { fail = false; throw new DOMException('timeout', 'TimeoutError'); }
  } });
  // Already-confirmed journal: recovery should not need a new task query.
  f.intent.accepted.printId = printId;
  f.intent.payload.gcodeId = gcodeId;
  await writePrintIntent(f.intent);
  assert.equal((await checkPendingFinishPrint()).status, 'rating_pending');
  assert.equal(f.ratings(), 0);
  assert.equal((await readConfig()).tasks.finishPrint.pendingVerification.printId, printId);
  assert.ok(await readPrintIntent(deviceName));
  const tomorrow = new Date(base + 86400000);
  assert.equal((await recoverStalePendingFinishPrint(tomorrow)).status, 'unchanged');
  assert.ok(await readPrintIntent(deviceName));
  t.mock.timers.setTime(base + 300000);
  assert.equal((await checkPendingFinishPrint()).status, 'credited');
  assert.equal(f.ratings(), 1);
  assert.equal(await readPrintIntent(deviceName), null);
});

test('a running legacy print is tracked first and is only rated after successful completion', async t => {
  let complete = false;
  const f = await setup(t, { read: (endpoint, body, raw) => endpoint.endsWith('/print/record/detail')
    ? { ...raw, printState: complete ? 2 : 1, printEndTime: complete ? base / 1000 : 0 } : undefined });
  assert.equal((await checkPendingFinishPrint()).status, 'printing');
  assert.equal(f.ratings(), 0);
  const pending = (await readConfig()).tasks.finishPrint.pendingVerification;
  assert.equal(pending.printId, printId);
  assert.equal(pending.file.id, gcodeId);
  assert.equal(pending.flowSlicer.rating, 5);
  complete = true;
  t.mock.timers.setTime(base + 300000);
  assert.equal((await checkPendingFinishPrint()).status, 'credited');
  assert.equal(f.ratings(), 1);
  assert.equal(f.calls.some(c => c.endpoint.endsWith('createConvenientPrint')), false);
});

test('repeated recovery timeout remains pending and is retried automatically without resubmitting', async t => {
  let timeout = true;
  const f = await setup(t, { read: endpoint => {
    if (timeout && endpoint.endsWith('queryPrintTask')) throw new DOMException('timeout', 'TimeoutError');
  } });
  assert.equal((await checkPendingFinishPrint()).status, 'confirmation_pending');
  const pending = (await readConfig()).tasks.finishPrint.pendingVerification;
  assert.equal(pending.taskId, taskId);
  assert.equal(pending.submissionPending, true);
  assert.equal(pending.rewardBefore.done, 0);
  assert.equal(f.ratings(), 0);
  assert.equal((await checkPendingFinishPrint()).status, 'waiting');
  timeout = false;
  t.mock.timers.setTime(base + 61000);
  assert.equal((await checkPendingFinishPrint()).status, 'credited');
  assert.equal(f.ratings(), 1);
  assert.equal(f.calls.some(c => /generalSlice|createConvenientPrint/.test(c.endpoint)), false);
});

test('another task is never adopted, rated, or used to release the original intent', async t => {
  const f = await setup(t, { read: endpoint => endpoint.endsWith('queryPrintTask')
    ? { taskInfo: { taskId: '0'.repeat(24), gcodeId }, printInfo: { id: printId } } : undefined });
  assert.equal((await checkPendingFinishPrint()).status, 'recovery_pending');
  assert.equal(f.ratings(), 0);
  assert.equal((await readConfig()).tasks.finishPrint.pendingVerification, null);
  assert.ok(await readPrintIntent(deviceName));
  assert.equal(f.calls.length, 1);
});
