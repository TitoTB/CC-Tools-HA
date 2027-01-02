import { apiPost } from './apiSession.js';
import { apiProgress } from './apiRewards.js';
import { readPrintLifecycle } from './printLifecycle.js';
import { summarizeApiResponse } from './apiDiagnostics.js';
import {
  printIntentsDirectory, readPrintIntent, writePrintIntent, removePrintIntent,
  withPrintIntentLock, recoverUncertainPrint, recoveredPrintResult, printIntentError
} from './apiPrintIntents.js';

const execution = { channel: 'api', label: 'API', fallbackUsed: false };
function error(code, message) { return Object.assign(new Error(message), { code, execution }); }

export async function startApiPrint(payload, options) {
  const directory = options.directory || printIntentsDirectory();
  return withPrintIntentLock(payload.deviceName, directory, () => startLockedApiPrint(payload, { ...options, directory }));
}

async function startLockedApiPrint(payload, { validateCheck, validateTask, parseRecord, post = apiPost, progress = apiProgress, directory }) {
  const previous = await readPrintIntent(payload.deviceName, directory);
  if (previous) {
    if (!previous.accepted?.printId) {
      const { result, inspection } = await recoverUncertainPrint(previous, { directory, post, parseRecord });
      if (result) return result;
      throw printIntentError('record-not-identified', 'Hay un envío anterior sin confirmar. Usa «Resolver envío pendiente» en Mis impresoras para comprobarlo y, si está inactiva, liberar el intento.', { deviceName: payload.deviceName, startedAt: previous.startedAt, ...inspection });
    }
    const response = await post('/api/cxy/v3/print/record/detail', { id: previous.accepted.printId });
    if (!response.ok) throw error('FINISH_PRINT_SUBMISSION_UNCERTAIN', 'No se pudo comprobar el trabajo anterior. No se enviará otra impresión.');
    const record = await readPrintLifecycle(parseRecord({ code: 0, result: response.result }), {
      printId: previous.accepted.printId, deviceName: previous.payload.deviceName,
      gcodeId: previous.payload.gcodeId, startedAt: previous.startedAt
    }, { post });
    if (!record.completed && !record.failed) {
      return recoveredPrintResult(previous);
    }
    await removePrintIntent(payload.deviceName, directory);
  }
  const check = await post('/api/rest/print/cluster/devices/checkGcodePrintDevice', { dn: payload.deviceName, selectedGcodeId: payload.gcodeId });
  if (!check.ok) {
    if (['NO_SESSION', 'NETWORK_ERROR'].includes(check.reason)) return null;
    throw error('FINISH_PRINT_CHECK_REJECTED', `La API no permitió validar la impresión (${check.code ?? check.reason}).`);
  }
  try { validateCheck({ code: 0, result: check.result }, { printer: { deviceName: payload.deviceName }, gcode: { id: payload.gcodeId, name: payload.taskName } }); }
  catch (cause) { cause.execution = execution; throw cause; }
  const rewardBefore = await progress('Finish a Print');
  if (!rewardBefore) return null;
  const intent = { payload, startedAt: new Date().toISOString(), rewardBefore };
  try { await writePrintIntent(intent, directory, { create: true }); }
  catch (cause) { if (cause.code === 'EEXIST') throw error('FINISH_PRINT_ALREADY_SUBMITTING', 'Ya hay un envío en curso para esta impresora.'); throw cause; }
  const submitted = await post('/api/rest/print/cluster/addSingleTask', payload);
  if (!submitted.ok) {
    if (submitted.reason === 'API_ERROR' && submitted.code !== undefined && Number(submitted.code) !== 0) {
      await removePrintIntent(payload.deviceName, directory);
      throw Object.assign(error('FINISH_PRINT_TASK_REJECTED', `Creality Cloud rechazó el envío (${submitted.code}).`), {
        technical: { stage: 'print-submission', api: summarizeApiResponse(submitted, '/api/rest/print/cluster/addSingleTask'),
          deviceName: payload.deviceName, gcodeId: payload.gcodeId, submissionRejected: true }
      });
    }
    throw printIntentError('submission-response-unconfirmed', 'No se confirmó el envío por API. No se repetirá mediante el navegador; revisa el Banco de trabajo.', { deviceName: payload.deviceName, reason: submitted.reason || 'unknown', responseCode: submitted.code ?? null });
  }
  if (submitted.result?.errCode !== undefined && Number.isFinite(Number(submitted.result.errCode)) && Number(submitted.result.errCode) !== 0) {
    await removePrintIntent(payload.deviceName, directory);
    throw Object.assign(error('FINISH_PRINT_TASK_REJECTED', `Creality Cloud rechazó el trabajo (${submitted.result.errCode}). No se creó una impresión confirmada.`), {
      technical: { stage: 'print-task-result', api: summarizeApiResponse(submitted, '/api/rest/print/cluster/addSingleTask'), taskErrorCode: Number(submitted.result.errCode) }
    });
  }
  let accepted;
  try {
    accepted = validateTask({ code: 0, result: submitted.result });
    if (!accepted.printId || !accepted.taskId) throw new Error('missing identifiers');
  } catch { throw printIntentError('submission-identifiers-incomplete', 'Creality Cloud respondió sin identificadores completos. No se repetirá el envío.', { deviceName: payload.deviceName }); }
  await writePrintIntent({ ...intent, accepted }, directory);
  return { ...accepted, file: { id: payload.gcodeId, name: payload.taskName }, execution, rewardVerification: { status: 'pending', before: rewardBefore } };
}
