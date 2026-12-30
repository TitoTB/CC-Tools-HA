import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
const now = '2026-12-30T14:45:00Z';
class PreviewDate extends Date {
  constructor(...args) { super(...(args.length ? args : [now])); }
}
const context = vm.createContext({
  Date: PreviewDate, Intl,
  normalizeFinishPrintProfiles: () => [], addPlannedTaskItems() {},
  todayDownloadEvents: () => [], todayCommentEvents: () => [],
  effectiveCommentCounts: () => ({}), buildCommentKindPlan: () => [],
  countCheckinRun: () => 0, countConsumedBoosts: () => 0, countActedDesigns: () => 0,
  applyPreviewAutomationGap: items => items
});
for (const name of ['buildSchedulePreview', 'addSingleScheduleItem', 'dayKey']) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0);
  vm.runInContext(source.slice(start, source.indexOf('\n}', start) + 2), context);
}
function preview(runs = [], task = {}) {
  return context.buildSchedulePreview({ tasks: {
    creality: {}, finishPrint: {}, modelDownloads: {}, comments: {},
    modelBoosts: {}, modelLikes: {}, modelCollections: {},
    madeToShine: { enabled: true, timezone: 'Europe/Madrid', nextRunAt: '2026-12-31T07:00:00Z', ...task }
  } }, runs);
}
const completed = {
  taskId: 'madeToShine', status: 'success', finishedAt: '2026-12-30T07:11:31Z',
  details: { complete: true, inspect: false }
};

test('shows today’s completed Made to Shine execution, without tomorrow’s pending execution', () => {
  const items = preview([completed]);
  assert.equal(items.length, 1);
  assert.equal(items[0].taskId, 'madeToShine');
  assert.equal(items[0].status, 'done');
  assert.equal(items[0].runAt, completed.finishedAt);
  assert.equal(items[0].detail, 'Ejecución de hoy');
});

test('does not mistake an inspection, failure, incomplete run or yesterday’s run for completion', () => {
  for (const run of [
    { ...completed, details: { inspect: true } },
    { ...completed, status: 'error' },
    { ...completed, details: { complete: false } },
    { ...completed, finishedAt: '2026-12-29T07:11:31Z' }
  ]) assert.equal(preview([run]).length, 0);
  assert.equal(preview().length, 0);
  assert.equal(preview([completed], { enabled: false }).length, 0);
});

test('keeps today’s pending execution and uses the configured local day for completed runs', () => {
  const items = preview([], { nextRunAt: '2026-12-30T16:00:00Z' });
  assert.equal(items.length, 1);
  assert.equal(items[0].status, 'pending');
  const nearMidnight = preview([{ ...completed, finishedAt: '2026-12-29T23:11:31Z' }]);
  assert.equal(nearMidnight.length, 1);
  assert.equal(nearMidnight[0].status, 'done');
});
