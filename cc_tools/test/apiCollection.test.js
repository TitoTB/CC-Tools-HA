import test from 'node:test';
import assert from 'node:assert/strict';
import { runApiCollection, runCollectionWithSession } from '../src/apiCollection.js';

const idA = 'a'.repeat(24), idB = 'b'.repeat(24);
const design = (id = idA) => ({ id: `local-${id}`, title: `Test ${id}`, modelGroupId: id, url: `https://www.crealitycloud.com/es/model-detail/${id}`, collectionActionState: 'pending' });
function mock({ designs = [design()], collected = [], reward = true, send, owner = 'other', missingTask = false } = {}) {
  const calls = [], marks = [];
  let saved = false;
  const post = async (endpoint, body) => {
    calls.push({ endpoint, body });
    if (endpoint.endsWith('/user/getInfo')) return { ok: true, result: { profileUserInfo: { base: { userId: '123' } } } };
    if (endpoint.endsWith('/taskResponse')) return { ok: true, result: missingTask ? [] : [{ taskId: 'task-collection', taskName: 'Collection Models', doneTimes: saved && reward ? 1 : 0, vaildTimes: 1 }] };
    if (endpoint.endsWith('/modelGroupDetail')) return { ok: true, result: { groupItem: { id: body.id, userId: owner, isCollection: collected.includes(body.id) } } };
    if (endpoint.endsWith('/modelGroupCollection')) { saved = true; return send ? send() : { ok: true, result: {} }; }
    assert.fail(`Unexpected endpoint ${endpoint}`);
  };
  const markAction = async (id, key, outcome, verification) => {
    assert.equal(key, 'add_to_collection');
    marks.push({ id, outcome, verification });
    const item = designs.find((entry) => entry.id === id);
    if (!item) return null;
    item.collectionActionState = outcome;
    item.collectionCompleted = ['credited', 'already_applied'].includes(outcome);
    return { ...item };
  };
  return { post, markAction, sleep: async () => {}, calls, marks, designs };
}

test('colección se añade por API y solo acredita con incremento confirmado', async () => {
  const state = mock();
  const result = await runApiCollection(state.designs, '123', state);
  assert.equal(result.success, true);
  assert.equal(result.details.execution.channel, 'api');
  assert.equal(result.details.rewardVerification.status, 'credited');
  assert.equal(result.details.acted.length, 1);
  const mutation = state.calls.filter((item) => item.endpoint.endsWith('/modelGroupCollection'));
  assert.equal(mutation.length, 1);
  assert.deepEqual(mutation[0].body, { id: idA, action: true });
  assert.deepEqual(state.marks.map((item) => item.outcome), ['ambiguous', 'applied_uncredited', 'credited']);
});

test('diseño ya guardado fuera de la app se registra y continúa con otro', async () => {
  const state = mock({ designs: [design(idA), design(idB)], collected: [idA] });
  const result = await runApiCollection(state.designs, '123', state);
  assert.equal(result.success, true);
  assert.equal(result.details.alreadyApplied[0].previousAction, 'collection');
  assert.equal(result.details.alreadyApplied.length, 1);
  assert.equal(state.marks[0].outcome, 'already_applied');
  assert.deepEqual(state.calls.filter((item) => item.endpoint.endsWith('/modelGroupCollection')).map((item) => item.body.id), [idB]);
});

test('todos guardados se omiten sin fallar ni reclamar puntos nuevos', async () => {
  const state = mock({ collected: [idA] });
  const result = await runApiCollection(state.designs, '123', state);
  assert.equal(result.success, true);
  assert.equal(result.skipped, true);
  assert.equal(result.details.acted.length, 0);
  assert.equal(state.calls.some((item) => item.endpoint.endsWith('/modelGroupCollection')), false);
});

test('respuesta perdida no permite repetir el diseño en otra ejecución', async () => {
  const state = mock({ send: () => ({ ok: false, reason: 'NETWORK_ERROR' }) });
  const result = await runApiCollection(state.designs, '123', state);
  assert.equal(result.success, false);
  assert.equal(result.details.failures[0].diagnostic.code, 'COLLECTION_OUTCOME_UNKNOWN');
  assert.equal(state.designs[0].collectionActionState, 'ambiguous');
  assert.equal((await runApiCollection(state.designs, '123', state)).skipped, true);
  assert.equal(state.calls.filter((item) => item.endpoint.endsWith('/modelGroupCollection')).length, 1);
});

test('guardado aceptado sin puntos mantiene ejecutada y recompensa separadas', async () => {
  const state = mock({ reward: false });
  const result = await runApiCollection(state.designs, '123', state);
  assert.equal(result.success, false);
  assert.equal(result.details.acted.length, 1);
  assert.equal(result.details.rewardVerification.status, 'not_credited');
  assert.equal(state.designs[0].collectionActionState, 'applied_uncredited');
  assert.equal(state.calls.filter((item) => item.endpoint.endsWith('/modelGroupCollection')).length, 1);
});

