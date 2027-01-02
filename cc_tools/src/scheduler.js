import { appendRun, cleanupOldScreenshots, readConfig, readRuns, readDesigns, writeConfig } from './storage.js';
import { selectionAudit } from './favoriteTaskPriority.js';
import { runCrealityCheckin } from './crealityTask.js';
import { runModelDownloads } from './modelDownloadTask.js';
import { actionInfo, runModelAction } from './modelActionTask.js';
import { sendTelegram } from './telegram.js';
import { generateDownloadPlan, isDue, scheduleNextRun, scheduleNextRunInCurrentWindow } from './timeWindow.js';
import { diagnoseTaskError, normalizeCaughtError } from './crealityDiagnostics.js';
import { mergePointsState, pointsSummaryFromResult } from './pointsCounter.js';
import { POINTS_SYNC_TIMEOUT_MS, refreshPointsFromApi } from './pointsSync.js';
import { applyStartedVirtualPrint, manualVirtualPrintConfig, startVirtualPrint } from './finishPrintTask.js';
import { cancelFlowPreparations } from './flowSlicerApi.js';
import { isFinishPrintStartRun } from './finishPrintSelection.js';
import { finishPrintSlotMinutes } from './finishPrintSchedule.js';
import { printerMetadataSync } from './printerMetadata.js';
import {
  activateFinishPrintProfile,
  activateNextFinishPrintProfile,
  normalizeFinishPrintProfiles,
  syncActiveFinishPrintProfile
} from './finishPrintProfiles.js';
import { buildCommentKindPlan, effectiveCommentCounts, runModelComment } from './modelCommentTask.js';
import { commentDailyProgressSync, commentBadgeCount } from './commentDailyProgress.js';
import { checkModelBoostAvailability, runModelBoost } from './modelBoostTask.js';
import { redeemShopGoal } from './shopGoal.js';
import { readShopOrders } from './shopOrders.js';
import { notifyShippedShopOrders } from './shopOrderNotifications.js';
import {
  markShopOrdersRefreshError,
  mergeShopOrdersState,
  shopOrdersRefreshDue,
  shippedShopOrderTransitions
} from './shopOrdersState.js';
import { abortAutomationBrowser, browserManagerState, verifyPersistedChallenge, verifyPersistedSession } from './browserManager.js';
import {
  pauseForExpiredSession,
  resumeAfterAuthenticatedLogin
} from './sessionHealth.js';
import { attemptAutomaticSessionRecovery, sessionClosedNotification } from './sessionRecovery.js';
import { ensureTaskApiSession } from './taskSession.js';
import { runMadeToShine } from './madeToShine.js';
import { nextShineRun, shineDay, SHINE_END } from './madeToShinePlan.js';

const TASK_IDS = [
  'creality',
  'finishPrint',
  'modelDownloads',
  'comments',
  'modelBoosts',
  'modelLikes',
  'modelCollections',
  'madeToShine'
];
const MIN_AUTOMATION_GAP_MINUTES = 10;
const SILENT_RETRY_MINUTES = 10;
const SECURITY_CHALLENGE_RECHECK_MINUTES = 5;
const DEFAULT_TASK_TIMEOUT_MS = 8 * 60 * 1000;

let running = false;
let runningTask = '';
let runningSource = '';
let runningStartedAt = '';
let runningTimeoutAt = '';
let cancellationRequest = null;
let timer = null;
let activeRunToken = 0;
let runTokenSequence = 0;

export function startScheduler() {
  if (timer) clearInterval(timer);
  timer = setInterval(tick, 60 * 1000);
  tick().catch((error) => console.error('[scheduler]', error));
}

export async function runTaskNow(taskId, source = 'manual', options = {}) {
  if (!TASK_IDS.includes(taskId)) {
    throw new Error(`Tarea desconocida: ${taskId}`);
  }
  await recoverExpiredSchedulerRun();
  const startedAt = new Date().toISOString();
  const scheduledFor = source === 'schedule' ? String(options.scheduledFor || '') : '';
  if (running) {
    const error = new Error(`Ya hay una ejecución en curso${runningTask ? ` (${taskDisplayName(runningTask)})` : ''}. Inténtalo de nuevo cuando termine.`);
    error.code = 'TASK_ALREADY_RUNNING';
    throw error;
  }

  const timeoutMs = taskExecutionTimeoutMs();
  const runToken = beginSchedulerRun(taskId, source, timeoutMs + 2 * POINTS_SYNC_TIMEOUT_MS, new Date(startedAt));
  cancellationRequest = null;
  let preparationCancelled = false;
  let executionAccountId = '';
  console.log(`[scheduler] Inicio: ${taskDisplayName(taskId)} · ${source} · límite ${Math.round(timeoutMs / 1000)} s`);

  try {
    const result = await executeWithTimeout((async () => {
      await ensureTaskApiSession(await readConfig());
      if (taskId === 'finishPrint') await printerMetadataSync.refresh().catch(() => []);
      if (taskId === 'comments') await commentDailyProgressSync.refresh({ force:true }).catch(() => null);
      await refreshPointsFromApi({ reason: `${taskId}:start` });
      const config = await readConfig();
      executionAccountId = String(config.crealityProfile?.userId || '');
      // The points read can itself invalidate an expired token.
      await ensureTaskApiSession(config);
      const taskConfig = config.tasks[taskId];
      if (taskId === 'finishPrint' && options.finishPrintProfileId) {
        const profile = normalizeFinishPrintProfiles(taskConfig)
          .find((item) => item.id === String(options.finishPrintProfileId));
        if (!profile) {
          const error = new Error('No se encontró la impresora configurada.');
          error.code = 'FINISH_PRINT_PROFILE_NOT_FOUND';
          throw error;
        }
        activateFinishPrintProfile(taskConfig, profile.id);
        await writeConfig(config);
      }
      if (preparationCancelled || runToken !== activeRunToken || cancellationRequest?.taskId === taskId) {
        throw Object.assign(new Error('La preparación de la tarea se ha cancelado.'), { code: 'TASK_CANCELLED' });
      }
      return executeTask(taskId, taskConfig, { ...options, executionSource: source, assertActive: () => {
        if (preparationCancelled || runToken !== activeRunToken || cancellationRequest?.taskId === taskId) throw Object.assign(new Error('La preparación de la tarea se ha cancelado.'), { code: 'TASK_CANCELLED' });
      } }, config);
    })(),
      {
        timeoutMs,
        taskId,
        source,
        onTimeout: () => { preparationCancelled = true; cancelFlowPreparations(); return abortAutomationBrowser(); }
      }
    );
    const serviceFailure = transientCrealityServiceFailure(result.details?.incident);
    if (source === 'schedule' && serviceFailure) {
      return deferScheduledServiceFailure(taskId, serviceFailure, startedAt, scheduledFor);
    }
    const status = result.skipped ? 'skipped' : result.success ? 'success' : 'failed';
    const message = formatRunMessage(taskId, status, result);

    if (result.skipped && source === 'schedule' && !result.details?.selectionDeferredAuthors?.length) {
      const freshConfig = await readConfig();
      updateModelBoostState(freshConfig, taskId, result);
      updateNextRunAfterExecution(freshConfig.tasks[taskId], taskId, source, result);
      updatePointsCounter(freshConfig, result);
      await writeConfig(freshConfig);
      return { status, message };
    }

    await appendRun({
      taskId,
      source,
      status,
      message,
      startedAt,
      scheduledFor,
      finishedAt: new Date().toISOString(),
      screenshots: result.screenshots || [],
      details: taskId === 'comments' ? { ...result.details, accountId:executionAccountId } : result.details || {}
    });

    const freshConfig = await readConfig();
    if (taskId === 'finishPrint' && status === 'success') {
      applyStartedVirtualPrint(freshConfig.tasks.finishPrint, result, source, new Date());
    }
    if (taskId === 'comments' && result.details?.commentUsage?.id) {
      const comment = freshConfig.tasks.comments.comments.find((entry) => entry.id === result.details.commentUsage.id);
      if (comment) comment.usageCount = Math.max(0, Number(comment.usageCount) || 0) + 1;
    }
    updateModelBoostState(freshConfig, taskId, result);
    freshConfig.tasks[taskId].lastRunAt = new Date().toISOString();
    freshConfig.tasks[taskId].lastStatus = status;
    freshConfig.tasks[taskId].lastMessage = message;
    const securityChallenge = shouldPreserveScheduledSlot(result);
    if (source === 'schedule' && securityChallenge) {
      delayPendingTaskPlan(
        freshConfig.tasks[taskId],
        taskId,
        new Date(Date.now() + SECURITY_CHALLENGE_RECHECK_MINUTES * 60 * 1000)
      );
    } else {
      updateNextRunAfterExecution(freshConfig.tasks[taskId], taskId, source, result);
    }
    updateDependentModelActions(freshConfig, taskId, result);
    updatePointsCounter(freshConfig, result);
    const healthEvent = updateAutomationHealth(freshConfig, taskId, status, result);
    await writeConfig(freshConfig);
    if (taskId === 'creality') {
      await cleanupOldScreenshots(freshConfig.tasks.creality.retainDays);
    }

    await notifyTaskResult(freshConfig, taskId, status, result, healthEvent);

    return { status, message };
  } catch (error) {
    error = normalizeCaughtError(error, {
      code: 'EMPTY_TASK_ERROR',
      category: 'technical',
      message: 'La tarea terminó sin devolver información sobre el error.',
      phase: `${taskId}:${source}`
    });
    if (cancellationRequest?.taskId === taskId) {
      const cancelledAt = new Date().toISOString();
      const message = cancellationRequest.reason === 'login'
        ? 'Ejecución cancelada para abrir el inicio de sesión de Creality Cloud.'
        : 'Ejecución cancelada manualmente.';
      await appendRun({
        taskId,
        source,
        status: 'skipped',
        message,
        startedAt,
        scheduledFor,
        finishedAt: cancelledAt,
        screenshots: [],
        details: {
          diagnostics: [{
            code: 'TASK_CANCELLED',
            category: 'technical',
            systemic: false,
            message,
            detectedAt: cancelledAt,
            technical: `Tarea: ${taskId}. Motivo: ${cancellationRequest.reason}.`
          }]
        }
      });
      if (source === 'schedule') {
        const freshConfig = await readConfig();
        delayPendingTaskPlan(
          freshConfig.tasks[taskId],
          taskId,
          new Date(Date.now() + SILENT_RETRY_MINUTES * 60 * 1000)
        );
        await writeConfig(freshConfig);
      }
      return { status: 'skipped', message };
    }

    if (taskId === 'finishPrint' && ['MAKE_PREPARATION_LIMIT', 'MAKE_CATALOG_SEARCH_PENDING'].includes(error.code)) {
      const freshConfig = await readConfig();
      const message = error.code === 'MAKE_PREPARATION_LIMIT'
        ? 'Búsqueda de Make pendiente: se alcanzó el límite de cuatro laminados. Se conservan los candidatos restantes.' : error.message;
      if (source === 'schedule') {
        freshConfig.tasks.finishPrint.lastStatus = 'skipped';
        freshConfig.tasks.finishPrint.lastMessage = message;
        delayPendingTaskPlan(freshConfig.tasks.finishPrint, taskId, error.retryAt || new Date(Date.now() + 10 * 60000));
        syncActiveFinishPrintProfile(freshConfig.tasks.finishPrint);
        activateNextFinishPrintProfile(freshConfig.tasks.finishPrint);
        await writeConfig(freshConfig);
      }
      error.actionExecuted = false;
      await appendExecutionError(taskId, source, startedAt, error, { status: 'skipped', message, scheduledFor });
      return { status: 'skipped', message };
    }

    const serviceFailure = transientCrealityServiceFailure(error);
    if (source === 'schedule' && serviceFailure) {
      return deferScheduledServiceFailure(taskId, serviceFailure, startedAt, scheduledFor);
    }

    if (source === 'schedule'
      && [
        'INCENTIVE_PAGE_NOT_READY',
        'BROWSER_CRASHED',
        'FINISH_PRINT_AUTH_REQUEST_NOT_OBSERVED',
        'SESSION_CHECK_UNAVAILABLE'
      ].includes(error.code)
      && error.silentRetry) {
      const freshConfig = await readConfig();
      const retryAt = new Date(Date.now() + SILENT_RETRY_MINUTES * 60 * 1000);
      delayPendingTaskPlan(freshConfig.tasks[taskId], taskId, retryAt);
      if (taskId === 'finishPrint') {
        syncActiveFinishPrintProfile(freshConfig.tasks.finishPrint);
        activateNextFinishPrintProfile(freshConfig.tasks.finishPrint);
      }
      await writeConfig(freshConfig);
      if (error.sessionPreflight) {
        await appendExecutionError(taskId, source, startedAt, error, {
          status: 'skipped', message: `${error.message} Se reintentará automáticamente.`, scheduledFor
        });
      }
      return {
        status: 'skipped',
        message: `${error.message} Se reintentará automáticamente.`
      };
    }

    if (source === 'schedule' && ['REMOTE_BROWSER_OPEN', 'BROWSER_BUSY'].includes(error.code)) {
      const freshConfig = await readConfig();
      freshConfig.tasks[taskId].nextRunAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
      if (taskId === 'finishPrint') {
        syncActiveFinishPrintProfile(freshConfig.tasks.finishPrint);
        activateNextFinishPrintProfile(freshConfig.tasks.finishPrint);
      }
      await writeConfig(freshConfig);
      return { status: 'skipped', message: error.message };
    }

    if (source === 'schedule' && taskId === 'finishPrint' && error.code === 'FLOWSLICER_SLICE_COOLDOWN') {
      const freshConfig = await readConfig();
      delayPendingTaskPlan(freshConfig.tasks.finishPrint, taskId, error.retryAt);
      syncActiveFinishPrintProfile(freshConfig.tasks.finishPrint);
      activateNextFinishPrintProfile(freshConfig.tasks.finishPrint);
      await writeConfig(freshConfig);
      return { status: 'skipped', message: error.message };
    }

    const scheduledTimeout = source === 'schedule' && error.code === 'TASK_EXECUTION_TIMEOUT';
    const retryMessage = scheduledTimeout
      ? `${error.message} Se reintentará automáticamente.`
      : '';
    const { runMessage, details } = await appendExecutionError(taskId, source, startedAt, error, {
      status: scheduledTimeout ? 'skipped' : 'error',
      message: retryMessage,
      scheduledFor
    });
    error.runLogged = true;

    const freshConfig = await readConfig();
    freshConfig.tasks[taskId].lastRunAt = new Date().toISOString();
    freshConfig.tasks[taskId].lastStatus = scheduledTimeout ? 'skipped' : 'error';
    freshConfig.tasks[taskId].lastMessage = runMessage;
    const failedResult = { success: false, details };
    if (source === 'schedule' && taskId === 'finishPrint' && error.code === 'FLOWSLICER_ENTITLEMENT_REJECTED' && error.retryAt) {
      delayPendingTaskPlan(freshConfig.tasks.finishPrint, taskId, error.retryAt);
      syncActiveFinishPrintProfile(freshConfig.tasks.finishPrint);
      activateNextFinishPrintProfile(freshConfig.tasks.finishPrint);
    } else if (scheduledTimeout) {
      delayPendingTaskPlan(
        freshConfig.tasks[taskId],
        taskId,
        new Date(Date.now() + SILENT_RETRY_MINUTES * 60 * 1000)
      );
      if (taskId === 'finishPrint') {
        syncActiveFinishPrintProfile(freshConfig.tasks.finishPrint);
        activateNextFinishPrintProfile(freshConfig.tasks.finishPrint);
      }
    } else if (source === 'schedule' && shouldPreserveScheduledSlot({ details })) {
      delayPendingTaskPlan(
        freshConfig.tasks[taskId],
        taskId,
        new Date(Date.now() + SECURITY_CHALLENGE_RECHECK_MINUTES * 60 * 1000)
      );
    } else {
      updateNextRunAfterExecution(freshConfig.tasks[taskId], taskId, source, failedResult);
    }
    const healthEvent = scheduledTimeout
      ? {}
      : updateAutomationHealth(freshConfig, taskId, 'error', failedResult);
    await writeConfig(freshConfig);

    if (scheduledTimeout) return { status: 'skipped', message: runMessage };

    await notifyTaskResult(freshConfig, taskId, 'error', failedResult, healthEvent);
    throw error;
  } finally {
    try {
      await refreshPointsFromApi({ reason: `${taskId}:finish` });
      if (taskId === 'comments') await commentDailyProgressSync.refresh({ force:true }).catch(() => null);
    } finally {
      const elapsedSeconds = Math.max(0, Math.round((Date.now() - Date.parse(startedAt)) / 1000));
      console.log(`[scheduler] Fin: ${taskDisplayName(taskId)} · ${source} · ${elapsedSeconds} s`);
      releaseSchedulerRun(runToken);
    }
  }
}

