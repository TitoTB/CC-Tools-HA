import test from 'node:test';
import assert from 'node:assert/strict';
import { readPrinterStatuses } from '../src/finishPrintStatus.js';
import { pendingPrintForPrinter } from '../src/printerPrintState.js';
import { createPrinterStatusLogger } from '../src/printerStatusDiagnostics.js';
import { applyStartedVirtualPrint } from '../src/finishPrintTask.js';
import { countCreditedFinishPrintRun, isFinishPrintStartRun } from '../src/finishPrintSelection.js';
import { buildHealthMetrics } from '../src/healthMetrics.js';

const pending = { printId: 'confirmed-print', deviceName: 'unique-dn-a', printerName: 'Ender 3',
  file: { id: 'gcode-a', name: 'new.gcode' }, startedAt: '2026-12-03T18:00:00.000Z' };
const device = { deviceId: 'device-a', deviceName: pending.deviceName, aliasName: pending.printerName,
  tbId: 'telemetry-a', connect: 1, deviceState: 0, idleState: 0,
  iotAttr: [{ key: 'active', value: true }, { key: 'state', value: 0, lastUpdateTs: 1796320740000 },
    { key: 'printId', value: 'old-print', lastUpdateTs: 1796320740000 }],
  iotTelemetry: [{ key: 'printProgress', value: 100 }, { key: 'printLeftTime', value: 0 }] };
const record = { id: pending.printId, gcodeId: pending.file.id, name: pending.file.name,
  deviceName: pending.deviceName, printState: 1, printStartTime: Date.parse(pending.startedAt) / 1000, printJobTime: 30 };

async function statuses({ devices = [device], recordResult = { ok: true, result: record }, pendingPrint = pending } = {}) {
  const calls = [];
  const result = await readPrinterStatuses([], { pendingPrint, post: async (endpoint, body) => {
    calls.push({ endpoint, body });
    if (endpoint.endsWith('getLimitDeviceList')) return { ok: true, result: { limitList: devices } };
    if (endpoint.endsWith('getDeviceDetail')) return { ok: true, result: devices.find((item) => item.deviceName === body.dn) };
    assert.equal(endpoint, '/api/cxy/v3/print/record/detail');
    assert.deepEqual(body, { id: pending.printId });
    return recordResult;
  } });
  return { result, calls };
}

test('consulta el printId confirmado aunque la impresora figure inactiva y conserve otro registro', async () => {
  const { result: [status], calls } = await statuses();
  assert.equal(calls.filter((call) => call.endpoint.endsWith('/record/detail')).length, 1);
  assert.equal(status.stateLabel, 'Imprimiendo');
  assert.equal(status.active, true);
  assert.equal(status.printId, pending.printId);
  assert.equal(status.gcodeName, pending.file.name);
  assert.equal(status.progress, null);
  assert.equal(status.remainingSeconds, null);
  assert.equal(status.canPause, false);
  assert.equal(status.canStop, false);
  assert.deepEqual(status.diagnostics.printStatus.reasons, ['telemetry-print-id-differs', 'state-discrepancy']);
  assert.equal(status.diagnostics.printStatus.record.startedAt, pending.startedAt);
  assert.ok(status.diagnostics.printStatus.telemetry.stateUpdatedAt);
  assert.ok(status.diagnostics.printStatus.queriedAt);
});

for (const state of [1, 5]) test(`muestra estado ${state} y progreso cuando coinciden registro y telemetría`, async () => {
  const current = { ...device, idleState: 1,
    iotAttr: [{ key: 'active', value: true }, { key: 'state', value: state }, { key: 'printId', value: pending.printId }],
    iotTelemetry: [{ key: 'printProgress', value: 42 }, { key: 'printLeftTime', value: 123 }] };
  const { result: [status] } = await statuses({ devices: [current], recordResult: { ok: true, result: { ...record, printState: state } } });
  assert.equal(status.active, true);
  assert.equal(status.state, state);
  assert.equal(status.progress, 42);
  assert.equal(status.remainingSeconds, 123);
  assert.equal(status.canPause, true);
  assert.equal(status.canStop, true);
  assert.equal(status.diagnostics.printStatus.code, '');
});

test('la desconexión prevalece sobre un registro confirmado que todavía dice imprimiendo', async () => {
  const { result: [status], calls } = await statuses({ devices: [{ ...device, deviceState: -1, connect: 0 }] });
  assert.equal(status.stateLabel, 'Desconectada');
  assert.equal(status.connected, false);
  assert.equal(status.active, false);
  assert.equal(status.canStop, false);
  assert.equal(status.gcodeName, '');
  assert.equal(calls.length, 3);
});

