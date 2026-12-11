import test from 'node:test';
import assert from 'node:assert/strict';
import { runApiCheckin } from '../src/apiCheckin.js';
import { apiPost, rememberApiSession, clearApiSession } from '../src/apiSession.js';

const now = new Date('2026-12-11T08:36:50Z');
const today = Date.parse('2026-12-11T00:00:00+01:00') / 1000;
const previous = { checkinDay: today - 86400 };
function fixture({ submission = { ok: true, result: { hasDid: false, rewards: [{ rewardType: 2, rewardValue: 1 }] } },
  before = { hasDid: false, lastCheckin: previous }, after = { hasDid: true }, history = [], delayed = false } = {}) {
  const calls = [];
  let reads = 0;
  const post = async (endpoint, body) => {
    calls.push({ endpoint, body });
    if (endpoint.endsWith('/getLastCheckin')) return { ok: true, result: ++reads === 1 ? before : after };
    if (endpoint.endsWith('/checkinV2')) return submission;
    if (endpoint.endsWith('/checkinV2History')) return { ok: true, result: { checkinDays: delayed && reads < 3 ? [] : history } };
    assert.fail(endpoint);
  };
  return { calls, post, now, sleep: async () => {} };
}

test('check-in uses the captured web host, empty JSON and no redirects; other actions keep their API host', async t => {
  rememberApiSession({ __cxy_token_: 'test-only', __cxy_uid_: '123', __cxy_timezone_: '3600' });
  t.after(clearApiSession);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url: new URL(url), options });
    return new Response(JSON.stringify({ code: 0, msg: 'ok', result: {} }));
  });
  for (const suffix of ['getLastCheckin', 'checkinV2', 'checkinV2History']) {
    const response = await apiPost(`/api/cxy/v2/task/${suffix}`);
    const call = calls.at(-1);
    assert.equal(call.url.hostname, 'www.crealitycloud.com');
    assert.equal(call.options.body, '{}');
    assert.equal(call.options.headers.origin, 'https://www.crealitycloud.com');
    assert.equal(call.options.headers.__cxy_timezone_, '3600');
    assert.equal(call.options.redirect, 'error');
    assert.equal(response.diagnostic.serviceHost, 'www.crealitycloud.com');
  }
  await apiPost('/api/cxy/v3/model/modelGroupDetail', { id: 'a'.repeat(24) });
  assert.equal(calls.at(-1).url.hostname, 'api.crealitycloud.com');
});

test('accepted HAR submission with hasDid false succeeds when subsequent status confirms today', async () => {
  const state = fixture();
  const result = await runApiCheckin(state);
  assert.equal(result.checkin.status, 'completed_now');
  assert.equal(result.checkin.confirmationSource, 'status');
  assert.equal(state.calls.filter(call => call.endpoint.endsWith('/checkinV2')).length, 1);
});

test('history confirms today even while hasDid remains false, including delayed propagation', async () => {
  for (const delayed of [false, true]) {
    const state = fixture({ after: { hasDid: false, lastCheckin: previous }, history: [{ checkinDay: today }], delayed });
    const result = await runApiCheckin(state);
    assert.equal(result.checkin.confirmationSource, 'history');
    assert.equal(result.trace.history.foundToday, true);
    assert.equal(state.calls.filter(call => call.endpoint.endsWith('/checkinV2')).length, 1);
    const range = state.calls.find(call => call.endpoint.endsWith('/checkinV2History')).body;
    assert.ok(range.begin <= today && range.end >= today);
  }
});

test('same-day last record prevents duplicate submission even when hasDid is false', async () => {
  const state = fixture({ before: { hasDid: false, lastCheckin: { checkinDay: today } } });
  const result = await runApiCheckin(state);
  assert.equal(result.checkin.status, 'already_done');
  assert.equal(state.calls.length, 1);
});

test('explicit invalid-parameter rejection is distinguished from an uncertain result and not replayed', async () => {
  const state = fixture({ submission: { ok: false, reason: 'API_ERROR', code: 1, message: 'Invalid Parameter' }, after: { hasDid: false } });
  const result = await runApiCheckin(state);
  assert.equal(result.diagnostic.code, 'CHECKIN_API_REJECTED');
  assert.match(result.diagnostic.message, /parámetros inválidos/);
  assert.equal(state.calls.length, 3);
});

test('lost submission response can be confirmed by history without repeating the mutation', async () => {
  const state = fixture({ submission: { ok: false, reason: 'NETWORK_ERROR' }, after: { hasDid: false }, history: [{ checkinDay: today }] });
  const result = await runApiCheckin(state);
  assert.equal(result.checkin.success, true);
  assert.equal(state.calls.filter(call => call.endpoint.endsWith('/checkinV2')).length, 1);
});

test('yesterday and tomorrow do not confirm today; accepted submission alone never claims success', async () => {
  const state = fixture({ after: { hasDid: false }, history: [previous, { checkinDay: today + 86400 }] });
  const result = await runApiCheckin(state);
  assert.equal(result.checkin.success, false);
  assert.equal(result.diagnostic.code, 'CHECKIN_API_RESULT_UNCONFIRMED');
  assert.equal(state.calls.filter(call => call.endpoint.endsWith('/checkinV2')).length, 1);
});

test('timezone is respected across UTC midnight and DST changes', async () => {
  for (const [timestamp, checkinDay, timezone] of [
    ['2026-12-10T23:30:00Z', today, 'Europe/Madrid'],
    ['2026-03-29T22:30:00Z', Date.parse('2026-03-30T00:00:00+02:00') / 1000, 'Europe/Madrid'],
    ['2026-12-11T02:00:00Z', Date.parse('2026-12-10T00:00:00-05:00') / 1000, 'America/New_York']
  ]) {
    const state = fixture({ before: { hasDid: false, lastCheckin: { checkinDay } } });
    const result = await runApiCheckin({ ...state, now: new Date(timestamp), timezone });
    assert.equal(result.checkin.status, 'already_done');
    assert.equal(state.calls.length, 1);
  }
});

test('unavailable initial state permits fallback before any submission', async () => {
  const result = await runApiCheckin({ now, post: async () => ({ ok: false, reason: 'NO_SESSION' }) });
  assert.equal(result.fallback, true);
  assert.equal(result.trace.submission, undefined);
});
