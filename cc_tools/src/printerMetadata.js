import { apiPost, apiSessionState } from './apiSession.js';
import { readConfig, writeConfig } from './storage.js';
import { parsePrinterResponse, LIMIT_DEVICE_LIST_PATH } from './finishPrintDiscovery.js';
import { normalizeFinishPrintProfiles } from './finishPrintProfiles.js';
import { syncPrinterProfile, mergePrinterInventory } from '../public/assets/printerIdentity.js';

export function syncConfiguredPrinterMetadata(task, inventory) {
  const before = JSON.stringify(task);
  task.printerProfiles = normalizeFinishPrintProfiles(task).map(profile => syncPrinterProfile(profile, inventory));
  const active = task.printerProfiles.find(profile => profile.id === task.activePrinterProfileId);
  const synced = syncPrinterProfile(active || task, inventory);
  for (const key of ['printerName','printerDeviceName','printerDeviceId','printerTelemetryId','printerInterName','printerDeviceType','printerImageUrl']) {
    if (synced[key] !== undefined) task[key] = synced[key];
  }
  if (task.pendingVerification) {
    const pending = task.pendingVerification;
    const updated = syncPrinterProfile({ printerName: pending.printerName, printerDeviceName: pending.deviceName }, inventory);
    if (updated.printerName) pending.printerName = updated.printerName;
  }
  return JSON.stringify(task) !== before;
}

export function createPrinterMetadataSync({ post = apiPost, read = readConfig, write = writeConfig,
  session = apiSessionState, now = Date.now, ttl = 300000 } = {}) {
  let cached = [], checkedAt = -Infinity, accountId = '', running;
  return {
    observe(inventory) {
      const current = session();
      if (!current.available || !accountId || String(current.userId) !== accountId) return;
      cached = mergePrinterInventory([...cached, ...inventory]);
      // Partial observations do not postpone the next complete inventory query.
    },
    async refresh({ force = false } = {}) {
    const config = await read(), current = session();
    if (!current.available || !current.userId || String(config.crealityProfile?.userId || '') !== String(current.userId)) return [];
    if (running) return running;
    running = (async () => {
      const id = String(current.userId);
      if (accountId !== id) { cached = []; checkedAt = -Infinity; accountId = id; }
      if (force || now() - checkedAt >= ttl) {
        const response = await post(LIMIT_DEVICE_LIST_PATH, {});
        if (!response.ok || !Array.isArray(response.result?.limitList)) return [];
        cached = parsePrinterResponse({ code: 0, result: response.result }); checkedAt = now();
      }
      const latest = await read(), after = session();
      if (!after.available || String(after.userId) !== id || String(latest.crealityProfile?.userId || '') !== id) return [];
      if (syncConfiguredPrinterMetadata(latest.tasks.finishPrint, cached)) await write(latest);
      return cached;
    })();
    try { return await running; } finally { running = null; }
  } };
}
export const printerMetadataSync = createPrinterMetadataSync();
