import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createCommunityService, nextCommunitySync } from '../src/community.js';
import { COMMUNITY_DEFAULT, communityMemberCount, effectiveFavoriteProfiles, normalizeCommunity, removesCommunityPriority } from '../src/communityProfiles.js';
import { communityCard, communityProfiles, effectiveFavoriteAuthors } from '../public/assets/communityUi.js';
import { DEFAULT_FAVORITE_PROFILE } from '../src/favoriteProfiles.js';
import { favoriteAuthors, personalFavoritePrints } from '../src/favoritePrintCatalog.js';

const profile = (id, name = id) => ({ userId: id, name, profileUrl: `https://www.crealitycloud.com/es/user/${id}`, avatarUrl: '' });
test('community priority accepts only a boolean from the directory', () => {
  const normalized = normalizeCommunity({ profiles: [
    { ...profile('42'), priority: true }, { ...profile('43'), priority: 'true' }, profile('44')
  ] });
  assert.deepEqual(normalized.profiles.map(p => p.priority), [true, false, false]);
});

test('upgrading an existing registration refreshes priority metadata once, then resumes daily sync even with an older plugin',async t=>{
  const f=await fixture(t);await f.service.toggle(true);
  delete f.config().community.priorityCheckedAt;
  await f.service.tick();
  assert.equal(f.requests.length,2);
  assert.ok(f.config().community.priorityCheckedAt);
  await f.service.tick();
  assert.equal(f.requests.length,2);
  assert.equal(f.config().community.profiles.every(p=>p.priority===false),true);
});

test('sync replaces revoked or omitted priority while retaining index metadata', async t => {
  const f = await fixture(t);
  f.response(() => Response.json({ ok: true, profiles: [{ ...profile('42'), priority: true }, profile('99')] }));
  await f.service.toggle(true);
  assert.equal(f.config().community.profiles.find(p => p.userId === '42').priority, true);
  const directory = f.config().community.profiles;
  directory.find(p => p.userId === '42').indexedModelCount = 7;
  f.advance(86400000);
  f.response(() => Response.json({ ok: true, profiles: [profile('42'), { ...profile('99'), priority: true }] }));
  await f.service.tick();
  const own = f.config().community.profiles.find(p => p.userId === '42');
  assert.equal(own.priority, false);
  assert.equal(own.indexedModelCount, 7);
  assert.equal(f.config().community.profiles.find(p => p.userId === '99').priority, true);
  assert.equal('priority' in f.requests[0].body.profile, false);
});
test('community statistics include own profile and latest own design, while task authors still exclude self', () => {
  const date = '2026-12-28T12:52:00Z';
  const config = { crealityProfile: profile('42'), crealityFavorites: [{ ...profile('42'), lastModelIndexedAt: date }],
    community: { enabled: true, profileId: '42', profiles: [profile('42'), profile('42')] } };
  assert.equal(communityMemberCount(config), 1);
  assert.equal(communityProfiles(config, { includeOwn: true }).length, 1);
  assert.equal(communityProfiles(config).length, 0);
  assert.equal(effectiveFavoriteAuthors(config).length, 0);
  assert.deepEqual(personalFavoritePrints(config, 'test-printer'), []);
  const card = communityCard(config);
  assert.ok(card.includes('<small>Perfiles</small><strong>1</strong>'));
  assert.ok(card.includes(new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(date))));
});

