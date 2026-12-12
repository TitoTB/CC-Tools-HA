import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-task-session-flow-'));
process.env.CCTOOLS_DATA_DIR = directory;
const { readConfig, writeConfig, readRuns } = await import('../src/storage.js');
const { clearApiSession, apiSessionState } = await import('../src/apiSession.js');
const { runTaskNow, schedulerState } = await import('../src/scheduler.js');

test('task recovers missing API session from a remembered account after restart, then runs without browser fallback', async t => {
  t.after(async () => { clearApiSession(); await fs.rm(directory, { recursive: true, force: true }); });
  const config = await readConfig();
  config.telegram.enabled = false;
  config.crealityProfile = { userId: '123' };
  config.crealitySession.autoLoginEnabled = true;
  config.crealitySession.autoLoginLastAttemptAt = new Date().toISOString();
  config.crealitySession.autoLoginLastStatus = 'success';
  config.automationHealth.state = 'active';
  await writeConfig(config);
  await fs.writeFile(path.join(directory, 'api-remembered-account.json'), JSON.stringify({ userId: '123', token: 'remembered-fixture', duid: 'client-fixture' }));
  clearApiSession();
  const calls = [];
  let expireNextProfile = false;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const target = new URL(url);
    calls.push(target.pathname);
    let result;
    if (target.hostname === 'id.creality.com') {
      assert.equal(options.headers.__cxy_token_, 'remembered-fixture');
      result = { location: `${target.searchParams.get('redirect_uri')}&code=fixture-code` };
    } else if (target.pathname.endsWith('/oauthLogin')) result = { token: 'fresh-fixture-token', userId: '123' };
    else {
      assert.equal(options.headers.__cxy_token_, 'fresh-fixture-token');
      for (const header of ['__cxy_timezone_', '__cxy_brand_', '__cxy_os_ver_', '__cxy_app_ch_']) assert.ok(options.headers[header]);
      if (target.pathname.endsWith('/getInfo')) {
        if (expireNextProfile) { expireNextProfile = false; return Response.json({ code: 4, msg: 'Expired token' }); }
        result = { profileUserInfo: { base: { userId: '123' } }, walletUserInfo: { kwbeans: 100 } };
      }
      else if (target.pathname.endsWith('/recordListPage')) result = { count: 0, list: [] };
      else if (target.pathname.endsWith('/getLastCheckin')) result = { hasDid: true };
      else assert.fail(`Unexpected action or browser request: ${target.pathname}`);
    }
    return Response.json({ code: 0, result });
  });
  const result = await runTaskNow('creality', 'manual', { skipRaffle: true });
  assert.equal(result.status, 'success');
  assert.equal(apiSessionState().available, true);
  assert.ok(calls.indexOf('/api/cxy/account/v2/oauthLogin') < calls.indexOf('/api/cxy/v2/task/getLastCheckin'));
  assert.equal(calls.filter(item => item.endsWith('/oauthLogin')).length, 1);
  assert.equal(calls.some(item => item.endsWith('/checkinV2')), false);
  assert.equal((await readConfig()).crealitySession.autoLoginLastStatus, 'success');
  assert.equal((await readRuns())[0].details.execution.channel, 'api');
  assert.equal(schedulerState().running, false);
  // A token that expires in the pre-task points query must be recovered again
  // before the task can fall through to a browser with no API credentials.
  expireNextProfile = true;
  const second = await runTaskNow('creality', 'manual', { skipRaffle: true });
  assert.equal(second.status, 'success');
  assert.equal(calls.filter(item => item.endsWith('/oauthLogin')).length, 2);
  assert.equal(apiSessionState().available, true);
});