async function deferScheduledServiceFailure(taskId, failure, startedAt = new Date().toISOString(), scheduledFor = '') {
  const freshConfig = await readConfig();
  const event = recordCrealityServiceFailure(freshConfig, taskId, failure, new Date());
  delayPendingTaskPlan(freshConfig.tasks[taskId], taskId, event.retryAt);
  if (taskId === 'finishPrint') {
    syncActiveFinishPrintProfile(freshConfig.tasks.finishPrint);
    activateNextFinishPrintProfile(freshConfig.tasks.finishPrint);
  }
  await writeConfig(freshConfig);

  const finishedAt = new Date().toISOString();
  const details = serviceFailureLogDetails(taskId, failure, event);
  await appendRun({
    taskId,
    source: 'schedule',
    status: 'skipped',
    message: `${failure.message} Reintento automático en ${event.retryMinutes} minutos.`,
    startedAt,
    scheduledFor,
    finishedAt,
    screenshots: [],
    details
  }).catch((error) => {
    console.error('[scheduler] No se pudo registrar el aplazamiento:', error?.message || String(error));
  });

  console.warn(
    `[scheduler] Creality Cloud no disponible · ${taskDisplayName(taskId)} · `
    + `reintento en ${event.retryMinutes} min · fallo ${event.failureCount}`
  );
  if (event.notificationRequired && shouldNotifyIncident(freshConfig, taskId)) {
    await sendTelegram(
      freshConfig,
      '⚠️ CC Tools: Creality Cloud no está disponible. Las tareas se reintentarán automáticamente.'
    ).catch((error) => console.error('[telegram]', error.message));
  }

  return {
    status: 'skipped',
    message: `${failure.message} Se reintentará automáticamente en ${event.retryMinutes} minutos.`
  };
}

export function serviceFailureLogDetails(taskId, failure = {}, event = {}) {
  const retryAt = event.retryAt instanceof Date ? event.retryAt.toISOString() : String(event.retryAt || '');
  const sourceCode = String(failure.sourceCode || failure.code || 'CREALITY_SERVICE_UNAVAILABLE');
  const technical = [
    `Tarea: ${taskDisplayName(taskId)}.`,
    `Código original: ${sourceCode}.`,
    failure.url ? `Página detectada: ${failure.url}.` : '',
    failure.httpStatus ? `Estado HTTP: ${failure.httpStatus}.` : '',
    `Fallos consecutivos: ${Math.max(1, Number(event.failureCount) || 1)}.`,
    `Reintento en: ${Math.max(1, Number(event.retryMinutes) || 1)} minutos.`,
    retryAt ? `Próximo intento: ${retryAt}.` : '',
    event.confirmed ? 'Incidencia confirmada: automatizaciones pausadas temporalmente.' : 'Incidencia pendiente de confirmación.',
    failure.technical ? `Detalle original: ${failure.technical}` : ''
  ].filter(Boolean).join(' ');
  const diagnostic = {
    code: 'CREALITY_SERVICE_UNAVAILABLE',
    category: 'network',
    systemic: true,
    message: failure.message || 'Creality Cloud no está disponible temporalmente.',
    detectedAt: failure.detectedAt || new Date().toISOString(),
    url: failure.url || '',
    httpStatus: failure.httpStatus || null,
    sourceCode,
    technical
  };
  return {
    deferredServiceFailure: true,
    retryAt,
    retryMinutes: Math.max(1, Number(event.retryMinutes) || 1),
    failureCount: Math.max(1, Number(event.failureCount) || 1),
    outageConfirmed: event.confirmed === true,
    failures: [{
      title: 'Creality Cloud',
      code: diagnostic.code,
      category: diagnostic.category,
      systemic: true,
      error: diagnostic.message,
      diagnostic
    }],
    diagnostics: [diagnostic],
    incident: diagnostic
  };
}

export function schedulerState() {
  return {
    running,
    runningTask,
    runningSource,
    startedAt: runningStartedAt,
    timeoutAt: runningTimeoutAt,
    stale: isSchedulerRunExpired({ running, startedAt: runningStartedAt, timeoutAt: runningTimeoutAt })
  };
}

