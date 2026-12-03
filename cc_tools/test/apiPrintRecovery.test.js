import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startApiPrint } from '../src/apiPrint.js';
import { parsePrintRecord } from '../src/finishPrintExecution.js';
import { printIntentStatus, readPrintIntent, writePrintIntent, resolvePrintIntent } from '../src/apiPrintIntents.js';

const payload = { deviceName: 'printer-a', gcodeId: 'original-gcode', taskName: 'original.gcode', printCount: 1 };
const startedAt = '2026-12-03T08:00:00.000Z';
const now = Date.parse(startedAt) + 10 * 60000;
const rewardBefore = { found: true, done: 2, valid: 10 };
const record = { id: 'print-original', gcodeId: payload.gcodeId, name: payload.taskName, deviceName: payload.deviceName, printState: 1, printStartTime: Date.parse(startedAt) / 1000 };
const device = { deviceName: payload.deviceName, idleState: 1, iotAttr: [{ key: 'active', value: true }, { key: 'state', value: 1 }, { key: 'printId', value: record.id }] };

async function fixture(fn) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-print-recovery-'));
  try {
    await writePrintIntent({ payload, startedAt, rewardBefore }, directory, { create: true });
    const calls = [];
    const options = { directory, parseRecord: parsePrintRecord, now, post: async (endpoint, body) => {
      calls.push({ endpoint, body });
      if (endpoint.endsWith('getDeviceDetail')) return { ok: true, result: structuredClone(device) };
      if (endpoint.endsWith('/record/detail')) return { ok: true, result: structuredClone(record) };
      throw new Error(`Unexpected mutation: ${endpoint}`);
    } };
    await fn(options, calls);
  } finally { await fs.rm(directory, { force: true, recursive: true }); }
}

test('recupera por API el trabajo original sin reenviarlo aunque se seleccione otro G-code', () => fixture(async (options, calls) => {
  const result = await startApiPrint({ ...payload, gcodeId: 'another', taskName: 'another.gcode' }, options);
  assert.equal(result.printId, record.id);
  assert.deepEqual(result.file, { id: payload.gcodeId, name: payload.taskName });
  assert.deepEqual(result.rewardVerification.before, rewardBefore);
  assert.equal(result.submissionStartedAt, startedAt);
  assert.equal(result.recoveredSubmission, true);
  assert.equal((await readPrintIntent(payload.deviceName, options.directory)).accepted.printId, record.id);
  assert.equal(await printIntentStatus(payload.deviceName, options.directory), null);
  assert.deepEqual(calls.map((call) => call.endpoint), ['/api/rest/print/cluster/devices/getDeviceDetail', '/api/cxy/v3/print/record/detail']);
}));

test('recupera una impresión ya terminada para verificar la recompensa antes de enviar otra', () => fixture(async (options) => {
  const originalPost = options.post;
  options.post = async (endpoint, body) => endpoint.endsWith('/record/detail')
    ? { ok: true, result: { ...record, printState: 2, printEndTime: record.printStartTime + 60 } }
    : originalPost(endpoint, body);
  const result = await startApiPrint(payload, options);
  assert.equal(result.recoveredSubmission, true);
  assert.equal(result.rewardVerification.status, 'pending');
}));

for (const [label, change, reason] of [
  ['otro G-code', { gcodeId: 'different' }, 'gcode-id-mismatch'],
  ['otra impresora', { deviceName: 'printer-b' }, 'device-name-mismatch'],
  ['registro antiguo del mismo G-code', { printStartTime: record.printStartTime - 3600 }, 'start-time-outside-window'],
  ['registro sin fecha', { printStartTime: 0 }, 'start-time-missing-or-invalid'],
  ['ID distinto', { id: 'unrelated' }, 'print-id-mismatch']
]) test(`no atribuye un envío incierto a ${label}`, () => fixture(async (options, calls) => {
  const originalPost = options.post;
  options.post = async (endpoint, body) => endpoint.endsWith('/record/detail') ? { ok: true, result: { ...record, ...change } } : originalPost(endpoint, body);
  await assert.rejects(startApiPrint(payload, options), (error) => {
    assert.equal(error.code, 'FINISH_PRINT_SUBMISSION_UNCERTAIN');
    const diagnostic = JSON.parse(error.technical);
    assert.deepEqual(diagnostic.intent, { deviceName: payload.deviceName, gcodeId: payload.gcodeId, startedAt });
    assert.deepEqual(diagnostic.candidates[0].rejectionReasons, [reason]);
    assert.equal(diagnostic.candidates[0].matchesIntent, false);
    assert.equal(diagnostic.candidates[0].active, true);
    assert.equal(diagnostic.printer.telemetryState, 1);
    assert.deepEqual(error.diagnostics.submissionRecovery, diagnostic);
    return true;
  });
  assert.equal((await readPrintIntent(payload.deviceName, options.directory)).accepted, undefined);
  assert.ok(calls.every((call) => !call.endpoint.endsWith('addSingleTask')));
}));

