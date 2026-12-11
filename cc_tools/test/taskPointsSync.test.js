import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-task-points-'));
process.env.CCTOOLS_DATA_DIR = directory;
const { readConfig, writeConfig, readRuns, appendRun } = await import('../src/storage.js');
const { rememberApiSession, clearApiSession } = await import('../src/apiSession.js');
const { runTaskNow, schedulerState } = await import('../src/scheduler.js');
const { checkPendingFinishPrint } = await import('../src/finishPrintMonitor.js');
const { countCreditedFinishPrintRun } = await import('../src/finishPrintSelection.js');
const { writePrintIntent, readPrintIntent } = await import('../src/apiPrintIntents.js');
after(async () => { await fs.rm(directory, { recursive: true, force: true }); });

async function setup(t, respond) {
  const config = await readConfig();
  config.telegram.enabled = false;
  config.automationHealth.state = 'active';
  config.tasks.finishPrint.pendingVerification = null;
  await writeConfig(config);
  rememberApiSession({ __cxy_token_: 'fixture-token', __cxy_uid_: 'fixture-user' });
  t.after(clearApiSession);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const target = new URL(url);
    const checkin = ['/api/cxy/v2/task/getLastCheckin', '/api/cxy/v2/task/checkinV2', '/api/cxy/v2/task/checkinV2History'].includes(target.pathname);
    assert.equal(target.origin, checkin ? 'https://www.crealitycloud.com' : 'https://api.crealitycloud.com');
    calls.push(target.pathname);
    const result = respond(target.pathname, JSON.parse(options.body), calls);
    return new Response(JSON.stringify(result), { headers: { 'content-type': 'application/json' } });
  });
  return calls;
}

function wallet(endpoint, total) {
  if (endpoint.endsWith('getInfo')) return { code: 0, result: { walletUserInfo: { kwbeans: total } } };
  if (endpoint.endsWith('recordListPage')) return { code: 0, result: { count: 1, list: [{
    createTime: Date.now(), kwbeans: 5, isDeduct: false, isReceived: true, fromDesc: 'Finish a Print'
  }] } };
  return null;
}

test('actualiza puntos antes y después de una tarea manual correcta', async t => {
  let taskReached = false;
  const calls = await setup(t, endpoint => {
    const response = wallet(endpoint, taskReached ? 105 : 100);
    if (response) return response;
    if (endpoint.endsWith('getLastCheckin')) { taskReached = true; return { code: 0, result: { hasDid: true } }; }
    assert.fail(`Petición inesperada: ${endpoint}`);
  });
  const result = await runTaskNow('creality', 'manual', { skipRaffle: true });
  assert.equal(result.status, 'success');
  assert.ok(calls.indexOf('/api/cxy/v2/kwbeans/recordListPage') < calls.indexOf('/api/cxy/v2/task/getLastCheckin'));
  assert.ok(calls.lastIndexOf('/api/cxy/v3/user/getInfo') > calls.indexOf('/api/cxy/v2/task/getLastCheckin'));
  const config = await readConfig();
  assert.equal(config.points.total, 105);
  assert.ok(config.points.transactions.some(item => item.type === 'Enviar una impresión'));
  assert.equal(schedulerState().running, false);
});

test('una tarea fallida también actualiza puntos al terminar sin cambiar su resultado', async t => {
  let taskReached = false;
  const calls = await setup(t, endpoint => {
    const response = wallet(endpoint, taskReached ? 110 : 105);
    if (response) return response;
    if (endpoint.endsWith('getLastCheckin')) { taskReached = true; return { code: 0, result: { hasDid: false } }; }
    if (endpoint.endsWith('checkinV2')) return { code: 1, msg: 'No aceptado' };
    assert.fail(`Petición inesperada: ${endpoint}`);
  });
  const result = await runTaskNow('creality', 'manual', { skipRaffle: true });
  assert.equal(result.status, 'failed');
  assert.equal(calls.filter(endpoint => endpoint.endsWith('recordListPage')).length, 2);
  assert.equal((await readConfig()).points.total, 110);
  assert.equal(schedulerState().running, false);
});