export async function cancelRunningTask(reason = 'manual', timeoutMs = 10000) {
  if (!running) return { cancelled: false, taskId: '' };
  const taskId = runningTask;
  cancelFlowPreparations();
  cancellationRequest = {
    taskId,
    reason: String(reason || 'manual'),
    requestedAt: new Date().toISOString()
  };
  await abortAutomationBrowser();

  const deadline = Date.now() + Math.max(1000, Number(timeoutMs) || 10000);
  while (running && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return { cancelled: !running, taskId };
}

export function executeWithTimeout(operation, options = {}) {
  const timeoutMs = Math.max(1, Number(options.timeoutMs) || DEFAULT_TASK_TIMEOUT_MS);
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error(`La ejecución superó el tiempo máximo de ${Math.round(timeoutMs / 1000)} segundos.`);
      error.code = 'TASK_EXECUTION_TIMEOUT';
      error.systemic = false;
      error.technical = [
        `Tarea: ${options.taskId || 'desconocida'}.`,
        `Origen: ${options.source || 'desconocido'}.`,
        `Tiempo máximo: ${timeoutMs} ms.`,
        'Chromium se cerró para liberar el planificador.'
      ].join(' ');
      reject(error);
      Promise.resolve(options.onTimeout?.()).catch((abortError) => {
        console.error('[scheduler] No se pudo cerrar Chromium tras agotar el tiempo:', abortError?.message || String(abortError));
      });
    }, timeoutMs);
  });
  return Promise.race([Promise.resolve(operation), timeout])
    .finally(() => clearTimeout(timer));
}

function taskExecutionTimeoutMs() {
  return Math.max(60 * 1000, Number(process.env.CCTOOLS_TASK_TIMEOUT_MS) || DEFAULT_TASK_TIMEOUT_MS);
}

async function tick() {
  await recoverExpiredSchedulerRun();
  if (running) return;

  const config = await readConfig();
  if (await holdForAutomationHealth(config)) return;
  if (await refreshScheduledShopOrders(config)) return;
  const runs = await readRuns();
  if (await redeemScheduledShopGoal(config)) return;
  await refreshDailyBoostAvailability(config);
  for (const taskId of TASK_IDS) {
    const task = config.tasks[taskId];
    if (!task?.enabled) continue;
    if (taskId === 'madeToShine' && task.accountId !== config.crealityProfile?.userId) {
      task.accountId = config.crealityProfile?.userId || '';
      task.doneDay = ''; task.attemptDay = ''; task.attempts = 0; task.retryAt = 0;
      task.nextRunAt = nextShineRun(task); await writeConfig(config);
    }
    if (taskId === 'madeToShine' && Date.now() >= Math.min(Number(task.eventEnd) || SHINE_END, SHINE_END)) {
      task.enabled = false; task.nextRunAt = ''; await writeConfig(config); continue;
    }

    if (taskId === 'modelDownloads' && ensureDownloadPlan(task, runs, new Date())) {
      await writeConfig(config);
    }
    if (taskId === 'finishPrint' && ensureFinishPrintPlan(task, runs, new Date())) {
      await writeConfig(config);
    }
    if (taskId === 'comments' && ensureCommentPlan(task, runs, new Date(), config.crealityProfile?.userId)) {
      await writeConfig(config);
    }

    if (!task.nextRunAt) {
      if (taskId === 'modelDownloads' || taskId === 'finishPrint' || taskId === 'comments') {
        continue;
      } else {
        task.nextRunAt = taskId === 'madeToShine' ? nextShineRun(task) : scheduleNextRun(task);
      }
      await writeConfig(config);
      continue;
    }

    if (isDue(task.nextRunAt)) {
      if (taskId === 'finishPrint' && (task.pendingVerification?.printId || task.pendingVerification?.submissionPending)) continue;
      const delayedUntil = automationGapDelay(config, taskId, new Date());
      if (delayedUntil) {
        delayPendingTaskPlan(task, taskId, delayedUntil);
        if (taskId === 'finishPrint') {
          syncActiveFinishPrintProfile(task);
          activateNextFinishPrintProfile(task);
        }
        await writeConfig(config);
        continue;
      }
      const options = taskId === 'modelDownloads'
        ? { single: true, scheduledFor: task.nextRunAt }
        : taskId === 'comments'
          ? { commentKind: scheduledCommentKind(task), scheduledFor: task.nextRunAt }
          : { scheduledFor: task.nextRunAt };
      await runTaskNow(taskId, 'schedule', options).catch((error) => {
        console.error('[scheduler]', error.message);
      });
      break;
    }
  }
}

async function refreshScheduledShopOrders(config, now = new Date()) {
  if (config.setup?.assistantCompleted !== true) return false;
  if (!shopOrdersRefreshDue(config.shopOrders, now)) return false;
  const timeoutMs = taskExecutionTimeoutMs();
  const runToken = beginSchedulerRun('shopOrders', 'schedule-maintenance', timeoutMs, now);
  try {
    const orders = await executeWithTimeout(readShopOrders(), {
      timeoutMs,
      taskId: 'shopOrders',
      source: 'schedule-maintenance',
      onTimeout: abortAutomationBrowser
    });
    const previousOrders = config.shopOrders;
    config.shopOrders = mergeShopOrdersState(previousOrders, orders, now);
    const shippedOrders = shippedShopOrderTransitions(previousOrders, config.shopOrders);
    await writeConfig(config);
    for (const order of shippedOrders) {
      const finishedAt = new Date().toISOString();
      await appendRun({
        taskId: 'shopOrders',
        source: 'schedule',
        status: 'success',
        message: `Pedido disponible: ${order.title}`,
        startedAt: finishedAt,
        finishedAt,
        screenshots: [],
        details: { order }
      });
    }
    await notifyShippedShopOrders(config, shippedOrders);
    return true;
  } catch (error) {
    if (['BROWSER_BUSY', 'REMOTE_BROWSER_OPEN'].includes(error.code)) return false;
    config.shopOrders = markShopOrdersRefreshError(config.shopOrders, error, now);
    await writeConfig(config);
    console.error('[shop-orders]', error.message);
    return true;
  } finally {
    releaseSchedulerRun(runToken);
  }
}

async function redeemScheduledShopGoal(config, now = new Date()) {
  const goal = config.shopGoal || {};
  const total = Number(config.points?.total);
  if (!goal.enabled || !goal.productId || !Number.isFinite(total) || total < Number(goal.points || 0)) return false;
  const lastAttempt = Date.parse(goal.lastAttemptAt || '');
  if (Number.isFinite(lastAttempt) && now.getTime() - lastAttempt < 30 * 60 * 1000) return false;

  const startedAt = now.toISOString();
  const timeoutMs = taskExecutionTimeoutMs();
  const runToken = beginSchedulerRun('shopRedemption', 'schedule-maintenance', timeoutMs + 2 * POINTS_SYNC_TIMEOUT_MS, now);
  const previousStatus = goal.lastStatus;
  const previousMessage = goal.lastMessage;
  try {
    await refreshPointsFromApi({ reason: 'shopRedemption:start' });
    goal.lastAttemptAt = startedAt;
    goal.enabled = false;
    goal.lastStatus = 'submitting';
    goal.lastMessage = 'Canje iniciado. Si se interrumpe, comprueba los pedidos antes de volver a programarlo.';
    await writeConfig(config);
    const result = await executeWithTimeout(redeemShopGoal(goal), {
      timeoutMs,
      taskId: 'shopRedemption',
      source: 'schedule-maintenance',
      onTimeout: abortAutomationBrowser
    });
    if (runToken !== activeRunToken) return true;
    goal.lastCheckedAt = new Date().toISOString();
    if (result.product) {
      goal.name = result.product.name;
      goal.imageUrl = result.product.imageUrl;
      goal.points = result.product.points;
      goal.available = result.product.available;
    }
    if (Number.isFinite(result.availablePoints)) config.points.total = result.availablePoints;

    if (result.insufficient) {
      goal.enabled = true;
      goal.lastStatus = 'waiting';
      goal.lastMessage = 'El saldo todavía no alcanza el precio actualizado del objetivo.';
      await writeConfig(config);
      return true;
    }
    if (result.unavailable) {
      goal.enabled = true;
      goal.lastStatus = 'unavailable';
      goal.lastMessage = 'El objetivo no está disponible actualmente; se volverá a comprobar.';
      await writeConfig(config);
      return true;
    }

    if (result.success !== true || !result.orderNumber) {
      const error = new Error('El canje no tiene un pedido confirmado. Revisa los pedidos antes de volver a programarlo.');
      error.code = 'SHOP_REDEEM_UNVERIFIED';
      throw error;
    }
    goal.enabled = false;
    goal.redeemedAt = new Date().toISOString();
    goal.lastStatus = 'success';
    goal.lastMessage = `Objetivo canjeado: ${goal.name}. Pedido: ${result.orderNumber}.`;
    if (Number.isFinite(result.remainingPoints)) config.points.total = result.remainingPoints;
    await writeConfig(config);
    await appendRun({
      taskId: 'shopRedemption',
      source: 'schedule',
      status: 'success',
      message: goal.lastMessage,
      startedAt,
      finishedAt: new Date().toISOString(),
      screenshots: [],
      details: { execution: result.execution, orderNumber: result.orderNumber, product: { id: goal.productId, name: goal.name, points: goal.points, imageUrl: goal.imageUrl } }
    });
    if (config.telegram.enabled && config.telegram.notifyOnShopRedemption !== false) {
      await sendTelegram(config, `🎁 CC Tools: Objetivo canjeado\n${goal.name}\n${goal.points} puntos`).catch((error) => {
        console.error('[telegram]', error.message);
      });
    }
    return true;
  } catch (error) {
    if (runToken !== activeRunToken) return true;
    if (['BROWSER_BUSY', 'REMOTE_BROWSER_OPEN'].includes(error.code)) {
      goal.enabled = true;
      goal.lastStatus = previousStatus;
      goal.lastMessage = previousMessage;
      await writeConfig(config);
      return false;
    }
    if (error.code === 'LOGIN_REQUIRED') {
      goal.enabled = true;
      goal.lastStatus = previousStatus;
      goal.lastMessage = previousMessage;
      const event = pauseForExpiredSession(config, 'shopRedemption', error.diagnostic || error);
      await writeConfig(config);
      const diagnostic = await diagnoseTaskError(error, null, null, {
        code: 'LOGIN_REQUIRED',
        category: 'session',
        systemic: true,
        message: error.message
      });
      await appendRun({
        taskId: 'shopRedemption',
        source: 'schedule',
        status: 'error',
        message: error.message,
        startedAt,
        finishedAt: new Date().toISOString(),
        screenshots: [],
        details: { execution: error.execution, failures: [{ title: goal.name, error: error.message, diagnostic }], diagnostics: [diagnostic] }
      });
      const recovery = event.notificationRequired
        ? await attemptAutomaticSessionRecovery(config, { force: true })
        : { recovered: false };
      if (event.notificationRequired && !recovery.recovered && config.telegram.enabled) {
        await sendTelegram(
          config,
          sessionClosedNotification(recovery)
        ).catch((telegramError) => console.error('[telegram]', telegramError.message));
      }
      return true;
    }
    goal.lastAttemptAt = startedAt;
    goal.enabled = false;
    goal.lastStatus = 'paused';
    goal.lastMessage = `${error.message || 'No se pudo canjear el objetivo.'} Canje automático pausado; revisa los pedidos y pulsa Programar para reactivarlo.`;
    await writeConfig(config);
    const diagnostic = await diagnoseTaskError(error, null, null, {
      code: error.code || 'SHOP_REDEMPTION_FAILED',
      category: 'technical',
      systemic: false,
      message: goal.lastMessage
    });
    await appendRun({
      taskId: 'shopRedemption',
      source: 'schedule',
      status: 'error',
      message: goal.lastMessage,
      startedAt,
      finishedAt: new Date().toISOString(),
      screenshots: error.screenshot ? [error.screenshot] : [],
      details: { execution: error.execution, failures: [{ title: goal.name, error: goal.lastMessage, diagnostic }], diagnostics: [diagnostic] }
    });
    if (config.telegram.enabled && config.telegram.notifyOnShopRedemptionError !== false) {
      await sendTelegram(config, `❌ CC Tools: No se pudo canjear el objetivo\n${goal.name}\n${goal.lastMessage}`).catch((telegramError) => {
        console.error('[telegram]', telegramError.message);
      });
    }
    return true;
  } finally {
    try {
      await refreshPointsFromApi({ reason: 'shopRedemption:finish' });
    } finally {
      releaseSchedulerRun(runToken);
    }
  }
}

