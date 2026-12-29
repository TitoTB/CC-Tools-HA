import { verifyVirtualPrint } from './finishPrintExecution.js';
import { rateFinishedFlowPrint } from './flowSlicerApi.js';
import { printCompletionDiagnostic } from './printLifecycle.js';
import { settleConfirmedPrintIntent } from './apiPrintIntents.js';
import { buildPrintShuffleBag } from './finishPrintSelection.js';
import { mergePointsState } from './pointsCounter.js';
import { refreshPointsFromApi, deferredPointsSync } from './pointsSync.js';
import { appendRun, readConfig, readRuns, writeConfig, recordDesignMakeRating } from './storage.js';
import { sendTelegram } from './telegram.js';
import { finishPrintProfileForPending, normalizeFinishPrintProfiles } from './finishPrintProfiles.js';
import { pauseForExpiredSession } from './sessionHealth.js';
import { attemptAutomaticSessionRecovery, sessionClosedNotification } from './sessionRecovery.js';
import { ensureTaskApiSession } from './taskSession.js';
import { recoverFlowPrintTracking } from './flowPrintRecovery.js';

const CHECK_INTERVAL_MS = 5 * 60 * 1000;
const RETRY_INTERVAL_MS = 5 * 60 * 1000;
// Poll local deadlines frequently: a check taking a few seconds must not
// postpone the next five-minute deadline by another whole five-minute tick.
const MONITOR_POLL_MS = 30 * 1000;
export const MAX_REWARD_VERIFICATION_ATTEMPTS = 3;

let timer = null;
let checking = false;
let nextIdleMaintenanceAt = 0;

export function startFinishPrintMonitor() {
  if (timer) clearInterval(timer);
  nextIdleMaintenanceAt = 0;
  const tick = () => checkPendingFinishPrint().catch((error) => console.error('[finish-print-monitor]', error.message));
  timer = setInterval(tick, MONITOR_POLL_MS);
  timer.unref?.();
  return tick();
}

export function stopFinishPrintMonitor() {
  if (timer) clearInterval(timer);
  timer = null;
  deferredPointsSync.cancel();
}

export async function recoverStalePendingFinishPrint(now = new Date()) {
  const config = await readConfig();
  const pending = config.tasks.finishPrint.pendingVerification;
  if (!isCompletedPendingFromPreviousDay(pending, now)) return { status: 'unchanged' };
  if (pending.flowSlicer?.rating
    && !['published', 'already-rated', 'unconfirmed', 'invalid', 'disabled'].includes(pending.flowRating?.status)) {
    return { status: 'unchanged' }; // The monitor must still finish the rating after a restart.
  }

  try {
    return await finalizeCompletedWithoutVerifiedReward(config, pending, {
      printRecord: pending.printRecord,
      rewardVerification: {
        status: 'unverified',
        before: pending.rewardBefore
      }
    });
  } finally {
    await refreshPointsFromApi({ reason: 'finishPrint:recovery' });
  }
}

export async function checkPendingFinishPrint() {
  if (checking) return { status: 'busy' };
  checking = true;
  try { return await checkPendingFinishPrintUnlocked(); }
  finally { checking = false; }
}

