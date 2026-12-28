export const SHINE_YEAR = 2026;
export const SHINE_START = Date.parse('2026-12-20T16:00:00Z');
export const SHINE_END = Date.parse('2027-01-07T15:59:59Z');
export const shineDay = (time = Date.now()) => new Date(Number(time) + 8 * 3600000).toISOString().slice(0, 10);

// Select within the user's local window, but consume each UTC+8 round only once.
export function nextShineRun(task, now = Date.now()) {
  if (!task?.enabled) return '';
  now = Number(now instanceof Date ? now.getTime() : now);
  const end = Math.min(Number(task.eventEnd) || SHINE_END, SHINE_END);
  const start = Math.max(now + 60000, SHINE_START, Number(task.retryAt) || 0);
  const format = new Intl.DateTimeFormat('en-GB', {
    timeZone: task.timezone || 'Europe/Madrid', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  });
  for (let time = Math.ceil(start / 60000) * 60000; time < Math.min(end - 30000, start + 3 * 86400000); time += 60000) {
    const round = shineDay(time);
    if (round === task.doneDay || (round === task.attemptDay && Number(task.attempts) >= 3)) continue;
    if (shineDay(time + 30000) !== round) continue;
    const clock = format.format(new Date(time));
    const from = task.windowStart || '08:00', to = task.windowEnd || '22:00';
    const inside = from === to || (from < to ? clock >= from && clock < to : clock >= from || clock < to);
    if (inside) return new Date(time).toISOString();
  }
  return '';
}