export function updateNextRunAfterExecution(taskConfig, taskId, source, result, now = new Date()) {
  if (taskId === 'madeToShine') {
    if (result.details?.accountId && taskConfig.accountId !== result.details.accountId) {
      taskConfig.accountId = result.details.accountId;
      taskConfig.doneDay = ''; taskConfig.attemptDay = ''; taskConfig.attempts = 0; taskConfig.retryAt = 0;
    }
    if (result.details?.eventEnd) taskConfig.eventEnd = result.details.eventEnd;
    if (result.details?.eventEnded) taskConfig.enabled = false;
    if (!result.details?.inspect) {
      const round = result.details?.round || shineDay(now.getTime());
      taskConfig.attempts = taskConfig.attemptDay === round ? Number(taskConfig.attempts || 0) + 1 : 1;
      taskConfig.attemptDay = round;
      if (result.details?.complete || result.details?.blocked) taskConfig.doneDay = round;
      taskConfig.retryAt = now.getTime() + 10 * 60000;
    }
    taskConfig.nextRunAt = nextShineRun(taskConfig, now);
    return;
  }
  if (taskId === 'modelDownloads') {
    if (source === 'schedule') {
      advanceDownloadPlan(taskConfig);
    } else {
      consumeManualDownloadSuccesses(taskConfig, result.details?.downloaded?.length || 0);
    }
    return;
  }
  if (taskId === 'finishPrint') {
    if (source === 'schedule') {
      advanceFinishPrintPlan(taskConfig);
    } else if (result.details?.printId) {
      advanceFinishPrintPlan(taskConfig);
    }
    syncActiveFinishPrintProfile(taskConfig);
    activateNextFinishPrintProfile(taskConfig);
    return;
  }
  if (taskId === 'comments') {
    if (source === 'schedule' || result.details?.rewardVerification?.status === 'credited') {
      advanceCommentPlan(taskConfig);
    }
    return;
  }

  if (result.details?.retryableToday) {
    taskConfig.nextRunAt = scheduleNextRunInCurrentWindow(taskConfig, now, 60);
    return;
  }

  taskConfig.nextRunAt = scheduleNextRun(taskConfig, now, { forceNextWindow: true });
}

export function shouldPreserveScheduledSlot(result = {}) {
  return isSecurityChallengeCode(result.details?.incident?.code);
}

function ensureDownloadPlan(taskConfig, runs = [], now = new Date()) {
  const today = dayKey(taskConfig.timezone || 'Europe/Madrid', now);
  const attemptsToday = countTodayDownloadAttempts(runs, taskConfig);
  if (taskConfig.downloadPlanDate === today) {
    let changed = false;
    const recordedCount = Math.max(0, Number(taskConfig.downloadPlanDoneCount) || 0);
    if (attemptsToday > recordedCount) {
      for (let index = recordedCount; index < attemptsToday; index += 1) {
        advanceDownloadPlan(taskConfig);
      }
      changed = true;
    }

    const plan = Array.isArray(taskConfig.downloadPlan) ? taskConfig.downloadPlan : [];
    const cursor = Math.min(plan.length, Math.max(0, Number(taskConfig.downloadPlanCursor) || 0));
    const expectedNextRunAt = plan[cursor] || '';
    const configuredNextRunAt = taskConfig.nextRunAt || '';
    const configuredForToday = configuredNextRunAt
      && dayKey(taskConfig.timezone || 'Europe/Madrid', new Date(configuredNextRunAt)) === today;
    if (expectedNextRunAt && !configuredForToday) {
      taskConfig.nextRunAt = expectedNextRunAt;
      changed = true;
    }
    return changed;
  }

  const dailyLimit = Math.max(0, Math.min(10, Number(taskConfig.dailyLimit) || 0));
  const remainingCount = Math.max(0, dailyLimit - attemptsToday);
  applyDownloadPlan(taskConfig, generateDownloadPlan(taskConfig, now, { remainingCount }), attemptsToday);
  taskConfig.downloadsToday = attemptsToday;
  return true;
}

async function refreshDailyBoostAvailability(config, now = new Date()) {
  const task = config.tasks.modelBoosts;
  if (!task?.enabled) return;
  const retryAt = Date.parse(task.availabilityRetryAt || '');
  if (Number.isFinite(retryAt) && retryAt > now.getTime()) return;
  if (!boostAvailabilityRefreshDue(task, now)) return;
  const today = dayKey(task.timezone, now);

  const timeoutMs = taskExecutionTimeoutMs();
  const runToken = beginSchedulerRun('modelBoosts', 'availability-refresh', timeoutMs, now);
  try {
    const availability = await executeWithTimeout(
      checkModelBoostAvailability({
        ...task,
        ownUserId: config.crealityProfile?.userId || ''
      }),
      {
        timeoutMs,
        taskId: 'modelBoosts',
        source: 'availability-refresh',
        onTimeout: abortAutomationBrowser
      }
    );
    task.availableBoosts = Math.max(0, Number(availability.ticketsAvailable) || 0);
    task.availabilityCheckedAt = availability.checkedAt;
    task.availabilityDate = today;
    task.availabilityRetryAt = '';
    await writeConfig(config);
  } catch (error) {
    task.availabilityRetryAt = new Date(now.getTime() + 15 * 60 * 1000).toISOString();
    await writeConfig(config);
    console.error('[scheduler] No se pudo actualizar la disponibilidad de boosts:', error?.message || String(error));
  } finally {
    releaseSchedulerRun(runToken);
  }
}

function beginSchedulerRun(taskId, source, timeoutMs, now = new Date()) {
  const token = ++runTokenSequence;
  activeRunToken = token;
  running = true;
  runningTask = taskId;
  runningSource = source;
  runningStartedAt = now.toISOString();
  runningTimeoutAt = new Date(now.getTime() + timeoutMs).toISOString();
  return token;
}

function releaseSchedulerRun(token) {
  if (token !== activeRunToken) return false;
  activeRunToken = 0;
  running = false;
  runningTask = '';
  runningSource = '';
  runningStartedAt = '';
  runningTimeoutAt = '';
  cancellationRequest = null;
  return true;
}

export function isSchedulerRunExpired(state = {}, now = new Date()) {
  if (!state.running) return false;
  const timeoutAt = Date.parse(state.timeoutAt || '');
  if (Number.isFinite(timeoutAt)) return now.getTime() >= timeoutAt;
  const startedAt = Date.parse(state.startedAt || '');
  return Number.isFinite(startedAt)
    && now.getTime() - startedAt >= taskExecutionTimeoutMs();
}