async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-community-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  let time = Date.parse('2026-12-29T12:00:00Z'), current = '42', available = true;
  let config = { community: structuredClone(COMMUNITY_DEFAULT), crealityProfile: profile('42'), crealityFavorites: [DEFAULT_FAVORITE_PROFILE, profile('99')],
    tasks: Object.fromEntries(['modelDownloads','comments','modelLikes','modelCollections','modelBoosts'].map(k => [k, { enabled: false, prioritizeFavorites: false, favoriteOnly: false }])) };
  const requests = [], removed = [], queries = [], indexRequests = [];
  let response = () => Response.json({ ok: true, profiles: [profile('42'), profile('99'), profile('100'), profile('100'), DEFAULT_FAVORITE_PROFILE] });
  const options = { directory, now: () => time, read: async () => structuredClone(config), write: async value => { config = structuredClone(value); },
    scheduleIndex: async () => { indexRequests.push(time); },
    deactivate: async id => removed.push(id), session: () => ({ available, userId: available ? current : '' }), ensureSession: async () => {},
    post: async (endpoint, body) => { queries.push({ endpoint, body }); assert.equal(endpoint, '/api/cxy/v3/user/getInfo'); return { ok: available, result: { profileUserInfo: { base: { userId: current, nickName: 'Current user', avatar: '' } } } }; },
    fetcher: async (url, opts) => { assert.ok(url.startsWith('https://aguacatec.es/wp-json/cc-tools/v1/')); const secret = JSON.parse(await fs.readFile(path.join(directory, 'community-registration.json'))); assert.equal(opts.headers.Authorization, `Bearer ${secret.credential}`); assert.equal(opts.redirect, 'error'); requests.push({ action: url.split('/').at(-1), body: JSON.parse(opts.body), headers: opts.headers }); return response(); } };
  const service = createCommunityService(options);
  return { service, options, requests, removed, queries, indexRequests, config: () => config, time: () => time,
    advance: ms => { time += ms; }, account: id => { current = id; config.crealityProfile = profile(id); }, loggedIn: v => { available = v; }, response: fn => { response = fn; } };
}

test('only the fresh signed-in API account can enroll; no session credentials reach WordPress', async t => {
  const f = await fixture(t); f.loggedIn(false);
  await assert.rejects(f.service.toggle(true), { code: 'COMMUNITY_LOGIN_REQUIRED' }); assert.equal(f.requests.length, 0);
  f.loggedIn(true); const joined = await f.service.toggle(true);
  assert.equal(joined.enabled, true); assert.equal(joined.status, 'active');
  assert.deepEqual(f.requests.map(r => r.action), ['join']); assert.equal(f.requests[0].body.profile.userId, '42');
  assert.deepEqual(Object.keys(f.requests[0].body).sort(), ['installationId','profile']);
  for (const id of ['modelDownloads','comments','modelLikes','modelCollections']) assert.equal(f.config().tasks[id].prioritizeFavorites, true);
  assert.equal(f.config().tasks.modelBoosts.favoriteOnly, true);
  assert.equal(JSON.stringify(f.config()).includes('credential'), false);
  assert.deepEqual(effectiveFavoriteProfiles(f.config()).map(p => p.userId), [DEFAULT_FAVORITE_PROFILE.userId, '99', '100']);
  assert.deepEqual(favoriteAuthors(f.config()).map(p => p.userId), [DEFAULT_FAVORITE_PROFILE.userId, '99', '100']);
});

test('community enrollment restores missing API headers from the existing signed-in session', async t => {
  const f = await fixture(t); f.loggedIn(false);
  let recoveries = 0;
  const service = createCommunityService({ ...f.options, ensureSession: async config => {
    recoveries++;
    assert.equal(config.crealityProfile.userId, '42');
    f.loggedIn(true);
    return { ready: true, recovered: true };
  } });
  assert.equal((await service.toggle(true)).status, 'active');
  assert.equal(recoveries, 1);
  assert.equal(f.queries.length, 1);
  assert.equal(f.requests[0].body.profile.userId, '42');
});

test('an inconclusive session recovery preserves its error and never registers a profile', async t => {
  const f = await fixture(t); f.loggedIn(false);
  const service = createCommunityService({ ...f.options, ensureSession: async () => {
    throw Object.assign(new Error('El navegador está ocupado; no se pudo comprobar la sesión.'), { code: 'SESSION_CHECK_UNAVAILABLE' });
  } });
  await assert.rejects(service.toggle(true), { code: 'SESSION_CHECK_UNAVAILABLE' });
  assert.equal(f.requests.length, 0); assert.equal(f.queries.length, 0);
  assert.equal(f.config().community.enabled, false);
});

