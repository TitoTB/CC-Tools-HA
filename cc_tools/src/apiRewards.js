import { apiPost } from './apiSession.js';
import { findIncentiveTaskRecord, progressFromIncentiveTaskRecord, compareIncentiveProgress } from './incentiveTasks.js';

export async function apiProgress(title) {
  const response = await apiPost('/api/cxy/v2/task/taskResponse', { page: 1, pageSize: 100, rewardType: 1 });
  const match = response.ok ? findIncentiveTaskRecord(response.result, title) : null;
  return progressFromIncentiveTaskRecord(match?.record, title);
}

export async function apiRewardAfter(title, before) {
  let after = null;
  for (const delay of [0, 3000, 5000]) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    after = await apiProgress(title);
    if (after?.done > before.done) break;
  }
  return compareIncentiveProgress(before, after);
}
