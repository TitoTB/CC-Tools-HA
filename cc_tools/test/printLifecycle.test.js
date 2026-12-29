import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { terminalPrintFromTelemetry, devicePrintObservation } from '../src/printLifecycle.js';
import { parsePrintRecord } from '../src/finishPrintExecution.js';
import { readPrintIntent, writePrintIntent, releaseConfirmedPrintTracking, settleConfirmedPrintIntent } from '../src/apiPrintIntents.js';
import { startApiPrint } from '../src/apiPrint.js';
import { readPrinterStatuses } from '../src/finishPrintStatus.js';

const pending = { printId: 'stale-record', deviceName: 'printer-dn', file: { id: 'gcode-a', name: 'hook.gcode' }, startedAt: '2026-12-04T07:41:12.954Z' };
const rawRecord = { id: pending.printId, gcodeId: pending.file.id, deviceName: pending.deviceName, name: pending.file.name,
  printState: 1, printStartTime: 1796370073, printEndTime: 0 };
const record = parsePrintRecord({ code: 0, result: rawRecord });
const expected = { printId: pending.printId, deviceName: pending.deviceName, gcodeId: pending.file.id, startedAt: pending.startedAt };
const detail = { deviceId: 'device-a', deviceName: pending.deviceName, aliasName: 'Ender 3', connect: 1, idleState: 0, tbId: 'tb-a',
  iotAttr: [{ key: 'active', value: true }, { key: 'state', value: 2, lastUpdateTs: 1796370942551 },
    { key: 'printId', value: pending.printId, lastUpdateTs: 1796370076072 }], iotTelemetry: [] };
const observation = devicePrintObservation(detail);

test('el caso reportado termina por telemetría de las 07:55 aunque el registro siga activo desde las 07:41', () => {
  const resolved = terminalPrintFromTelemetry(record, expected, observation);
  assert.equal(resolved.completed, true);
  assert.equal(resolved.active, false);
  assert.equal(resolved.failed, false);
  assert.equal(resolved.printState, 2);
  assert.equal(resolved.printEndTime, 0); // Keep the original API field, not an invented end time.
  assert.equal(resolved.completionEvidence.reportedRecordState, 1);
  assert.equal(resolved.completionEvidence.stateUpdatedAt, '2026-12-04T07:55:42.551Z');
  assert.equal(resolved.rewardVerification, undefined);
  assert.equal(record.active, true);
});

for (const [label, change] of [
  ['otro dispositivo', { deviceName: 'other-dn' }],
  ['otro printId', { printId: 'other-print' }],
  ['sin fecha', { stateUpdatedAt: undefined }],
  ['fecha anterior', { stateUpdatedAt: Date.parse(pending.startedAt) - 1000 }],
  ['finalización anterior a la identificación del trabajo', { printIdentityUpdatedAt: observation.stateUpdatedAt + 1000 }],
  ['estado activo', { state: 1 }],
  ['estado desconocido', { state: null }]
]) test(`no confirma finalización con ${label}`, () => {
  assert.equal(terminalPrintFromTelemetry(record, expected, { ...observation, ...change }), record);
});

test('no atribuye un estado terminal a otro G-code ni reemplaza un fallo ya confirmado', () => {
  assert.equal(terminalPrintFromTelemetry(record, { ...expected, gcodeId: 'different' }, observation), record);
  const failed = { ...record, failed: true, active: false, printState: 3 };
  assert.equal(terminalPrintFromTelemetry(failed, expected, observation), failed);
});

for (const state of [3, 4]) test(`reconoce estado terminal ${state} sin marcar recompensa ni éxito`, () => {
  const failed = terminalPrintFromTelemetry(record, expected, { ...observation, state });
  assert.equal(failed.failed, true);
  assert.equal(failed.completed, false);
  assert.equal(failed.rewardVerification, undefined);
});

test('Mis impresoras usa la misma finalización y conserva el registro original en el diagnóstico', async () => {
  const [status] = await readPrinterStatuses([], { pendingPrint: pending, post: async endpoint => {
    if (endpoint.endsWith('getLimitDeviceList')) return { ok: true, result: { limitList: [detail] } };
    if (endpoint.endsWith('getDeviceDetail')) return { ok: true, result: detail };
    assert.ok(endpoint.endsWith('/record/detail'));
    return { ok: true, result: rawRecord };
  } });
  assert.equal(status.stateLabel, 'Inactiva');
  assert.equal(status.active, false);
  assert.equal(status.printRecord.completed, true);
  assert.ok(status.diagnostics.printStatus.reasons.includes('record-state-stale'));
  assert.equal(status.diagnostics.printStatus.record.completionEvidence.reportedRecordState, 1);
});

