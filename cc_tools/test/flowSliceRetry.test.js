import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createFlowSliceRetry, flowSliceRetryDelay } from '../src/flowSliceRetry.js';
import { delayPendingTaskPlan } from '../src/scheduler.js';

const rejected = { ok: false, reason: 'API_ERROR', code: 400006,
  diagnostic: { endpoint: '/api/cxy/v3/model/generalSlice', method: 'POST', httpStatus: 200, responseCode: 400006,
    reason: 'API_ERROR', serverMessage: 'deducir derecho de usuario rong', requestId: 'test-request-id' } };
async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-slice-retry-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  let time = Date.parse('2026-12-30T12:00:00Z'), userId = '42', calls = 0;
  const options = { directory, account: () => userId, now: () => time };
  return { directory, service: createFlowSliceRetry(options), restart: () => createFlowSliceRetry(options),
    advance: ms => { time += ms; }, account: id => { userId = id; }, calls: () => calls,
    reject: async () => { calls++; return rejected; }, accept: async () => { calls++; return { ok: true, result: { id: 'a'.repeat(24) } }; } };
}

test('normal mode ignores a legacy accelerated cooldown and records its own deadline if the server still rejects it', async t => {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.directory,'flowslicer-retry.json'), JSON.stringify({version:1,accounts:{'42':{failures:4,retryAt:Date.parse('2026-12-30T18:00:00Z')}}}));
  await f.service.assertAvailable();
  const accelerated = createFlowSliceRetry({directory:f.directory,account:()=> '42',now:()=>Date.parse('2026-12-30T12:00:00Z'),isSpeedUp:true});
  await assert.rejects(accelerated.assertAvailable(), {code:'FLOWSLICER_SLICE_COOLDOWN'});
  await assert.rejects(f.service.submit(async (_path,body) => {
    assert.equal(body.isSpeedUp,false);return rejected;
  },{}), error => error.code==='FLOWSLICER_ENTITLEMENT_REJECTED' && error.technical.failureCount===1);
  const stored = JSON.parse(await fs.readFile(path.join(f.directory,'flowslicer-retry.json'),'utf8'));
  assert.equal(stored.accounts['42'].isSpeedUp,false);
  await assert.rejects(f.restart().assertAvailable(), {code:'FLOWSLICER_SLICE_COOLDOWN'});
});

test('400006 has an explicit non-quota-assuming diagnostic and a one-hour persisted account deadline', async t => {
  const f = await fixture(t);
  await assert.rejects(f.service.submit(f.reject, { fileKey: 'private-test-file' }), error => {
    assert.equal(error.code, 'FLOWSLICER_ENTITLEMENT_REJECTED');
    assert.equal(error.retryAt, '2026-12-30T13:00:00.000Z');
    assert.equal(error.technical.api.requestId, 'test-request-id');
    assert.equal(error.technical.quotaExhaustedConfirmed, false);
    assert.equal(error.actionExecuted, false);
    assert.equal(error.diagnostic.technical.noPrintSubmitted, true);
    assert.equal(JSON.stringify(error.technical).includes('private-test-file'), false);
    return true;
  });
  await assert.rejects(f.restart().assertAvailable(), { code: 'FLOWSLICER_SLICE_COOLDOWN' });
  await assert.rejects(f.restart().submit(f.reject, {}), { code: 'FLOWSLICER_SLICE_COOLDOWN' });
  assert.equal(f.calls(), 1);
});

test('repeated server rejections back off 1, 2, 4 and 6 hours; success resets the sequence', async t => {
  const f = await fixture(t);
  for (const hours of [1, 2, 4, 6, 6]) {
    await assert.rejects(f.service.submit(f.reject, {}), { code: 'FLOWSLICER_ENTITLEMENT_REJECTED' });
    f.advance(hours * 3600000 - 1);
    await assert.rejects(f.service.assertAvailable(), { code: 'FLOWSLICER_SLICE_COOLDOWN' });
    f.advance(1); await f.service.assertAvailable();
  }
  await f.service.submit(f.accept, {});
  await assert.rejects(f.service.submit(f.reject, {}), error => error.technical.failureCount === 1);
  assert.equal(flowSliceRetryDelay(100), 6 * 3600000);
});

test('the cooldown belongs to the account, not to the device or a different user', async t => {
  const f = await fixture(t);
  await assert.rejects(f.service.submit(f.reject, { deviceName: 'one' }));
  await assert.rejects(f.service.submit(f.reject, { deviceName: 'two' }), { code: 'FLOWSLICER_SLICE_COOLDOWN' });
  f.account('99'); await f.service.assertAvailable(); await f.service.submit(f.accept, {});
  f.account('42'); await assert.rejects(f.service.assertAvailable(), { code: 'FLOWSLICER_SLICE_COOLDOWN' });
  assert.equal(f.calls(), 2);
});

test('concurrent requests cannot both consume a rejected entitlement', async t => {
  const f = await fixture(t);
  const results = await Promise.allSettled([f.service.submit(f.reject, {}), f.service.submit(f.reject, {})]);
  assert.deepEqual(results.map(r => r.reason.code), ['FLOWSLICER_ENTITLEMENT_REJECTED', 'FLOWSLICER_SLICE_COOLDOWN']);
  assert.equal(f.calls(), 1);
});

test('unrelated network/session/API errors do not acquire a misleading entitlement cooldown', async t => {
  const f = await fixture(t);
  for (const response of [{ ok: false, reason: 'NETWORK_ERROR' }, { ok: false, reason: 'LOGIN_REQUIRED', code: 4 }, { ok: false, reason: 'API_ERROR', code: 1 }]) {
    assert.equal(await f.service.submit(async () => response, {}), response);
    await f.service.assertAvailable();
  }
});

test('damaged retry storage never permits a new slicing submission', async t => {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.directory, 'flowslicer-retry.json'), '{broken');
  await assert.rejects(f.service.submit(f.reject, {}), { code: 'FLOWSLICER_RETRY_STATE_UNAVAILABLE' });
  assert.equal(f.calls(), 0);
});

test('delaying the scheduled slot preserves its cursor and completed count', () => {
  const task = { printPlan: ['2026-12-30T12:00:00Z', '2026-12-30T12:30:00Z'], printPlanCursor: 0, printPlanDoneCount: 0 };
  delayPendingTaskPlan(task, 'finishPrint', '2026-12-30T13:00:00Z');
  assert.equal(task.printPlanCursor, 0);
  assert.equal(task.printPlanDoneCount, 0);
  assert.equal(task.nextRunAt, '2026-12-30T13:00:00.000Z');
  assert.equal(task.printPlan[1], '2026-12-30T13:30:00.000Z');
});
