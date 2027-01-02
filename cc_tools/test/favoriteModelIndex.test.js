import test from 'node:test';
import assert from 'node:assert/strict';
import { favoriteSyncPlan, communitySyncPlan, selectFavoriteCandidates, shouldSyncConfiguredFavorites, scanFavoriteProfile } from '../src/favoriteModelIndex.js';

test('community index failures retry reads and retain endpoint diagnostics without using a browser or an empty catalog',async()=>{
  const calls=[];
  const post=async(endpoint)=>{
    calls.push(endpoint);
    if(endpoint.endsWith('getOtherInfo'))return {ok:true,result:{userInfo:{userId:42,nickName:'Author'}}};
    return {ok:false,reason:'NETWORK_ERROR',diagnostic:{httpStatus:null,errorType:'timeout',requestId:'query-1'}};
  };
  await assert.rejects(scanFavoriteProfile({userId:'42',isCommunity:true},{post,sleep:async()=>{}}),error=>{
    assert.equal(error.code,'FAVORITE_PROFILE_INDEX_FAILED');assert.equal(error.technical.attempts,3);
    assert.equal(error.technical.api.endpoint,'/api/cxy/v3/model/listSharePage');assert.equal(error.technical.api.errorType,'timeout');return true;
  });
  assert.equal(calls.filter(path=>path.endsWith('listSharePage')).length,3);
});

test('community authors are indexed immediately and subsequently once daily, with five-minute error retries', () => {
  const now = Date.parse('2026-12-29T12:00:00Z');
  assert.equal(communitySyncPlan({ indexStatus: 'pending' }, now).due, true);
  const recent = { indexStatus: 'ready', indexedAt: new Date(now - 1000).toISOString(), fullIndexedAt: new Date(now - 1000).toISOString() };
  assert.equal(communitySyncPlan(recent, now).due, false);
  assert.equal(communitySyncPlan(recent, now + 86399000).due, true);
  assert.equal(communitySyncPlan({ ...recent, indexStatus: 'error' }, now).due, false);
  assert.equal(communitySyncPlan({ ...recent, indexStatus: 'error' }, now + 299000).due, true);
  assert.equal(communitySyncPlan({ indexStatus: 'error', indexedAt: new Date(now).toISOString() }, now).due, false);
});

test('pospone la indexación inicial hasta completar el asistente', () => {
  assert.equal(shouldSyncConfiguredFavorites({ setup: { assistantCompleted: false } }), false);
  assert.equal(shouldSyncConfiguredFavorites({}), false);
  assert.equal(shouldSyncConfiguredFavorites({ setup: { assistantCompleted: true } }), true);
});

test('un perfil vacío confirmado usa el intervalo normal de revisión', () => {
  const now = Date.parse('2026-10-12T12:00:00.000Z');
  const recent = {
    indexStatus: 'empty',
    indexedAt: '2026-10-12T10:00:00.000Z',
    fullIndexedAt: '2026-10-12T10:00:00.000Z'
  };
  assert.equal(favoriteSyncPlan(recent, now).due, false);
  assert.equal(favoriteSyncPlan({ ...recent, indexedAt: '2026-10-12T05:00:00.000Z' }, now).due, true);
});

test('alterna candidatos entre perfiles favoritos para repartir las tareas', () => {
  const candidates = selectFavoriteCandidates([
    design('a1', 'a', '2026-09-25T10:00:00Z'),
    design('a2', 'a', '2026-09-25T09:00:00Z'),
    design('b1', 'b', '2026-09-25T08:00:00Z'),
    design('b2', 'b', '2026-09-25T07:00:00Z')
  ]);

  assert.deepEqual(candidates.map((item) => item.id), ['a1', 'b1', 'a2', 'b2']);
});

test('omite perfiles retirados, modelos no disponibles y diseños propios', () => {
  const candidates = selectFavoriteCandidates([
    design('active', 'a'),
    { ...design('removed', 'b'), favoriteActive: false },
    { ...design('missing', 'c'), favoriteAvailability: 'unavailable' },
    { ...design('own', '42'), ownerUserId: '42' }
  ], '', '42');

  assert.deepEqual(candidates.map((item) => item.id), ['active']);
});

test('prioriza el perfil con menos tareas completadas', () => {
  const candidates = selectFavoriteCandidates([
    { ...design('a-done', 'a'), likeCompleted: true },
    { ...design('a-pending', 'a'), likeCompleted: false },
    { ...design('b-pending', 'b'), likeCompleted: false }
  ], 'likeCompleted');

  assert.deepEqual(candidates.map((item) => item.id), ['b-pending', 'a-pending']);
});

function design(id, profileId, discoveredAt = '2026-09-25T00:00:00Z') {
  return {
    id,
    url: `https://www.crealitycloud.com/es/model-detail/${id}`,
    favoriteActive: true,
    favoriteAvailability: 'active',
    favoriteProfileId: profileId,
    ownerUserId: profileId,
    discoveredAt
  };
}