async function recoverExpiredSchedulerRun(now = new Date()) {
  if (!isSchedulerRunExpired({
    running,
    startedAt: runningStartedAt,
    timeoutAt: runningTimeoutAt
  }, now)) return false;

  const staleToken = activeRunToken;
  const staleTask = runningTask;
  const elapsedSeconds = Number.isFinite(Date.parse(runningStartedAt))
    ? Math.max(0, Math.round((now.getTime() - Date.parse(runningStartedAt)) / 1000))
    : 0;
  console.warn(`[scheduler] Liberando ejecución bloqueada: ${taskDisplayName(staleTask)} · ${elapsedSeconds} s`);
  cancelFlowPreparations();
  await abortAutomationBrowser().catch((error) => {
    console.error('[scheduler] No se pudo cerrar Chromium al liberar la ejecución bloqueada:', error?.message || String(error));
  });

  const deadline = Date.now() + 2000;
  while (activeRunToken === staleToken && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (activeRunToken === staleToken) releaseSchedulerRun(staleToken);
  return true;
}

export function boostAvailabilityRefreshDue(taskConfig = {}, now = new Date()) {
  const today = dayKey(taskConfig.timezone, now);
  if (taskConfig.availabilityDate !== today) return true;
  if (Math.max(0, Number(taskConfig.availableBoosts) || 0) > 0) return false;
  const checkedAt = Date.parse(taskConfig.availabilityCheckedAt || '');
  return !Number.isFinite(checkedAt) || now.getTime() - checkedAt >= 30 * 60 * 1000;
}

async function appendExecutionError(taskId, source, startedAt, error, options = {}) {
  error = normalizeCaughtError(error, {
    code: 'EMPTY_TASK_ERROR',
    category: 'technical',
    message: 'La tarea terminó sin devolver información sobre el error.',
    phase: `${taskId}:${source}`
  });
  const message = error.message || String(error);
  const runMessage = options.message || (taskId === 'creality' ? 'Check-in fallido' : message);
  const diagnostic = await diagnoseTaskError(error, null, null, {
    code: error.code || 'TASK_EXECUTION_ERROR',
    category: 'technical',
    systemic: Boolean(error.systemic),
    message,
    url: error.design?.url || ''
  });
  const details = {
    file: error.finishPrintFile || null,
    ...(error.selectionOrigins?.length ? { selectionOrigins:error.selectionOrigins } : {}),
    ...(error.selectionDeferredAuthors?.length ? { selectionDeferredAuthors:error.selectionDeferredAuthors } : {}),
    ...(typeof error.actionExecuted === 'boolean' ? { actionExecuted: error.actionExecuted } : {}),
    execution: error.execution || { channel: 'unknown', label: 'No determinado', fallbackUsed: false },
    failures: [{
      ...(error.design ? { title: error.design.title, url: error.design.url } : {}),
      code: diagnostic.code,
      category: diagnostic.category,
      systemic: diagnostic.systemic,
      error: diagnostic.message,
      diagnostic
    }],
    diagnostics: [diagnostic],
    incident: diagnostic.systemic ? diagnostic : null
  };
  await appendRun({
    taskId,
    source,
    status: options.status || 'error',
    message: runMessage,
    startedAt,
    scheduledFor: options.scheduledFor || '',
    finishedAt: new Date().toISOString(),
    screenshots: error.screenshot ? [error.screenshot] : [],
    details
  });
  return { runMessage, details };
}

function taskDisplayName(taskId) {
  return ({
    madeToShine: 'Made to Shine',
    creality: 'Check-in diario',
    finishPrint: 'Enviar una impresión',
    modelDownloads: 'Descarga de diseños',
    comments: 'Comentarios',
    modelBoosts: 'Impulsar diseños',
    modelLikes: 'Dar me gusta',
    modelCollections: 'Añadir a la colección',
    shopOrders: 'Seguimiento de pedidos',
    shopRedemption: 'Canje de objetivo'
  })[taskId] || taskId;
}

function applyDownloadPlan(taskConfig, generated, doneCount = 0) {
  taskConfig.downloadPlanDate = generated.date;
  taskConfig.downloadPlan = generated.plan;
  taskConfig.downloadPlanCursor = generated.cursor;
  taskConfig.downloadPlanDoneCount = Math.max(0, Number(doneCount) || 0);
  taskConfig.nextRunAt = generated.nextRunAt;
}

export function advanceDownloadPlan(taskConfig) {
  const plan = Array.isArray(taskConfig.downloadPlan) ? taskConfig.downloadPlan : [];
  const cursor = Math.min(plan.length, Math.max(0, Number(taskConfig.downloadPlanCursor) || 0) + 1);
  taskConfig.downloadPlanCursor = cursor;
  taskConfig.downloadPlanDoneCount = Math.max(0, Number(taskConfig.downloadPlanDoneCount) || 0) + 1;
  taskConfig.downloadsToday = taskConfig.downloadPlanDoneCount;
  taskConfig.nextRunAt = plan[cursor] || '';
}

export function consumeManualDownloadSuccesses(taskConfig, count) {
  const total = Math.max(0, Math.floor(Number(count) || 0));
  for (let index = 0; index < total; index += 1) {
    advanceDownloadPlan(taskConfig);
  }
}

function countTodayDownloadAttempts(runs = [], taskConfig = {}) {
  const timezone = taskConfig.timezone || 'Europe/Madrid';
  const today = dayKey(timezone);
  return runs
    .filter((run) => run.taskId === 'modelDownloads'
      && run.details?.deferredServiceFailure !== true
      && (run.source === 'schedule' || creditedDownloads(run).length > 0)
      && dayKey(timezone, new Date(run.finishedAt || run.createdAt)) === today)
    .length;
}

function creditedDownloads(run) {
  return (Array.isArray(run.details?.downloaded) ? run.details.downloaded : [])
    .filter((design) => design.rewardStatus === 'credited');
}

function ensureFinishPrintPlan(taskConfig, runs = [], now = new Date()) {
  syncActiveFinishPrintProfile(taskConfig);
  const profiles = normalizeFinishPrintProfiles(taskConfig);
  let changed = false;
  profiles.forEach((profile, index) => {
    if (ensureFinishPrintProfilePlan(profile, runs, now, taskConfig.timezone, index === 0)) changed = true;
  });
  taskConfig.printerProfiles = profiles;
  const previousActive = taskConfig.activePrinterProfileId;
  const previousNext = taskConfig.nextRunAt;
  activateNextFinishPrintProfile(taskConfig, { sync: false });
  return changed || previousActive !== taskConfig.activePrinterProfileId || previousNext !== taskConfig.nextRunAt;
}

function ensureFinishPrintProfilePlan(profile, runs, now, timezone, includeLegacyRuns) {
  profile.timezone = timezone || 'Europe/Madrid';
  const today = dayKey(profile.timezone, now);
  const attemptsToday = countTodayFinishPrintAttempts(runs, profile, profile.id, includeLegacyRuns);
  if (profile.printPlanDate === today) {
    let changed = false;
    const recordedCount = Math.max(0, Number(profile.printPlanDoneCount) || 0);
    if (attemptsToday > recordedCount) {
      for (let index = recordedCount; index < attemptsToday; index += 1) {
        advanceFinishPrintPlan(profile);
      }
      changed = true;
    }

    const plan = Array.isArray(profile.printPlan) ? profile.printPlan : [];
    const cursor = Math.min(plan.length, Math.max(0, Number(profile.printPlanCursor) || 0));
    const expectedNextRunAt = plan[cursor] || '';
    const configuredForToday = profile.nextRunAt
      && dayKey(profile.timezone, new Date(profile.nextRunAt)) === today;
    if (expectedNextRunAt && !configuredForToday) {
      profile.nextRunAt = expectedNextRunAt;
      changed = true;
    }
    return changed;
  }

  const dailyLimit = Math.max(0, Math.min(10, Number(profile.dailyLimit) || 0));
  const remainingCount = Math.max(0, dailyLimit - attemptsToday);
  const generated = generateDownloadPlan(profile, now, {
    remainingCount,
    minimumSlotMinutes: finishPrintSlotMinutes(profile)
  });
  profile.printPlanDate = generated.date;
  profile.printPlan = generated.plan;
  profile.printPlanCursor = generated.cursor;
  profile.printPlanDoneCount = attemptsToday;
  profile.nextRunAt = generated.nextRunAt;
  return true;
}

export function advanceFinishPrintPlan(taskConfig) {
  const plan = Array.isArray(taskConfig.printPlan) ? taskConfig.printPlan : [];
  const cursor = Math.min(plan.length, Math.max(0, Number(taskConfig.printPlanCursor) || 0) + 1);
  taskConfig.printPlanCursor = cursor;
  taskConfig.printPlanDoneCount = Math.max(0, Number(taskConfig.printPlanDoneCount) || 0) + 1;
  taskConfig.nextRunAt = plan[cursor] || '';
}

export function ensureCommentPlan(taskConfig, runs = [], now = new Date(), userId = '') {
  const today = dayKey(taskConfig.timezone || 'Europe/Madrid', now);
  const counts = effectiveCommentCounts(runs, taskConfig, userId, now);
  const creditedToday = commentBadgeCount(counts, taskConfig);
  const attemptsToday = runs.filter((run) => run.taskId === 'comments'
    && run.source === 'schedule'
    && dayKey(taskConfig.timezone || 'Europe/Madrid', new Date(run.finishedAt || run.createdAt)) === today).length;
  const doneCount = Math.max(creditedToday, attemptsToday);
  if (taskConfig.commentPlanDate === today) {
    const plan = Array.isArray(taskConfig.commentPlan) ? taskConfig.commentPlan : [];
    const baseline = Math.max(0, Number(taskConfig.commentPlanBaselineCount) || 0);
    const cursor = Math.min(plan.length, Math.max(doneCount - baseline, Number(taskConfig.commentPlanCursor) || 0));
    const kindPlanChanged = ensureCommentKindPlan(taskConfig, counts, plan.length, cursor);
    if (taskConfig.commentKindPlan.length < plan.length) taskConfig.commentPlan = plan.slice(0, taskConfig.commentKindPlan.length);
    const nextRunAt = taskConfig.commentPlan[cursor] || '';
    const changed = kindPlanChanged
      || cursor !== taskConfig.commentPlanCursor
      || nextRunAt !== (taskConfig.nextRunAt || '');
    taskConfig.commentPlanCursor = cursor;
    taskConfig.commentPlanDoneCount = doneCount;
    taskConfig.nextRunAt = nextRunAt;
    return changed;
  }

  const imageRemaining = Math.max(0, Math.min(5, Number(taskConfig.imageDailyLimit) || 0) - counts.image);
  const textRemaining = Math.max(0, Math.min(1, Number(taskConfig.textDailyLimit) || 0) - counts.text);
  const generated = generateDownloadPlan(taskConfig, now, { remainingCount: imageRemaining + textRemaining });
  taskConfig.commentPlanDate = generated.date;
  taskConfig.commentPlan = generated.plan;
  taskConfig.commentKindPlan = buildCommentKindPlan(taskConfig, counts);
  taskConfig.commentPlanCursor = generated.cursor;
  taskConfig.commentPlanDoneCount = doneCount;
  taskConfig.commentPlanBaselineCount = doneCount;
  taskConfig.nextRunAt = generated.nextRunAt;
  return true;
}

function ensureCommentKindPlan(taskConfig, counts, planLength, cursor) {
  const current = Array.isArray(taskConfig.commentKindPlan) ? taskConfig.commentKindPlan : [];
  const available = buildCommentKindPlan(taskConfig, counts, () => 0.5);
  const quota = { image:available.filter(kind => kind === 'image').length, text:available.filter(kind => kind === 'text').length };
  const pending = [];
  for (const kind of current.slice(cursor)) if (quota[kind] > 0) { pending.push(kind); quota[kind]--; }
  for (const kind of ['image','text']) while (quota[kind]-- > 0) pending.push(kind);
  const updated = [...current.slice(0, cursor), ...pending.slice(0, Math.max(0, planLength - cursor))];
  while (updated.length < cursor) updated.push('');
  const changed = JSON.stringify(updated) !== JSON.stringify(current);
  taskConfig.commentKindPlan = updated;
  return changed;
}

function scheduledCommentKind(taskConfig) {
  const cursor = Math.max(0, Number(taskConfig.commentPlanCursor) || 0);
  const kind = Array.isArray(taskConfig.commentKindPlan) ? taskConfig.commentKindPlan[cursor] : '';
  return kind === 'image' || kind === 'text' ? kind : '';
}

export function advanceCommentPlan(taskConfig) {
  const plan = Array.isArray(taskConfig.commentPlan) ? taskConfig.commentPlan : [];
  const cursor = Math.min(plan.length, Math.max(0, Number(taskConfig.commentPlanCursor) || 0) + 1);
  taskConfig.commentPlanCursor = cursor;
  taskConfig.commentPlanDoneCount = Math.max(0, Number(taskConfig.commentPlanDoneCount) || 0) + 1;
  taskConfig.nextRunAt = plan[cursor] || '';
}

function countTodayFinishPrintAttempts(runs = [], taskConfig = {}, profileId = '', includeLegacyRuns = false) {
  const timezone = taskConfig.timezone || 'Europe/Madrid';
  const today = dayKey(timezone);
  return runs.filter((run) => isFinishPrintStartRun(run)
    && (!profileId || run.details?.printerProfileId === profileId || (includeLegacyRuns && !run.details?.printerProfileId))
    && dayKey(timezone, new Date(run.finishedAt || run.createdAt)) === today).length;
}

function automationGapDelay(config, taskId, now = new Date()) {
  const lastOtherRunAt = latestOtherTaskRunAt(config, taskId);
  if (!lastOtherRunAt) return null;

  const earliest = new Date(lastOtherRunAt.getTime() + MIN_AUTOMATION_GAP_MINUTES * 60 * 1000);
  return earliest > now ? earliest : null;
}

function latestOtherTaskRunAt(config, taskId) {
  let latest = null;
  for (const otherTaskId of TASK_IDS) {
    if (otherTaskId === taskId) continue;
    const timestamp = config.tasks?.[otherTaskId]?.lastRunAt;
    if (!timestamp) continue;
    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) continue;
    if (!latest || date > latest) latest = date;
  }
  return latest;
}