test('la resolución manual recupera el seguimiento de un envío que sí se aceptó', () => fixture(async (options) => {
  const status = await printIntentStatus(payload.deviceName, options.directory);
  const result = await resolvePrintIntent(payload.deviceName, status.revision, options);
  assert.equal(result.recovered, true);
  assert.equal(result.result.printId, record.id);
  assert.equal(result.released, undefined);
}));

test('libera solo el intento mostrado tras confirmar por API que la impresora está conectada e inactiva', () => fixture(async (options, calls) => {
  options.post = async (endpoint) => {
    calls.push({ endpoint });
    assert.ok(endpoint.endsWith('getDeviceDetail'));
    return { ok: true, result: { deviceName: payload.deviceName, idleState: 0, iotAttr: [{ key: 'connect', value: 1 }, { key: 'state', value: 0 }] } };
  };
  const status = await printIntentStatus(payload.deviceName, options.directory);
  assert.equal(status.uncertain, true);
  assert.equal(status.fileName, payload.taskName);
  const result = await resolvePrintIntent(payload.deviceName, status.revision, options);
  assert.equal(result.released, true);
  assert.equal(await readPrintIntent(payload.deviceName, options.directory), null);
  assert.equal(calls.length, 1);
}));

for (const [label, detail] of [
  ['activa', device],
  ['desconectada', { ...device, deviceState: -1 }],
  ['estado desconocido', { iotAttr: [] }],
  ['respuesta de otro dispositivo', { ...device, deviceName: 'printer-b' }],
  ['respuesta incompleta', null],
  ['telemetría sin estado', { iotAttr: [{ key: 'active', value: true }], idleState: 0 }]
]) test(`no libera una impresora ${label} sin un registro identificable`, () => fixture(async (options) => {
  options.post = async (endpoint) => endpoint.endsWith('getDeviceDetail')
    ? { ok: true, result: detail }
    : { ok: false, reason: 'NETWORK_ERROR' };
  const status = await printIntentStatus(payload.deviceName, options.directory);
  await assert.rejects(resolvePrintIntent(payload.deviceName, status.revision, options), { code: 'FINISH_PRINT_SUBMISSION_UNCERTAIN' });
  assert.ok(await readPrintIntent(payload.deviceName, options.directory));
}));

test('un registro consultado con error impide liberar incluso si la telemetría indica inactividad', () => fixture(async (options) => {
  options.post = async (endpoint) => endpoint.endsWith('getDeviceDetail')
    ? { ok: true, result: { ...device, idleState: 0, iotAttr: [{ key: 'active', value: true }, { key: 'state', value: 0 }, { key: 'printId', value: 'unknown' }] } }
    : { ok: false, reason: 'NETWORK_ERROR' };
  const status = await printIntentStatus(payload.deviceName, options.directory);
  await assert.rejects(resolvePrintIntent(payload.deviceName, status.revision, options), (error) => {
    const diagnostic = error.diagnostics.submissionRecovery;
    assert.equal(diagnostic.reason, 'idle-not-confirmed');
    assert.deepEqual(diagnostic.candidates[0], { requestedPrintId: 'unknown', verified: false, rejectionReasons: ['record-request-failed'], responseCode: null });
    assert.equal(error.execution.channel, 'api');
    return true;
  });
}));

