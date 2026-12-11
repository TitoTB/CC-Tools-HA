import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { completeApiClientMetadata, selectApiClientMetadata, apiTimezoneOffset } from '../src/apiClientMetadata.js';
import { captureRememberedApiAccount, recoverApiSession } from '../src/apiSessionRecovery.js';
import { rememberApiSession, clearApiSession, apiPost } from '../src/apiSession.js';
import { runApiCheckin } from '../src/apiCheckin.js';
import { assertCommentValidation } from '../src/apiCommentImage.js';

const metadata = { __cxy_app_id_: 'cxy-gen2', __cxy_app_ver_: '7.3.28', __cxy_platform_: '2', __cxy_os_lang_: '7',
  __cxy_duid_: 'client-fixture', __cxy_brand_: 'creality', __cxy_app_ch_: 'Chrome 158.0.0.0', __cxy_os_ver_: 'Windows 10', __cxy_timezone_: '3600' };
const now = new Date('2026-12-11T12:00:00Z');
const accountState = userId => ({ origins: [{ origin: 'https://id.creality.com', localStorage: [{ name: 'id-application-user',
  value: JSON.stringify([{ userId, token: 'remembered-identity-fixture', password: 'never-persist-password' }]) }] }] });
const required = ['__cxy_timezone_', '__cxy_brand_', '__cxy_app_ch_', '__cxy_os_ver_'];

test('preserves verified client metadata and excludes credentials, cookies and request identifiers', () => {
  const selected = selectApiClientMetadata({ ...metadata, __cxy_token_: 'old-api-token', __cxy_uid_: '123', __cxy_session_: 'old-session',
    __cxy_requestid_: 'old-request', cookie: 'private-cookie', authorization: 'private-auth' });
  assert.deepEqual(selected, metadata);
  assert.deepEqual(completeApiClientMetadata(selected), metadata);
  assert.deepEqual(selectApiClientMetadata(null), {});
  assert.equal(completeApiClientMetadata({ __cxy_brand_: 'bad\r\nheader' }).__cxy_brand_, 'creality');
});

test('legacy account metadata is completed with real runtime information and correct timezone/DST', () => {
  const completed = completeApiClientMetadata({}, { duid: 'legacy-client', timezone: 'Europe/Madrid', now });
  for (const name of required) assert.ok(completed[name]);
  assert.equal(completed.__cxy_duid_, 'legacy-client');
  assert.equal(completed.__cxy_timezone_, '3600');
  assert.match(completed.__cxy_os_ver_, new RegExp(os.type()));
  assert.equal(apiTimezoneOffset('Europe/Madrid', new Date('2026-07-01T12:00:00Z')), '7200');
  assert.equal(apiTimezoneOffset('America/New_York', now), '-18000');
  assert.equal(apiTimezoneOffset('Asia/Kolkata', now), '19800');
  assert.equal(apiTimezoneOffset('UTC', now), '0');
});

