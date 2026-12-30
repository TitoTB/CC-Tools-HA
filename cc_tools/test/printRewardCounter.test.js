import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { dailyPrintRewardCount, localDateKey, mergePointsState, mergePointTransactions } from '../src/pointsCounter.js';
import { buildHomeAssistantState } from '../src/homeAssistantApi.js';
import { commentBadgeCount } from '../src/commentDailyProgress.js';
import { effectiveCommentCounts } from '../src/modelCommentTask.js';

const now = new Date('2026-12-01T10:00:00Z');
const rewards = { source: 'api-history', date: '2026-12-01', timezone: 'Europe/Madrid', count: 3, updatedAt: now.toISOString() };

test('conserva el contador API en consultas fallidas y lecturas de navegador posteriores', () => {
  const points = { total: 100, printRewards: rewards };
  for (const snapshot of [
    { status: 'unavailable' },
    { status: 'current', total: 105, date: rewards.date, updatedAt: now.toISOString(), transactions: [] }
  ]) {
    const updated = mergePointsState(points, snapshot);
    assert.equal(dailyPrintRewardCount(updated, { now }, 0), 3);
  }
});

test('no reutiliza recompensas de ayer, de otra zona horaria ni valores inválidos', () => {
  for (const printRewards of [
    undefined, { ...rewards, date: '2026-11-30' }, { ...rewards, timezone: 'UTC' },
    { ...rewards, count: -1 }, { ...rewards, count: 1.5 }, { ...rewards, source: 'browser' }
  ]) {
    assert.equal(dailyPrintRewardCount({ printRewards }, { now }, 2), 2);
  }
});

test('migra movimientos sin ID sin duplicarlos al sincronizar los originales identificados', () => {
  const anonymous = { date: '2026-12-01', time: '11:00:00', amount: 5, type: 'Enviar una impresión', sourceType: 'Finish a Print' };
  const identified = [{ ...anonymous, id: 'one' }, { ...anonymous, id: 'two' }];
  for (const transactions of [
    mergePointTransactions([anonymous], identified),
    mergePointTransactions(identified, [anonymous, ...identified])
  ]) {
    assert.equal(transactions.length, 2);
    assert.deepEqual(transactions.map(item => item.id).sort(), ['one', 'two']);
  }
});

test('la interfaz y Home Assistant reciben las recompensas API aunque los registros locales estén a cero', () => {
  const today = localDateKey(new Date(), 'Europe/Madrid');
  const source = fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  const start = source.indexOf('function buildDailyCounters(');
  const end = source.indexOf('\nfunction buildSchedulePreview(', start);
  const context = vm.createContext({
    dailyPrintRewardCount, commentBadgeCount, effectiveCommentCounts, countTodayRuns: () => 0,
    countCheckinRun() {}, countCreditedFinishPrintRun() {}, countDownloadedDesigns() {},
    countCreditedComments() {}, countConsumedBoosts() {}, countActedDesigns() {}
  });
  vm.runInContext(source.slice(start, end), context);
  const config = {
    timezone: 'Europe/Madrid', points: { total: 100, printRewards: { ...rewards, date: today } },
    tasks: Object.fromEntries(['creality', 'finishPrint', 'modelDownloads', 'comments', 'modelBoosts', 'modelLikes', 'modelCollections'].map(id => [id, {}]))
  };
  const dailyCounters = context.buildDailyCounters(config, []);
  assert.equal(dailyCounters.finishPrint, 3);
  assert.equal(buildHomeAssistantState({ config, dailyCounters }).tasks.print.dailyCount, 3);
  config.crealityProfile = {userId:'42'};
  config.tasks.comments = {timezone:'Europe/Madrid',textDailyLimit:1,imageDailyLimit:0,dailyLimit:1,
    dailyProgress:{userId:'42',timezone:'Europe/Madrid',date:today,checkedAt:new Date().toISOString(),text:{done:1,valid:1}}};
  const synchronized = context.buildDailyCounters(config, []);
  assert.equal(synchronized.comments, 1);
  assert.equal(buildHomeAssistantState({config,dailyCounters:synchronized}).tasks.comments.dailyCount, 1);
});
