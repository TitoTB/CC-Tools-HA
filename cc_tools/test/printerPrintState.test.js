import test from 'node:test';
import assert from 'node:assert/strict';
import { readPrinterStatuses, parsePrinterTelemetry } from '../src/finishPrintStatus.js';
import { parsePrintRecord } from '../src/finishPrintExecution.js';
import { pendingPrintForPrinter, reconcileConfirmedPrinterState, PRINT_START_CONFIRMATION_GRACE_MS } from '../src/printerPrintState.js';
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
  assert.equal(status.stateLabel, 'Envío aceptado');
  assert.equal(status.active, false);
  assert.equal(status.awaitingDeviceConfirmation, true);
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
  assert.equal(result[0].stateLabel, 'Envío aceptado');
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

function submissionStatus(elapsedMs, { matchingTelemetry = false } = {}) {
  const attributes = matchingTelemetry
    ? [{ key: 'state', value: 1 }, { key: 'printId', value: pending.printId }]
    : device.iotAttr;
  const base = parsePrinterTelemetry({ name: pending.printerName, deviceName: pending.deviceName,
    connectionState: 1, idleState: matchingTelemetry ? 1 : 0, telemetryId: 'tb-a' }, { result: attributes }, { result: {} });
  return reconcileConfirmedPrinterState(base, pending, parsePrintRecord({ code: 0, result: record }), {
    attributes: Object.fromEntries(attributes.map(item => [item.key, item.value])),
    queriedAt: new Date(Date.parse(pending.startedAt) + elapsedMs).toISOString(), queryStatus: 'verified'
  });
}

test('el refresco 860 ms después del envío muestra espera normal y no registra una discrepancia', async () => {
  const status = submissionStatus(860);
  assert.equal(status.stateLabel, 'Envío aceptado');
  assert.equal(status.statusMessage, 'Esperando confirmación de la impresora');
  assert.equal(status.active, false);
  assert.equal(status.state, null);
  assert.equal(status.diagnostics.printStatus.reportDiscrepancy, false);
  assert.equal(status.canPause, false);
  assert.equal(status.canStop, false);
  assert.equal(status.printError, 0);
  const runs = [];
  const log = createPrinterStatusLogger(async run => { runs.push(run); });
  await log([status]);
  await log([submissionStatus(30000)]);
  assert.equal(runs.length, 0);
});

test('si la espera persiste dos minutos, registra confirmación pendiente sin afirmar que imprime ni reenviar', async () => {
  const runs = [];
  const log = createPrinterStatusLogger(async run => { runs.push(run); });
  await log([submissionStatus(1000)]);
  const delayed = submissionStatus(PRINT_START_CONFIRMATION_GRACE_MS);
  assert.equal(delayed.stateLabel, 'Envío aceptado');
  assert.equal(delayed.active, false);
  assert.equal(delayed.diagnostics.printStatus.code, 'PRINTER_START_CONFIRMATION_PENDING');
  await log([delayed]);
  await log([submissionStatus(PRINT_START_CONFIRMATION_GRACE_MS + 60000)]);
  assert.equal(runs.length, 1);
  assert.match(runs[0].message, /Aún no se ha recibido confirmación/);
  assert.doesNotMatch(runs[0].message, /Imprimiendo|requieren contraste/);
  assert.match(runs[0].details.diagnostics[0].message, /No se ha reenviado/);
});

test('al llegar la telemetría del trabajo actual pasa a Imprimiendo y termina la espera', async () => {
  const status = submissionStatus(30000, { matchingTelemetry: true });
  assert.equal(status.stateLabel, 'Imprimiendo');
  assert.equal(status.active, true);
  assert.equal(status.awaitingDeviceConfirmation, undefined);
  assert.equal(status.diagnostics.printStatus.code, '');
  const runs = [];
  await createPrinterStatusLogger(async run => { runs.push(run); })([status]);
  assert.equal(runs.length, 0);
});

test('el margen inicial no oculta un registro con identidad contradictoria', () => {
  const base = { deviceName: pending.deviceName, connected: true, active: false, state: 0 };
  const status = reconcileConfirmedPrinterState(base, pending, parsePrintRecord({ code: 0, result: { ...record, id: 'wrong-print' } }), {
    queriedAt: new Date(Date.parse(pending.startedAt) + 860).toISOString(), queryStatus: 'verified'
  });
  assert.equal(status.stateLabel, 'Estado sin confirmar');
  assert.notEqual(status.diagnostics.printStatus.reportDiscrepancy, false);
  assert.ok(status.diagnostics.printStatus.reasons.includes('record-identity-mismatch'));
});