async function checkPendingFinishPrintUnlocked() {
  let config = await readConfig();
  if (config.automationHealth?.state === 'paused') {
    return {
      status: 'paused',
      reasonCode: config.automationHealth.reasonCode || ''
    };
  }
  if (!config.tasks.finishPrint.pendingVerification?.printId) {
    const recovery = await recoverFlowPrintTracking(config);
    if (!['idle', 'tracked', 'recovered'].includes(recovery.status)) return recovery;
    config = await readConfig();
  }
  const pending = config.tasks.finishPrint.pendingVerification;
  if (!pending?.printId) {
    if (Date.now() < nextIdleMaintenanceAt) return { status: 'idle', learned: 0 };
    const runs = await readRuns();
    let learned = 0;
    const profiles = normalizeFinishPrintProfiles(config.tasks.finishPrint);
    for (const profile of profiles) learned += learnPrintDurationsFromRuns(profile, runs);
    config.tasks.finishPrint.printerProfiles = profiles;
    if (learned) await writeConfig(config);
    nextIdleMaintenanceAt = Date.now() + CHECK_INTERVAL_MS;
    await refreshPointsFromApi({ reason: 'finishPrint:idle' });
    return { status: 'idle', learned };
  }
  if (pending.nextCheckAt && new Date(pending.nextCheckAt).getTime() > Date.now()) {
    return { status: 'waiting' };
  }

  let refreshPoints = false;
  try {
    await ensureTaskApiSession(config);
    const flowRating = pending.flowSlicer ? await rateFinishedFlowPrint(pending).catch(() => ({ status: 'unavailable' })) : null;
    const result = await verifyVirtualPrint({
      printId: pending.printId,
      gcodeId: pending.file?.id,
      deviceName: pending.deviceName || finishPrintProfileForPending(config.tasks.finishPrint, pending)?.printerDeviceName,
      startedAt: pending.startedAt,
      rewardBefore: pending.rewardBefore,
      timezone: pending.timezone
    });
    refreshPoints = Boolean(result.printRecord?.completed || result.printRecord?.failed);
    const freshConfig = await readConfig();
    const current = freshConfig.tasks.finishPrint.pendingVerification;
    if (current?.printId !== pending.printId) return { status: 'replaced' };
    if (flowRating) {
      await recordDesignMakeRating({ ...current, flowRating });
      if (['published', 'already-rated'].includes(flowRating.status)
        && !['published', 'already-rated'].includes(current.flowRating?.status)) {
        deferredPointsSync.schedule('make:rating');
      }
      current.flowRating = flowRating;
    }

    if (result.status === 'printing') {
      current.lastCheckedAt = new Date().toISOString();
      current.nextCheckAt = new Date(Date.now() + CHECK_INTERVAL_MS).toISOString();
      current.printRecord = result.printRecord;
      await writeConfig(freshConfig);
      return result;
    }

    if (result.status === 'failed') {
      return await finalizeFailedPrint(freshConfig, current, result);
    }

    // A temporary rating read failure must not finalize the print and remove
    // the only durable record needed to publish its Make rating later.
    if (result.printRecord?.completed && current.flowSlicer?.rating
      && ['unavailable', 'waiting', 'identity-unconfirmed'].includes(current.flowRating?.status)) {
      current.lastCheckedAt = new Date().toISOString();
      current.nextCheckAt = new Date(Date.now() + RETRY_INTERVAL_MS).toISOString();
      current.printRecord = result.printRecord;
      current.verificationError = 'FLOWSLICER_RATING_PENDING';
      await writeConfig(freshConfig);
      return { ...result, status: 'rating_pending' };
    }

    if (result.status === 'unverified') {
      const attempts = Math.max(0, Number(current.verificationAttempts) || 0) + 1;
      if (shouldStopRewardVerification(result.printRecord, attempts)) {
        current.verificationAttempts = attempts;
        return await finalizeCompletedWithoutVerifiedReward(freshConfig, current, result);
      }
      scheduleVerificationRetry(current, result.printRecord, attempts);
      await writeConfig(freshConfig);
      return result;
    }

    const credited = ['credited', 'already_completed'].includes(result.status);
    if (!credited && result.status !== 'not_credited') {
      current.lastCheckedAt = new Date().toISOString();
      current.nextCheckAt = new Date(Date.now() + RETRY_INTERVAL_MS).toISOString();
      current.verificationAttempts = Math.max(0, Number(current.verificationAttempts) || 0) + 1;
      await writeConfig(freshConfig);
      return result;
    }
    if (result.status === 'credited' && printRewardPointsPending(
      current.rewardBefore,
      result.rewardVerification?.after,
      freshConfig.tasks.finishPrint.pointsPerPrint
    )) {
      const attempts = Math.max(0, Number(current.verificationAttempts) || 0) + 1;
      if (shouldStopRewardVerification(result.printRecord, attempts)) {
        current.verificationAttempts = attempts;
        return await finalizeCompletedWithoutVerifiedReward(freshConfig, current, {
          ...result,
          rewardVerification: {
            ...result.rewardVerification,
            status: 'unverified'
          }
        });
      }
      scheduleVerificationRetry(current, result.printRecord, attempts);
      await writeConfig(freshConfig);
      return { ...result, status: 'points_pending' };
    }
    const file = current.file || {};
    const printerProfile = finishPrintProfileForPending(freshConfig.tasks.finishPrint, current);
    learnPrintDuration(printerProfile, file, result.printRecord);
    if (!credited) removeUncreditedPrintFile(printerProfile, file);
    freshConfig.tasks.finishPrint.pendingVerification = null;
    freshConfig.tasks.finishPrint.lastRunAt = new Date().toISOString();
    freshConfig.tasks.finishPrint.lastStatus = credited ? 'success' : 'failed';
    freshConfig.tasks.finishPrint.lastMessage = credited
      ? `Impresión verificada: ${file.name || 'G-code'} acreditó la recompensa.`
      : `Impresión no acreditada: ${file.name || 'G-code'} se retiró de la selección automática.`;
    if (current.flowRating?.status === 'published') freshConfig.tasks.finishPrint.lastMessage += ` Valoración publicada: ${current.flowRating.score}/5.`;
    if (current.flowRating?.status === 'already-rated') freshConfig.tasks.finishPrint.lastMessage += ' El perfil ya tenía una valoración; no se publicó otra.';
    if (current.flowRating?.status === 'unconfirmed') freshConfig.tasks.finishPrint.lastMessage += ' Valoración no confirmada; no se repetirá automáticamente.';
    const points = result.rewardVerification?.after?.pointsSummary;
    if (points) freshConfig.points = mergePointsState(freshConfig.points, points);
    await writeConfig(freshConfig);
    await settleFinishedIntent(current, result.printRecord);
    await appendRun({
      taskId: 'finishPrint',
      source: current.source || 'schedule',
      status: credited ? 'success' : 'failed',
      message: freshConfig.tasks.finishPrint.lastMessage,
      finishedAt: freshConfig.tasks.finishPrint.lastRunAt,
      details: {
        file,
        printerProfileId: current.printerProfileId || '',
        printerName: current.printerName || '',
        printId: current.printId,
        printPhase: 'result',
        ...(current.flowSlicer ? { flowSlicer: current.flowSlicer, flowRating: current.flowRating } : {}),
        printRecord: result.printRecord,
        incident: printCompletionDiagnostic(result.printRecord),
        rewardVerification: result.rewardVerification,
        execution: result.execution || { channel: 'browser', label: 'Navegador (Playwright)', fallbackUsed: true },
        removedFromAutomaticSelection: !credited
      }
    });
    const notificationEnabled = credited
      ? freshConfig.telegram.notifyOnFinishPrint !== false
      : freshConfig.telegram.notifyOnFinishPrintError !== false;
    if (notificationEnabled) {
      const message = credited
        ? `🎉 CC Tools: Impresión virtual completada\n${file.name || 'G-code'}\nRecompensa verificada.`
        : `❌ CC Tools: Impresión virtual sin recompensa\n${file.name || 'G-code'}\nEl archivo se ha retirado de la selección automática.`;
      await sendTelegram(freshConfig, message).catch((error) => {
        console.error('[telegram]', error.message);
      });
    }
    return result;
  } catch (error) {
    refreshPoints = true;
    const freshConfig = await readConfig();
    const current = freshConfig.tasks.finishPrint.pendingVerification;
    if (error.code === 'LOGIN_REQUIRED') {
      const sessionEvent = pauseForExpiredSession(freshConfig, 'finishPrint', error.diagnostic || error);
      if (current?.printId === pending.printId) {
        current.lastCheckedAt = new Date().toISOString();
        current.verificationError = 'LOGIN_REQUIRED';
      }
      await writeConfig(freshConfig);
      const recovery = sessionEvent.notificationRequired
        ? await attemptAutomaticSessionRecovery(freshConfig, { force: true })
        : { recovered: false };
      if (sessionEvent.notificationRequired && !recovery.recovered && freshConfig.telegram.enabled) {
        await sendTelegram(
          freshConfig,
          sessionClosedNotification(recovery)
        ).catch((notificationError) => console.error('[telegram]', notificationError.message));
      }
      return recovery.recovered
        ? { status: 'recovered', error: '' }
        : { status: 'paused', error: 'LOGIN_REQUIRED' };
    }
    if (current?.printId === pending.printId) {
      if (error.code === 'FINISH_PRINT_RECORD_NOT_FOUND') {
        if (current.printRecord?.completed) {
          return await finalizeCompletedWithoutVerifiedReward(freshConfig, current, {
            printRecord: current.printRecord,
            rewardVerification: { status: 'unverified', before: current.rewardBefore }
          });
        }
        freshConfig.tasks.finishPrint.pendingVerification = null;
        freshConfig.tasks.finishPrint.lastRunAt = new Date().toISOString();
        freshConfig.tasks.finishPrint.lastStatus = 'failed';
        freshConfig.tasks.finishPrint.lastMessage = 'La impresión pendiente ya no existe en Creality Cloud; se liberó el bloqueo.';
        await writeConfig(freshConfig);
        await appendRun({
          taskId: 'finishPrint', source: current.source || 'schedule', status: 'failed',
          message: freshConfig.tasks.finishPrint.lastMessage, finishedAt: freshConfig.tasks.finishPrint.lastRunAt,
          details: {
            printId: current.printId, printPhase: 'result', file: current.file || {},
            printerProfileId: current.printerProfileId || '', printerName: current.printerName || '',
            rewardVerification: { status: 'unverified', before: current.rewardBefore }
          }
        });
        return { status: 'stale_cleared', error: error.code || error.message || String(error) };
      }
      current.lastCheckedAt = new Date().toISOString();
      current.nextCheckAt = new Date(Date.now() + RETRY_INTERVAL_MS).toISOString();
      current.verificationError = error.code || error.message || String(error);
      const signature = `${current.verificationError}:${current.printRecord?.printState ?? 'unknown'}:${current.printRecord?.printError ?? 'unknown'}`;
      const shouldLog = current.lastLoggedVerificationError !== signature;
      if (shouldLog) {
        current.lastLoggedVerificationError = signature;
      }
      await writeConfig(freshConfig);
      if (shouldLog) {
        await appendRun({
          taskId: 'finishPrint',
          source: current.source || 'schedule',
          status: 'error',
          message: `No se pudo comprobar la impresión pendiente: ${error.message || current.verificationError}`,
          finishedAt: current.lastCheckedAt,
          details: {
            file: current.file || {},
            printerProfileId: current.printerProfileId || '',
            printerName: current.printerName || '',
            printId: current.printId || '',
            printRecord: current.printRecord || null,
            pendingDiagnostics: buildPendingDiagnostics(current),
            failures: [{
              title: current.file?.name || current.printerName || 'Impresión pendiente',
              error: error.message || current.verificationError,
              diagnostic: {
                code: error.code || 'FINISH_PRINT_VERIFICATION_ERROR',
                category: 'technical',
                message: error.message || current.verificationError,
                technical: buildPendingDiagnostics(current)
              }
            }]
          }
        }).catch((appendError) => console.error('[finish-print-monitor]', appendError.message));
      }
    }
    return { status: 'retry', error: error.code || error.message || String(error) };
  } finally {
    if (refreshPoints) await refreshPointsFromApi({ reason: 'finishPrint:verification' });
  }
}

