import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePrintRecord, verifyVirtualPrint } from '../src/finishPrintExecution.js';
import { terminalPrintFromTelemetry, readPrintLifecycle, printCompletionDiagnostic } from '../src/printLifecycle.js';
import { rememberApiSession, clearApiSession } from '../src/apiSession.js';
import { normalizePrintCancellations } from '../src/printCancellation.js';
import { buildHealthMetrics, classifyLatestExecution } from '../src/healthMetrics.js';
import { buildHomeAssistantEvents } from '../src/homeAssistantApi.js';
import { reconcilePrintRunRewards } from '../src/printRunHistory.js';

const raw = { id: '6b320ddddf56ab639517e3d8', gcodeId: '6abcb875f5ed98d327f6180d', deviceName: 'printer-dn',
  printState: 2, printErr: 1, printJobTime: 1734, printStartTime: 1798442461, printEndTime: 1798444197 };
const expected = { printId: raw.id, gcodeId: raw.gcodeId, deviceName: raw.deviceName, startedAt: '2026-12-28T07:21:01.456Z' };
const observation = { deviceName: raw.deviceName, printId: raw.id, state: 2, stateUpdatedAt: 1798444198071,
  printIdentityUpdatedAt: 1798442462000, connected: true };
const parse = values => parsePrintRecord({ code: 0, result: { ...raw, ...values } });
const detail = { deviceName: raw.deviceName, iotAttr: [
  { key: 'state', value: 2, lastUpdateTs: observation.stateUpdatedAt },
  { key: 'printId', value: raw.id, lastUpdateTs: observation.printIdentityUpdatedAt }
] };

test('reconciles the reported completion with fresh telemetry for the exact print, preserving printErr=1', () => {
  const record = parse();
  assert.equal(record.failed, true); assert.equal(record.completed, false);
  assert.equal(record.completionConflict, true);
  assert.equal(record.stateLabel, 'Finalizada con error comunicado');
  const resolved = terminalPrintFromTelemetry(record, expected, observation);
  assert.equal(resolved.completed, true); assert.equal(resolved.failed, false);
  assert.equal(resolved.printError, 1); assert.equal(resolved.reconciledPrintError, true);
  assert.equal(resolved.rewardVerification, undefined);
  assert.equal(printCompletionDiagnostic(resolved).code, 'PRINT_ERROR_FLAG_RECONCILED');
});

for (const [label, change] of [
  ['different job', { printId: 'other' }], ['different printer', { deviceName: 'other' }],
  ['missing date', { stateUpdatedAt: null }], ['stale end event', { stateUpdatedAt: 1798444196000 }],
  ['active job', { state: 1 }], ['identity updated after state', { printIdentityUpdatedAt: 1798444200000 }]
]) test(`does not clear cancellation error with ${label}`, () => {
  const record = parse();
  assert.equal(terminalPrintFromTelemetry(record, expected, { ...observation, ...change }), record);
});

test('hardware errors, explicit error descriptions, real cancellations and invalid end times remain failures', () => {
  for (const change of [{ printErr: 3 }, { errorMessage: 'Thermal runaway' }, { printState: 4 }, { printEndTime: 0 }]) {
    const record = parse(change);
    assert.equal(terminalPrintFromTelemetry(record, expected, observation), record);
    assert.equal(record.failed, true);
  }
});

test('read side consults telemetry for a contradictory completion but never sends print/control commands', async () => {
  const result = await readPrintLifecycle(parse(), expected, { post: async (endpoint, body) => {
    assert.ok(endpoint.endsWith('getDeviceDetail')); assert.deepEqual(body, { dn: raw.deviceName });
    return { ok: true, result: detail };
  } });
  assert.equal(result.completed, true);
});

test('API verifies reward after reconciliation and also reads it when completion remains contradictory', async () => {
  const originalFetch = globalThis.fetch;
  try {
    rememberApiSession({ __cxy_token_: 'offline-test-only', __cxy_uid_: 'owner' });
    let queries = 0, currentDetail = detail;
    globalThis.fetch = async (input, options) => {
      assert.equal(options.method, 'POST'); const endpoint = new URL(input).pathname;
      let result;
      if (endpoint.endsWith('/record/detail')) result = raw;
      else if (endpoint.endsWith('getDeviceDetail')) result = currentDetail;
      else {
        assert.ok(endpoint.endsWith('taskResponse')); queries++;
        result = [{ taskId: 'print-reward', taskName: 'Finish a Print', doneTimes: 1, validTimes: 10 }];
      }
      return Response.json({ code: 0, result });
    };
    const input = { ...expected, rewardBefore: { found: true, done: 0, valid: 10, title: 'Finish a Print' } };
    const resolved = await verifyVirtualPrint(input);
    assert.equal(resolved.status, 'credited'); assert.equal(resolved.execution.channel, 'api');
    assert.equal(resolved.printRecord.completed, true);
    currentDetail = { ...detail, iotAttr: [] };
    const uncertain = await verifyVirtualPrint(input);
    assert.equal(uncertain.status, 'failed'); assert.equal(uncertain.printRecord.completionConflict, true);
    assert.equal(uncertain.rewardVerification.status, 'credited');
    assert.equal(queries, 2);
  } finally { globalThis.fetch = originalFetch; clearApiSession(); }
});

test('confirmed manual cancellation is neutral in history, metrics and HA error events', () => {
  const cancelled = { id: 'manual-stop', taskId: 'finishPrint', source: 'manual', status: 'failed',
    finishedAt: '2026-12-27T19:01:43.232Z', details: { controlAction: 'stop', printId: 'job' } };
  assert.equal(buildHomeAssistantEvents([cancelled]).length, 0);
  assert.equal(classifyLatestExecution(cancelled).label, 'Cancelada manualmente');
  const metrics = buildHealthMetrics({}, [cancelled], new Date('2026-12-28T08:00:00Z'));
  assert.equal(metrics.failures, 0); assert.equal(metrics.attempts, 0);
  assert.equal(normalizePrintCancellations([cancelled]), 1);
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(normalizePrintCancellations([cancelled]), 0);
  const initial = { taskId: 'finishPrint', status: 'success', createdAt: '2026-12-27T19:00:00Z',
    details: { printId: 'job', rewardVerification: { status: 'pending' } } };
  assert.equal(reconcilePrintRunRewards([cancelled, initial]), 1);
  assert.equal(initial.details.printResolution.status, 'cancelled');
  assert.equal(initial.details.rewardVerification.status, 'unverified');
});

test('scheduled cancellations and real failures are not reclassified as manual', () => {
  const runs = [ { taskId: 'finishPrint', source: 'schedule', status: 'failed', details: { controlAction: 'stop' } },
    { taskId: 'finishPrint', source: 'manual', status: 'failed', details: { printRecord: { failed: true } } } ];
  assert.equal(normalizePrintCancellations(runs), 0);
});
