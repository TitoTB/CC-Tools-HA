import crypto from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { setTimeout as pause } from 'node:timers/promises';
import { apiPost } from './apiSession.js';
import { apiProgress } from './apiRewards.js';
import { prepareFlow3mf } from './flowSlicer3mf.js';
import { flowExecution, flowError, normalizeFlowSelection, flowFile } from './flowSlicerSelection.js';
import { resolveFlowPrinter } from './flowSlicerPrinter.js';
import { parsePrintRecord } from './finishPrintExecution.js';
import { flowSliceRetry } from './flowSliceRetry.js';
import { readApiWithRetry } from './apiReadRetry.js';
import { readPrintIntent, writePrintIntent, removePrintIntent, withPrintIntentLock, printIntentsDirectory, recoveredPrintResult } from './apiPrintIntents.js';

const webPost = (endpoint, body, options = {}) => apiPost(endpoint, body, { ...options, web: true });
const activePreparations = new Set();
export function cancelFlowPreparations() { for (const controller of activePreparations) controller.abort(); }
const id = value => /^[a-f0-9]{24}$/i.test(String(value || ''));
async function read(post, endpoint, body = {}) {
  const response = await post(endpoint, body);
  if (!response.ok) {
    const error = flowError(response.reason === 'LOGIN_REQUIRED' ? 'LOGIN_REQUIRED' : 'FLOWSLICER_API_UNAVAILABLE', 'No se pudo completar la consulta de FlowSlicer.');
    error.technical = JSON.stringify({ endpoint, api: response.diagnostic || { reason: response.reason, code: response.code } });
    throw error;
  }
  return response.result;
}

export async function inspectFlowProfile(value, deviceName, { post = webPost } = {}) {
  const selection = normalizeFlowSelection(value);
  await resolveFlowPrinter(deviceName, { post });
  const detail = await read(post, '/api/cxy/v3/model/3mfDetail', { id: selection.profileId });
  // Community-authored profiles can be printable even when isAuth is false.
  if (detail?.id !== selection.profileId || !id(detail.modelGroupId) || detail.isCanPrint === false || !detail.supportMachineInternalNames?.includes('F001')) throw flowError('FLOWSLICER_PROFILE_INCOMPATIBLE', 'Este perfil no permite imprimir con la Ender-3 V3.');
  const plates = (detail.plateList || []).map(p => ({ index: Number(p.index), name: String(p.name || ''), printTime: Math.max(0, Number(p.printTime) || 0), thumbnail: String(p.thumbnail || ''), dimensions: [p.x, p.y, p.z].map(Number) })).filter(p => Number.isInteger(p.index) && p.index > 0);
  if (!plates.some(p => p.index === selection.plateIndex)) throw flowError('FLOWSLICER_PLATE_MISSING', 'La bandeja seleccionada no está disponible en este perfil.');
  return { profileId: selection.profileId, url: selection.url, title: String(detail.modelGroupName || detail.name || 'Perfil FlowSlicer').slice(0, 180), modelGroupId: detail.modelGroupId, originPrinterInternalName: String(detail.printerItem?.internalName || ''), compatible: true, printerInternalName: 'F001', plates };
}