async function finalizeFailedPrint(config, pending, result) {
  const file = pending.file || {};
  const finishedAt = new Date().toISOString();
  const state = result.printRecord?.stateLabel || `estado ${result.printRecord?.printState ?? 'desconocido'}`;
  config.tasks.finishPrint.pendingVerification = null;
  config.tasks.finishPrint.lastRunAt = finishedAt;
  config.tasks.finishPrint.lastStatus = 'failed';
  config.tasks.finishPrint.lastMessage = result.printRecord?.completionConflict
    ? `Finalización contradictoria de ${file.name || 'G-code'}: Creality indica finalizada y printErr=${result.printRecord.printError}. Se liberó el seguimiento; consulta el diagnóstico y la recompensa.`
    : `La impresión ${file.name || 'G-code'} terminó en ${state.toLowerCase()}; se liberó el bloqueo.`;
  await writeConfig(config);
  await settleFinishedIntent(pending, result.printRecord);
  await appendRun({
    taskId: 'finishPrint',
    source: pending.source || 'schedule',
    status: 'failed',
    message: config.tasks.finishPrint.lastMessage,
    finishedAt,
    details: {
      file,
      printerProfileId: pending.printerProfileId || '',
      printerName: pending.printerName || '',
      printId: pending.printId || '',
      printPhase: 'result',
      printRecord: result.printRecord,
      execution: result.execution || { channel: 'browser', label: 'Navegador (Playwright)', fallbackUsed: true },
      rewardVerification: result.rewardVerification || { status: 'unverified' },
      incident: printCompletionDiagnostic(result.printRecord),
      pendingDiagnostics: buildPendingDiagnostics(pending)
    }
  });
  return { ...result, status: 'failed_cleared' };
}

