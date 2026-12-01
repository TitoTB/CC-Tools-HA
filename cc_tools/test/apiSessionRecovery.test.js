import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { captureRememberedApiAccount, recoverApiSession, selectRememberedApiAccount } from '../src/apiSessionRecovery.js';
import { clearApiSession } from '../src/apiSession.js';

test('cuenta recordada: selecciona el usuario exacto y no adivina entre cuentas', () => {
  const accounts = [{ userId: '123', token: 'test-identity' }, { userId: '456', token: 'other' }];
  assert.equal(selectRememberedApiAccount(accounts), null);
  assert.equal(selectRememberedApiAccount(accounts, '789'), null);
  assert.equal(selectRememberedApiAccount(accounts, '123').token, 'test-identity');
  assert.equal(selectRememberedApiAccount([{ userId: '123', token: 'a', isNeedBindPhone: true }]), null);
});

test('OAuth API recupera y verifica la cuenta sin navegador ni contraseñas', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-api-login-'));
  const file = path.join(directory, 'account.json');
  try {
    await captureRememberedApiAccount({ origins: [{ origin: 'https://id.creality.com', localStorage: [{ name: 'id-application-user', value: JSON.stringify([{ userId: '123', token: 'test-identity', password: 'never-save' }]) }] }] }, true, '123', file);
    assert.equal((await fs.readFile(file, 'utf8')).includes('never-save'), false);
    let calls = 0;
    const fetcher = async (url, options) => {
      calls++;
      const parsed = new URL(url);
      assert.equal(options.redirect, 'error');
      if (calls === 1) {
        assert.equal(parsed.hostname, 'id.creality.com');
        assert.equal(options.headers.__cxy_token_, 'test-identity');
        return { ok: true, json: async () => ({ code: 0, result: { location: `${parsed.searchParams.get('redirect_uri')}&code=test-code` } }) };
      }
      if (calls === 2) {
        assert.equal(parsed.pathname, '/api/cxy/account/v2/oauthLogin');
        assert.equal(options.headers.__cxy_token_, undefined);
        assert.deepEqual(JSON.parse(options.body), { code: 'test-code', clientId: 'f9c302ecc29c59a0a6e921ff39a073ca', redirecturi: 'https://www.crealitycloud.com/es/workbench-beta/?type=1' });
        return { ok: true, json: async () => ({ code: 0, result: { token: 'fresh-test-token', userId: '123' } }) };
      }
      assert.equal(options.headers.__cxy_token_, 'fresh-test-token');
      return { ok: true, json: async () => ({ code: 0, result: { profileUserInfo: { base: { userId: '123' } } } }) };
    };
    assert.equal((await recoverApiSession({ enabled: false, file, fetcher })).reason, 'AUTO_LOGIN_DISABLED');
    assert.equal(calls, 0);
    assert.equal((await recoverApiSession({ enabled: true, file, expectedUserId: '123', fetcher })).authenticated, true);
    assert.equal(calls, 3);
    await captureRememberedApiAccount(null, false, '', file);
    assert.equal((await recoverApiSession({ enabled: true, file, fetcher })).reason, 'REMEMBERED_ACCOUNT_NOT_FOUND');
  } finally { clearApiSession(); await fs.rm(directory, { recursive: true, force: true }); }
});

test('OAuth no acepta redirecciones externas ni una sesión de otra cuenta', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-api-login-'));
  const file = path.join(directory, 'account.json');
  try {
    await fs.writeFile(file, JSON.stringify({ userId: '123', token: 'test-identity' }));
    let calls = 0;
    const fetcher = async () => { calls++; return { ok: true, json: async () => ({ code: 0, result: { location: 'https://other.invalid/?code=secret' } }) }; };
    assert.equal((await recoverApiSession({ enabled: true, file, expectedUserId: '456', fetcher })).reason, 'REMEMBERED_ACCOUNT_MISMATCH');
    assert.equal(calls, 0);
    assert.equal((await recoverApiSession({ enabled: true, file, expectedUserId: '123', fetcher })).reason, 'OAUTH_RESPONSE_UNRECOGNIZED');
    assert.equal(calls, 1);
    const mismatch = async (url) => ({ ok: true, json: async () => ({ code: 0, result: new URL(url).hostname === 'id.creality.com' ? { location: 'https://www.crealitycloud.com/es/workbench-beta/?code=test' } : { token: 'test', userId: '456' } }) });
    assert.equal((await recoverApiSession({ enabled: true, file, expectedUserId: '123', fetcher: mismatch })).reason, 'OAUTH_ACCOUNT_UNVERIFIED');
  } finally { clearApiSession(); await fs.rm(directory, { recursive: true, force: true }); }
});
