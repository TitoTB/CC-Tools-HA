import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startApiPrint } from '../src/apiPrint.js';
import { readPrintIntent } from '../src/apiPrintIntents.js';

const payload = { deviceName: 'test-printer', gcodeId: 'test-gcode', taskName: 'test.gcode', printCount: 1 };
const callbacks = {
  validateCheck: (response) => assert.equal(response.result.printable, 1),
  validateTask: (response) => response.result,
  parseRecord: (response) => response.result,
  progress: async () => ({ found: true, done: 0, valid: 10 })
};

test('envío confirmado por API se recupera sin iniciar otra impresión', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-print-test-'));
  let starts = 0;
  const options = { ...callbacks, directory, post: async (endpoint, body) => {
    if (endpoint.endsWith('checkGcodePrintDevice')) { assert.deepEqual(body, { dn: payload.deviceName, selectedGcodeId: payload.gcodeId }); return { ok: true, result: { printable: 1 } }; }
    if (endpoint.endsWith('addSingleTask')) { starts++; assert.deepEqual(body, payload); return { ok: true, result: { printId: 'print', taskId: 'task' } }; }
    return { ok: true, result: { completed: false, failed: false } };
  } };
  try {
    const first = await startApiPrint(payload, options);
    assert.equal(first.execution.channel, 'api');
    assert.equal(first.printId, 'print');
    const recovered = await startApiPrint(payload, options);
    assert.equal(recovered.recoveredSubmission, true);
    assert.equal(starts, 1);
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

test('respuesta perdida bloquea duplicados incluso en otro intento', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-print-test-'));
  let starts = 0;
  const options = { ...callbacks, directory, post: async (endpoint) => {
    if (endpoint.endsWith('checkGcodePrintDevice')) return { ok: true, result: { printable: 1 } };
    if (endpoint.endsWith('addSingleTask')) starts++;
    return { ok: false, reason: 'NETWORK_ERROR' };
  } };
  try {
    await assert.rejects(startApiPrint(payload, options), { code: 'FINISH_PRINT_SUBMISSION_UNCERTAIN' });
    await assert.rejects(startApiPrint(payload, options), { code: 'FINISH_PRINT_SUBMISSION_UNCERTAIN' });
    assert.equal(starts, 1);
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

for (const rejection of [{ ok: false, reason: 'API_ERROR', code: 400 }, { ok: true, result: { errCode: 7 } }]) {
  test(`un rechazo explícito ${JSON.stringify(rejection)} no deja un envío incierto permanente`, async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-print-rejected-'));
    try {
      const options = { ...callbacks, directory, post: async (endpoint) => endpoint.endsWith('checkGcodePrintDevice')
        ? { ok: true, result: { printable: 1 } } : rejection };
      await assert.rejects(startApiPrint(payload, options), { code: 'FINISH_PRINT_TASK_REJECTED' });
      assert.equal(await readPrintIntent(payload.deviceName, directory), null);
    } finally { await fs.rm(directory, { recursive: true, force: true }); }
  });
}