function buildPendingDiagnostics(pending = {}) {
  return {
    printId: String(pending.printId || ''),
    printerProfileId: String(pending.printerProfileId || ''),
    printerName: String(pending.printerName || ''),
    startedAt: String(pending.startedAt || ''),
    lastCheckedAt: String(pending.lastCheckedAt || ''),
    nextCheckAt: String(pending.nextCheckAt || ''),
    verificationAttempts: Math.max(0, Number(pending.verificationAttempts) || 0),
    printState: pending.printRecord?.printState ?? null,
    printStateLabel: pending.printRecord?.stateLabel || '',
    printError: pending.printRecord?.printError ?? null,
    printJobTime: pending.printRecord?.printJobTime ?? null,
    printStartTime: pending.printRecord?.printStartTime ?? null,
    printEndTime: pending.printRecord?.printEndTime ?? null
  };
}

export function shouldStopRewardVerification(printRecord, attempts) {
  return Boolean(printRecord?.completed)
    && Math.max(0, Number(attempts) || 0) >= MAX_REWARD_VERIFICATION_ATTEMPTS;
}

function scheduleVerificationRetry(pending, printRecord, attempts) {
  pending.lastCheckedAt = new Date().toISOString();
  pending.nextCheckAt = new Date(Date.now() + RETRY_INTERVAL_MS).toISOString();
  pending.verificationAttempts = attempts;
  pending.printRecord = printRecord;
}