export function delayPendingTaskPlan(taskConfig, taskId, delayedRunAt) {
  const target = new Date(delayedRunAt);
  if (Number.isNaN(target.getTime())) return taskConfig;

  const planFields = {
    modelDownloads: ['downloadPlan', 'downloadPlanCursor'],
    finishPrint: ['printPlan', 'printPlanCursor'],
    comments: ['commentPlan', 'commentPlanCursor']
  }[taskId];
  if (!planFields) {
    taskConfig.nextRunAt = target.toISOString();
    return taskConfig;
  }

  const [planKey, cursorKey] = planFields;
  const plan = Array.isArray(taskConfig[planKey]) ? [...taskConfig[planKey]] : [];
  const cursor = Math.min(plan.length, Math.max(0, Number(taskConfig[cursorKey]) || 0));
  const current = new Date(plan[cursor] || taskConfig.nextRunAt || '');
  if (!plan[cursor] || Number.isNaN(current.getTime()) || target <= current) {
    taskConfig.nextRunAt = target.toISOString();
    return taskConfig;
  }

  const shiftMs = target.getTime() - current.getTime();
  for (let index = cursor; index < plan.length; index += 1) {
    const planned = new Date(plan[index]);
    if (!Number.isNaN(planned.getTime())) plan[index] = new Date(planned.getTime() + shiftMs).toISOString();
  }
  taskConfig[planKey] = plan;
  taskConfig.nextRunAt = plan[cursor] || target.toISOString();
  return taskConfig;
}

async function executeTask(taskId, taskConfig, options, config) {
  const ownershipOptions = { ...options, config, selectionRuns: await readRuns(), ownUserId: config.crealityProfile?.userId || '' };
  if (taskId === 'madeToShine') return runMadeToShine(taskConfig, ownershipOptions);
  if (taskId === 'creality') return runCrealityCheckin({ ...options, timezone: taskConfig.timezone });
  const browserResult = async (promise) => {
    let result;
    try { result = await promise; }
    catch (error) {
      if (error.design) error.selectionOrigins = selectionAudit({ failures:[error.design] },config,await readDesigns());
      throw error;
    }
    if (['modelDownloads','comments','modelBoosts','modelLikes','modelCollections'].includes(taskId) || result.details?.scheduleType === 'make') {
      result.details ||= {};
      result.details.selectionOrigins = selectionAudit(result.details,config,await readDesigns());
    }
    if (result.skipped) return result;
    return { ...result, details: { ...result.details, execution: result.details?.execution || { channel: 'browser', label: 'Navegador (Playwright)', fallbackUsed: false } } };
  };
  if (taskId === 'finishPrint') {
    return browserResult(startVirtualPrint(options.finishPrintSelection
      ? manualVirtualPrintConfig(taskConfig, options.finishPrintSelection)
      : taskConfig, { assertActive: options.assertActive }));
  }
  if (taskId === 'modelDownloads') return browserResult(runModelDownloads(taskConfig, ownershipOptions));
  if (taskId === 'comments') return browserResult(runModelComment(taskConfig, ownershipOptions));
  if (taskId === 'modelBoosts') {
    return browserResult(runModelBoost({
      ...taskConfig,
      ownUserId: ownershipOptions.ownUserId,
      executionSource: options.executionSource
    }, ownershipOptions));
  }
  if (taskId === 'modelLikes') return browserResult(runModelAction('like_model', taskConfig, ownershipOptions));
  if (taskId === 'modelCollections') return browserResult(runModelAction('add_to_collection', taskConfig, ownershipOptions));
  throw new Error(`Tarea desconocida: ${taskId}`);
}

function updatePointsCounter(config, result) {
  const snapshot = pointsSummaryFromResult(result);
  if (!snapshot) return;
  config.points = mergePointsState(config.points, snapshot);
}

function formatRunMessage(taskId, status, result) {
  if (status === 'skipped') return result.message || 'Sin trabajo pendiente';
  if (taskId === 'creality') {
    return result.message || (status === 'success' ? 'Check-in completado' : 'Check-in fallido');
  }
  if (taskId === 'modelLikes') {
    return result.message || (status === 'success' ? 'Me gusta completado.' : 'Me gusta fallido.');
  }
  if (taskId === 'comments') {
    return result.message || (status === 'success' ? 'Comentario publicado.' : 'Comentario fallido.');
  }
  return result.message || (status === 'success' ? 'Tarea completada.' : 'Tarea fallida.');
}

async function notifyTaskResult(config, taskId, status, result, healthEvent = {}) {
  if (status === 'skipped') return;

  if (healthEvent.paused) {
    if (healthEvent.incident?.code === 'LOGIN_REQUIRED') {
      const recovery = await attemptAutomaticSessionRecovery(config, { force: true });
      if (recovery.recovered) return;
      if (config.telegram.enabled) {
        await sendTelegram(
          config,
          sessionClosedNotification(recovery)
        ).catch((error) => {
          console.error('[telegram]', error.message);
        });
      }
    } else if (isSecurityChallengeCode(healthEvent.incident?.code) && shouldNotifyIncident(config, taskId)) {
      await sendTelegram(
        config,
        '⚠️ CC Tools: Cloudflare requiere una verificación\n'
        + 'CC Tools ha esperado a que el navegador la complete automáticamente y volverá a comprobarla cada 5 minutos. '
        + 'Si persiste, abre el navegador remoto y completa la verificación manualmente.'
      ).catch((error) => console.error('[telegram]', error.message));
    } else if (shouldNotifyIncident(config, taskId)) {
      const pauseUntil = formatPauseUntil(healthEvent.pausedUntil, config.tasks?.[taskId]?.timezone);
      const source = healthEvent.pauseSource === 'retry-after' ? ' (indicado por Creality Cloud)' : '';
      await sendTelegram(config, `❌ CC Tools: Automatizaciones pausadas\n${healthEvent.reason}${pauseUntil ? `\nReanudación prevista: ${pauseUntil}${source}` : ''}\nRevisa el diagnóstico en Logs.`).catch((error) => {
        console.error('[telegram]', error.message);
      });
    }
    return;
  }

  if (healthEvent.recovered) {
    if (config.telegram.enabled) {
      await sendTelegram(config, '✅ CC Tools: Creality Cloud vuelve a estar disponible. Las automatizaciones se han reanudado.').catch((error) => {
        console.error('[telegram]', error.message);
      });
    }
  }

  if (taskId === 'madeToShine') {
    if (result.details?.inspect || !config.telegram.enabled) return;
    const enabled = status === 'success' ? config.telegram.notifyOnMadeToShine !== false : config.telegram.notifyOnMadeToShineError !== false;
    if (enabled) await sendTelegram(config, `${status === 'success' ? '✅' : '⚠️'} CC Tools: Made to Shine\n${result.message}`)
      .catch(error => console.error('[telegram]', error.message));
    return;
  }
  if (taskId === 'modelBoosts') {
    const design = result.details?.boosted?.[0] || result.details?.acted?.[0];
    const failures = result.details?.failures || [];
    if (status === 'success' && config.telegram.notifyOnModelBoost !== false && design) {
      await sendTelegram(config, `🚀 CC Tools: Boost aplicado\n<a href="${escapeTelegramHtmlAttribute(design.url)}">${escapeTelegramHtml(design.title)}</a>`, {
        parseMode: 'HTML'
      }).catch((error) => console.error('[telegram]', error.message));
    }
    if (status !== 'success' && config.telegram.notifyOnModelBoostError !== false) {
      const failure = failures[0];
      await sendTelegram(config, `❌ CC Tools: Falló Impulsar diseños\n${failure?.title || 'Diseño desconocido'}\n${publicError(failure)}`)
        .catch((error) => console.error('[telegram]', error.message));
    }
    return;
  }
  if (taskId === 'finishPrint') {
    if (status !== 'success' && config.telegram.notifyOnFinishPrintError !== false) {
      const failure = result.details?.failures?.[0];
      const fileName = result.details?.file?.name || 'G-code';
      await sendTelegram(
        config,
        `❌ CC Tools: Error al enviar una impresión virtual\n${fileName}\n${publicError(failure)}`
      ).catch((error) => {
        console.error('[telegram]', error.message);
      });
    }
    return;
  }

  if (healthEvent.incidentActive) return;

  if (taskId === 'creality') {
    if (shouldNotify(config, status)) {
      await sendTelegram(config, formatCheckinTelegramMessage(status, result)).catch((error) => {
        console.error('[telegram]', error.message);
      });
    }
    return;
  }

  if (taskId === 'modelDownloads') {
    const downloaded = result.details?.downloaded || [];
    const failures = result.details?.failures || [];

    if (config.telegram.notifyOnDesignDownload !== false) {
      for (const design of downloaded) {
        await sendTelegram(config, `🎨 CC Tools: Diseño descargado\n<a href="${escapeTelegramHtmlAttribute(design.url)}">${escapeTelegramHtml(design.title)}</a>`, {
          parseMode: 'HTML'
        }).catch((error) => {
          console.error('[telegram]', error.message);
        });
      }
    }

    if (config.telegram.notifyOnDesignError !== false) {
      if (failures.length) {
        const failure = failures[0];
        const suffix = failures.length > 1 ? `\n${failures.length} intentos fallidos en esta ejecución.` : '';
        await sendTelegram(config, `❌ CC Tools: Descarga de diseño fallida\n${failure.title || 'Diseño desconocido'}\n${publicError(failure)}${suffix}`).catch((error) => {
          console.error('[telegram]', error.message);
        });
      }
    }
  }

  if (taskId === 'comments') {
    const acted = result.details?.acted || [];
    const failures = result.details?.failures || [];
    if (status === 'success' && config.telegram.notifyOnComment !== false) {
      for (const design of acted) {
        const type = design.commentKind === 'image' ? 'con imagen' : 'sin imagen';
        const icon = design.commentKind === 'image' ? '🖼️' : '💬';
        await sendTelegram(config, `${icon} CC Tools: Comentario ${type} publicado\n<a href="${escapeTelegramHtmlAttribute(design.url)}">${escapeTelegramHtml(design.title)}</a>`, {
          parseMode: 'HTML'
        }).catch((error) => console.error('[telegram]', error.message));
      }
    }
    if (status !== 'success' && config.telegram.notifyOnCommentError !== false && failures.length) {
      const failure = failures[0];
      await sendTelegram(config, `❌ CC Tools: Comentario fallido\n${failure.title || 'Diseño desconocido'}\n${publicError(failure)}`)
        .catch((error) => console.error('[telegram]', error.message));
    }
    return;
  }

  if (['modelLikes', 'modelCollections'].includes(taskId)) {
    const collection = taskId === 'modelCollections';
    const info = actionInfo(collection ? 'add_to_collection' : 'like_model');
    const acted = result.details?.acted || [];
    const failures = result.details?.failures || [];

    const notifySuccess = config.telegram[collection ? 'notifyOnModelCollection' : 'notifyOnModelLike'] !== false;
    const notifyError = config.telegram[collection ? 'notifyOnModelCollectionError' : 'notifyOnModelLikeError'] !== false;

    if (notifySuccess && (!collection || status === 'success')) {
      for (const design of acted) {
        await sendTelegram(config, `${info.telegramSuccess}\n<a href="${escapeTelegramHtmlAttribute(design.url)}">${escapeTelegramHtml(design.title)}</a>`, {
          parseMode: 'HTML'
        }).catch((error) => {
          console.error('[telegram]', error.message);
        });
      }
    }

    if (notifyError) {
      if (failures.length) {
        const failure = failures[0];
        await sendTelegram(config, `${info.telegramError}\n${failure.title || 'Diseño desconocido'}\n${publicError(failure)}`).catch((error) => {
          console.error('[telegram]', error.message);
        });
      }
    }
  }
}

