export function isManualPrintCancellation(run) {
  return run?.taskId === 'finishPrint' && run.source === 'manual'
    && ['stop', 'kill'].includes(run.details?.controlAction)
    && ['failed', 'cancelled'].includes(run.status);
}

export function normalizePrintCancellations(runs) {
  let changed = 0;
  for (const run of runs) {
    if (!isManualPrintCancellation(run) || run.status === 'cancelled') continue;
    run.status = 'cancelled';
    run.details = { ...run.details, cancellationReason: 'manual', previousStatus: 'failed' };
    changed++;
  }
  return changed;
}
