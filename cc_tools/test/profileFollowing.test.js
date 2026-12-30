import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createProfileFollowingService, followingTargets } from '../src/profileFollowing.js';
import { DEFAULT_FAVORITE_PROFILE } from '../src/favoriteProfiles.js';

const author = DEFAULT_FAVORITE_PROFILE.userId;
async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-following-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  let time = Date.parse('2026-12-30T12:00:00Z'), currentId = '42', available = true;
  let config = { crealityProfile: { userId: '42' }, community: { enabled: false } };
  const relationships = new Map(), calls = [];
  let hook = async () => undefined;
  const options = { directory, loadConfig: async () => structuredClone(config), now: () => time,
    session: () => ({ available, userId: currentId }), logger: { info() {}, warn() {} },
    post: async (endpoint, body) => {
      calls.push({ endpoint, body });
      const overridden = await hook(endpoint, body);
      if (overridden !== undefined) return overridden;
      if (endpoint === '/api/cxy/v3/user/getInfo') return { ok: true, result: { profileUserInfo: { base: { userId: currentId } } } };
      if (endpoint === '/api/cxy/v2/user/getOtherInfo') return { ok: true, result: { userInfo: { userId: String(body.userId), relationship: relationships.get(String(body.userId)) || 0 } } };
      assert.equal(endpoint, '/api/user/follow');
      assert.equal(body.action, true);
      assert.equal(body.userIds.length, 1);
      relationships.set(String(body.userIds[0]), 1);
      return { ok: true };
    } };
  return { service: createProfileFollowingService(options), restart: () => createProfileFollowingService(options), directory, calls, relationships,
    config: value => { if (value) config = value; return config; },
    advance: ms => { time += ms; }, account: id => { currentId = id; }, loggedIn: value => { available = value; },
    hook: fn => { hook = fn; }, follows: () => calls.filter(c => c.endpoint === '/api/user/follow') };
}

test('only default and active community members are targets, deduplicated and never self/manual favorites', () => {
  const config = { crealityFavorites: [{ userId: '999' }], community: { enabled: true, status: 'active', profileId: '42', profiles: [{ userId: author }, { userId: '42' }, { userId: '99' }, { userId: '99' }, { userId: 'bad' }] } };
  assert.deepEqual(followingTargets(config, '42'), [author, '99']);
  config.community.profileId = '666';
  assert.deepEqual(followingTargets(config, '42'), [author]);
  assert.deepEqual(followingTargets({}, author), []);
});

test('existing/new installations do not follow without explicit consent; acceptance itself only validates identity', async t => {
  const f = await fixture(t);
  await f.service.tick();
  assert.equal(f.calls.length, 0);
  assert.equal((await f.service.status()).consentRequired, true);
  await f.service.setEnabled(true);
  assert.equal(f.follows().length, 0);
  await f.service.tick();
  assert.deepEqual(f.follows().map(c => c.body), [{ userIds: [Number(author)], action: true }]);
  assert.equal((await f.service.status()).confirmed, 1);
});

test('following and mutual-follow relationships require no mutation; confirmations survive restart', async t => {
  for (const relationship of [1, 3]) {
    const f = await fixture(t); f.relationships.set(author, relationship);
    await f.service.setEnabled(true); await f.service.tick();
    await f.restart().tick();
    assert.equal(f.follows().length, 0);
    assert.equal((await f.service.status()).confirmed, 1);
  }
});

test('a follower-only relationship still needs an explicit follow and post-action verification', async t => {
  const f = await fixture(t); f.relationships.set(author, 2);
  await f.service.setEnabled(true); f.calls.length = 0;
  await f.service.tick();
  assert.deepEqual(f.calls.map(c => c.endpoint), ['/api/cxy/v3/user/getInfo', '/api/cxy/v2/user/getOtherInfo', '/api/user/follow', '/api/cxy/v2/user/getOtherInfo']);
});

test('daily synchronization picks up new members; disabling community cancels pending members without unfollowing', async t => {
  const f = await fixture(t);
  await f.service.setEnabled(true); await f.service.tick();
  f.config().community = { enabled: true, status: 'active', profileId: '42', profiles: [{ userId: '99' }, { userId: '100' }] };
  f.advance(30000); await f.service.tick();
  assert.equal(f.follows().length, 2);
  assert.equal(f.follows()[1].body.userIds[0], 99);
  f.config().community.enabled = false;
  f.advance(30000); await f.service.tick();
  assert.equal(f.follows().length, 2);
  f.config().community.enabled = true;
  f.config().community.profiles.push({ userId: '101' });
  await f.service.tick();
  assert.equal(f.follows()[2].body.userIds[0], 100);
});