async function finalizeCompletedWithoutVerifiedReward(config, pending, result) {
  const file = pending.file || {};
  const finishedAt = new Date().toISOString();
  const rewardVerification = {
    ...result.rewardVerification,
    status: 'unverified'
  };

  const printerProfile = finishPrintProfileForPending(config.tasks.finishPrint, pending);
  learnPrintDuration(printerProfile, file, result.printRecord);
  config.tasks.finishPrint.pendingVerification = null;
  config.tasks.finishPrint.lastRunAt = finishedAt;
  config.tasks.finishPrint.lastStatus = 'success';
  config.tasks.finishPrint.lastMessage = `Impresión finalizada: ${file.name || 'G-code'}. No se pudo verificar la recompensa.`;
  const points = rewardVerification.after?.pointsSummary;
  if (points) config.points = mergePointsState(config.points, points);
  await writeConfig(config);
  await settleFinishedIntent(pending, result.printRecord);
  await appendRun({
    taskId: 'finishPrint',
    source: pending.source || 'schedule',
    status: 'success',
    message: config.tasks.finishPrint.lastMessage,
    finishedAt,
    details: {
      file,
      printerProfileId: pending.printerProfileId || '',
      printerName: pending.printerName || '',
      printId: pending.printId,
      printPhase: 'result',
      printRecord: result.printRecord,
      execution: result.execution || { channel: 'api', label: 'API', fallbackUsed: false },
      incident: printCompletionDiagnostic(result.printRecord),
      rewardVerification,
      verificationAttempts: Math.max(0, Number(pending.verificationAttempts) || 0)
    }
  });
  return {
    ...result,
    status: 'completed_unverified',
    rewardVerification
  };
}

