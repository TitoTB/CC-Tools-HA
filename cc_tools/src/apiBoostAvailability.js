import { apiPost } from './apiSession.js';

let pending = null;
let cached = null;
let lastAttemptAt = 0;

export async function readApiBoostAvailability() {
  if (pending) return pending;
  if (Date.now() - lastAttemptAt < 60000) return cached;
  lastAttemptAt = Date.now();
  pending = (async () => {
    const response = await apiPost('/api/cxy/v2/boost/list', { page: 1, pageSize: 1, state: 1 });
    const count = response.result?.count;
    if (!response.ok || count === null || count === undefined || !Number.isInteger(Number(count)) || Number(count) < 0) { cached = null; return null; }
    cached = { ticketsAvailable: Number(count), checkedAt: new Date().toISOString(), channel: 'api' };
    return cached;
  })().finally(() => { pending = null; });
  return pending;
}
