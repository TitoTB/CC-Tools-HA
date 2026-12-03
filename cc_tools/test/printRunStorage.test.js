import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-print-run-history-'));
process.env.CCTOOLS_DATA_DIR = directory;
const { appendRun, readRuns } = await import('../src/storage.js');
after(async () => { await fs.rm(directory, { recursive: true, force: true }); });

const initial = () => ({
  id: 'start-1', taskId: 'finishPrint', status: 'success', message: 'Impresión iniciada: fixture.gcode',
  finishedAt: '2026-12-02T18:44:00Z',
  details: { printId: 'print-1', rewardVerification: { status: 'pending' } }
});
const final = () => ({
  id: 'end-1', taskId: 'finishPrint', status: 'success', finishedAt: '2026-12-02T19:04:00Z',
  details: { printRecord: { printId: 'print-1', completed: true }, rewardVerification: { status: 'credited' } }
});

test('corrige los registros antiguos al leerlos y guarda la resolución en disco', async () => {
  await fs.writeFile(path.join(directory, 'runs.json'), JSON.stringify([final(), initial()]));
  const runs = await readRuns();
  assert.equal(runs.find(run => run.id === 'start-1').details.rewardVerification.status, 'credited');
  const stored = JSON.parse(await fs.readFile(path.join(directory, 'runs.json'), 'utf8'));
  assert.equal(stored.find(run => run.id === 'start-1').details.printResolution.runId, 'end-1');
  assert.equal(stored.length, 2);
});

test('añadir el resultado actualiza el inicio atómicamente sin perder otros logs concurrentes', async () => {
  await fs.writeFile(path.join(directory, 'runs.json'), JSON.stringify([initial()]));
  await Promise.all([
    appendRun(final()),
    appendRun({ id: 'other', taskId: 'comments', status: 'success', details: {} })
  ]);
  const runs = await readRuns();
  assert.equal(runs.length, 3);
  assert.equal(runs.find(run => run.id === 'start-1').details.rewardVerification.status, 'credited');
  assert.ok(runs.some(run => run.id === 'other'));
});
