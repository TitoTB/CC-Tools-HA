function printId(run) {
  const value = run.details?.printId || run.details?.printRecord?.printId;
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

function finalPrintRun(run) {
  if (run.taskId !== 'finishPrint' || !['success', 'failed', 'cancelled'].includes(run.status) || !printId(run)) return false;
  const details = run.details || {};
  if (details.rewardVerification?.status === 'pending') return false;
  return details.printPhase === 'result' || details.printRecord?.completed === true || details.printRecord?.failed === true
    || details.controlAction === 'stop' || details.controlAction === 'kill';
}

// Only the matching print ID can settle the reward of a submitted job. Keep
// printRecord on the final entry so starts and credited prints remain distinct.
export function reconcilePrintRunRewards(runs = []) {
  const results = new Map();
  for (const run of runs) {
    if (!finalPrintRun(run)) continue;
    const id = printId(run);
    const previous = results.get(id);
    if (!previous || Date.parse(run.finishedAt || run.createdAt) > Date.parse(previous.finishedAt || previous.createdAt)) results.set(id, run);
  }
  let changed = 0;
  for (const run of runs) {
    if (run.taskId !== 'finishPrint' || run.status !== 'success' || !run.details?.printId
      || run.details.printRecord || run.details.printPhase === 'result') continue;
    const result = results.get(printId(run));
    if (!result || result === run) continue;
    if (run.details.printerProfileId && result.details.printerProfileId
      && run.details.printerProfileId !== result.details.printerProfileId) continue;
    const finishedAt = result.finishedAt || result.createdAt || '';
    if (Date.parse(finishedAt) < Date.parse(run.startedAt || run.finishedAt || run.createdAt)) continue;
    const rewardVerification = {
      ...run.details.rewardVerification,
      ...result.details.rewardVerification,
      status: result.details.rewardVerification?.status || 'unverified'
    };
    const printResolution = {
      printId: printId(run), runId: result.id || '', status: result.status,
      message: result.message || '', finishedAt
    };
    if (JSON.stringify(run.details.rewardVerification) === JSON.stringify(rewardVerification)
      && JSON.stringify(run.details.printResolution) === JSON.stringify(printResolution)) continue;
    run.details.rewardVerification = rewardVerification;
    run.details.printResolution = printResolution;
    changed++;
  }
  return changed;
}