function formatCheckinTelegramMessage(status, result = {}) {
  if (status !== 'success') return '❌ CC Tools: Check-in fallido';
  return result.details?.checkin?.status === 'already_done'
    ? '✅ CC Tools: Check-in ya realizado'
    : '✅ CC Tools: Check-in completado con éxito';
}

function updateDependentModelActions(config, taskId, result) {
  if (taskId !== 'modelDownloads') return;
  const downloaded = result.details?.downloaded?.length || 0;
  if (downloaded <= 0) return;

  for (const dependentTaskId of ['modelLikes', 'modelCollections']) {
    const task = config.tasks[dependentTaskId];
    if (!task?.enabled) continue;
    task.nextRunAt = scheduleNextRun(task, new Date());
  }

}

export function updateModelBoostState(config, taskId, result) {
  if (taskId !== 'modelBoosts') return;
  const task = config.tasks.modelBoosts;
  if (Number.isFinite(Number(result.details?.ticketsAvailable))) {
    const consumed = result.details?.boostConsumed === true ? 1 : 0;
    task.availableBoosts = Math.max(0, (Number(result.details.ticketsAvailable) || 0) - consumed);
  }
  if (result.details?.availabilityCheckedAt) {
    task.availabilityCheckedAt = result.details.availabilityCheckedAt;
    task.availabilityDate = dayKey(task.timezone, new Date(result.details.availabilityCheckedAt));
  }
}

function shouldNotify(config, status) {
  if (status === 'success') return config.telegram.notifyOnSuccess !== false;
  return config.telegram.notifyOnError !== false;
}

async function holdForAutomationHealth(config) {
  const health = config.automationHealth || {};
  if (health.state !== 'paused') return false;
  if (health.reasonCode === 'LOGIN_REQUIRED') {
    const automatic = await attemptAutomaticSessionRecovery(config);
    if (automatic.recovered) return false;
    if (automatic.attempted) return true;
    try {
      const verification = await verifyPersistedSession();
      if (verification.authenticated) {
        resumeAfterAuthenticatedLogin(config, null, new Date(verification.checkedAt || Date.now()));
        return false;
      }
    } catch (error) {
      if (!['LOGIN_REQUIRED', 'BROWSER_BUSY', 'SESSION_CHECK_UNAVAILABLE'].includes(error?.code)) {
        console.warn('[session] No se pudo comprobar la recuperación:', error?.message || String(error));
      }
    }
    return true;
  }
  if (isSecurityChallengeCode(health.reasonCode)) {
    if (browserManagerState().mode === 'interactive') return true;
    const nextCheckAt = Date.parse(health.nextChallengeCheckAt || '');
    if (Number.isFinite(nextCheckAt) && nextCheckAt > Date.now()) return true;

    const checkedAt = new Date();
    try {
      const verification = await verifyPersistedChallenge(health.challengeUrl || '');
      if (verification.authenticated) {
        config.crealitySession = {
          ...(config.crealitySession || {}),
          authenticated: true,
          checkedAt: new Date(verification.checkedAt || checkedAt).toISOString(),
          reason: ''
        };
        config.automationHealth = {
          ...health,
          state: 'active',
          reasonCode: '',
          reason: '',
          pausedAt: '',
          pausedUntil: '',
          lastRecoveredAt: checkedAt.toISOString(),
          pauseSource: '',
          pauseTaskId: '',
          challengeUrl: '',
          lastChallengeCheckAt: checkedAt.toISOString(),
          nextChallengeCheckAt: ''
        };
        await writeConfig(config);
        if (config.telegram?.enabled) {
          await sendTelegram(
            config,
            '✅ CC Tools: Verificación de Cloudflare completada. Las automatizaciones se han reanudado.'
          ).catch((error) => console.error('[telegram]', error.message));
        }
        return false;
      }
    } catch (error) {
      if (error?.code === 'LOGIN_REQUIRED') {
        pauseForExpiredSession(config, health.pauseTaskId || '', error.diagnostic || error, checkedAt);
        await writeConfig(config);
        return true;
      }
      if (!['SECURITY_CHALLENGE', 'BROWSER_BUSY', 'REMOTE_BROWSER_OPEN', 'SESSION_CHECK_UNAVAILABLE'].includes(error?.code)) {
        console.warn('[security] No se pudo comprobar la verificación de Cloudflare:', error?.message || String(error));
      }
    }

    config.automationHealth = {
      ...health,
      lastChallengeCheckAt: checkedAt.toISOString(),
      nextChallengeCheckAt: new Date(
        checkedAt.getTime() + SECURITY_CHALLENGE_RECHECK_MINUTES * 60 * 1000
      ).toISOString()
    };
    await writeConfig(config);
    return true;
  }
  const pausedUntil = Date.parse(health.pausedUntil || '');
  if (health.reasonCode === 'CREALITY_SERVICE_UNAVAILABLE'
    && Number.isFinite(pausedUntil)
    && pausedUntil <= Date.now()) {
    config.automationHealth = {
      ...health,
      state: 'active',
      pausedAt: '',
      pausedUntil: '',
      pauseSource: '',
      pauseTaskId: '',
      challengeUrl: '',
      nextChallengeCheckAt: ''
    };
    await writeConfig(config);
    return false;
  }
  if (!isGlobalBlockingIncident(health) || (Number.isFinite(pausedUntil) && pausedUntil <= Date.now())) {
    config.automationHealth = {
      ...health,
      state: 'active',
      reasonCode: '',
      reason: '',
      pausedAt: '',
      pausedUntil: '',
      pauseSource: '',
      pauseTaskId: '',
      challengeUrl: '',
      nextChallengeCheckAt: ''
    };
    await writeConfig(config);
    return false;
  }
  return true;
}

