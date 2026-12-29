import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { t, html as localizeHtml, configureLanguage } from '../public/assets/i18n.js';
import { reconcilePrintRunRewards } from '../src/printRunHistory.js';
import { countCreditedFinishPrintRun, isFinishPrintStartRun } from '../src/finishPrintSelection.js';

const start = (id = 'print-1') => ({
  id: `start-${id}`, taskId: 'finishPrint', source: 'schedule', status: 'success',
  startedAt: '2026-12-02T18:44:00Z', finishedAt: '2026-12-02T18:44:10Z',
  message: 'Impresión iniciada: ejemplo.gcode',
  details: { printId: id, printerProfileId: 'printer-1', file: { name: 'ejemplo.gcode' },
    execution: { channel: 'api', label: 'API' }, rewardVerification: { status: 'pending', before: { done: 0 } } }
});
const end = (status = 'credited') => ({
  id: 'result-1', taskId: 'finishPrint', source: 'schedule', status: 'success', finishedAt: '2026-12-02T19:04:00Z',
  message: 'Impresión verificada: ejemplo.gcode acreditó la recompensa.',
  details: { printerProfileId: 'printer-1', printRecord: { printId: 'print-1', completed: true },
    execution: { channel: 'browser', label: 'Playwright' }, rewardVerification: { status, after: { done: 1 } } }
});

test('resuelve el inicio por printId sin cambiar su canal, fecha, mensaje ni contarlo dos veces', () => {
  const initial = start();
  const final = end();
  const runs = [final, initial];
  assert.equal(reconcilePrintRunRewards(runs), 1);
  assert.equal(initial.details.rewardVerification.status, 'credited');
  assert.equal(initial.details.rewardVerification.before.done, 0);
  assert.equal(initial.details.printResolution.runId, final.id);
  assert.equal(initial.details.printResolution.finishedAt, final.finishedAt);
  assert.equal(initial.details.execution.channel, 'api');
  assert.equal(initial.finishedAt, '2026-12-02T18:44:10Z');
  assert.equal(initial.message, 'Impresión iniciada: ejemplo.gcode');
  assert.equal(initial.details.printRecord, undefined);
  assert.equal(runs.reduce((count, run) => count + countCreditedFinishPrintRun(run), 0), 1);
  assert.equal(runs.filter(isFinishPrintStartRun).length, 1);
  assert.equal(reconcilePrintRunRewards(runs), 0);
});

test('no relaciona dos impresiones del mismo G-code con IDs distintos ni perfiles contradictorios', () => {
  const otherPrint = start('print-2');
  const otherPrinter = start();
  otherPrinter.details.printerProfileId = 'printer-2';
  assert.equal(reconcilePrintRunRewards([end(), otherPrint, otherPrinter]), 0);
  assert.equal(otherPrint.details.rewardVerification.status, 'pending');
  assert.equal(otherPrinter.details.rewardVerification.status, 'pending');
});

test('solo un resultado final resuelve la recompensa, sin usar errores de verificación intermedios', () => {
  const initial = start();
  const intermediate = { ...end(), status: 'error' };
  assert.equal(reconcilePrintRunRewards([intermediate, initial]), 0);
  const active = end('pending');
  assert.equal(reconcilePrintRunRewards([active, initial]), 0);
  const unrelated = { ...end(), taskId: 'comments' };
  assert.equal(reconcilePrintRunRewards([unrelated, initial]), 0);
});

test('refleja puntos no acreditados o sin verificar y una impresión fallida no queda pendiente', () => {
  for (const status of ['not_credited', 'unverified', 'already_completed']) {
    const initial = start();
    reconcilePrintRunRewards([end(status), initial]);
    assert.equal(initial.details.rewardVerification.status, status);
  }
  const initial = start();
  const failed = end();
  failed.status = 'failed';
  failed.details.printRecord = { printId: 'print-1', failed: true };
  delete failed.details.rewardVerification;
  reconcilePrintRunRewards([failed, initial]);
  assert.equal(initial.details.rewardVerification.status, 'unverified');
});

test('admite cierres sin registro de impresión sin convertirlos en un nuevo envío', () => {
  const initial = start();
  const closed = { ...end('unverified'), status: 'failed', details: {
    printId: 'print-1', printPhase: 'result', rewardVerification: { status: 'unverified' }
  } };
  assert.equal(reconcilePrintRunRewards([closed, initial]), 1);
  assert.equal(initial.details.rewardVerification.status, 'unverified');
  assert.equal(isFinishPrintStartRun(closed), false);
});

test('el resultado más reciente prevalece aunque el histórico no venga ordenado', () => {
  const initial = start();
  const older = { ...end('unverified'), id: 'old', finishedAt: '2026-12-02T19:00:00Z' };
  reconcilePrintRunRewards([older, initial, end()]);
  assert.equal(initial.details.rewardVerification.status, 'credited');
});

test('el badge del inicio muestra Puntos: Sí después de resolver el histórico', () => {
  const initial = start();
  reconcilePrintRunRewards([end(), initial]);
  const source = fs.readFileSync(new URL('../public/assets/app.js', import.meta.url), 'utf8');
  const begin = source.indexOf('function renderRunIndicators(');
  const finish = source.indexOf('\nfunction downloadVisibleLogs(', begin);
  const context = vm.createContext({ escapeHtml: String, t, html: localizeHtml });
  vm.runInContext(source.slice(begin, finish), context);
  const html = context.renderRunIndicators(initial);
  assert.match(html, /Puntos: Sí/);
  assert.match(html, /Canal: API/);
  assert.doesNotMatch(html, /Pendiente/);
  configureLanguage('en');
  try {
    const english = context.renderRunIndicators(initial);
    assert.match(english, /Points: Yes/);
    assert.match(english, /class="is-positive">Executed: Yes/);
    assert.match(english, /class="is-positive">Points: Yes/);
  } finally { configureLanguage('es'); }
});