test('el envío manual informa aceptación y espera sin afirmar un arranque físico no verificado', async t => {
  await setup(t, endpoint => {
    const response = wallet(endpoint, 105);
    if (response) return response;
    if (endpoint.endsWith('/task/taskResponse')) return { code: 0, result: { list: [{
      taskId: 'finish-print', taskName: 'Finish a Print', doneTimes: 0, validTimes: 10
    }] } };
    if (endpoint.endsWith('checkGcodePrintDevice')) return { code: 0, result: { printable: 1 } };
    if (endpoint.endsWith('addSingleTask')) return { code: 0, result: {
      errCode: 0, printInfo: { id: 'accepted-message-print' }, taskInfo: { taskId: 'accepted-message-task' }
    } };
    assert.fail(`Petición inesperada: ${endpoint}`);
  });
  const result = await runTaskNow('finishPrint', 'manual', { finishPrintSelection: {
    printer: { name: 'Ender 3', deviceName: 'accepted-message-printer' },
    file: { id: 'accepted-message-gcode', name: 'accepted.gcode' }
  } });
  assert.equal(result.status, 'success');
  assert.match(result.message, /Envío de impresión aceptado: accepted.gcode/);
  assert.match(result.message, /Esperando confirmación de la impresora/);
  assert.doesNotMatch(result.message, /Impresión iniciada/);
  const run = (await readRuns()).find(item => item.details?.printId === 'accepted-message-print');
  assert.equal(run.message, result.message);
  assert.equal(run.details.rewardVerification.status, 'pending');
});

test('una excepción de tarea conserva el error original y ejecuta la sincronización final', async t => {
  let reads = 0;
  await setup(t, endpoint => {
    if (endpoint.endsWith('getInfo')) reads++;
    const response = wallet(endpoint, reads === 1 ? 110 : 115);
    if (response) return response;
    assert.fail(`Petición inesperada: ${endpoint}`);
  });
  await assert.rejects(runTaskNow('finishPrint', 'manual', { finishPrintProfileId: 'missing-profile' }), {
    code: 'FINISH_PRINT_PROFILE_NOT_FOUND'
  });
  assert.equal(reads, 2);
  assert.equal((await readConfig()).points.total, 115);
  assert.equal(schedulerState().running, false);
});

test('una tarea programada omitida también sincroniza al inicio y al final', async t => {
  const calls = await setup(t, endpoint => {
    const response = wallet(endpoint, 115);
    if (response) return response;
    assert.fail(`Petición inesperada: ${endpoint}`);
  });
  const config = await readConfig();
  config.tasks.comments.comments = [];
  await writeConfig(config);
  const result = await runTaskNow('comments', 'schedule');
  assert.equal(result.status, 'skipped');
  assert.equal(calls.filter(endpoint => endpoint.endsWith('recordListPage')).length, 2);
  assert.equal(schedulerState().running, false);
});

test('si falla la consulta de puntos, la tarea continúa y conserva el saldo anterior', async t => {
  await setup(t, endpoint => {
    if (endpoint.endsWith('getInfo')) return { code: 1 };
    if (endpoint.endsWith('getLastCheckin')) return { code: 0, result: { hasDid: true } };
    assert.fail(`Petición inesperada: ${endpoint}`);
  });
  const before = (await readConfig()).points;
  const result = await runTaskNow('creality', 'manual', { skipRaffle: true });
  assert.equal(result.status, 'success');
  assert.equal((await readConfig()).points.total, before.total);
  assert.equal(schedulerState().running, false);
});

test('el monitor verifica puntos y libera el envío cuando termina la telemetría y el registro sigue activo', async t => {
  const printId = 'terminal-telemetry-fixture';
  const deviceName = 'terminal-printer-fixture';
  const startedAt = '2026-12-04T07:41:12.954Z';
  await setup(t, endpoint => {
    const response = wallet(endpoint, 130);
    if (response) return response;
    if (endpoint.endsWith('/print/record/detail')) return { code: 0, result: {
      id: printId, gcodeId: 'terminal-file', deviceName, printState: 1,
      printStartTime: 1796370073, printEndTime: 0
    } };
    if (endpoint.endsWith('getDeviceDetail')) return { code: 0, result: { deviceName, iotAttr: [
      { key: 'state', value: 2, lastUpdateTs: 1796370942551 },
      { key: 'printId', value: printId, lastUpdateTs: 1796370076072 }
    ] } };
    if (endpoint.endsWith('/task/taskResponse')) return { code: 0, result: { list: [{
      taskId: 'finish-print', taskName: 'Finish a Print', doneTimes: 1, validTimes: 10
    }] } };
    assert.fail(`Petición inesperada: ${endpoint}`);
  });
  const rewardBefore = { found: true, done: 0, valid: 10, completed: false };
  const file = { id: 'terminal-file', name: 'hook.gcode' };
  const config = await readConfig();
  config.tasks.finishPrint.pendingVerification = { printId, deviceName, startedAt, file,
    timezone: 'Europe/Madrid', source: 'schedule', manualSelection: true, rewardBefore };
  await writeConfig(config);
  await writePrintIntent({ payload: { deviceName, gcodeId: file.id, taskName: file.name }, startedAt,
    accepted: { printId, taskId: 'terminal-task' }, rewardBefore }, undefined, { create: true });
  await appendRun({ taskId: 'finishPrint', status: 'success', message: 'Impresión iniciada: hook.gcode',
    finishedAt: startedAt, details: { printId, file, rewardVerification: { status: 'pending' } } });
  const result = await checkPendingFinishPrint();
  assert.equal(result.status, 'credited', JSON.stringify(result));
  assert.equal(result.printRecord.completionEvidence.source, 'device-telemetry');
  assert.equal(result.printRecord.completionEvidence.reportedRecordState, 1);
  assert.equal((await readConfig()).tasks.finishPrint.pendingVerification, null);
  assert.equal(await readPrintIntent(deviceName), null);
  const runs = await readRuns();
  const start = runs.find(run => run.details?.printId === printId && !run.details?.printPhase);
  assert.equal(start.details.rewardVerification.status, 'credited');
  assert.equal(countCreditedFinishPrintRun(runs[0]), 1);
});

