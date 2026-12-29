import { listFlowPrintIntents } from './apiPrintIntents.js';
import { recoverAcceptedFlowPrint } from './flowSlicerApi.js';
import { applyStartedVirtualPrint } from './finishPrintTask.js';
import { appendRun, readConfig, writeConfig } from './storage.js';
import { ensureTaskApiSession } from './taskSession.js';

// Reconcile the durable submission journal with the monitor after a timeout or
// restart (including journals created by 1.0.65 before pendingVerification).
export async function recoverFlowPrintTracking(config) {
  const pending = config.tasks.finishPrint.pendingVerification;
  if (pending?.printId) return { status: 'tracked' };
  if (pending?.nextCheckAt && Date.parse(pending.nextCheckAt) > Date.now()) return { status: 'waiting' };
  const intents = await listFlowPrintIntents();
  const intent = pending?.deviceName ? intents.find(item => item.payload.deviceName === pending.deviceName) : intents[0];
  if (!intent) return { status: 'idle' };
  try {
    await ensureTaskApiSession(config);
    const result = await recoverAcceptedFlowPrint(intent.payload.deviceName);
    if (!result) return { status: 'idle' };
    const fresh = await readConfig(), task = fresh.tasks.finishPrint;
    if (task.pendingVerification?.printId
      || (task.pendingVerification && task.pendingVerification.deviceName !== intent.payload.deviceName)) return { status: 'replaced' };
    // Legacy journals have no schedule metadata. Treat them as manual instead
    // of attributing usage to a different currently selected printer.
    const tracking = result.tracking || {};
    const source = pending?.source || tracking.source || 'manual';
    const details = { ...result, trackingRecovered: true, deviceName: intent.payload.deviceName,
      printerName: pending?.printerName || tracking.printerName || intent.payload.deviceName,
      printerProfileId: pending?.printerProfileId || tracking.printerProfileId || '',
      manualSelection: pending?.manualSelection ?? tracking.manualSelection ?? true };
    applyStartedVirtualPrint(task, { details }, source);
    task.pendingVerification.printerProfileId = details.printerProfileId;
    task.pendingVerification.timezone = pending?.timezone || tracking.timezone || task.timezone;
    task.pendingVerification.nextCheckAt = new Date(Date.now() + (result.submissionPending ? 60000 : 0)).toISOString();
    task.lastStatus = 'success';
    task.lastMessage = result.submissionPending
      ? `Envío FlowSlicer aceptado: ${result.file.name}. Confirmación pendiente; se recuperará automáticamente sin repetir la impresión.`
      : `Seguimiento FlowSlicer recuperado: ${result.file.name}. No se envió otra impresión.`;
    await writeConfig(fresh);
    if (!pending || result.printId) await appendRun({ taskId: 'finishPrint', source: 'recovery', status: 'success',
      message: task.lastMessage, startedAt: intent.startedAt, finishedAt: new Date().toISOString(), details });
    return { status: result.submissionPending ? 'confirmation_pending' : 'recovered' };
  } catch (error) {
    const fresh = await readConfig(), current = fresh.tasks.finishPrint.pendingVerification;
    if (current && !current.printId && current.deviceName === intent.payload.deviceName) {
      current.nextCheckAt = new Date(Date.now() + 60000).toISOString();
      current.verificationError = error.code || error.message;
      await writeConfig(fresh);
    }
    // Never discard or repeat an unconfirmed submission, even when the server
    // returns another task, the session expires, or a request times out.
    return { status: 'recovery_pending', error: error.code || error.message };
  }
}
