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
