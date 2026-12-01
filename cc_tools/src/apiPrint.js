import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { apiPost } from './apiSession.js';
import { apiProgress } from './apiRewards.js';

const execution = { channel: 'api', label: 'API', fallbackUsed: false };
function error(code, message) { return Object.assign(new Error(message), { code, execution }); }

export async function startApiPrint(payload, { validateCheck, validateTask, parseRecord, post = apiPost, progress = apiProgress, directory = path.join(process.env.CCTOOLS_DATA_DIR || path.resolve('data'), 'api-print-intents') }) {
  await fs.mkdir(directory, { recursive: true });
  const filename = path.join(directory, `${crypto.createHash('sha256').update(payload.deviceName).digest('hex')}.json`);
  let previous;
  try { previous = JSON.parse(await fs.readFile(filename, 'utf8')); }
  catch (cause) { if (cause.code !== 'ENOENT') throw error('FINISH_PRINT_INTENT_INVALID', 'No se pudo leer el intento de impresión anterior.'); }
  if (previous) {
    if (!previous.accepted?.printId) throw error('FINISH_PRINT_SUBMISSION_UNCERTAIN', 'Hay un envío anterior sin confirmar para esta impresora. Revisa el Banco de trabajo antes de liberar el intento.');
    const response = await post('/api/cxy/v3/print/record/detail', { id: previous.accepted.printId });
    if (!response.ok) throw error('FINISH_PRINT_SUBMISSION_UNCERTAIN', 'No se pudo comprobar el trabajo anterior. No se enviará otra impresión.');
    const record = parseRecord({ code: 0, result: response.result });
    if (!record.completed && !record.failed) {
      if (previous.payload.gcodeId !== payload.gcodeId) throw error('FINISH_PRINT_ALREADY_ACTIVE', 'Esta impresora ya tiene un trabajo activo.');
      return { ...previous.accepted, file: { id: payload.gcodeId, name: payload.taskName }, execution, rewardVerification: { status: 'pending', before: previous.rewardBefore }, recoveredSubmission: true };
    }
    await fs.unlink(filename);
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
  try { await fs.writeFile(filename, JSON.stringify(intent), { flag: 'wx', mode: 0o600 }); }
  catch (cause) { if (cause.code === 'EEXIST') throw error('FINISH_PRINT_ALREADY_SUBMITTING', 'Ya hay un envío en curso para esta impresora.'); throw cause; }
  const submitted = await post('/api/rest/print/cluster/addSingleTask', payload);
  if (!submitted.ok) {
    if (submitted.reason === 'API_ERROR' && submitted.code !== undefined && submitted.code !== 0) await fs.unlink(filename);
    throw error('FINISH_PRINT_SUBMISSION_UNCERTAIN', 'No se confirmó el envío por API. No se repetirá mediante el navegador; revisa el Banco de trabajo.');
  }
  let accepted;
  try {
    accepted = validateTask({ code: 0, result: submitted.result });
    if (!accepted.printId || !accepted.taskId) throw new Error('missing identifiers');
  } catch { throw error('FINISH_PRINT_SUBMISSION_UNCERTAIN', 'Creality Cloud respondió sin identificadores completos. No se repetirá el envío.'); }
  await fs.writeFile(filename, JSON.stringify({ ...intent, accepted }), { mode: 0o600 });
  return { ...accepted, file: { id: payload.gcodeId, name: payload.taskName }, execution, rewardVerification: { status: 'pending', before: rewardBefore } };
}
