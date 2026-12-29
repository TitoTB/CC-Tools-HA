import { mergePointsState, readApiPointsSummary } from './pointsCounter.js';
import { readConfig, writeConfig } from './storage.js';

export const POINTS_SYNC_TIMEOUT_MS = 10000;

// Reward publication and wallet credit are not atomic on Creality. Re-read
// after the credit has had time to arrive; only read operations are repeated.
export function createDeferredPointsSync({ refresh = refreshPointsFromApi, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let timers = [], generation = 0;
  function cancel() { generation++; for (const timer of timers) clearTimer(timer); timers = []; }
  return {
    cancel,
    schedule(reason = 'reward:delayed') {
      cancel();
      const current = generation;
      timers = [15000, 60000].map(delay => {
        const timer = setTimer(async () => {
          if (current !== generation) return;
          try { await refresh({ reason: `${reason}:${delay / 1000}s` }); } catch { /* Best effort; periodic sync will retry. */ }
        }, delay);
        timer?.unref?.(); return timer;
      });
    }
  };
}
export const deferredPointsSync = createDeferredPointsSync();

// Updating the wallet is independent of whether the task earned a reward.
export async function refreshPointsFromApi({
  reason = 'task',
  timeoutMs = POINTS_SYNC_TIMEOUT_MS,
  readSnapshot = readApiPointsSummary,
  loadConfig = readConfig,
  saveConfig = writeConfig,
  logger = console
} = {}) {
  const controller = new AbortController();
  let timer;
  try {
    const config = await loadConfig();
    const timezone = config.timezone || config.tasks?.creality?.timezone || 'Europe/Madrid';
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error('Tiempo máximo de consulta de puntos agotado.'));
      }, timeoutMs);
    });
    const snapshot = await Promise.race([
      readSnapshot({ timezone, fullHistory: false, signal: controller.signal }),
      timeout
    ]);
    if (snapshot?.status !== 'current' || !Number.isFinite(snapshot.total)) {
      logger.warn(`[points-sync] ${reason} · API no disponible; se conservan los últimos puntos.`);
      return { status: 'unavailable' };
    }

    // Load again after the network request to preserve concurrent task/config changes.
    const freshConfig = await loadConfig();
    if (Date.parse(freshConfig.points?.updatedAt || '') > Date.parse(snapshot.updatedAt || '')) {
      return { status: 'superseded' };
    }
    freshConfig.points = mergePointsState(freshConfig.points, snapshot);
    await saveConfig(freshConfig);
    logger.info(`[points-sync] ${reason} · API · saldo y movimientos actualizados.`);
    return { status: 'current' };
  } catch {
    logger.warn(`[points-sync] ${reason} · No se pudieron actualizar los puntos; se conservan los últimos datos.`);
    return { status: 'unavailable' };
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