export function allowedFlowDownload(value) {
  let url; try { url = new URL(value); } catch { throw flowError('FLOWSLICER_DOWNLOAD_INVALID', 'Enlace de descarga no válido.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !(/(^|\.)creality\.com$/.test(url.hostname) || /(^|\.)crealitycloud\.(?:com|cn)$/.test(url.hostname) || /^internal-creality-[a-z-]+\.oss(?:-accelerate|-[a-z0-9-]+)?\.aliyuncs\.com$/.test(url.hostname))) throw flowError('FLOWSLICER_DOWNLOAD_INVALID', 'El servidor de descarga no está permitido.');
  return url.href;
}

async function download(value, fetcher, max = 40 * 1024 * 1024) {
  const response = await fetcher(allowedFlowDownload(value), { redirect: 'error', signal: AbortSignal.timeout(45000) });
  if (!response.ok || Number(response.headers.get('content-length')) > max) throw flowError('FLOWSLICER_DOWNLOAD_FAILED', 'No se pudo descargar el archivo o supera el límite admitido.');
  let size = 0; const chunks = [];
  for await (const chunk of response.body) { size += chunk.length; if (size > max) throw flowError('FLOWSLICER_DOWNLOAD_TOO_LARGE', 'El archivo supera el límite admitido.'); chunks.push(Buffer.from(chunk)); }
  return Buffer.concat(chunks);
}

export function verifyFlowGcode(bytes, selection, expectedProcess = {}) {
  const data = bytes[0] === 31 && bytes[1] === 139 ? gunzipSync(bytes, { maxOutputLength: 64 * 1024 * 1024 }) : bytes;
  if (data.length > 64 * 1024 * 1024) throw flowError('FLOWSLICER_GCODE_INVALID', 'El G-code es demasiado grande.');
  const text = data.toString(), params = Object.fromEntries([...text.matchAll(/^;\s*([\w ]+) = (.*)$/gm)].map(m => [m[1], m[2].trim()]));
  const commands = text.split(/\r?\n/).map(line => line.split(';')[0].trim()).filter(Boolean);
  const timeline = [...text.matchAll(/^;\s*TIME_ELAPSED:\s*([0-9.]+)/gm)].map(m => Number(m[1]));
  const valid = params.printer_model === 'Creality Ender-3 V3' && params.nozzle_diameter === '0.4' && params.filament_type === 'PLA'
    && Number(params.layer_height) === selection.layerHeight && commands.length > 0 && commands.every(c => c.length <= 200 && !/\bT[1-9]\d*(?:\s|$)|^M600\b|^EXCLUDE_OBJECT_/.test(c))
    && timeline.length > 1 && timeline.every((t, i) => Number.isFinite(t) && t >= 0 && (!i || t >= timeline[i - 1] - 0.001)) && timeline.at(-1) > 0 && timeline.at(-1) <= 86400;
  if (!valid) throw flowError('FLOWSLICER_GCODE_INVALID', 'El laminado no cumple la configuración Ender-3 V3, PLA único y tiempo real. No se envió ninguna impresión.');
  const normalize = value => {
    const text = String(value).trim().toLowerCase();
    if (text === 'true') return '1'; if (text === 'false') return '0';
    if (/^-?\d+(?:\.\d+)?%?$/.test(text)) return String(Number(text.replace('%', ''))) + (text.endsWith('%') ? '%' : '');
    return text;
  };
  const checks = ['wall_loops', 'sparse_infill_density', 'sparse_infill_pattern', 'enable_support', 'brim_type', 'brim_width', 'brim_object_gap'];
  if (['1', 'true'].includes(String(expectedProcess.enable_support).toLowerCase())) checks.push('support_type', 'support_style', 'support_on_build_plate_only', 'support_threshold_angle', 'support_top_z_distance', 'support_bottom_z_distance', 'support_object_xy_distance');
  const mismatches = checks.filter(key => expectedProcess[key] !== undefined && (params[key] === undefined || normalize(params[key]) !== normalize(expectedProcess[key])));
  if (mismatches.length) throw Object.assign(flowError('FLOWSLICER_PROCESS_MISMATCH', 'El laminado no respeta los ajustes del perfil original. No se envió ninguna impresión.'), {
    technical: JSON.stringify({ parameters: mismatches.map(key => ({ key, expected: expectedProcess[key], actual: params[key] ?? null })) })
  });
  return { printTime: timeline.at(-1), sha256: crypto.createHash('sha256').update(data).digest('hex') };
}

async function upload(bytes, post, fetcher) {
  const info = (await read(post, '/api/cxy/v2/common/getOssInfo')).info;
  const credentials = (await read(post, '/api/cxy/account/v2/getAliyunInfo')).aliyunInfo;
  const bucket = info?.internal?.bucket;
  if (!/^internal-creality-[a-z-]+$/.test(bucket || '') || !credentials?.accessKeyId || !credentials.secretAccessKey || !credentials.sessionToken) throw flowError('FLOWSLICER_UPLOAD_UNAVAILABLE', 'No se pudo preparar la subida temporal del 3MF.');
  const key = `model/${crypto.randomUUID().replaceAll('-', '')}.3mf`, date = new Date().toUTCString(), type = 'application/octet-stream';
  const md5 = crypto.createHash('md5').update(bytes).digest('base64');
  const canonical = `PUT\n${md5}\n${type}\n${date}\nx-oss-security-token:${credentials.sessionToken}\n/${bucket}/${key}`;
  const signature = crypto.createHmac('sha1', credentials.secretAccessKey).update(canonical).digest('base64');
  const response = await fetcher(`https://${bucket}.oss-accelerate.aliyuncs.com/${key}`, { method: 'PUT', redirect: 'error', body: bytes, signal: AbortSignal.timeout(45000), headers: { Date: date, 'Content-Type': type, 'Content-MD5': md5, 'x-oss-security-token': credentials.sessionToken, Authorization: `OSS ${credentials.accessKeyId}:${signature}` } });
  if (!response.ok || response.headers.get('etag')?.replaceAll('"', '').toLowerCase() !== crypto.createHash('md5').update(bytes).digest('hex')) throw flowError('FLOWSLICER_UPLOAD_FAILED', 'No se confirmó la integridad del 3MF subido.');
  return key;
}

export async function prepareFlowSlice(value, deviceName, { post = webPost, fetcher = fetch, sleep = pause, prepare = prepareFlow3mf, attempts = 90, sliceRetry = flowSliceRetry } = {}) {
  await sliceRetry.assertAvailable();
  const selection = normalizeFlowSelection(value), profile = await inspectFlowProfile(selection, deviceName, { post });
  const config = await read(post, '/api/cxy/v2/slice/profile/official/printer/defaultConfig', { printerInternalName: 'F001' });
  const original = await read(post, '/api/cxy/v3/model/3mfDownload', { id: selection.profileId, clientPlatform: 'web', clientDeviceModel: 'CC Tools', clientDeviceModelName: 'Linux', clientMemoryMB: 8192 });
  const settings = await read(post, '/api/cxy/v3/model/flowSlicerConfig');
  let prepared;
  try {
    prepared = prepare(await download(original.downloadUrl, fetcher), await download(settings.paramPackageDownloadURL, fetcher), selection, config);
  } catch (error) {
    error.execution = flowExecution;
    error.design = { id: profile.modelGroupId, title: profile.title, url: selection.url };
    error.technical = { ...(error.technical && typeof error.technical === 'object' ? error.technical : error.technical ? { detail: error.technical } : {}),
      preparationStage: 'prepare-3mf', profileId: selection.profileId, modelGroupId: profile.modelGroupId,
      designTitle: profile.title, plateIndex: selection.plateIndex, noPrintSubmitted: true };
    throw error;
  }
  const fileKey = await upload(prepared.bytes, post, fetcher);
  const plate = profile.plates.find(p => p.index === selection.plateIndex);
  const userPrintParam = { bedType: prepared.bedType, copyNum: 1, colorFilaments: [{ index: 1, type: 'PLA', name: 'Hyper PLA', color: selection.color + 'FF' }], disabledObjectIds: [], isMirror: false, feedType: 'spool', plateIndex: 1 };
  const body = { deviceName, fileKey, fileType: 0, modelGroupId: profile.modelGroupId, modelGroupName: profile.title, isSpeedUp: false, name: `cc-tools-${crypto.randomUUID()}`, printerInternalName: 'F001', printerName: 'Creality Ender-3 V3', thumbnail: plate.thumbnail, support3mf: 0, nozzleDiameters: '0.4', userPrintParam, extraSliceParam: JSON.stringify(prepared.extraSliceParam), originModel3mfId: selection.profileId, processPreset: { fileName: prepared.processName }, enableAlgorithm: false };
  let sliced;
  try {
    const response = await sliceRetry.submit(post, body);
    if (!response.ok) {
      const error = flowError(response.reason === 'LOGIN_REQUIRED' ? 'LOGIN_REQUIRED' : 'FLOWSLICER_API_UNAVAILABLE', 'No se pudo completar la consulta de FlowSlicer.');
      error.technical = JSON.stringify({ endpoint: '/api/cxy/v3/model/generalSlice', api: response.diagnostic || { reason: response.reason, code: response.code } });
      throw error;
    }
    sliced = response.result;
  } catch (error) {
    error.design = { id: profile.modelGroupId, title: profile.title, url: selection.url };
    error.execution = flowExecution;
    if (error.diagnostic) error.diagnostic.url = selection.url;
    throw error;
  }
  if (!id(sliced?.id)) throw flowError('FLOWSLICER_SLICE_UNCONFIRMED', 'No se recibió el identificador del laminado. No se envió una impresión.');
  let incompleteReads = 0;
  for (let n = 0; n < attempts; n++) {
    const detail = (await readApiWithRetry(post, '/api/cxy/v3/model/generalSliceDetail', { id: sliced.id }, {
      code: 'FLOWSLICER_API_UNAVAILABLE', message: 'No se pudo consultar el resultado del laminado.', sleep
    }))?.detail;
    if ([3, 4].includes(Number(detail?.parse3mfState))) throw flowError('FLOWSLICER_SLICE_FAILED', 'Creality Cloud no pudo laminar la bandeja. No se envió una impresión.');
    if (Number(detail?.parse3mfState) === 2) {
      const missing = !detail.printerInternalName || detail.plateIndex == null || !detail.result3mfFileId;
      const wrongIdentity = (detail.printerInternalName && detail.printerInternalName !== 'F001')
        || (detail.plateIndex != null && Number(detail.plateIndex) !== 1)
        || (detail.id != null && detail.id !== sliced.id)
        || (detail.modelGroupId != null && detail.modelGroupId !== profile.modelGroupId);
      if (missing && !wrongIdentity && incompleteReads++ < 2 && n < attempts - 1) { await sleep(2000); continue; }
      if (missing || wrongIdentity || !id(detail.result3mfFileId)) throw Object.assign(flowError('FLOWSLICER_SLICE_MISMATCH', 'El resultado no corresponde al laminado solicitado.'), {
        design: { id: profile.modelGroupId, title: profile.title, url: selection.url },
        technical: { stage: 'slice-result-identity', noPrintSubmitted: true, profileId: selection.profileId, sourcePlateIndex: selection.plateIndex,
          expected: { sliceId: sliced.id, printerInternalName: 'F001', plateIndex: 1, modelGroupId: profile.modelGroupId },
          actual: { sliceId: String(detail.id || '').slice(0, 40), printerInternalName: String(detail.printerInternalName || '').slice(0, 40),
            plateIndex: detail.plateIndex == null ? null : Number(detail.plateIndex), modelGroupId: String(detail.modelGroupId || '').slice(0, 40),
            result3mfFileId: String(detail.result3mfFileId || '').slice(0, 40), parse3mfState: Number(detail.parse3mfState) }, incompleteReads }
      });
      const meta = await read(post, '/api/cxy/v2/gcodev2/detail', { id: detail.result3mfFileId });
      const verification = verifyFlowGcode(await download(meta.downloadLink, fetcher), selection, prepared.extraSliceParam);
      return { selection: { ...selection, title: profile.title, printTime: verification.printTime }, profile, body, verification, gcodeId: detail.result3mfFileId };
    }
    await sleep(2000);
  }
  throw flowError('FLOWSLICER_SLICE_TIMEOUT', 'El laminado sigue pendiente. No se envió ninguna impresión.');
}

function uncertain() { return flowError('FINISH_PRINT_SUBMISSION_UNCERTAIN', 'El envío de FlowSlicer está pendiente de confirmación. No se repetirá ni se usará el navegador. Actualiza Mis impresoras o vuelve a consultar esta impresión.'); }

function pendingFlowResult(intent, diagnostic) {
  return { ...recoveredPrintResult(intent), file: flowFile(intent.flowSlicer, intent.payload.gcodeId),
    flowSlicer: intent.flowSlicer, execution: flowExecution, submissionPending: true,
    tracking: intent.tracking,
    diagnostics: [{ code: 'FLOWSLICER_CONFIRMATION_PENDING', category: 'technical', systemic: false,
      message: 'Envío FlowSlicer aceptado; confirmación pendiente. Se recuperará el seguimiento automáticamente sin repetir la impresión.',
      technical: { taskId: intent.accepted.taskId, deviceName: intent.payload.deviceName, profileId: intent.flowSlicer.profileId,
        stage: 'submission-confirmation', ...(diagnostic ? { api: diagnostic } : {}) } }] };
}

async function recoverFlow(intent, { post, directory, sleep, attempts }) {
  if (!intent.accepted?.taskId) throw uncertain();
  let networkFailures = 0;
  for (let n = 0; n < attempts; n++) {
    const response = await post('/api/rest/print/cluster/ctl/queryPrintTask', { deviceName: intent.payload.deviceName });
    if (!response.ok && response.reason === 'NETWORK_ERROR') {
      if (++networkFailures >= 2 || n === attempts - 1) return pendingFlowResult(intent, response.diagnostic);
      await sleep(2000);
      continue;
    }
    if (!response.ok) {
      const error = flowError(response.reason === 'LOGIN_REQUIRED' ? 'LOGIN_REQUIRED' : 'FLOWSLICER_API_UNAVAILABLE', 'No se pudo completar la consulta de FlowSlicer.');
      error.technical = { stage: 'submission-confirmation', taskId: intent.accepted.taskId, api: response.diagnostic };
      throw error;
    }
    const task = response.result || {};
    if (task.taskInfo?.taskId !== intent.accepted.taskId) throw uncertain();
    const printId = task.printInfo?.id;
    if (id(printId) && printId !== intent.flowSlicer.beforePrintId && id(task.taskInfo.gcodeId)) {
      let raw;
      try { raw = await read(post, '/api/cxy/v3/print/record/detail', { id: printId }); }
      catch (error) { if (error.code === 'FLOWSLICER_API_UNAVAILABLE') return pendingFlowResult(intent, error.technical); throw error; }
      const start = Number(raw.printStartTime) * 1000;
      if (raw.id !== printId || raw.deviceName !== intent.payload.deviceName || raw.id3mf !== intent.flowSlicer.profileId || raw.modelGroupId !== intent.flowSlicer.modelGroupId || raw.gcodeId !== task.taskInfo.gcodeId || !Number.isFinite(start) || start < Date.parse(intent.startedAt) - 120000 || start > Date.now() + 120000) throw uncertain();
      intent.payload.gcodeId = raw.gcodeId;
      intent.accepted.printId = printId;
      await writePrintIntent(intent, directory);
      return { ...recoveredPrintResult(intent), file: flowFile(intent.flowSlicer, raw.gcodeId), flowSlicer: intent.flowSlicer, execution: flowExecution, tracking: intent.tracking };
    }
    await sleep(2000);
  }
  return pendingFlowResult(intent);
}

// Recovery only: never slice, upload, create a print or publish a rating here.
export async function recoverAcceptedFlowPrint(deviceName, { post = webPost, directory = printIntentsDirectory(), sleep = pause, attempts = 2 } = {}) {
  return withPrintIntentLock(deviceName, directory, async () => {
    const intent = await readPrintIntent(deviceName, directory);
    if (!intent?.flowSlicer || !intent.accepted?.taskId) return null;
    if (intent.accepted.printId) return { ...recoveredPrintResult(intent), execution: flowExecution, tracking: intent.tracking };
    return recoverFlow(intent, { post, directory, sleep, attempts });
  });
}

export async function startFlowPrint(value, deviceName, options = {}) {
  const dependencies = { post: webPost, fetcher: fetch, sleep: pause, progress: apiProgress, directory: printIntentsDirectory(), attempts: 90, ...options };
  const controller = new AbortController(); activePreparations.add(controller);
  // Finish before the scheduler's 480 s watchdog; never submit after it expires.
  const deadline = Date.now() + 330000, transport = dependencies.post;
  dependencies.post = (endpoint, body) => {
    options.assertActive?.();
    controller.signal.throwIfAborted();
    if (Date.now() > deadline) throw flowError('FLOWSLICER_DEADLINE', 'La preparación de FlowSlicer agotó su tiempo. No se repetirá un envío pendiente.');
    return transport(endpoint, body, { signal: controller.signal });
  };
  const fetcher = dependencies.fetcher, sleep = dependencies.sleep;
  dependencies.fetcher = (url, opts = {}) => fetcher(url, { ...opts, signal: opts.signal ? AbortSignal.any([opts.signal, controller.signal]) : controller.signal });
  dependencies.sleep = async ms => { controller.signal.throwIfAborted(); await sleep(ms, undefined, { signal: controller.signal }); controller.signal.throwIfAborted(); };
  const { directory, post, progress } = dependencies;
  try { return await withPrintIntentLock(deviceName, directory, async () => {
    const previous = await readPrintIntent(deviceName, directory);
    if (previous) {
      if (!previous.accepted?.printId) {
        if (previous.flowSlicer) return recoverFlow(previous, dependencies);
        throw uncertain();
      }
      const record = parsePrintRecord({ code: 0, result: await read(post, '/api/cxy/v3/print/record/detail', { id: previous.accepted.printId }) });
      if (record.printId !== previous.accepted.printId || record.diagnostics.deviceName !== deviceName || record.gcodeId !== previous.payload.gcodeId) throw uncertain();
      if (!record.completed && !record.failed) return { ...recoveredPrintResult(previous), ...(previous.flowSlicer ? { file: flowFile(previous.flowSlicer, previous.payload.gcodeId), flowSlicer: previous.flowSlicer, execution: flowExecution } : {}) };
      await removePrintIntent(deviceName, directory);
    }
    const prepared = await prepareFlowSlice(value, deviceName, dependencies);
    if (prepared.selection.minimumPrintTime && prepared.verification.printTime < prepared.selection.minimumPrintTime) throw flowError('FAVORITE_PRINT_TOO_SHORT', 'El laminado adaptado dura menos de 20 minutos. Se buscará otro diseño sin enviar esta impresión.');
    if (prepared.selection.make && !(prepared.verification.printTime > 900 && prepared.verification.printTime < 5400)) throw Object.assign(flowError('MAKE_DURATION_OUT_OF_RANGE', 'El laminado de Make debe durar más de 15 y menos de 90 minutos. No se envió ninguna impresión.'), {
      technical: { profileId: prepared.selection.profileId, plateIndex: prepared.selection.plateIndex, printTime: prepared.verification.printTime, noPrintSubmitted: true }
    });
    const before = await read(post, '/api/rest/print/cluster/ctl/queryPrintTask', { deviceName });
    if ([1, 5].includes(Number(before.printInfo?.printState))) throw flowError('FINISH_PRINT_ALREADY_ACTIVE', 'Ya hay una impresión activa. No se envió otro trabajo.');
    const rewardBefore = await progress('Finish a Print');
    if (!rewardBefore) throw flowError('FLOWSLICER_REWARD_UNAVAILABLE', 'No se pudo consultar la recompensa antes del envío. No se imprimió.');
    await options.beforeSubmit?.(prepared);
    const b = prepared.body;
    const intent = { payload: { deviceName, gcodeId: prepared.gcodeId, taskName: flowFile(prepared.selection).name }, startedAt: new Date().toISOString(), rewardBefore, tracking: options.tracking || {}, flowSlicer: { ...prepared.selection, modelGroupId: prepared.profile.modelGroupId, originPrinterInternalName: prepared.profile.originPrinterInternalName, beforePrintId: before.printInfo?.id || '', verification: prepared.verification } };
    controller.signal.throwIfAborted();
    if (Date.now() > deadline) throw flowError('FLOWSLICER_DEADLINE', 'La preparación agotó su tiempo. No se envió ninguna impresión.');
    options.assertActive?.();
    await writePrintIntent(intent, directory, { create: true });
    if (controller.signal.aborted || Date.now() > deadline) {
      await removePrintIntent(deviceName, directory);
      controller.signal.throwIfAborted();
      throw flowError('FLOWSLICER_DEADLINE', 'La preparación agotó su tiempo. No se envió ninguna impresión.');
    }
    const submitted = await post('/api/rest/print/cluster/ctl/createConvenientPrint', { deviceName, taskName: b.modelGroupName, plateGcodeName: 'plate_1.gcode', plateIndex: 1, basePlate: b.userPrintParam.bedType, copyNum: 1, isSpeedUp: false, support3mf: 0, enableSelfTest: true, nozzleDiameters: '0.4', colorFilaments: b.userPrintParam.colorFilaments, filamentsList: [], extraSliceParam: b.extraSliceParam, userPrintParam: b.userPrintParam, enableCfs: false, fileKey: b.fileKey, fileType: 0, modelId: b.modelGroupId, modelGroupName: b.modelGroupName, secondName: `${prepared.selection.layerHeight}mm layer`, name3mf: b.name, thumbnail: b.thumbnail, originModel3mfId: b.originModel3mfId, processPreset: b.processPreset, enableAlgorithm: false });
    if (!submitted.ok) {
      if (submitted.reason === 'API_ERROR' && Number(submitted.code) !== 0 && submitted.code !== undefined) { await removePrintIntent(deviceName, directory); throw flowError('FLOWSLICER_PRINT_REJECTED', 'Creality Cloud rechazó el envío de FlowSlicer.'); }
      throw uncertain();
    }
    // A task ID always takes precedence over an error: a job may already exist.
    const taskId = submitted.result?.taskInfo?.taskId;
    if (!id(taskId)) throw uncertain();
    intent.accepted = { taskId };
    await writePrintIntent(intent, directory);
    const result = await recoverFlow(intent, dependencies);
    return { ...result, recoveredSubmission: false };
  }); } finally { activePreparations.delete(controller); }
}

export async function rateFinishedFlowPrint(pending, { post = webPost, directory = printIntentsDirectory() } = {}) {
  if (!pending.flowSlicer?.rating || !pending.printId || !pending.deviceName) return { status: 'disabled' };
  return withPrintIntentLock(pending.deviceName, directory, async () => {
    const intent = await readPrintIntent(pending.deviceName, directory);
    if (!intent?.flowSlicer || intent.accepted?.printId !== pending.printId) return { status: 'unavailable' };
    if (intent.flowRating) return intent.flowRating;
    const raw = await read(post, '/api/cxy/v3/print/record/detail', { id: pending.printId });
    if (raw.id !== pending.printId || raw.deviceName !== pending.deviceName || raw.gcodeId !== pending.file?.id || raw.id3mf !== intent.flowSlicer.profileId || raw.modelGroupId !== intent.flowSlicer.modelGroupId) return { status: 'identity-unconfirmed' };
    if (Number(raw.printState) !== 2 || Number(raw.printErr) !== 0 || !Number(raw.printEndTime) || Number(raw.printEndTime) < Number(raw.printStartTime)) return { status: 'waiting' };
    if (raw.commentId && !/^0+$/.test(raw.commentId) && !raw.commentIsDel) return { status: 'already-rated' };
    const score = Number(intent.flowSlicer.rating);
    if (!Number.isInteger(score) || score < 1 || score > 5 || !intent.flowSlicer.originPrinterInternalName) return { status: 'invalid' };
    intent.flowRating = { status: 'unconfirmed', attemptedAt: new Date().toISOString(), score };
    await writePrintIntent(intent, directory);
    // Persist BEFORE publishing: an unknown response must never cause a duplicate.
    const response = await post('/api/cxy/comment/postComment', { item: { avgScore: score, content: '', pictures: [], targetId: raw.modelGroupId, type: 1, contentItems: [], printerInfo: { id: 0, name: '', internalName: intent.flowSlicer.originPrinterInternalName, wikiUrl: '', workbenchEntries: [] }, topScore: 0 }, printId: raw.id });
    const rating = response.result;
    intent.flowRating.status = response.ok && rating?.printId === raw.id && rating.id3mf === raw.id3mf && Number(rating.avgScore) === score ? 'published' : 'unconfirmed';
    await writePrintIntent(intent, directory);
    return intent.flowRating;
  });
}
