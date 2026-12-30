import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { captureSessionProfileResponse } from '../src/sessionProfileResponse.js';
import { profileSessionState, sessionCheckOutcome } from '../src/browserManager.js';
import { recordLoginConfirmationError } from '../src/loginDiagnostics.js';

function fixture() {
  const page = new EventEmitter(), timers = new Map();
  let time = 0, sequence = 0;
  const capture = captureSessionProfileResponse(page, { now: () => time,
    setTimer: (fn, delay) => { const id = ++sequence; timers.set(id, { fn, at: time + delay }); return id; },
    clearTimer: id => timers.delete(id) });
  return { page, capture, timers,
    advance(ms) { time += ms; for (const [id, timer] of [...timers]) if (timer.at <= time) { timers.delete(id); timer.fn(); } },
    response(url = 'https://www.crealitycloud.com/api/cxy/v3/user/getInfo') { const response = { url: () => url }; page.emit('response', response); return response; } };
}

test('slow navigation never consumes the 45-second response window, and early responses are retained', async () => {
  const f = fixture();
  f.advance(7000);
  assert.equal(f.timers.size, 0);
  const response = f.response();
  f.advance(60000);
  assert.equal(await f.capture.wait(), response);
  assert.equal(f.timers.size, 0);
  assert.equal(f.capture.diagnostic().responseObservedAfterMs, 7000);
  f.capture.stop();
  assert.equal(f.page.listenerCount('response'), 0);
});

test('a profile received eight seconds after slow navigation confirms without waiting for the deadline', async () => {
  const f = fixture(); f.advance(61500);
  const waiting = f.capture.wait();
  f.advance(8000);
  const response = f.response();
  assert.equal(await waiting, response);
  assert.equal(f.timers.size, 0);
  assert.equal(f.capture.diagnostic().navigationElapsedMs, 61500);
  f.capture.stop();
});

test('missing responses remain inconclusive only after the complete post-navigation margin', async () => {
  const f = fixture(); f.advance(30000);
  const waiting = f.capture.wait(); let settled = false;
  waiting.then(() => { settled = true; });
  f.advance(44999); await Promise.resolve();
  assert.equal(settled, false);
  f.advance(1);
  assert.equal(await waiting, null);
  assert.equal(sessionCheckOutcome('unknown').allowTask, false);
  f.capture.stop();
});

test('only the exact official profile endpoint can satisfy the check', async () => {
  const f = fixture(); const waiting = f.capture.wait();
  f.response('https://example.com/api/cxy/v3/user/getInfo');
  f.response('https://www.crealitycloud.com/api/cxy/v3/user/getInfoExtra');
  assert.equal(f.timers.size, 1);
  const expected = f.response('https://api.crealitycloud.com/api/cxy/v3/user/getInfo');
  assert.equal(await waiting, expected);
  f.capture.stop();
});

test('closing or abandoning the page releases listeners and an outstanding response wait', async () => {
  for (const close of [false, true]) {
    const f = fixture(); const waiting = f.capture.wait();
    if (close) f.page.emit('close'); else f.capture.stop();
    assert.equal(await waiting, null);
    assert.equal(f.timers.size, 0);
    assert.equal(f.page.listenerCount('response'), 0);
    assert.equal(f.page.listenerCount('close'), 0);
  }
});

test('extending the wait never turns a logged-out or malformed response into authentication', () => {
  assert.equal(profileSessionState({ code: 4, result: null }, 200), 'logged_out');
  assert.equal(sessionCheckOutcome(profileSessionState({ code: 4, result: null }, 200)).allowTask, false);
  assert.equal(sessionCheckOutcome(profileSessionState({ code: 0, result: {} }, 200)).allowTask, false);
  assert.equal(profileSessionState({ code: 0, result: { profileUserInfo: { base: { userId: '42' } } } }, 200), 'authenticated');
});

test('login close errors are logged with structured diagnostic contents instead of object Object', async () => {
  const error = Object.assign(new Error('Creality Cloud no respondió al comprobar la sesión.'), {
    code: 'SESSION_CHECK_UNAVAILABLE', technical: { stage: 'profile-check', responseWaitMs: 45000, navigationElapsedMs: 32000 } });
  const runs = [];
  const diagnostic = await recordLoginConfirmationError(error, { append: async run => runs.push(run), startedAt: '2026-12-30T10:00:00Z' });
  assert.equal(runs.length, 1);
  assert.equal(runs[0].taskId, 'crealitySession');
  assert.equal(runs[0].source, 'login');
  assert.equal(runs[0].details.diagnostics[0], diagnostic);
  assert.match(diagnostic.technical, /"responseWaitMs":45000/);
  assert.doesNotMatch(diagnostic.technical, /\[object Object\]/);
});