test('lost submission response is reconciled remotely, including after process restart', async t => {
  const f = await fixture(t);
  await f.service.setEnabled(true);
  let first = true;
  f.hook(async (endpoint, body) => {
    if (endpoint === '/api/user/follow') { f.relationships.set(String(body.userIds[0]), 1); throw Error('timeout'); }
    if (endpoint === '/api/cxy/v2/user/getOtherInfo' && !first) return undefined;
    if (endpoint === '/api/cxy/v2/user/getOtherInfo') first = false;
  });
  await f.service.tick();
  assert.equal((await f.service.status()).pending, 1);
  f.advance(3600000); f.hook(async () => undefined);
  await f.restart().tick();
  assert.equal(f.follows().length, 1);
  assert.equal((await f.service.status()).confirmed, 1);
});

test('unavailable or wrong-target relationship response never permits following and backs off', async t => {
  const f = await fixture(t); await f.service.setEnabled(true);
  f.hook(async endpoint => endpoint.endsWith('getOtherInfo') ? { ok: true, result: { userInfo: { userId: '666', relationship: 0 } } } : undefined);
  await f.service.tick(); const count = f.calls.length;
  await f.service.tick();
  assert.equal(f.calls.length, count);
  assert.equal(f.follows().length, 0);
  assert.ok((await f.service.status()).lastError);
});

test('account changes and expired sessions cannot inherit consent or send follow requests', async t => {
  const f = await fixture(t); await f.service.setEnabled(true);
  f.account('666'); await f.service.tick();
  assert.equal(f.follows().length, 0);
  await assert.rejects(f.service.setEnabled(true), { code: 'PROFILE_FOLLOWING_LOGIN_REQUIRED' });
  f.config().crealityProfile.userId = '666';
  assert.equal((await f.service.status()).enabled, false);
  await f.service.tick(); assert.equal(f.follows().length, 0);
  await f.service.setEnabled(true); f.loggedIn(false);
  await f.service.tick(); assert.equal(f.follows().length, 0);
});

test('membership and session are rechecked after a relationship query before following', async t => {
  const f = await fixture(t); f.relationships.set(author, 1);
  await f.service.setEnabled(true); await f.service.tick();
  f.config().community = { enabled: true, status: 'active', profileId: '42', profiles: [{ userId: '99' }] };
  f.advance(30000);
  f.hook(async endpoint => { if (endpoint.endsWith('getOtherInfo')) f.config().community.enabled = false; });
  await f.service.tick(); assert.equal(f.follows().length, 0);
});

test('parallel ticks serialize mutations and disabling does not unfollow', async t => {
  const f = await fixture(t); await f.service.setEnabled(true);
  await Promise.all([f.service.tick(), f.service.tick(), f.service.tick()]);
  assert.equal(f.follows().length, 1);
  await f.service.setEnabled(false); f.advance(2 * 86400000);
  await f.service.tick(); assert.equal(f.follows().length, 1);
  assert.equal((await f.service.status()).enabled, false);
});

test('damaged persisted state fails closed instead of silently restoring consent', async t => {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.directory, 'profile-following.json'), '{broken');
  assert.equal((await f.service.status()).enabled, false);
  await assert.rejects(f.service.tick(), { code: 'PROFILE_FOLLOWING_STORAGE_ERROR' });
  assert.equal(f.calls.length, 0);
  await fs.writeFile(path.join(f.directory, 'profile-following.json'), JSON.stringify({ version: 1, accountId: '42', enabled: 'true', records: {} }));
  await assert.rejects(f.service.tick(), { code: 'PROFILE_FOLLOWING_STORAGE_ERROR' });
  assert.equal(f.calls.length, 0);
});

test('daily confirmation checks are read-only when the relationship is still present', async t => {
  const f = await fixture(t); await f.service.setEnabled(true); await f.service.tick();
  const reads = f.calls.filter(c => c.endpoint.endsWith('getOtherInfo')).length;
  f.advance(86400000); await f.service.tick();
  assert.equal(f.calls.filter(c => c.endpoint.endsWith('getOtherInfo')).length, reads + 1);
  assert.equal(f.follows().length, 1);
});

test('server identity mismatch prevents consent and missing relationship data prevents mutation', async t => {
  const f = await fixture(t);
  f.hook(async endpoint => endpoint.endsWith('getInfo') ? { ok: true, result: { profileUserInfo: { base: { userId: '666' } } } } : undefined);
  await assert.rejects(f.service.setEnabled(true), { code: 'PROFILE_FOLLOWING_IDENTITY_UNCONFIRMED' });
  assert.equal((await f.service.status()).enabled, false);
  f.hook(async () => undefined); await f.service.setEnabled(true);
  f.hook(async endpoint => endpoint.endsWith('getOtherInfo') ? { ok: true, result: { userInfo: { userId: author } } } : undefined);
  await f.service.tick(); assert.equal(f.follows().length, 0);
});