async function intentFixture(callback) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-terminal-lifecycle-'));
  const intent = { payload: { deviceName: pending.deviceName, gcodeId: pending.file.id, taskName: pending.file.name },
    startedAt: pending.startedAt, accepted: { printId: pending.printId, taskId: 'old-task' }, rewardBefore: { found: true, done: 0, valid: 10 } };
  try { await writePrintIntent(intent, directory, { create: true }); await callback(directory, intent); }
  finally { await fs.rm(directory, { recursive: true, force: true }); }
}

test('eliminar seguimiento libera también el envío guardado y el siguiente intento envía un trabajo nuevo', () => intentFixture(async (directory, intent) => {
  const released = await releaseConfirmedPrintTracking(pending, { directory, parseRecord: parsePrintRecord, post: async endpoint => {
    if (endpoint.endsWith('/record/detail')) return { ok: true, result: rawRecord };
    assert.ok(endpoint.endsWith('getDeviceDetail'));
    return { ok: true, result: detail };
  } });
  assert.equal(released.printRecord.completed, true);
  assert.equal(released.releasedIntent, true);
  assert.equal(await readPrintIntent(pending.deviceName, directory), null);
  let submissions = 0;
  const result = await startApiPrint(intent.payload, { directory, parseRecord: parsePrintRecord,
    validateCheck: () => {}, validateTask: response => response.result, progress: async () => ({ found: true, done: 1, valid: 10 }),
    post: async endpoint => {
      if (endpoint.endsWith('checkGcodePrintDevice')) return { ok: true, result: { printable: 1 } };
      assert.ok(endpoint.endsWith('addSingleTask'));
      submissions++;
      return { ok: true, result: { printId: 'new-print', taskId: 'new-task' } };
    } });
  assert.equal(submissions, 1);
  assert.equal(result.printId, 'new-print');
  assert.equal(result.recoveredSubmission, undefined);
}));

test('un envío aceptado también se reconcilia antes de intentar recuperarlo', () => intentFixture(async (directory, intent) => {
  let submissions = 0;
  const result = await startApiPrint(intent.payload, { directory, parseRecord: parsePrintRecord,
    validateCheck: () => {}, validateTask: response => response.result, progress: async () => ({ found: true, done: 1, valid: 10 }),
    post: async endpoint => {
      if (endpoint.endsWith('/record/detail')) return { ok: true, result: rawRecord };
      if (endpoint.endsWith('getDeviceDetail')) return { ok: true, result: detail };
      if (endpoint.endsWith('checkGcodePrintDevice')) return { ok: true, result: { printable: 1 } };
      assert.ok(endpoint.endsWith('addSingleTask'));
      submissions++;
      return { ok: true, result: { printId: 'new-print', taskId: 'new-task' } };
    } });
  assert.equal(submissions, 1);
  assert.equal(result.printId, 'new-print');
  assert.equal(result.recoveredSubmission, undefined);
}));

test('no elimina un trabajo realmente activo ni borra un envío diferente', () => intentFixture(async directory => {
  const activeDetail = { ...detail, iotAttr: detail.iotAttr.map(item => item.key === 'state' ? { ...item, value: 1 } : item) };
  await assert.rejects(releaseConfirmedPrintTracking(pending, { directory, parseRecord: parsePrintRecord,
    post: async endpoint => ({ ok: true, result: endpoint.endsWith('/record/detail') ? rawRecord : activeDetail })
  }), /No se ha confirmado/);
  assert.ok(await readPrintIntent(pending.deviceName, directory));
  const terminal = terminalPrintFromTelemetry(record, expected, observation);
  assert.equal(await settleConfirmedPrintIntent({ ...pending, printId: 'different' }, { ...terminal, printId: 'different' }, { directory }), false);
  assert.ok(await readPrintIntent(pending.deviceName, directory));
  assert.equal(await settleConfirmedPrintIntent(pending, terminal, { directory }), true);
  assert.equal(await readPrintIntent(pending.deviceName, directory), null);
}));

const releaseNow = Date.parse(pending.startedAt) + 3600000;
function idleWithoutJob() {
  return { ...detail, iotAttr: [
    { key: 'active', value: true }, { key: 'connect', value: 1 },
    { key: 'state', value: 0, lastUpdateTs: releaseNow - 1000 },
    { key: 'printId', value: '', lastUpdateTs: releaseNow - 1000 }
  ] };
}
function trackingPost(device, calls = [], originalRecord = rawRecord) {
  return async endpoint => {
    calls.push(endpoint);
    if (endpoint.endsWith('/record/detail')) return { ok: true, result: originalRecord };
    assert.ok(endpoint.endsWith('getDeviceDetail'), 'Only read endpoints may be called when killing tracking');
    return { ok: true, result: device };
  };
}

