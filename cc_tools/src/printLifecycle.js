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
  if (!record || record.completed || record.failed || !expected?.printId || !expected.deviceName) return record;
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
    stateLabel: completed ? 'Finalizada' : observation.state === 4 ? 'Detenida' : 'Error', completionEvidence,
    diagnostics: { ...record.diagnostics, effectivePrintState: observation.state, completionEvidence } };
}

export async function readPrintLifecycle(record, expected, { post = apiPost } = {}) {
  if (!expected?.deviceName || !record || record.completed || record.failed || record.printId !== expected.printId) return record;
  try {
    const response = await post('/api/rest/print/cluster/devices/getDeviceDetail', { dn: expected.deviceName });
    if (!response.ok || !Array.isArray(response.result?.iotAttr)) return record;
    return terminalPrintFromTelemetry(record, expected, devicePrintObservation(response.result));
  } catch { return record; }
}
