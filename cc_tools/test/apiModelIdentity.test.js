import test from 'node:test';
import assert from 'node:assert/strict';
import { createApiModelIdentityResolver } from '../src/apiModelIdentity.js';
import { runApiCollection } from '../src/apiCollection.js';
import { tryApiBoost } from '../src/apiBoost.js';

const id = 'a'.repeat(24), otherId = 'b'.repeat(24);
const design = () => ({ id: 'local-uuid', modelGroupId: '', title: 'PIR', url: 'https://www.crealitycloud.com/es/model-detail/pir-support?profileId=unrelated' });
const model = { id, urlAlias: 'pir-support', userInfo: { userId: '456' } };

test('resolves old URL-only designs from paginated history and persists their real ID once', async () => {
  const calls = [], saved = [];
  const target = design();
  const resolve = createApiModelIdentityResolver({ post: async (endpoint, body) => {
    calls.push({ endpoint, body });
    return { ok: true, result: { count: 101, list: body.page === 1
      ? Array.from({ length: 100 }, () => ({ id: otherId, urlAlias: 'other', userId: '456' }))
      : [{ model }] } };
  }, persistIdentity: async (...args) => saved.push(args) });
  assert.deepEqual(await resolve(target), { id });
  assert.equal(target.modelGroupId, id);
  assert.equal(target.ownerUserId, '456');
  assert.deepEqual(saved, [['local-uuid', { modelGroupId: id, ownerUserId: '456' }]]);
  await resolve(target);
  assert.equal(calls.length, 2);
  assert.equal(saved.length, 1);
});

test('uses valid stored IDs and IDs in URLs without scanning or using local UUIDs/profileId', async () => {
  let calls = 0;
  const resolve = createApiModelIdentityResolver({ post: async () => { calls++; return { ok: true, result: { list: [] } }; } });
  assert.equal((await resolve({ ...design(), modelGroupId: id })).id, id);
  assert.equal((await resolve({ ...design(), url: `https://www.crealitycloud.com/model-detail/${id}` })).id, id);
  assert.equal(calls, 0);
  assert.equal((await resolve(design())).id, '');
  assert.equal(calls, 1);
});

test('does not resolve ambiguous aliases, mismatched owners or incomplete API history', async () => {
  for (const [response, target] of [
    [{ ok: true, result: { list: [model, { ...model, id: otherId }] } }, design()],
    [{ ok: true, result: { list: [model] } }, { ...design(), ownerUserId: '789' }],
    [{ ok: false, code: 1, reason: 'API_ERROR' }, design()]
  ]) {
    let saved = false;
    const resolve = createApiModelIdentityResolver({ post: async () => response, persistIdentity: async () => { saved = true; } });
    assert.equal((await resolve(target)).id, '');
    assert.equal(saved, false);
  }
});

test('history limits and session errors do not yield an invented identifier', async () => {
  const resolve = createApiModelIdentityResolver({ maxPages: 1, post: async () => ({ ok: true, result: {
    count: 200, list: Array.from({ length: 100 }, () => model)
  } }) });
  assert.equal((await resolve(design())).diagnostic.reason, 'MODEL_IDENTITY_SCAN_LIMIT');
  const expired = createApiModelIdentityResolver({ post: async () => ({ ok: false, reason: 'LOGIN_REQUIRED' }) });
  await assert.rejects(expired(design()), { code: 'LOGIN_REQUIRED' });
});

test('collection skips unresolved designs, resolves another and never sends an alias to detail/save', async () => {
  const calls = [], persisted = [];
  let submitted = false;
  const result = await runApiCollection([{ ...design(), id: 'missing', url: 'https://www.crealitycloud.com/model-detail/missing' }, design()], '123', {
    post: async (endpoint, body) => {
      calls.push({ endpoint, body });
      if (endpoint.endsWith('getInfo')) return { ok: true, result: { profileUserInfo: { base: { userId: '123' } } } };
      if (endpoint.endsWith('taskResponse')) return { ok: true, result: [{ taskName: 'Collection Models', taskId: 'collection', doneTimes: submitted ? 1 : 0, vaildTimes: 1 }] };
      if (endpoint.endsWith('listUsed')) return { ok: true, result: { list: [model], count: 1 } };
      if (endpoint.endsWith('modelGroupDetail')) { assert.equal(body.id, id); return { ok: true, result: { groupItem: { ...model, isCollection: false } } }; }
      if (endpoint.endsWith('modelGroupCollection')) { assert.equal(body.id, id); submitted = true; return { ok: true }; }
      assert.fail(endpoint);
    },
    persistIdentity: async (...args) => persisted.push(args),
    markAction: async () => ({ ...design(), modelGroupId: id }), sleep: async () => {}
  });
  assert.equal(result.success, true);
  assert.equal(persisted.length, 1);
  assert.equal(calls.filter(call => call.endpoint.endsWith('listUsed')).length, 1);
  assert.equal(calls.filter(call => call.endpoint.endsWith('modelGroupCollection')).length, 1);
});

test('boost resolves legacy designs before permission and consumption and verifies detail identity', async () => {
  for (const mismatch of [false, true]) {
    const calls = [], persisted = [], trace = {};
    const result = await tryApiBoost([design()], '123', {
      trace,
      persistIdentity: async (...args) => persisted.push(args), markBoosted: async () => design(),
      raffle: async () => ({ status: 'done' }), verify: () => ({ status: 'lottery_completed' }),
      post: async (endpoint, body) => {
        calls.push({ endpoint, body });
        if (endpoint.endsWith('/boost/list')) return { ok: true, result: { count: 1 } };
        if (endpoint.endsWith('listUsed')) return { ok: true, result: { list: [model], count: 1 } };
        if (endpoint.endsWith('modelGroupDetail')) { assert.equal(body.id, id); return { ok: true, result: { groupItem: { ...model, id: mismatch ? otherId : id } } }; }
        if (endpoint.endsWith('checkPermission')) return { ok: true, result: { failType: 0 } };
        if (endpoint.endsWith('/green/content')) return { ok: true, result: { checks: [{ dataId: 'modelCommentDesc', suggestion: 'pass' }] } };
        return { ok: true, result: {} };
      }
    });
    assert.equal(persisted.length, 1);
    if (mismatch) {
      assert.equal(result, null);
      assert.equal(calls.some(call => call.endpoint.endsWith('/boost/boost')), false);
    } else {
      assert.equal(result?.success, true);
      assert.deepEqual(calls.find(call => call.endpoint.endsWith('/boost/boost')).body, { modelId: id });
    }
  }
});