for (const failed of [false, true]) {
  test(`sincroniza al finalizar realmente una impresión ${failed ? 'fallida' : 'acreditada'}`, async t => {
    const printId = failed ? 'print-failed-fixture' : 'print-success-fixture';
    const calls = await setup(t, endpoint => {
      const response = wallet(endpoint, failed ? 125 : 120);
      if (response) return response;
      if (endpoint.endsWith('/print/record/detail')) return { code: 0, result: {
        id: printId, printState: failed ? 3 : 2, printErr: 0,
        printStartTime: 100, printEndTime: 900, printJobTime: 800
      } };
      if (endpoint.endsWith('/task/taskResponse')) return { code: 0, result: { list: [{
        taskId: 'finish-print', taskName: 'Finish a Print', doneTimes: 1, validTimes: 10
      }] } };
      assert.fail(`Petición inesperada: ${endpoint}`);
    });
    const config = await readConfig();
    config.tasks.finishPrint.pendingVerification = {
      printId, file: { id: 'file-fixture', name: 'fixture.gcode' },
      timezone: 'Europe/Madrid', source: 'manual', manualSelection: true,
      rewardBefore: { found: true, done: 0, valid: 10, completed: false }
    };
    await writeConfig(config);
    await appendRun({
      taskId: 'finishPrint', status: 'success', message: 'Impresión iniciada: fixture.gcode',
      finishedAt: new Date(Date.now() - 60000).toISOString(),
      details: { printId, rewardVerification: { status: 'pending' }, execution: { channel: 'api', label: 'API' } }
    });
    const result = await checkPendingFinishPrint();
    assert.equal(result.status, failed ? 'failed_cleared' : 'credited', JSON.stringify(result));
    assert.equal(calls.filter(endpoint => endpoint.endsWith('recordListPage')).length, 1);
    const updated = await readConfig();
    assert.equal(updated.points.total, failed ? 125 : 120);
    assert.equal(updated.tasks.finishPrint.pendingVerification, null);
    const runs = await readRuns();
    assert.equal(countCreditedFinishPrintRun(runs[0]), failed ? 0 : 1);
    const initial = runs.find(run => run.details?.printId === printId && !run.details?.printPhase);
    assert.equal(initial.details.rewardVerification.status, failed ? 'unverified' : 'credited');
    assert.equal(initial.details.printRecord, undefined);
  });
}

test('comprobar una impresión todavía activa no dispara otra consulta de puntos', async t => {
  const calls = await setup(t, endpoint => {
    if (endpoint.endsWith('/print/record/detail')) return { code: 0, result: {
      id: 'print-active', printState: 1, printErr: 0, printStartTime: 100, printEndTime: 0
    } };
    assert.fail(`Petición inesperada: ${endpoint}`);
  });
  const config = await readConfig();
  const previousTotal = config.points.total;
  config.tasks.finishPrint.pendingVerification = { printId: 'print-active', file: { id: 'file-fixture' } };
  await writeConfig(config);
  assert.equal((await checkPendingFinishPrint()).status, 'printing');
  assert.equal(calls.length, 1);
  assert.equal((await readConfig()).points.total, previousTotal);
});