test('matar proceso libera un registro huérfano solo tras confirmar inactiva y sin trabajo; no inventa éxito ni puntos', () => intentFixture(async directory => {
  const calls = [];
  const released = await releaseConfirmedPrintTracking(pending, { directory, parseRecord: parsePrintRecord,
    post: trackingPost(idleWithoutJob(), calls), allowLostTracking: true, now: releaseNow });
  assert.equal(released.outcomeUnknown, true);
  assert.equal(released.trackingResolution.outcome, 'unknown');
  assert.equal(released.trackingResolution.previousPrintId, pending.printId);
  assert.equal(released.printRecord.active, true); // Preserve Creality's contradictory original record.
  assert.equal(released.printRecord.completed, false);
  assert.equal(released.printRecord.failed, false);
  assert.equal(released.releasedIntent, true);
  assert.equal(await readPrintIntent(pending.deviceName, directory), null);
  assert.equal(released.rewardVerification, undefined);
  assert.ok(calls.every(endpoint => /\/record\/detail$|getDeviceDetail$/.test(endpoint)));
}));

test('sin confirmación explícita no libera el seguimiento perdido aunque la impresora esté inactiva', () => intentFixture(async directory => {
  await assert.rejects(releaseConfirmedPrintTracking(pending, { directory, parseRecord: parsePrintRecord,
    post: trackingPost(idleWithoutJob()), now: releaseNow }), /No se ha confirmado/);
  assert.ok(await readPrintIntent(pending.deviceName, directory));
}));

for (const [label, change] of [
  ['imprimiendo', d => { d.iotAttr.find(a => a.key === 'state').value = 1; }],
  ['pausada', d => { d.iotAttr.find(a => a.key === 'state').value = 5; }],
  ['desconectada', d => { d.deviceState = -1; }],
  ['conexión desconocida', d => { d.iotAttr = d.iotAttr.filter(a => !['active', 'connect'].includes(a.key)); }],
  ['otro trabajo identificado', d => { d.iotAttr.find(a => a.key === 'printId').value = 'other-print'; }],
  ['el mismo trabajo identificado', d => { d.iotAttr.find(a => a.key === 'printId').value = pending.printId; }],
  ['otro trabajo en el detalle', d => { d.givenPrintId = 'other-print'; }],
  ['otro dispositivo', d => { d.deviceName = 'other-printer'; }],
  ['sin identidad de dispositivo', d => { delete d.deviceName; }],
  ['inactiva desde antes del envío', d => { d.iotAttr.find(a => a.key === 'state').lastUpdateTs = Date.parse(pending.startedAt) - 1000; }],
  ['identificador borrado antes del envío', d => { d.iotAttr.find(a => a.key === 'printId').lastUpdateTs = Date.parse(pending.startedAt) - 1000; }],
  ['sin fecha de estado', d => { delete d.iotAttr.find(a => a.key === 'state').lastUpdateTs; }],
  ['sin fecha de identidad', d => { delete d.iotAttr.find(a => a.key === 'printId').lastUpdateTs; }],
  ['fecha futura', d => { d.iotAttr.find(a => a.key === 'state').lastUpdateTs = releaseNow + 120000; }],
  ['idleState incompatible', d => { d.idleState = 1; }]
]) test(`matar proceso mantiene la protección con ${label}`, () => intentFixture(async directory => {
  const device = idleWithoutJob(); change(device);
  await assert.rejects(releaseConfirmedPrintTracking(pending, { directory, parseRecord: parsePrintRecord,
    post: trackingPost(device), allowLostTracking: true, now: releaseNow }), { code: 'FINISH_PRINT_SUBMISSION_UNCERTAIN' });
  assert.ok(await readPrintIntent(pending.deviceName, directory));
}));

test('matar proceso no libera un envío reciente ni un registro de otra impresión', () => intentFixture(async directory => {
  const options = { directory, parseRecord: parsePrintRecord, post: trackingPost(idleWithoutJob()), allowLostTracking: true };
  await assert.rejects(releaseConfirmedPrintTracking(pending, { ...options, now: Date.parse(pending.startedAt) + 30000 }), /Espera dos minutos/);
  await assert.rejects(releaseConfirmedPrintTracking(pending, { ...options, now: releaseNow,
    post: trackingPost(idleWithoutJob(), [], { ...rawRecord, gcodeId: 'other-gcode' }) }), /no corresponde/);
  assert.ok(await readPrintIntent(pending.deviceName, directory));
}));

test('un fallo de consulta mantiene el seguimiento y su envío guardado', () => intentFixture(async directory => {
  await assert.rejects(releaseConfirmedPrintTracking(pending, { directory, parseRecord: parsePrintRecord, allowLostTracking: true, now: releaseNow,
    post: async endpoint => endpoint.endsWith('/record/detail') ? { ok: true, result: rawRecord } : { ok: false, reason: 'NETWORK_ERROR' }
  }), /No se ha confirmado/);
  assert.ok(await readPrintIntent(pending.deviceName, directory));
}));