test('browser capture and close retain metadata for the exact remembered account only', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-metadata-capture-'));
  const file = path.join(dir, 'account.json');
  try {
    await captureRememberedApiAccount(accountState('123'), true, '123', file, {
      requestHeaders: { ...metadata, __cxy_uid_: '123', __cxy_token_: 'old-access-token', cookie: 'private-cookie' }, timezone: 'Europe/Madrid', now
    });
    const saved = JSON.parse(await fs.readFile(file, 'utf8'));
    assert.deepEqual(saved.clientMetadata, metadata);
    await captureRememberedApiAccount(accountState('123'), true, '123', file, { now });
    assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')).clientMetadata, metadata);
    assert.doesNotMatch(await fs.readFile(file, 'utf8'), /never-persist-password|old-access-token|private-cookie/);
    await captureRememberedApiAccount(accountState('456'), true, '456', file, { requestHeaders: { ...metadata, __cxy_uid_: '123' } });
    const switched = JSON.parse(await fs.readFile(file, 'utf8'));
    assert.equal(switched.userId, '456');
    assert.notEqual(switched.clientMetadata.__cxy_duid_, metadata.__cxy_duid_);
    assert.notEqual(switched.clientMetadata.__cxy_app_ch_, metadata.__cxy_app_ch_);
    await captureRememberedApiAccount(null, false, '', file);
    await assert.rejects(fs.access(file));
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

for (const legacy of [false, true]) test(`recovery retains complete headers through OAuth and subsequent boost, comment validation and check-in (legacy=${legacy})`, async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-metadata-recovery-'));
  const file = path.join(dir, 'account.json');
  t.after(async () => { clearApiSession(); await fs.rm(dir, { recursive: true, force: true }); });
  await fs.writeFile(file, JSON.stringify({ userId: '123', token: 'remembered-identity-fixture', duid: 'client-fixture',
    ...(!legacy ? { clientMetadata: { ...metadata, __cxy_token_: 'must-not-reuse', cookie: 'must-not-reuse' }, timezone: 'Europe/Madrid' } : {}) }));
  let oauthCalls = 0;
  const fetcher = async (url, options) => {
    for (const name of required) assert.ok(options.headers[name]);
    assert.equal(options.headers.__cxy_timezone_, '3600');
    assert.equal(options.headers.cookie, undefined);
    const endpoint = new URL(url);
    oauthCalls++;
    if (oauthCalls === 1) {
      assert.equal(options.headers.__cxy_token_, 'remembered-identity-fixture');
      return { ok: true, json: async () => ({ code: 0, result: { location: `${endpoint.searchParams.get('redirect_uri')}&code=oauth-fixture` } }) };
    }
    if (oauthCalls === 2) {
      assert.equal(options.headers.__cxy_token_, undefined);
      return { ok: true, json: async () => ({ code: 0, result: { token: 'fresh-access-token', userId: '123' } }) };
    }
    assert.equal(options.headers.__cxy_token_, 'fresh-access-token');
    return { ok: true, json: async () => ({ code: 0, result: { profileUserInfo: { base: { userId: '123' } } } }) };
  };
  const recovery = await recoverApiSession({ enabled: true, expectedUserId: '123', file, timezone: 'Europe/Madrid', now, fetcher });
  assert.equal(recovery.authenticated, true);
  assert.equal(oauthCalls, 3);
  const upgraded = JSON.parse(await fs.readFile(file, 'utf8'));
  for (const name of required) assert.ok(upgraded.clientMetadata[name]);
  assert.equal(upgraded.token, 'remembered-identity-fixture');
  assert.doesNotMatch(await fs.readFile(file, 'utf8'), /fresh-access-token|must-not-reuse/);
  if (!legacy) assert.deepEqual(upgraded.clientMetadata, metadata);
  const calls = [];
  let statusReads = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const endpoint = new URL(url);
    calls.push(endpoint.pathname);
    for (const name of required) assert.ok(options.headers[name]);
    assert.equal(options.headers.__cxy_token_, 'fresh-access-token');
    assert.equal(options.headers.__cxy_uid_, '123');
    assert.equal(options.headers.cookie, undefined);
    if (endpoint.pathname.endsWith('/boost/list')) return Response.json({ code: 0, result: { count: 0 } });
    if (endpoint.pathname.endsWith('/green/content')) return Response.json({ code: 0, result: { list: [{ dataId: 'modelCommentDesc', suggestion: 'pass' }] } });
    assert.equal(endpoint.hostname, 'www.crealitycloud.com');
    if (endpoint.pathname.endsWith('/getLastCheckin')) return Response.json({ code: 0, result: { hasDid: ++statusReads > 1 } });
    if (endpoint.pathname.endsWith('/checkinV2')) return Response.json({ code: 0, result: { hasDid: false } });
    assert.fail(endpoint.pathname);
  });
  assert.equal((await apiPost('/api/cxy/v2/boost/list', { page: 1, pageSize: 1, state: 1 })).result.count, 0);
  assertCommentValidation(await apiPost('/api/cxy/v2/green/content', { sourceType: 'comment', contents: [{ dataId: 'modelCommentDesc', content: 'fixture text' }] }), 'texto');
  const checkin = await runApiCheckin({ now });
  assert.equal(checkin.checkin.status, 'completed_now');
  assert.equal(calls.filter(item => item.endsWith('/checkinV2')).length, 1);
  assert.equal(calls.some(item => item.endsWith('/boost/boost') || item.endsWith('/postComment')), false);
});

test('regular session capture also completes missing metadata before requests', async t => {
  t.after(clearApiSession);
  rememberApiSession({ __cxy_token_: 'fixture-token', __cxy_uid_: '123' });
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    for (const name of required) assert.ok(options.headers[name]);
    return Response.json({ code: 0, result: { count: 0 } });
  });
  assert.equal((await apiPost('/api/cxy/v2/boost/list')).ok, true);
});
