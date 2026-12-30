import { apiPost, apiSessionState } from './apiSession.js';
import { readConfig, writeConfig } from './storage.js';
import { findIncentiveTaskRecord, progressFromIncentiveTaskRecord } from './incentiveTasks.js';

const titles = { text: 'Comment on models', image: 'Image comments' };
export function commentProgressDay(timezone = 'Europe/Madrid', now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year:'numeric', month:'2-digit', day:'2-digit' })
    .formatToParts(now).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
export function currentCommentProgress(task, userId, now = new Date()) {
  const value = task?.dailyProgress, timezone = task?.timezone || 'Europe/Madrid';
  if (!userId || value?.userId !== String(userId) || value.timezone !== timezone
    || value.date !== commentProgressDay(timezone, now) || !Number.isFinite(Date.parse(value.checkedAt))
    || Date.parse(value.checkedAt) > now.getTime()) return null;
  return value;
}
function validCount(progress) {
  return progress && Number.isInteger(progress.done) && progress.done >= 0
    && Number.isInteger(progress.valid) && progress.valid > 0;
}
// Cloud progress is an absolute daily total. Never add it to local publications.
export function mergeDailyCommentCounts(local, task, userId, now = new Date()) {
  const progress = currentCommentProgress(task, userId, now);
  return Object.fromEntries(Object.keys(titles).map(kind => [kind,
    Math.max(Number(local?.[kind]) || 0, validCount(progress?.[kind]) ? Math.min(progress[kind].done, progress[kind].valid) : 0)]));
}
export function commentBadgeCount(counts, task = {}) {
  return Math.min(counts.text || 0, Math.max(0, Number(task.textDailyLimit) || 0))
    + Math.min(counts.image || 0, Math.max(0, Number(task.imageDailyLimit) || 0));
}

export function createCommentDailyProgressSync({ post = apiPost, read = readConfig, write = writeConfig,
  session = apiSessionState, now = () => new Date(), ttl = 300000 } = {}) {
  let running;
  return { async refresh({ force = false } = {}) {
    if (running) return running;
    running = (async () => {
      const config = await read(), current = session(), started = now();
      const userId = String(current.userId || '');
      if (!current.available || !userId || String(config.crealityProfile?.userId || '') !== userId) return null;
      const task = config.tasks.comments, timezone = task.timezone || 'Europe/Madrid';
      const existing = currentCommentProgress(task, userId, started);
      if (!force && existing && started - Date.parse(existing.checkedAt) < ttl) return existing;
      const response = await post('/api/cxy/v2/task/taskResponse', { page:1, pageSize:100, rewardType:1 }, { signal:AbortSignal.timeout(10000) });
      if (!response.ok) return null;
      const observed = {};
      for (const [kind, title] of Object.entries(titles)) {
        const match = findIncentiveTaskRecord(response.result, title);
        const progress = progressFromIncentiveTaskRecord(match?.record, title);
        if (validCount(progress)) observed[kind] = { done:Math.min(progress.done, progress.valid), valid:progress.valid };
      }
      if (!Object.keys(observed).length) return null;
      const latest = await read(), after = session(), finished = now();
      if (!after.available || String(after.userId) !== userId || String(latest.crealityProfile?.userId || '') !== userId
        || (latest.tasks.comments.timezone || 'Europe/Madrid') !== timezone
        || commentProgressDay(timezone, started) !== commentProgressDay(timezone, finished)) return null;
      const previous = currentCommentProgress(latest.tasks.comments, userId, finished);
      const snapshot = { text:observed.text || previous?.text || null, image:observed.image || previous?.image || null, userId, timezone,
        date:commentProgressDay(timezone, finished), checkedAt:finished.toISOString() };
      latest.tasks.comments.dailyProgress = snapshot;
      await write(latest);
      return snapshot;
    })();
    try { return await running; } finally { running = null; }
  } };
}
export const commentDailyProgressSync = createCommentDailyProgressSync();