test('no envía con otra cuenta, modelos propios o recompensa desconocida', async () => {
  const wrong = mock();
  await assert.rejects(runApiCollection(wrong.designs, '456', wrong), { code: 'LOGIN_REQUIRED' });
  assert.equal(wrong.calls.some((item) => item.endpoint.endsWith('/modelGroupCollection')), false);
  const own = mock({ owner: '123' });
  await assert.rejects(runApiCollection(own.designs, '123', own), { code: 'COLLECTION_TARGET_NOT_VERIFIED' });
  const unknown = mock({ missingTask: true });
  await assert.rejects(runApiCollection(unknown.designs, '123', unknown), { code: 'COLLECTION_REWARD_UNAVAILABLE' });
  assert.equal(unknown.calls.some((item) => item.endpoint.endsWith('/modelGroupCollection')), false);
});

test('rechazo explícito devuelve el diseño a pendiente sin atribuir guardado', async () => {
  const state = mock({ send: () => ({ ok: false, reason: 'API_ERROR', code: 1057 }) });
  const result = await runApiCollection(state.designs, '123', state);
  assert.equal(result.success, false);
  assert.equal(result.details.acted.length, 0);
  assert.equal(state.designs[0].collectionActionState, 'pending');
  assert.equal(state.calls.filter((item) => item.endpoint.endsWith('/modelGroupCollection')).length, 1);
});

test('sin persistir la reserva no se envía; no se actúa sobre perfiles solo indexados', async () => {
  const state = mock();
  await assert.rejects(runApiCollection(state.designs, '123', { ...state, markAction: async () => null }), { code: 'COLLECTION_RESERVATION_FAILED' });
  assert.equal(state.calls.some((item) => item.endpoint.endsWith('/modelGroupCollection')), false);
  assert.equal((await runApiCollection([{ ...design(), indexedOnly: true }], '123', state)).skipped, true);
});

test('tras reiniciar captura una sesión válida antes de guardar por API', async () => {
  const state = mock();
  let captured = false, bootstraps = 0;
  const post = (endpoint, body) => captured ? state.post(endpoint, body) : Promise.resolve({ ok: false, reason: 'NO_SESSION' });
  const bootstrap = async (callback) => { bootstraps++; captured = true; return callback(); };
  const result = await runCollectionWithSession(state.designs, '123', { ...state, post, bootstrap });
  assert.equal(result.success, true);
  assert.equal(result.details.execution.channel, 'api');
  assert.equal(result.details.execution.fallbackUsed, true);
  assert.equal(bootstraps, 1);
  assert.equal(state.calls.filter((item) => item.endpoint.endsWith('/modelGroupCollection')).length, 1);
});

test('la recuperación de sesión no repite un guardado incierto ni declara cerrada una captura inconclusa', async () => {
  const state = mock({ send: () => ({ ok: false, reason: 'NETWORK_ERROR' }) });
  let bootstraps = 0;
  const bootstrap = async (callback) => { bootstraps++; return callback(); };
  const uncertain = await runCollectionWithSession(state.designs, '123', { ...state, bootstrap });
  assert.equal(uncertain.success, false);
  assert.equal(bootstraps, 0);
  const uncaptured = mock();
  await assert.rejects(runCollectionWithSession(uncaptured.designs, '123', {
    ...uncaptured, bootstrap, post: async () => ({ ok: false, reason: 'NO_SESSION' })
  }), { code: 'SESSION_CHECK_UNAVAILABLE', systemic: false });
  assert.equal(bootstraps, 1);
});

test('un fallo de consulta identifica diseño y endpoint antes de cualquier guardado', async () => {
  const state = mock();
  const originalPost = state.post;
  state.post = async (endpoint, body) => endpoint.endsWith('modelGroupDetail')
    ? { ok: false, code: 1, reason: 'API_ERROR', httpStatus: 200, message: 'Model detail unavailable' }
    : originalPost(endpoint, body);
  const result=await runApiCollection(state.designs, '123', state);
    assert.equal(result.skipped,true);
    const diagnostic=result.details.selectionDeferredAuthors[0].diagnostic;
    assert.equal(diagnostic.code, 'COLLECTION_READ_UNAVAILABLE');
    const technical = JSON.parse(diagnostic.technical);
    assert.equal(technical.design.title, state.designs[0].title);
    assert.equal(technical.stage, 'model-detail');
    assert.equal(technical.requestedModelId, idA);
    assert.equal(technical.api.endpoint, '/api/cxy/v3/model/modelGroupDetail');
    assert.equal(technical.api.serverMessage, 'Model detail unavailable');
    assert.equal(technical.api.responseCode, 1);
  assert.equal(state.marks.length, 0);
  assert.ok(!state.calls.some(call => call.endpoint.endsWith('modelGroupCollection')));
});
