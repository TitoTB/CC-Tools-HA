import test from 'node:test';
import assert from 'node:assert/strict';
import { apiPost, apiGet, rememberApiSession, clearApiSession } from '../src/apiSession.js';
import { assertCommentValidation } from '../src/apiCommentImage.js';
import { tryApiBoost } from '../src/apiBoost.js';
import { runCrealityCheckin } from '../src/crealityTask.js';

function session(t, handler) {
  rememberApiSession({ __cxy_token_: 'session-token-fixture', __cxy_uid_: '123', __cxy_session_: 'session-fixture' });
  t.after(clearApiSession);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const endpoint = new URL(url).pathname;
    calls.push(endpoint);
    const payload = await handler(endpoint, JSON.parse(options.body || '{}'));
    return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  return calls;
}

test('HTTP 200 con código 1 conserva el motivo del servidor y no filtra credenciales ni el comentario', async t => {
  session(t, () => ({ code: 1, reqId: 'request-fixture', msg: 'Validation unavailable: session-token-fixture session-fixture; token=unknown-secret; password=hidden; text=private-comment-fixture', result: { private: 'never-log-result' } }));
  const response = await apiPost('/api/cxy/v2/green/content?token=query-secret', { contents: [{ content: 'private-comment-fixture' }] });
  assert.equal(response.reason, 'API_ERROR');
  assert.equal(response.code, 1);
  assert.equal(response.diagnostic.httpStatus, 200);
  assert.equal(response.diagnostic.endpoint, '/api/cxy/v2/green/content');
  assert.equal(response.diagnostic.requestId, 'request-fixture');
  assert.match(response.message, /Validation unavailable/);
  const serialized = JSON.stringify(response);
  assert.doesNotMatch(serialized, /session-token-fixture|session-fixture|unknown-secret|hidden|private-comment-fixture|query-secret|never-log-result/);
  assert.throws(() => assertCommentValidation(response, 'texto'), error => {
    const technical = JSON.parse(error.technical);
    assert.equal(technical.api.responseCode, 1);
    assert.match(technical.api.serverMessage, /Validation unavailable/);
    assert.equal(technical.api.endpoint, '/api/cxy/v2/green/content');
    assert.deepEqual(technical.checks, []);
    return error.code === 'COMMENT_VALIDATION_UNAVAILABLE';
  });
});

test('GET conserva el mismo diagnóstico sin incluir los parámetros privados', async t => {
  session(t, () => ({ code: 1, message: 'Invalid token=session-token-fixture', reqId: 'get-fixture' }));
  const response = await apiGet('/api/example', { token: 'query-fixture' });
  assert.equal(response.diagnostic.method, 'GET');
  assert.equal(response.diagnostic.endpoint, '/api/example');
  assert.equal(response.diagnostic.requestId, 'get-fixture');
  assert.doesNotMatch(JSON.stringify(response), /session-token-fixture|query-fixture/);
});

test('el mensaje del servidor tampoco expone comentarios escapados como JSON o parámetros URL', async t => {
  const content = 'private "quoted" comment / fixture';
  session(t, () => ({ code: 1, msg: `Rejected ${JSON.stringify({ content })} at https://example.test/?text=${encodeURIComponent(content)}` }));
  const response = await apiPost('/api/cxy/v2/green/content', { contents: [{ content }] });
  assert.doesNotMatch(JSON.stringify(response.diagnostic), /private|quoted|fixture/);
  assert.match(response.message, /Rejected/);
});

test('el diagnóstico de sesión caducada se conserva sin volver a enviar la petición', async t => {
  const calls = session(t, () => ({ code: 4, msg: 'Session expired', reqId: 'session-error-fixture' }));
  const expired = await apiPost('/api/example');
  assert.equal(expired.reason, 'LOGIN_REQUIRED');
  assert.equal(expired.diagnostic.serverMessage, 'Session expired');
  assert.equal((await apiPost('/api/example')).reason, 'NO_SESSION');
  assert.equal(calls.length, 1);
});

test('una respuesta no JSON conserva HTTP y fase sin volcar HTML ni repetir mutaciones', async t => {
  rememberApiSession({ __cxy_token_: 'session-token-fixture', __cxy_uid_: '123' });
  t.after(clearApiSession);
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls++; return new Response('<html>private error</html>', { status: 502 }); });
  const response = await apiPost('/api/mutation');
  assert.equal(response.reason, 'NETWORK_ERROR');
  assert.equal(response.diagnostic.errorType, 'invalid-json');
  assert.equal(response.diagnostic.httpStatus, 502);
  assert.doesNotMatch(JSON.stringify(response), /html|private error/);
  assert.equal(calls, 1);
});