test('session recovery cannot enroll a different account than the configured profile', async t => {
  const f = await fixture(t); let recovered = false;
  const service = createCommunityService({ ...f.options,
    session: () => ({ available: recovered, userId: recovered ? '666' : '' }),
    ensureSession: async () => { recovered = true; }
  });
  await assert.rejects(service.toggle(true), { code: 'COMMUNITY_IDENTITY_UNCONFIRMED' });
  assert.equal(f.requests.length, 0); assert.equal(f.queries.length, 0);
});

test('a session/profile mismatch refuses enrollment before contacting WordPress', async t => {
  const f = await fixture(t);
  const service = createCommunityService({ ...f.options, post: async () => ({ ok: true, result: { profileUserInfo: { base: { userId: '666' } } } }) });
  await assert.rejects(service.toggle(true), { code: 'COMMUNITY_IDENTITY_UNCONFIRMED' }); assert.equal(f.requests.length, 0);
});

test('one staggered ordinary daily sync persists through restart, including a closed Creality session', async t => {
  const f = await fixture(t); await f.service.toggle(true);
  const next = Date.parse(f.config().community.nextSyncAt); assert.ok(next > f.time() && next <= f.time() + 86400000);
  await f.service.tick(); assert.equal(f.requests.length, 1);
  f.loggedIn(false); f.advance(next - f.time() + 1); await createCommunityService(f.options).tick();
  assert.deepEqual(f.requests.map(r => r.action), ['join','sync']); assert.equal(f.queries.length, 1);
  assert.equal(Date.parse(f.config().community.nextSyncAt), next + 86400000);
  await f.service.tick(); assert.equal(f.requests.length, 2);
  assert.notEqual(nextCommunitySync(f.time(), 'installation-a'), nextCommunitySync(f.time(), 'installation-b'));
});

test('membership refreshes profiles at activation and daily, then clears them on opt-out and reloads at rejoin', async t => {
  const f = await fixture(t);
  f.response(() => Response.json({ ok: true, profiles: [profile('42'), profile('99')] }));
  await f.service.toggle(true);
  assert.deepEqual(f.config().community.profiles.map(p => p.userId), ['42', '99']);
  f.response(() => Response.json({ ok: true, profiles: [profile('42'), profile('100'), profile('101')] }));
  await f.service.tick(); assert.equal(f.requests.length, 1);
  f.advance(Date.parse(f.config().community.nextSyncAt) - f.time() + 1);
  await f.service.tick();
  assert.deepEqual(f.config().community.profiles.map(p => p.userId), ['42', '100', '101']);
  f.response(() => Response.json({ ok: true }));
  await f.service.toggle(false);
  assert.deepEqual(f.config().community.profiles, []);
  f.response(() => Response.json({ ok: true, profiles: [profile('42'), profile('102')] }));
  await f.service.toggle(true);
  assert.deepEqual(f.config().community.profiles.map(p => p.userId), ['42', '102']);
  assert.deepEqual(f.requests.map(r => r.action), ['join', 'sync', 'leave', 'join']);
});

test('first daily deadlines are staggered and never more than 24 hours away', () => {
  for (const hour of [0, 6, 12, 18, 23.99]) for (let n = 0; n < 100; n++) {
    const now = Date.parse('2026-12-29T00:00:00Z') + hour * 3600000;
    const due = Date.parse(nextCommunitySync(now, `installation-${n}`));
    assert.ok(due > now && due <= now + 86400000);
    assert.equal(Date.parse(nextCommunitySync(due, `installation-${n}`)), due + 86400000);
  }
});

test('old first deadlines are repaired after update without requiring opt-out', async t => {
  const f = await fixture(t); await f.service.toggle(true);
  const correct = f.config().community.nextSyncAt;
  f.config().community.nextSyncAt = new Date(Date.parse(correct) + 86400000).toISOString();
  await createCommunityService(f.options).tick();
  assert.equal(f.config().community.nextSyncAt, correct);
  assert.equal(f.requests.length, 1);
  f.advance(Date.parse(correct) - f.time() + 1);
  await f.service.tick();
  assert.equal(f.requests.at(-1).action, 'sync');
});