export function isCompletedPendingFromPreviousDay(pending, now = new Date()) {
  if (!pending?.printId || !pending.printRecord?.completed || !pending.startedAt) return false;
  const timezone = pending.timezone || 'Europe/Madrid';
  return localDayKey(new Date(pending.startedAt), timezone) < localDayKey(now, timezone);
}

async function settleFinishedIntent(pending, record) {
  await settleConfirmedPrintIntent(pending, record)
    .catch((error) => console.error('[finish-print-intent]', error.message));
}

function localDayKey(date, timezone) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function printRewardPointsPending(before, after, expectedPoints = 5) {
  const beforeTotal = Number(before?.pointsSummary?.total);
  const afterTotal = Number(after?.pointsSummary?.total);
  const expected = Math.max(0, Number(expectedPoints) || 0);
  if (!Number.isFinite(beforeTotal) || !Number.isFinite(afterTotal) || expected <= 0) return false;
  return afterTotal < beforeTotal + expected;
}

export function removeUncreditedPrintFile(finishPrint, file, random = Math.random) {
  if (file?.flowSlicer) {
    finishPrint.flowProfiles = (finishPrint.flowProfiles || []).filter(p => p.profileId !== file.flowSlicer.profileId || p.plateIndex !== file.flowSlicer.plateIndex);
    return finishPrint;
  }
  const id = String(file?.id || '').trim();
  const name = String(file?.name || '').trim();
  finishPrint.cloudFiles = (finishPrint.cloudFiles || []).filter((item) => item !== name);
  finishPrint.cloudFileRecords = (finishPrint.cloudFileRecords || [])
    .filter((item) => (id && item?.id !== id) || (!id && item?.name !== name));
  finishPrint.shuffleBag = buildPrintShuffleBag(finishPrint, random);
  finishPrint.shuffleBagCursor = 0;
  return finishPrint;
}

export function learnPrintDuration(finishPrint, file, printRecord) {
  const duration = printRecordDurationSeconds(printRecord);
  if (!duration) return 0;
  if (file?.flowSlicer) {
    const profile = (finishPrint.flowProfiles || []).find(p => p.profileId === file.flowSlicer.profileId && p.plateIndex === file.flowSlicer.plateIndex);
    if (profile) profile.printTime = duration;
    file.printTime = duration;
    return duration;
  }

  const id = String(file?.id || '').trim();
  const name = String(file?.name || '').trim();
  const record = (finishPrint.cloudFileRecords || []).find((item) =>
    (id && String(item?.id || '').trim() === id)
      || (!id && name && String(item?.name || '').trim() === name));
  if (!record || Number(record.printTime) > 0) return Math.max(0, Number(record?.printTime) || 0);

  record.printTime = duration;
  file.printTime = duration;
  return duration;
}

export function learnPrintDurationsFromRuns(finishPrint, runs = []) {
  let learned = 0;
  for (const run of Array.isArray(runs) ? runs : []) {
    if (run?.taskId !== 'finishPrint' || !run?.details?.printRecord?.completed) continue;
    const file = run.details.file || {};
    const id = String(file?.id || '').trim();
    const name = String(file?.name || '').trim();
    const before = (finishPrint.cloudFileRecords || []).find((record) =>
      (id && String(record?.id || '').trim() === id)
        || (name && String(record?.name || '').trim() === name));
    const previous = Math.max(0, Number(before?.printTime) || 0);
    const duration = learnPrintDuration(finishPrint, file, run.details.printRecord);
    if (!previous && duration) learned += 1;
  }
  return learned;
}

export function printRecordDurationSeconds(printRecord = {}) {
  const startedAt = normalizePrintTimestamp(printRecord.printStartTime);
  const finishedAt = normalizePrintTimestamp(printRecord.printEndTime);
  if (startedAt && finishedAt > startedAt) return Math.max(1, Math.round(finishedAt - startedAt));

  const printJobTime = Math.max(0, Number(printRecord.printJobTime) || 0);
  return printJobTime ? Math.max(1, Math.round(printJobTime)) : 0;
}

function normalizePrintTimestamp(value) {
  const timestamp = Math.max(0, Number(value) || 0);
  if (!timestamp) return 0;
  return timestamp >= 1e12 ? timestamp / 1000 : timestamp;
}
