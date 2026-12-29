import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { apiPost } from './apiSession.js';
import { readPrintLifecycle, devicePrintObservation, printTimeMs } from './printLifecycle.js';

const locks = new Set();
export const apiPrintExecution = { channel: 'api', label: 'API', fallbackUsed: false };
export const printIntentsDirectory = () => path.join(process.env.CCTOOLS_DATA_DIR || path.resolve('data'), 'api-print-intents');
const filename = (deviceName, directory) => path.join(directory, `${crypto.createHash('sha256').update(deviceName).digest('hex')}.json`);
export const printIntentRevision = (intent) => crypto.createHash('sha256').update(JSON.stringify(intent)).digest('hex');

export function printIntentError(reason, message, context = {}) {
  const diagnostic = { phase: 'submission-recovery', reason, ...context };
  return Object.assign(new Error(message), {
    code: 'FINISH_PRINT_SUBMISSION_UNCERTAIN', execution: apiPrintExecution,
    technical: JSON.stringify(diagnostic), diagnostics: { submissionRecovery: diagnostic }
  });
}

export async function withPrintIntentLock(deviceName, directory, callback) {
  const key = filename(deviceName, directory);
  if (locks.has(key)) throw printIntentError('submission-in-progress', 'Hay una operación de impresión en curso para esta impresora. Espera a que termine.');
  locks.add(key);
  try { return await callback(); } finally { locks.delete(key); }
}

export async function readPrintIntent(deviceName, directory = printIntentsDirectory()) {
  if (!deviceName) return null;
  try {
    const intent = JSON.parse(await fs.readFile(filename(deviceName, directory), 'utf8'));
    if (intent?.payload?.deviceName !== deviceName || !intent.payload.gcodeId || !Number.isFinite(Date.parse(intent.startedAt))) throw new Error('invalid intent');
    return intent;
  } catch (cause) {
    if (cause.code === 'ENOENT') return null;
    throw printIntentError('invalid-intent', 'No se pudo leer el intento anterior. No se enviará otra impresión.');
  }
}

