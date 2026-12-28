import { terminalPrintFromTelemetry } from './printLifecycle.js';

export const PRINT_START_CONFIRMATION_GRACE_MS = 2 * 60 * 1000;

function number(value) {
  return value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null;
}

function timestamp(value) {
  const numeric = number(value);
  if (!numeric || numeric < 0) return null;
  const date = new Date(numeric < 1e12 ? numeric * 1000 : numeric);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

export function pendingPrintForPrinter(printer, pending, inventory = [], knownPrinters = []) {
  if (!pending?.printId) return null;
  if (pending.deviceName) return pending.deviceName === printer.deviceName ? pending : null;
  const known = pending.printerProfileId && knownPrinters.find((item) => item.profileId === pending.printerProfileId);
  if (known?.deviceName) return known.deviceName === printer.deviceName ? pending : null;
  // Legacy pending jobs have a display name only. Never assign one to two devices.
  const named = inventory.filter((item) => item.name === pending.printerName);
  return pending.printerName === printer.name && named.length === 1
    && named[0].deviceName === printer.deviceName ? pending : null;
}

export function reconcileConfirmedPrinterState(status, pending, record, { attributes = {}, queriedAt = new Date().toISOString(), queryStatus = 'unavailable' } = {}) {
  if (!pending?.printId) return status;
  record = terminalPrintFromTelemetry(record, { printId: pending.printId, gcodeId: pending.file?.id,
    deviceName: status.deviceName, startedAt: pending.startedAt }, {
    deviceName: status.deviceName, printId: String(attributes.printId || ''), state: number(attributes.state),
    stateUpdatedAt: status.diagnostics?.stateUpdatedAt,
    printIdentityUpdatedAt: status.diagnostics?.printIdUpdatedAt || status.diagnostics?.printIdentityUpdatedAt
  });
  const reasons = [];
  if (record?.completionEvidence) reasons.push('record-state-stale');
  const telemetryId = String(attributes.printId || '');
  const recordDevice = record?.diagnostics?.deviceName;
  const identityMatches = Boolean(record?.printId === pending.printId
    && (!recordDevice || recordDevice === status.deviceName)
    && (!record.gcodeId || !pending.file?.id || record.gcodeId === pending.file.id));
  const recordState = number(record?.printState);
  const recordKnown = identityMatches && ([1, 5].includes(recordState) || record.completed || record.failed);
  if (!record) reasons.push('record-unavailable');
  else if (!identityMatches) reasons.push('record-identity-mismatch');
  else if (!recordKnown) reasons.push('record-state-unconfirmed');
  if (telemetryId && telemetryId !== pending.printId) reasons.push('telemetry-print-id-differs');
  const displayedRecordState = record?.completed ? 0 : record?.failed ? (recordState === 4 ? 4 : 3) : recordState;
  if (recordKnown && status.connected !== false && status.state !== displayedRecordState) reasons.push('state-discrepancy');
  const comparison = {
    code: reasons.length ? 'PRINTER_PRINT_STATE_DISCREPANCY' : '', queriedAt, reasons,
    expectedPrintId: pending.printId, expectedGcodeId: pending.file?.id || '',
    submissionStartedAt: pending.startedAt || '', queryStatus,
    telemetry: {
      state: number(attributes.state), displayedState: status.state, idleState: status.idleState ?? null,
      connected: status.connected, printId: telemetryId,
      lastUpdatedAt: timestamp(status.diagnostics?.lastTelemetryUpdate),
      stateUpdatedAt: timestamp(status.diagnostics?.stateUpdatedAt),
      printIdentityUpdatedAt: timestamp(status.diagnostics?.printIdentityUpdatedAt)
    },
    record: record ? {
      printId: record.printId, gcodeId: record.gcodeId || '', deviceName: recordDevice || '',
      state: recordState, active: Boolean(record.active), completed: Boolean(record.completed), failed: Boolean(record.failed),
      printError: record.printError ?? null, printErrorDetail: record.printErrorDetail || '',
      completionConflict: Boolean(record.completionConflict), reconciledPrintError: Boolean(record.reconciledPrintError),
      printStartTime: number(record.printStartTime), printEndTime: number(record.printEndTime),
      startedAt: timestamp(record.printStartTime), endedAt: timestamp(record.printEndTime),
      completionEvidence: record.completionEvidence || null
    } : null
  };
  const next = { ...status, controlIdentityConfirmed: false,
    diagnostics: { ...status.diagnostics, printStatus: comparison } };
  // A print record does not establish that the physical device is online.
  if (status.connected === false) return { ...next, canPause: false, canStop: false };
  if (!recordKnown || status.connected !== true || (telemetryId && telemetryId !== pending.printId && status.active)) {
    return { ...next, state: null, stateLabel: 'Estado sin confirmar', stateUncertain: true,
      active: false, paused: false, canPause: false, canStop: false,
      printId: pending.printId, gcodeName: pending.file?.name || '', printRecord: null,
      printError: 0, printErrorDetail: '', progress: null, remainingSeconds: null, elapsedSeconds: null };
  }
  if ([1, 5].includes(recordState)) {
    const sameTelemetry = telemetryId === pending.printId && status.active;
    if (!sameTelemetry) {
      const submittedAt = Date.parse(pending.startedAt || '');
      const observedAt = Date.parse(queriedAt);
      const elapsed = observedAt - submittedAt;
      const expectedDelay = Number.isFinite(elapsed) && elapsed >= 0 && elapsed < PRINT_START_CONFIRMATION_GRACE_MS;
      comparison.phase = 'awaiting-device-confirmation';
      comparison.confirmationGraceMs = PRINT_START_CONFIRMATION_GRACE_MS;
      comparison.reportDiscrepancy = !expectedDelay;
      if (!expectedDelay) comparison.code = 'PRINTER_START_CONFIRMATION_PENDING';
      return { ...next, state: null, stateLabel: 'Envío aceptado', active: false, paused: false,
        awaitingDeviceConfirmation: true, stateUncertain: false,
        statusMessage: 'Esperando confirmación de la impresora',
        canPause: false, canStop: false, printId: pending.printId, printRecord: record,
        gcodeName: record.name || pending.file?.name || '', printError: 0, printErrorDetail: '',
        progress: null, remainingSeconds: null, elapsedSeconds: null };
    }
    const confirmedState = status.state;
    return { ...next, state: confirmedState, stateLabel: confirmedState === 5 ? 'Pausada' : 'Imprimiendo',
      stateUncertain: false, active: true, paused: confirmedState === 5,
      controlIdentityConfirmed: sameTelemetry, canPause: sameTelemetry && status.canPause, canStop: sameTelemetry && status.canStop,
      printId: record.printId, printRecord: record, gcodeName: record.name || pending.file?.name || '',
      printError: record.printError || 0, printErrorDetail: record.printErrorDetail || '',
      progress: sameTelemetry ? status.progress : null,
      remainingSeconds: sameTelemetry ? status.remainingSeconds : null,
      elapsedSeconds: sameTelemetry ? status.elapsedSeconds : record.printJobTime || null,
      startedAt: record.printStartTime || 0 };
  }
  // The pending verification may outlive the print; do not resurrect an old job.
  return { ...next, state: record.failed ? (recordState === 4 ? 4 : 3) : 0,
    stateLabel: record.failed ? (recordState === 4 ? 'Detenida' : 'Error') : 'Inactiva',
    stateUncertain: false, active: false, paused: false, canPause: false, canStop: false,
    printId: record.printId, printRecord: record, gcodeName: record.name || pending.file?.name || '',
    printError: record.printError || 0, printErrorDetail: record.printErrorDetail || '',
    progress: record.completed ? 100 : null, remainingSeconds: null, elapsedSeconds: record.printJobTime || null };
}