test('manual refresh receives new authors and starts indexing without leave/join or postponing the next daily slot', async t => {
  const f = await fixture(t); await f.service.toggle(true);
  const due = f.config().community.nextSyncAt;
  await assert.rejects(f.service.refresh(), { code: 'COMMUNITY_REFRESH_COOLDOWN' });
  assert.equal(f.requests.length, 1);
  f.advance(60001);
  f.response(() => Response.json({ ok: true, profiles: [profile('42'), profile('100'), profile('101')] }));
  const refreshed = await f.service.refresh();
  assert.deepEqual(f.requests.map(r => r.action), ['join', 'sync']);
  assert.equal(refreshed.enabled, true);
  assert.deepEqual(refreshed.profiles.map(p => p.userId), ['42', '100', '101']);
  assert.equal(Date.parse(f.config().community.nextSyncAt), Date.parse(due) > f.time() ? Date.parse(due) : Date.parse(due) + 86400000);
  assert.equal(f.indexRequests.length, 2);
  await f.service.tick();
  assert.equal(f.requests.length, 2);
  await assert.rejects(f.service.refresh(), { code: 'COMMUNITY_REFRESH_COOLDOWN' });
  await f.service.toggle(false);
  await assert.rejects(f.service.refresh(), { code: 'COMMUNITY_NOT_ACTIVE' });
});

test('manual refresh errors preserve membership and honor retry backoff without repeating join', async t => {
  const f = await fixture(t); await f.service.toggle(true); f.advance(60001);
  const profiles = structuredClone(f.config().community.profiles);
  f.response(() => { throw Error('Offline'); });
  const result = await f.service.refresh();
  assert.equal(result.enabled, true); assert.equal(result.status, 'error');
  assert.deepEqual(result.profiles, profiles);
  await assert.rejects(f.service.refresh(), { code: 'COMMUNITY_REFRESH_COOLDOWN' });
  assert.deepEqual(f.requests.map(r => r.action), ['join', 'sync']);
});

test('corrupted registration cannot keep community enabled after local opt-out', async t => {
  const f = await fixture(t); await f.service.toggle(true);
  await fs.writeFile(path.join(f.options.directory, 'community-registration.json'), '{broken');
  const result = await f.service.toggle(false);
  assert.equal(result.enabled, false); assert.equal(result.pending, 'leave'); assert.ok(result.lastError);
  assert.ok(f.removed.includes('100')); assert.equal(f.requests.length, 1);
  assert.equal(await fs.readFile(path.join(f.options.directory, 'community-registration.json'), 'utf8'), '{broken');
});

test('a damaged registration stops community on account change and preserves the pending old withdrawal', async t => {
  const f = await fixture(t); await f.service.toggle(true);
  await fs.writeFile(path.join(f.options.directory, 'community-registration.json'), '{broken'); f.account('43');
  await f.service.tick(); assert.equal(f.config().community.enabled, false); assert.equal(f.config().community.pending, 'leave');
  assert.equal(f.config().community.profileId, '42'); assert.equal(f.requests.length, 1); assert.ok(f.removed.includes('100'));
});

test('lost registration cannot enroll another account or installation before the old withdrawal is resolved', async t => {
  const f = await fixture(t); await f.service.toggle(true);
  await fs.unlink(path.join(f.options.directory, 'community-registration.json')); f.account('43');
  await assert.rejects(f.service.toggle(true), { code: 'COMMUNITY_STORAGE_ERROR' });
  assert.equal(f.config().community.enabled, false); assert.equal(f.config().community.pending, 'leave'); assert.equal(f.requests.length, 1);
});

test('leaving immediately removes only community authors and preserves personal favorites and priorities', async t => {
  const f = await fixture(t); await f.service.toggle(true); await f.service.toggle(false);
  assert.equal(f.config().community.enabled, false); assert.deepEqual(f.removed, ['100']);
  assert.deepEqual(effectiveFavoriteProfiles(f.config()).map(p => p.userId), [DEFAULT_FAVORITE_PROFILE.userId, '99']);
  assert.equal(f.config().tasks.comments.prioritizeFavorites, true);
  assert.deepEqual(f.requests.map(r => r.action), ['join','leave']);
});