// Discover persisted FlowSlicer submissions after a restart, without sending
// anything or relying on whichever printer/profile is currently selected.
export async function listFlowPrintIntents(directory = printIntentsDirectory()) {
  let names;
  try { names = await fs.readdir(directory); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  const intents = [];
  for (const name of names.filter(name => /^[a-f0-9]{64}\.json$/.test(name)).sort()) {
    const stored = JSON.parse(await fs.readFile(path.join(directory, name), 'utf8'));
    if (!stored?.flowSlicer || !stored.accepted?.taskId || !stored.payload?.deviceName) continue;
    const intent = await readPrintIntent(stored.payload.deviceName, directory);
    if (intent && path.basename(filename(intent.payload.deviceName, directory)) === name) intents.push(intent);
  }
  return intents.sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
}

export async function writePrintIntent(intent, directory = printIntentsDirectory(), { create = false } = {}) {
  await fs.mkdir(directory, { recursive: true });
  const target = filename(intent.payload.deviceName, directory);
  if (create) return fs.writeFile(target, JSON.stringify(intent), { flag: 'wx', mode: 0o600 });
  const temporary = `${target}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, JSON.stringify(intent), { mode: 0o600 });
    await fs.rename(temporary, target);
  } finally { await fs.rm(temporary, { force: true }); }
}

export async function removePrintIntent(deviceName, directory = printIntentsDirectory()) {
  await fs.rm(filename(deviceName, directory), { force: true });
}

export async function settleConfirmedPrintIntent(pending, record, { directory = printIntentsDirectory() } = {}) {
  if (!pending?.deviceName || !pending.printId || record?.printId !== pending.printId || (!record.completed && !record.failed)) return false;
  return withPrintIntentLock(pending.deviceName, directory, async () => {
    const intent = await readPrintIntent(pending.deviceName, directory);
    if (intent?.accepted?.printId !== pending.printId) return false;
    await removePrintIntent(pending.deviceName, directory);
    return true;
  });
}

export async function releaseConfirmedPrintTracking(pending, { directory = printIntentsDirectory(), post = apiPost, parseRecord, allowLostTracking = false, now = Date.now() } = {}) {
  if (!pending?.deviceName || !pending.printId) throw printIntentError('printer-identity-required', 'Actualiza Mis impresoras antes de eliminar el seguimiento.');
  return withPrintIntentLock(pending.deviceName, directory, async () => {
    const intent = await readPrintIntent(pending.deviceName, directory);
    if (intent && intent.accepted?.printId !== pending.printId) throw printIntentError('intent-changed', 'El envío ha cambiado. Actualiza Mis impresoras.');
    const response = await post('/api/cxy/v3/print/record/detail', { id: pending.printId });
    if (!response.ok) throw printIntentError('record-unavailable', 'No se pudo comprobar la finalización. No se eliminó el seguimiento.');
    const record = await readPrintLifecycle(parseRecord({ code: 0, result: response.result }), {
      printId: pending.printId, gcodeId: pending.file?.id, deviceName: pending.deviceName, startedAt: pending.startedAt
    }, { post });
    if (record?.printId !== pending.printId
      || (record.diagnostics?.deviceName && record.diagnostics.deviceName !== pending.deviceName)
      || (record.gcodeId && pending.file?.id && record.gcodeId !== pending.file.id)) {
      throw printIntentError('record-identity-mismatch', 'El registro no corresponde a esta impresión. No se eliminó el seguimiento.');
    }
    let trackingResolution = null;
    if (!record.completed && !record.failed && allowLostTracking === true) {
      const submittedAt = Date.parse(pending.startedAt || '');
      const start = Math.max(Number.isFinite(submittedAt) ? submittedAt : 0, printTimeMs(record.printStartTime) || 0);
      if (!start || !Number.isFinite(submittedAt) || now - start < 120000) {
        throw printIntentError('submission-too-recent', 'El envío aún puede estar en curso. Espera dos minutos antes de eliminar el seguimiento.');
      }
      const device = await post('/api/rest/print/cluster/devices/getDeviceDetail', { dn: pending.deviceName });
      const detail = device.result;
      const observation = devicePrintObservation(detail);
      const stateAt = printTimeMs(observation.stateUpdatedAt);
      const identityAt = printTimeMs(observation.printIdentityUpdatedAt);
      const idleConfirmed = device.ok && Array.isArray(detail?.iotAttr)
        && observation.deviceName === pending.deviceName && observation.connected === true
        && observation.state === 0 && finite(detail.idleState) === 0
        && !observation.printId.trim() && !detail.givenPrintId && !detail.latestPrintId
        && stateAt >= start && identityAt >= start && stateAt <= now + 60000 && identityAt <= now + 60000;
      if (!idleConfirmed) {
        throw printIntentError('idle-without-job-not-confirmed', 'No se ha confirmado que la impresora esté conectada, inactiva y sin trabajo identificado. No se eliminó el seguimiento.', {
          printId: pending.printId, deviceName: pending.deviceName, deviceQueryOk: Boolean(device.ok), observation
        });
      }
      trackingResolution = { reason: 'manual-idle-without-job', outcome: 'unknown', verifiedAt: new Date(now).toISOString(),
        deviceName: observation.deviceName, connected: true, state: observation.state, printId: observation.printId,
        stateUpdatedAt: new Date(stateAt).toISOString(), printIdentityUpdatedAt: new Date(identityAt).toISOString(),
        previousPrintId: pending.printId, reportedRecordState: record.printState };
    }
    if (!record.completed && !record.failed && !trackingResolution) {
      throw printIntentError('print-still-active-or-unconfirmed', 'No se ha confirmado que esta impresión haya terminado. No se eliminó el seguimiento ni se enviará otra impresión.', {
        printId: pending.printId, printState: record.printState, deviceName: pending.deviceName
      });
    }
    if (intent) await removePrintIntent(pending.deviceName, directory);
    return { printRecord: record, execution: apiPrintExecution, releasedIntent: Boolean(intent),
      outcomeUnknown: Boolean(trackingResolution), trackingResolution };
  });
}

export async function printIntentStatus(deviceName, directory = printIntentsDirectory()) {
  const intent = await readPrintIntent(deviceName, directory);
  if (!intent || intent.accepted?.printId) return null;
  return { revision: printIntentRevision(intent), startedAt: intent.startedAt, fileName: intent.payload.taskName || '', uncertain: true,
    accepted: Boolean(intent.flowSlicer && intent.accepted?.taskId) };
}

function finite(value) {
  return value !== undefined && value !== null && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null;
}

// Only inspect IDs reported by this device. A matching filename alone never proves identity.
export async function inspectPrintIntent(intent, { post = apiPost, parseRecord }) {
  const deviceName = intent.payload.deviceName;
  let flowPrintId = '';
  // FlowSlicer creates a new G-code when sending the verified 3MF. Recover the
  // actual ID only through the exact accepted task and its exact print record.
  if (intent.flowSlicer && intent.accepted?.taskId && !intent.accepted.printId) {
    const query = await post('/api/rest/print/cluster/ctl/queryPrintTask', { deviceName }, { web: true });
    const task = query.result;
    if (query.ok && task?.taskInfo?.taskId === intent.accepted.taskId && task.printInfo?.id && task.printInfo.id !== intent.flowSlicer.beforePrintId) {
      const response = await post('/api/cxy/v3/print/record/detail', { id: task.printInfo.id }, { web: true });
      const raw = response.result, offset = Number(raw?.printStartTime) * 1000 - Date.parse(intent.startedAt);
      if (response.ok && raw?.id === task.printInfo.id && raw.deviceName === deviceName && raw.id3mf === intent.flowSlicer.profileId && raw.modelGroupId === intent.flowSlicer.modelGroupId && /^[a-f0-9]{24}$/i.test(raw.gcodeId || '') && raw.gcodeId === task.taskInfo.gcodeId && offset >= -120000 && offset <= 300000) {
        flowPrintId = raw.id;
        intent.payload.gcodeId = raw.gcodeId;
      }
    }
  }
  const response = await post('/api/rest/print/cluster/devices/getDeviceDetail', { dn: deviceName });
  const detail = response.result;
  if (!response.ok || !Array.isArray(detail?.iotAttr) || (detail.deviceName && detail.deviceName !== deviceName)) {
    throw printIntentError('device-unavailable', 'No se pudo comprobar la impresora por API. El intento sigue protegido.', { deviceName });
  }
  const attributes = Object.fromEntries(detail.iotAttr.filter((item) => item?.key).map((item) => [item.key, item.value]));
  const connection = finite(attributes.connect ?? detail.connect ?? detail.connectionState);
  const offline = finite(detail.deviceState) === -1 || attributes.active === false || connection === 0;
  const online = !offline && (attributes.active === true || connection === 1);
  const state = finite(attributes.state);
  const idle = online && state !== null && ![1, 5].includes(state) && (state === 0 || finite(detail.idleState) === 0);
  const ids = [...new Set([flowPrintId, attributes.printId, detail.givenPrintId, detail.latestPrintId].filter(Boolean).map(String))];
  const matches = [];
  const candidates = [];
  let recordsVerified = true;
  let hasActiveRecord = false;
  for (const id of ids) {
    const result = await post('/api/cxy/v3/print/record/detail', { id });
    if (!result.ok) {
      recordsVerified = false;
      candidates.push({ requestedPrintId: id, verified: false, rejectionReasons: ['record-request-failed'], responseCode: finite(result.code) });
      continue;
    }
    let record;
    try { record = parseRecord({ code: 0, result: result.result }); }
    catch {
      recordsVerified = false;
      candidates.push({ requestedPrintId: id, verified: false, rejectionReasons: ['record-parse-failed'] });
      continue;
    }
    if (record.active) hasActiveRecord = true;
    const rawTime = Number(record.printStartTime);
    const startedAt = rawTime < 1e12 ? rawTime * 1000 : rawTime;
    const offset = startedAt - Date.parse(intent.startedAt);
    const recordDevice = record.diagnostics?.deviceName;
    const rejectionReasons = [];
    if (record.printId !== id) rejectionReasons.push('print-id-mismatch');
    if (record.gcodeId !== String(intent.payload.gcodeId)) rejectionReasons.push(record.gcodeId ? 'gcode-id-mismatch' : 'gcode-id-missing');
    if (recordDevice && recordDevice !== deviceName) rejectionReasons.push('device-name-mismatch');
    if (!(rawTime > 0) || !Number.isFinite(rawTime)) rejectionReasons.push('start-time-missing-or-invalid');
    else if (!(offset >= -120000 && offset <= 300000)) rejectionReasons.push('start-time-outside-window');
    candidates.push({
      requestedPrintId: id, verified: true, printId: record.printId, gcodeId: record.gcodeId || '',
      deviceName: recordDevice || '', printState: finite(record.printState),
      active: Boolean(record.active), completed: Boolean(record.completed), failed: Boolean(record.failed),
      printStartTime: finite(record.printStartTime), printEndTime: finite(record.printEndTime),
      startOffsetMs: Number.isFinite(offset) ? offset : null,
      matchesIntent: rejectionReasons.length === 0, rejectionReasons
    });
    if (rejectionReasons.length === 0) matches.push(record);
  }
  const recoveryDiagnostics = {
    intent: { deviceName, gcodeId: String(intent.payload.gcodeId), startedAt: intent.startedAt },
    acceptedStartOffsetMs: { minimum: -120000, maximum: 300000 },
    printer: {
      deviceState: finite(detail.deviceState), idleState: finite(detail.idleState), connection,
      active: typeof attributes.active === 'boolean' ? attributes.active : null,
      telemetryState: state, telemetryIdle: idle, hasActiveRecord,
      stateUpdatedAt: finite(detail.iotAttr.find((item) => item?.key === 'state')?.lastUpdateTs)
    },
    candidates
  };
  if (matches.length > 1) throw printIntentError('ambiguous-records', 'Hay varios registros compatibles con el envío. El intento sigue protegido.', { deviceName, printIds: matches.map((record) => record.printId), ...recoveryDiagnostics });
  return { record: matches[0] || null, idle: idle && !hasActiveRecord, online, recordsVerified, state, candidatePrintIds: ids, ...recoveryDiagnostics };
}

export function recoveredPrintResult(intent) {
  return { ...intent.accepted, file: { id: intent.payload.gcodeId, name: intent.payload.taskName, ...(intent.flowSlicer ? { printTime: intent.flowSlicer.printTime, flowSlicer: intent.flowSlicer } : {}) },
    ...(intent.flowSlicer ? { flowSlicer: intent.flowSlicer } : {}),
    execution: apiPrintExecution, rewardVerification: { status: 'pending', before: intent.rewardBefore },
    recoveredSubmission: true, submissionStartedAt: intent.startedAt };
}

export async function recoverUncertainPrint(intent, { directory = printIntentsDirectory(), ...options }) {
  const inspection = await inspectPrintIntent(intent, options);
  if (!inspection.record) return { inspection, result: null };
  const recovered = { ...intent, accepted: { printId: inspection.record.printId, taskId: '', taskName: intent.payload.taskName }, recoveredAt: new Date().toISOString() };
  await writePrintIntent(recovered, directory);
  return { inspection, result: recoveredPrintResult(recovered) };
}

// Explicit local release only: no print, stop or delete command is sent to Creality Cloud.
export async function resolvePrintIntent(deviceName, revision, { directory = printIntentsDirectory(), post = apiPost, parseRecord, now = Date.now() } = {}) {
  return withPrintIntentLock(deviceName, directory, async () => {
    const intent = await readPrintIntent(deviceName, directory);
    if (!intent || intent.accepted?.printId || !revision || printIntentRevision(intent) !== revision) {
      throw printIntentError('intent-changed', 'El intento ha cambiado. Actualiza el estado de las impresoras.');
    }
    if (now - Date.parse(intent.startedAt) < 120000) throw printIntentError('submission-too-recent', 'El envío aún puede estar en curso. Espera dos minutos antes de resolverlo.');
    const { inspection, result } = await recoverUncertainPrint(intent, { directory, post, parseRecord });
    if (result) return { recovered: true, result };
    if (intent.flowSlicer) throw printIntentError('flowslicer-task-unconfirmed', 'FlowSlicer puede seguir laminando en la nube. Vuelve a consultar el mismo perfil para recuperar su tarea; no se liberará un envío sin confirmar.', inspection);
    if (!inspection.idle || !inspection.recordsVerified) throw printIntentError('idle-not-confirmed', 'No se ha confirmado que la impresora esté conectada e inactiva. No se liberará el intento.', inspection);
    await removePrintIntent(deviceName, directory);
    return { released: true, file: { id: intent.payload.gcodeId, name: intent.payload.taskName }, inspection };
  });
}