export function updateAutomationHealth(config, taskId, status, result = {}) {
  const health = config.automationHealth || {};
  const incident = result.details?.incident;
  const wasPaused = health.state === 'paused';

  if (status === 'success' && Math.max(0, Number(health.serviceFailureCount) || 0) > 0) {
    const recovered = health.serviceUnavailableNotified === true;
    config.automationHealth = {
      ...health,
      state: 'active',
      reasonCode: '',
      reason: '',
      pausedAt: '',
      pausedUntil: '',
      lastRecoveredAt: new Date().toISOString(),
      pauseSource: '',
      pauseTaskId: '',
      serviceFailureCount: 0,
      serviceFailureAt: '',
      serviceUnavailableNotified: false,
      nextChallengeCheckAt: ''
    };
    return recovered ? { recovered: true } : { serviceRecovered: true };
  }

  if (incident?.systemic && isGlobalBlockingIncident(incident)) {
    const now = new Date();
    const rewardCooldown = incident.code === 'RATE_LIMIT_CONFIRMED';
    const rewardCooldownDate = localDateKey(now);
    const previousRewardCount = health.rewardCooldownDate === rewardCooldownDate
      ? Math.max(0, Number(health.rewardCooldownCount) || 0)
      : 0;
    const rewardCooldownCount = rewardCooldown ? previousRewardCount + 1 : previousRewardCount;
    const loginRequired = incident.code === 'LOGIN_REQUIRED';
    const securityChallenge = isSecurityChallengeCode(incident.code);
    if (loginRequired) pauseForExpiredSession(config, taskId, incident, now);
    const durationMs = incidentPauseMilliseconds(incident, now);
    const pauseSource = ['RATE_LIMITED', 'RATE_LIMIT_CONFIRMED'].includes(incident.code)
      && parseRetryAfterMilliseconds(incident.retryAfter, now) !== null
      ? 'retry-after'
      : 'policy';
    config.automationHealth = {
      ...(config.automationHealth || health),
      state: 'paused',
      reasonCode: incident.code,
      reason: incident.message,
      pausedAt: now.toISOString(),
      pausedUntil: loginRequired ? '' : new Date(now.getTime() + durationMs).toISOString(),
      lastIncidentAt: now.toISOString(),
      rewardCooldownDate: rewardCooldown ? rewardCooldownDate : health.rewardCooldownDate || '',
      rewardCooldownCount,
      pauseSource: loginRequired ? 'session' : pauseSource,
      pauseTaskId: taskId,
      challengeUrl: securityChallenge ? String(incident.url || health.challengeUrl || '') : health.challengeUrl || '',
      lastChallengeCheckAt: securityChallenge ? '' : health.lastChallengeCheckAt || '',
      nextChallengeCheckAt: securityChallenge
        ? new Date(now.getTime() + SECURITY_CHALLENGE_RECHECK_MINUTES * 60 * 1000).toISOString()
        : health.nextChallengeCheckAt || ''
    };
    return {
      paused: !wasPaused || health.reasonCode !== incident.code,
      incidentActive: true,
      reason: incident.message,
      incident,
      pausedUntil: config.automationHealth.pausedUntil,
      pauseSource: config.automationHealth.pauseSource
    };
  }

  if (incident?.systemic) {
    config.automationHealth = {
      ...health,
      lastIncidentAt: new Date().toISOString(),
      lastIncidentCode: incident.code,
      lastIncidentTaskId: taskId
    };
    return { isolatedIncident: true, incident };
  }

  const rewardRecovered = result.details?.rewardVerification?.status === 'credited';
  if (status === 'success' && wasPaused
    && (health.reasonCode !== 'REWARD_COOLDOWN_SUSPECTED' || rewardRecovered)) {
    config.automationHealth = {
      ...health,
      state: 'active',
      reasonCode: '',
      reason: '',
      pausedAt: '',
      pausedUntil: '',
      lastRecoveredAt: new Date().toISOString(),
      rewardCooldownDate: rewardRecovered ? '' : health.rewardCooldownDate || '',
      rewardCooldownCount: rewardRecovered ? 0 : Math.max(0, Number(health.rewardCooldownCount) || 0),
      pauseSource: '',
      pauseTaskId: '',
      challengeUrl: '',
      nextChallengeCheckAt: ''
    };
    return { recovered: true };
  }
  return {};
}

export function isGlobalBlockingIncident(incident = {}) {
  const code = String(incident.code || incident.reasonCode || '');
  return new Set([
    'RATE_LIMITED',
    'RATE_LIMIT_CONFIRMED',
    'CREALITY_SERVICE_UNAVAILABLE',
    'LOGIN_REQUIRED',
    'SECURITY_CHALLENGE',
    'SECURITY_CHALLENGE_DATADOME',
    'SECURITY_CHALLENGE_CLOUDFLARE',
    'CAPTCHA_REQUIRED'
  ]).has(code);
}

function isSecurityChallengeCode(value = '') {
  return ['SECURITY_CHALLENGE', 'SECURITY_CHALLENGE_DATADOME', 'SECURITY_CHALLENGE_CLOUDFLARE', 'CAPTCHA_REQUIRED']
    .includes(String(value || ''));
}

export function transientCrealityServiceFailure(error) {
  if (error === null || error === undefined) return null;
  if (typeof error === 'object'
    && !(error instanceof Error)
    && Object.keys(error).length === 0) return null;
  const normalized = normalizeCaughtError(error, {
    code: 'EMPTY_TASK_ERROR',
    message: 'La tarea terminó sin devolver información sobre el error.',
    phase: 'clasificación de disponibilidad'
  });
  const diagnostic = normalized.diagnostic || normalized;
  const code = String(normalized.code || diagnostic.code || '');
  const message = normalized.technical || normalized.message || diagnostic.message || String(normalized);
  const httpStatus = Number(
    normalized.httpStatus
    || diagnostic.httpStatus
    || String(message).match(/HTTP\s+(502|503|504)/i)?.[1]
  );
  const navigationTimeout = /page\.goto: Timeout \d+ms exceeded|Navigation timeout/i.test(message);
  const unavailable = code === 'CREALITY_SERVICE_UNAVAILABLE'
    || code === 'EMPTY_BROWSER_ERROR'
    || code === 'EMPTY_TASK_ERROR'
    || code === 'EMPTY_DOWNLOAD_ERROR'
    || code === 'EMPTY_DOWNLOAD_ACTION_ERROR'
    || (code === 'PAGE_INCOMPLETE' && diagnostic.systemic === true)
    || navigationTimeout
    || (code === 'CREALITY_HTTP_ERROR' && [502, 503, 504].includes(httpStatus));
  if (!unavailable) return null;

  return {
    code: 'CREALITY_SERVICE_UNAVAILABLE',
    category: 'network',
    systemic: true,
    message: 'Creality Cloud no está disponible temporalmente.',
    technical: String(message),
    httpStatus: Number.isFinite(httpStatus) ? httpStatus : null,
    sourceCode: code || 'UNKNOWN_SERVICE_FAILURE',
    url: diagnostic.url || normalized.url || '',
    detectedAt: new Date().toISOString()
  };
}

export function recordCrealityServiceFailure(config, taskId, failure, now = new Date()) {
  const health = config.automationHealth || {};
  const previousFailureAt = Date.parse(health.serviceFailureAt || '');
  const recent = Number.isFinite(previousFailureAt)
    && now.getTime() - previousFailureAt <= 2 * 60 * 60 * 1000;
  const previousCount = recent ? Math.max(0, Number(health.serviceFailureCount) || 0) : 0;
  const failureCount = previousCount + 1;
  const retryMinutes = Math.min(60, 10 * (2 ** Math.max(0, failureCount - 1)));
  const confirmed = failureCount >= 2;
  const alreadyNotified = recent && health.serviceUnavailableNotified === true;
  const retryAt = new Date(now.getTime() + retryMinutes * 60 * 1000);

  config.automationHealth = {
    ...health,
    state: confirmed ? 'paused' : 'active',
    reasonCode: 'CREALITY_SERVICE_UNAVAILABLE',
    reason: failure.message,
    pausedAt: confirmed ? (health.pausedAt || now.toISOString()) : '',
    pausedUntil: confirmed ? retryAt.toISOString() : '',
    lastIncidentAt: now.toISOString(),
    pauseSource: confirmed ? 'service-backoff' : '',
    pauseTaskId: confirmed ? taskId : '',
    serviceFailureCount: failureCount,
    serviceFailureAt: now.toISOString(),
    serviceUnavailableNotified: alreadyNotified || confirmed
  };

  return {
    retryAt,
    retryMinutes,
    failureCount,
    confirmed,
    notificationRequired: confirmed && !alreadyNotified
  };
}

function incidentPauseMilliseconds(incident, now = new Date()) {
  if (['RATE_LIMITED', 'RATE_LIMIT_CONFIRMED'].includes(incident.code)) {
    return parseRetryAfterMilliseconds(incident.retryAfter, now) ?? 60 * 60 * 1000;
  }
  if (['BROWSER_PROFILE_LOCKED', 'BROWSER_CLOSED'].includes(incident.code)) return 30 * 60 * 1000;
  if (incident.code === 'LOGIN_REQUIRED') return 24 * 60 * 60 * 1000;
  if (['SECURITY_CHALLENGE', 'SECURITY_CHALLENGE_DATADOME', 'SECURITY_CHALLENGE_CLOUDFLARE', 'CAPTCHA_REQUIRED'].includes(incident.code)) {
    return 12 * 60 * 60 * 1000;
  }
  return 6 * 60 * 60 * 1000;
}

export function parseRetryAfterMilliseconds(value, now = new Date()) {
  const raw = String(value || '').trim();
  if (!raw) return null;

  if (/^\d+(?:\.\d+)?$/.test(raw)) {
    return Math.max(60 * 1000, Math.ceil(Number(raw) * 1000));
  }

  const retryAt = Date.parse(raw);
  if (!Number.isFinite(retryAt)) return null;
  return Math.max(60 * 1000, retryAt - new Date(now).getTime());
}

function minutesUntilTomorrow(now) {
  const tomorrow = new Date(now);
  tomorrow.setHours(24, 15, 0, 0);
  return Math.max(1, Math.ceil((tomorrow.getTime() - now.getTime()) / 60000));
}

function localDateKey(value) {
  const date = new Date(value);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function formatPauseUntil(value, timezone = 'Europe/Madrid') {
  const date = new Date(value || '');
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('es-ES', {
    timeZone: timezone || 'Europe/Madrid',
    dateStyle: 'short',
    timeStyle: 'short'
  }).format(date);
}

function shouldNotifyIncident(config, taskId) {
  if (!config.telegram?.enabled) return false;
  if (taskId === 'creality') return config.telegram.notifyOnError !== false;
  if (taskId === 'modelDownloads') return config.telegram.notifyOnDesignError !== false;
  if (taskId === 'modelLikes') return config.telegram.notifyOnModelLikeError !== false;
  if (taskId === 'modelCollections') return config.telegram.notifyOnModelCollectionError !== false;
  if (taskId === 'finishPrint') return config.telegram.notifyOnFinishPrintError !== false;
  if (taskId === 'comments') return config.telegram.notifyOnCommentError !== false;
  if (taskId === 'modelBoosts') return config.telegram.notifyOnModelBoostError !== false;
  return false;
}

function publicError(failure = {}) {
  return failure.diagnostic?.message || failure.error || 'Error desconocido';
}

function dayKey(timezone, date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone || 'Europe/Madrid',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(date);
}

function escapeTelegramHtml(value) {
  return String(value || '').replace(/[&<>]/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;'
  })[char]);
}

function escapeTelegramHtmlAttribute(value) {
  return escapeTelegramHtml(value).replace(/"/g, '&quot;');
}
