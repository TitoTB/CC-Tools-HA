import { apiPost } from './apiSession.js';

export function printTimeMs(value) {
  if (value === undefined || value === null || value === '') return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  const ms = numeric < 1e12 ? numeric * 1000 : numeric;
  return Number.isFinite(new Date(ms).getTime()) ? ms : null;
}

export function devicePrintObservation(detail = {}) {
  const items = Array.isArray(detail?.iotAttr) ? detail.iotAttr : [];
  const attributes = Object.fromEntries(items.filter((item) => item?.key).map((item) => [item.key, item.value]));
  const connect = attributes.connect === null || attributes.connect === undefined || attributes.connect === '' ? null : Number(attributes.connect);
  return {
    deviceName: String(detail?.deviceName || detail?.dn || ''),
    printId: String(attributes.printId || ''),
    state: attributes.state === null || attributes.state === undefined || attributes.state === '' ? null : Number(attributes.state),
    stateUpdatedAt: items.find((item) => item?.key === 'state')?.lastUpdateTs,
    printIdentityUpdatedAt: items.find((item) => item?.key === 'printId')?.lastUpdateTs,
    connected: Number(detail?.deviceState) === -1 || attributes.active === false || connect === 0
      ? false : attributes.active === true || connect === 1 ? true : null
  };
}

// A terminal event for this exact job, dated after its start, can settle a stale record.
// This proves completion/cancellation only; it says nothing about reward credit.
export function terminalPrintFromTelemetry(record, expected, observation) {
  const conflictingCancellation = canReconcileCancellationFlag(record);
  if (!record || record.completed || (record.failed && !conflictingCancellation) || !expected?.printId || !expected.deviceName) return record;
  if (record.printId !== expected.printId || observation?.printId !== expected.printId
    || observation.deviceName !== expected.deviceName
    || (record.diagnostics?.deviceName && record.diagnostics.deviceName !== expected.deviceName)
    || (record.gcodeId && expected.gcodeId && record.gcodeId !== expected.gcodeId)) return record;
  if (![2, 3, 4].includes(observation.state)) return record;
  const recordStart = printTimeMs(record.printStartTime);
  const submittedAt = Date.parse(expected.startedAt || '');
  const start = Math.max(recordStart || 0, Number.isFinite(submittedAt) ? submittedAt : 0);
  const stateAt = printTimeMs(observation.stateUpdatedAt);
  if (!start || !stateAt || stateAt < start) return record;
  // An old state event must not override a newer contradictory completion record.
  const end = printTimeMs(record.printEndTime);
  if (conflictingCancellation && (!end || end < start || stateAt < end)) return record;
  const identityAt = printTimeMs(observation.printIdentityUpdatedAt);
  if (identityAt && stateAt < identityAt) return record;
  const completed = observation.state === 2;
  const completionEvidence = {
    source: 'device-telemetry', deviceName: expected.deviceName, printId: expected.printId,
    state: observation.state, stateUpdatedAt: new Date(stateAt).toISOString(),
    printIdentityUpdatedAt: identityAt ? new Date(identityAt).toISOString() : null,
    reportedRecordState: record.printState, verifiedAt: new Date().toISOString()
  };
  return { ...record, printState: observation.state, completed, failed: !completed, active: false, paused: false,
    ...(conflictingCancellation ? { completionConflict: !completed, reconciledPrintError: completed } : {}),
    stateLabel: completed ? 'Finalizada' : observation.state === 4 ? 'Detenida' : 'Error', completionEvidence,
    diagnostics: { ...record.diagnostics, effectivePrintState: observation.state, completionEvidence } };
}

export async function readPrintLifecycle(record, expected, { post = apiPost } = {}) {
  if (!expected?.deviceName || !record || record.completed || (record.failed && !canReconcileCancellationFlag(record)) || record.printId !== expected.printId) return record;
  try {
    const response = await post('/api/rest/print/cluster/devices/getDeviceDetail', { dn: expected.deviceName });
    if (!response.ok || !Array.isArray(response.result?.iotAttr)) return record;
    return terminalPrintFromTelemetry(record, expected, devicePrintObservation(response.result));
  } catch { return record; }
}

function canReconcileCancellationFlag(record) {
  return record?.completionConflict === true && record.printState === 2 && record.printError === 1 && !record.printErrorDetail;
}

export function printCompletionDiagnostic(record) {
  if (!record?.completionConflict && !record?.reconciledPrintError) return undefined;
  return {
    code: record.reconciledPrintError ? 'PRINT_ERROR_FLAG_RECONCILED' : 'PRINT_COMPLETION_CONFLICT',
    category: 'technical', systemic: false,
    message: record.reconciledPrintError
      ? 'El registro conservaba printErr=1. La telemetría del mismo trabajo confirma su finalización. Los puntos se verifican por separado.'
      : 'Creality comunica finalización y error simultáneamente. No se ha confirmado una finalización correcta.',
    technical: { printId: record.printId, printState: record.printState, printError: record.printError,
      printErrorDetail: record.printErrorDetail, printStartTime: record.printStartTime, printEndTime: record.printEndTime,
      printJobTime: record.printJobTime, completed: record.completed, failed: record.failed,
      completionEvidence: record.completionEvidence || null }
  };
}