test('lost join response is retried using the same persisted credential and installation', async t => {
  const f = await fixture(t); f.response(() => { throw Error('Lost response'); });
  const pending = await f.service.toggle(true); assert.equal(pending.pending, 'join'); assert.equal(pending.enabled, true);
  const first = f.requests[0]; f.advance(2 * 3600000); f.response(() => Response.json({ ok: true, profiles: [profile('100')] }));
  await createCommunityService(f.options).tick(); assert.equal(f.config().community.status, 'active');
  assert.equal(f.requests[1].body.installationId, first.body.installationId); assert.equal(f.requests[1].headers.Authorization, first.headers.Authorization);
});

test('offline leave persists across restart and stops community use before the web responds', async t => {
  const f = await fixture(t); await f.service.toggle(true); f.response(() => { throw Error('Offline'); });
  await f.service.toggle(false); assert.equal(f.config().community.pending, 'leave'); assert.equal(f.config().community.enabled, false);
  assert.equal(effectiveFavoriteProfiles(f.config()).some(p => p.userId === '100'), false);
  f.advance(2 * 3600000); f.response(() => Response.json({ ok: true })); await createCommunityService(f.options).tick();
  assert.equal(f.config().community.pending, ''); assert.equal(f.requests.at(-1).action, 'leave');
});

test('account changes withdraw the previous profile and never enroll the replacement automatically', async t => {
  const f = await fixture(t); await f.service.toggle(true); f.account('43'); await f.service.tick();
  assert.equal(f.requests.at(-1).action, 'leave'); assert.equal(f.config().community.enabled, false);
  assert.equal(f.requests.filter(r => r.action === 'join').length, 1);
});

test('administrator blocking or withdrawal removes community authors and does not retry enrollment', async t => {
  for (const code of ['community_blocked','community_inactive']) {
    const f = await fixture(t); await f.service.toggle(true); f.advance(3 * 86400000);
    f.response(() => Response.json({ code, message: 'Disabled' }, { status: 403 })); await f.service.tick();
    assert.equal(f.config().community.enabled, false); assert.equal(f.config().community.pending, ''); assert.ok(f.removed.includes('100'));
    await f.service.tick(); assert.equal(f.requests.length, 2);
  }
});

test('bad directory responses preserve previous data; metadata survives successful renewals', async t => {
  const f = await fixture(t); await f.service.toggle(true);
  f.config().community.profiles.find(p => p.userId === '100').indexStatus = 'empty';
  f.advance(3 * 86400000); f.response(() => Response.json({ ok: true, profiles: [{ userId: 'invalid' }] })); await f.service.tick();
  assert.equal(f.config().community.status, 'error'); assert.ok(f.config().community.profiles.some(p => p.userId === '100'));
  f.advance(2 * 3600000); f.response(() => Response.json({ ok: true, profiles: [profile('100','Updated name')] })); await f.service.tick();
  assert.equal(f.config().community.profiles[0].indexStatus, 'empty'); assert.equal(f.config().community.profiles[0].name, 'Updated name');
});

test('priority guards cover all five tools and normalization discards credentials and unsafe avatars', () => {
  for (const id of ['modelDownloads','comments','modelLikes','modelCollections']) assert.equal(removesCommunityPriority({ [id]: { prioritizeFavorites: false } }), true);
  assert.equal(removesCommunityPriority({ modelBoosts: { favoriteOnly: false } }), true);
  assert.equal(removesCommunityPriority({ comments: { enabled: false } }), false);
  const c = normalizeCommunity({ enabled: true, credential: 'secret', profiles: [{ ...profile('100'), avatarUrl: 'https://evil.example/x' }] });
  assert.equal(c.credential, undefined); assert.equal(c.profiles[0].avatarUrl, '');
});