test('el diagnóstico explica varios motivos de descarte sin incluir la respuesta completa de la API', () => fixture(async (options) => {
  options.post = async (endpoint) => endpoint.endsWith('getDeviceDetail')
    ? { ok: true, result: { ...device, privateHeader: 'secret-fixture', iotAttr: [...device.iotAttr, { key: 'token', value: 'secret-fixture' }] } }
    : { ok: true, result: { ...record, gcodeId: '', printStartTime: record.printStartTime - 86400, token: 'secret-fixture', gcodeInfo: { name: 'private-file-fixture' } } };
  await assert.rejects(startApiPrint(payload, options), (error) => {
    const diagnostic = error.diagnostics.submissionRecovery;
    assert.deepEqual(diagnostic.candidates[0].rejectionReasons, ['gcode-id-missing', 'start-time-outside-window']);
    assert.equal(diagnostic.candidates[0].startOffsetMs, -86400000);
    assert.equal(diagnostic.printer.hasActiveRecord, true);
    assert.equal(diagnostic.idle, false);
    assert.doesNotMatch(error.technical, /secret-fixture|private-file-fixture|privateHeader|token/);
    return true;
  });
}));

test('un registro sin contenido genera un diagnóstico de lectura sin liberar el intento', () => fixture(async (options) => {
  const originalPost = options.post;
  options.post = async (endpoint, body) => endpoint.endsWith('/record/detail') ? { ok: true, result: null } : originalPost(endpoint, body);
  await assert.rejects(startApiPrint(payload, options), (error) => {
    assert.deepEqual(error.diagnostics.submissionRecovery.candidates[0].rejectionReasons, ['record-parse-failed']);
    assert.equal(error.diagnostics.submissionRecovery.recordsVerified, false);
    return true;
  });
  assert.ok(await readPrintIntent(payload.deviceName, options.directory));
}));

test('un registro activo de otro G-code impide liberar aunque la telemetría indique inactividad', () => fixture(async (options) => {
  options.post = async (endpoint) => endpoint.endsWith('getDeviceDetail')
    ? { ok: true, result: { ...device, idleState: 0, iotAttr: [{ key: 'active', value: true }, { key: 'state', value: 0 }, { key: 'printId', value: record.id }] } }
    : { ok: true, result: { ...record, gcodeId: 'other-gcode' } };
  const status = await printIntentStatus(payload.deviceName, options.directory);
  await assert.rejects(resolvePrintIntent(payload.deviceName, status.revision, options), { code: 'FINISH_PRINT_SUBMISSION_UNCERTAIN' });
  assert.ok(await readPrintIntent(payload.deviceName, options.directory));
}));

test('rechaza una resolución desactualizada y un envío demasiado reciente', () => fixture(async (options, calls) => {
  const status = await printIntentStatus(payload.deviceName, options.directory);
  await assert.rejects(resolvePrintIntent(payload.deviceName, 'outdated', options), /ha cambiado/);
  await assert.rejects(resolvePrintIntent(payload.deviceName, status.revision, { ...options, now: Date.parse(startedAt) + 1000 }), /dos minutos/);
  assert.equal(calls.length, 0);
}));

test('registros ambiguos conservan la protección contra duplicados', () => fixture(async (options) => {
  options.post = async (endpoint, body) => endpoint.endsWith('getDeviceDetail')
    ? { ok: true, result: { ...device, latestPrintId: 'another-print' } }
    : { ok: true, result: { ...record, id: body.id } };
  await assert.rejects(startApiPrint(payload, options), /varios registros/);
  assert.equal((await readPrintIntent(payload.deviceName, options.directory)).accepted, undefined);
}));

test('una consulta de recuperación en curso impide iniciar otra operación sobre la misma impresora', () => fixture(async (options) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let entered;
  const ready = new Promise((resolve) => { entered = resolve; });
  const originalPost = options.post;
  options.post = async (endpoint, body) => { entered(); await gate; return originalPost(endpoint, body); };
  const first = startApiPrint(payload, options);
  await ready;
  await assert.rejects(startApiPrint(payload, options), /operación de impresión en curso/);
  release();
  assert.equal((await first).printId, record.id);
}));