test('un timeout conserva el tipo de error sin copiar su URL ni repetir la petición', async t => {
  rememberApiSession({ __cxy_token_: 'session-token-fixture', __cxy_uid_: '123' });
  t.after(clearApiSession);
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls++; throw Object.assign(new Error('private-url?token=secret'), { name: 'TimeoutError' }); });
  const response = await apiPost('/api/mutation');
  assert.equal(response.diagnostic.errorType, 'timeout');
  assert.doesNotMatch(JSON.stringify(response), /private-url|secret/);
  assert.equal(calls, 1);
});

for (const stage of ['stock', 'model-detail', 'permission', 'text-validation']) {
  test(`el boost conserva el paso ${stage} que obliga al respaldo, sin consumir un boost`, async () => {
    const trace = {};
    const calls = [];
    const id = 'a'.repeat(24);
    const endpoints = { stock: '/api/cxy/v2/boost/list', 'model-detail': '/api/cxy/v3/model/modelGroupDetail',
      permission: '/api/cxy/v2/boost/checkPermission', 'text-validation': '/api/cxy/v2/green/content' };
    const result = await tryApiBoost([{ id: 'local-a', modelGroupId: id, title: 'Target design', url: 'https://www.crealitycloud.com/model-detail/target?token=private-query' }], '123', {
      trace, markBoosted: () => assert.fail('Must not consume boost'), raffle: () => assert.fail('Must not draw'), verify: () => {},
      post: async endpoint => {
        calls.push(endpoint);
        if (endpoint === endpoints[stage]) return { ok: false, code: 1, httpStatus: 200, reason: 'API_ERROR', message: 'API preparation unavailable' };
        if (endpoint.endsWith('/boost/list')) return { ok: true, result: { count: 1 } };
        if (endpoint.endsWith('modelGroupDetail')) return { ok: true, result: { groupItem: { id, userId: 'other' } } };
        if (endpoint.endsWith('checkPermission')) return { ok: true, result: { failType: 0 } };
        assert.fail(`Unexpected mutation: ${endpoint}`);
      }
    });
    assert.equal(result, null);
    assert.equal(trace.checks.at(-1).stage, stage);
    assert.equal(trace.checks.at(-1).api.responseCode, 1);
    assert.equal(trace.checks.at(-1).api.httpStatus, 200);
    assert.equal(trace.checks.at(-1).api.serverMessage, 'API preparation unavailable');
    assert.ok(trace.fallbackReason);
    assert.doesNotMatch(JSON.stringify(trace), /private-query/);
    assert.ok(!calls.includes('/api/cxy/v2/boost/boost'));
  });
}

for (const afterDone of [false, true]) test(`el check-in registra antes, envío y después con resultado ${afterDone}`, async t => {
  let reads = 0;
  const calls = session(t, endpoint => {
    if (endpoint.endsWith('getLastCheckin')) return { code: 0, msg: 'ok', result: { hasDid: ++reads === 1 ? false : afterDone } };
    if (endpoint.endsWith('checkinV2')) return { code: 1, msg: 'Check-in submission not accepted', reqId: 'checkin-fixture' };
    if (endpoint.endsWith('getInfo')) return { code: 0, result: { walletUserInfo: { kwbeans: 100 } } };
    if (endpoint.endsWith('recordListPage')) return { code: 0, result: { count: 0, list: [] } };
    assert.fail(`Unexpected endpoint: ${endpoint}`);
  });
  const result = await runCrealityCheckin({ skipRaffle: true });
  assert.equal(result.success, afterDone);
  const trace = result.details.checkinApiTrace;
  assert.equal(trace.before.hasDid, false);
  assert.equal(trace.submission.attempted, true);
  assert.equal(trace.submission.api.responseCode, 1);
  assert.equal(trace.submission.api.serverMessage, 'Check-in submission not accepted');
  assert.equal(trace.after.hasDid, afterDone);
  assert.equal(calls.filter(endpoint => endpoint.endsWith('checkinV2')).length, 1);
  assert.equal(calls.filter(endpoint => endpoint.endsWith('getLastCheckin')).length, 2);
  if (!afterDone) assert.equal(result.details.diagnostics[0].code, 'CHECKIN_API_RESULT_UNCONFIRMED');
});

test('un check-in ya confirmado registra que no se intentó otra mutación', async t => {
  const calls = session(t, endpoint => {
    if (endpoint.endsWith('getLastCheckin')) return { code: 0, result: { hasDid: true } };
    if (endpoint.endsWith('getInfo')) return { code: 0, result: { walletUserInfo: { kwbeans: 100 } } };
    if (endpoint.endsWith('recordListPage')) return { code: 0, result: { count: 0, list: [] } };
    assert.fail(`Unexpected mutation: ${endpoint}`);
  });
  const result = await runCrealityCheckin({ skipRaffle: true });
  assert.equal(result.success, true);
  assert.equal(result.details.checkinApiTrace.submission.attempted, false);
  assert.equal(result.details.checkinApiTrace.submission.api, null);
  assert.ok(!calls.some(endpoint => endpoint.endsWith('checkinV2')));
});