test('una consulta fallida muestra estado sin confirmar sin abrir el navegador ni permitir otro envío', async () => {
  const { result: [status], calls } = await statuses({ recordResult: { ok: false, reason: 'NETWORK_ERROR' } });
  assert.equal(status.stateLabel, 'Estado sin confirmar');
  assert.equal(status.state, null);
  assert.equal(status.stateUncertain, true);
  assert.equal(status.canPause, false);
  assert.equal(status.canStop, false);
  assert.equal(status.execution.channel, 'api');
  assert.equal(status.diagnostics.printStatus.queryStatus, 'unavailable');
  assert.equal(calls.length, 3);
});

for (const change of [{ id: 'other-print' }, { gcodeId: 'other-gcode' }, { deviceName: 'other-dn' }]) {
  test(`no atribuye un registro contradictorio: ${JSON.stringify(change)}`, async () => {
    const { result: [status] } = await statuses({ recordResult: { ok: true, result: { ...record, ...change } } });
    assert.equal(status.stateLabel, 'Estado sin confirmar');
    assert.ok(status.diagnostics.printStatus.reasons.includes('record-identity-mismatch'));
    assert.equal(status.active, false);
  });
}

test('una impresión terminada no se resucita mientras se verifica la recompensa', async () => {
  const completed = { ...record, printState: 2, printEndTime: record.printStartTime + 60 };
  const { result: [status] } = await statuses({ recordResult: { ok: true, result: completed } });
  assert.equal(status.stateLabel, 'Inactiva');
  assert.equal(status.active, false);
  assert.equal(status.printRecord.completed, true);
  assert.equal(status.canStop, false);
});

test('el diagnóstico de discrepancia no copia un error de otra impresión', async () => {
  const { result: [status] } = await statuses({ devices: [{ ...device, iotAttr: [...device.iotAttr,
    { key: 'err', value: 7 }, { key: 'errorMessage', value: 'Old job error' }] }] });
  assert.equal(status.printError, 0);
  assert.equal(status.printErrorDetail, '');
});

test('dos impresoras no comparten la impresión pendiente', async () => {
  const other = { ...device, deviceId: 'device-b', deviceName: 'unique-dn-b', aliasName: 'Ender 3-2' };
  const { result, calls } = await statuses({ devices: [device, other] });
  assert.equal(result[0].stateLabel, 'Imprimiendo');
  assert.equal(result[1].stateLabel, 'Inactiva');
  assert.equal(result[1].diagnostics.printStatus, undefined);
  assert.equal(calls.filter((call) => call.endpoint.endsWith('/record/detail')).length, 1);
});

test('los registros heredados se vinculan por perfil o nombre único, sin ignorar un DN contradictorio', () => {
  const printer = { name: 'Ender 3', deviceName: 'dn-a' };
  assert.ok(pendingPrintForPrinter(printer, { printId: 'p', printerName: printer.name }, [printer]));
  assert.equal(pendingPrintForPrinter(printer, { printId: 'p', printerName: printer.name }, [printer, { ...printer, deviceName: 'dn-b' }]), null);
  assert.ok(pendingPrintForPrinter(printer, { printId: 'p', printerProfileId: 'profile-a' }, [], [{ profileId: 'profile-a', deviceName: 'dn-a' }]));
  assert.equal(pendingPrintForPrinter(printer, { printId: 'p', deviceName: 'dn-b', printerName: printer.name }, [printer]), null);
});

test('guarda el dispositivo de la impresión manual y conserva su seguimiento', () => {
  const config = { printerDeviceName: 'other-active-profile', fileUsageCounts: {} };
  applyStartedVirtualPrint(config, { details: { printId: pending.printId, deviceName: pending.deviceName, file: pending.file, manualSelection: true } });
  assert.equal(config.pendingVerification.deviceName, pending.deviceName);
  assert.equal(config.pendingVerification.manualSelection, true);
});

test('registra las discrepancias sin repetirlas en cada refresco ni contabilizarlas como impresiones', async () => {
  const { result: [status] } = await statuses();
  const runs = [];
  const log = createPrinterStatusLogger(async (run) => { runs.push(run); });
  await log([status]);
  await log([{ ...status, diagnostics: { ...status.diagnostics, printStatus: { ...status.diagnostics.printStatus, queriedAt: new Date().toISOString() } } }]);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].taskId, 'finishPrintStatus');
  assert.equal(countCreditedFinishPrintRun(runs[0]), 0);
  assert.equal(isFinishPrintStartRun(runs[0]), false);
  assert.equal(buildHealthMetrics({}, runs).attempts, 0);
  const changed = structuredClone(status);
  changed.diagnostics.printStatus.record.state = 5;
  await log([changed]);
  assert.equal(runs.length, 2);
});
