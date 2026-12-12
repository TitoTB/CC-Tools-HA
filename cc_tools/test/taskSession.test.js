import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureTaskApiSession } from '../src/taskSession.js';

const config = () => ({ crealityProfile: { userId: '123' }, crealitySession: { autoLoginEnabled: true, authenticated: true }, automationHealth: { state: 'active' } });

test('a ready API session avoids recovery and browser work', async () => {
  const result = await ensureTaskApiSession(config(), {
    session: () => ({ available: true, userId: '123' }),
    recover: () => assert.fail('Unexpected recovery'), verify: () => assert.fail('Unexpected browser')
  });
  assert.equal(result.ready, true);
});

test('missing credentials recover before the task without requiring a session-expired pause', async () => {
  let available = false;
  const current = config();
  const result = await ensureTaskApiSession(current, {
    session: () => ({ available, userId: '123' }),
    recover: async (received, options) => {
      assert.equal(received, current);
      assert.equal(received.automationHealth.state, 'active');
      assert.deepEqual(options, { preflight: true });
      available = true;
      return { attempted: true, recovered: true };
    }, verify: () => assert.fail('Must keep API-first after recovery')
  });
  assert.equal(result.recovered, true);
  assert.equal(current.crealitySession.authenticated, true);
});

test('a persisted browser session can supply the API credentials when automatic login is disabled', async () => {
  let available = false;
  const current = config(); current.crealitySession.autoLoginEnabled = false;
  assert.equal((await ensureTaskApiSession(current, {
    session: () => ({ available, userId: '123' }),
    recover: async () => ({ attempted: false, recovered: false, reason: 'AUTO_LOGIN_DISABLED' }),
    verify: async () => { available = true; return { authenticated: true }; }
  })).ready, true);
});

test('inconclusive session checks defer the task without marking the account closed', async () => {
  const current = config();
  await assert.rejects(ensureTaskApiSession(current, {
    session: () => ({ available: false }),
    recover: async () => ({ attempted: false, recovered: false, reason: 'RETRY_NOT_DUE' }),
    verify: async () => ({ checked: false, authenticated: false, reason: 'SESSION_CHECK_INCONCLUSIVE' })
  }), error => {
    assert.equal(error.code, 'SESSION_CHECK_UNAVAILABLE');
    assert.equal(error.sessionPreflight, true);
    assert.equal(error.silentRetry, true);
    assert.equal(error.systemic, false);
    assert.equal(error.technical.stage, 'task-session-preflight');
    return true;
  });
  assert.equal(current.crealitySession.authenticated, true);
  assert.equal(current.automationHealth.state, 'active');
});

test('confirmed login failure is retained, instead of becoming a reward error', async () => {
  const error = Object.assign(new Error('Login required'), { code: 'LOGIN_REQUIRED', systemic: true });
  await assert.rejects(ensureTaskApiSession(config(), {
    session: () => ({ available: false }), recover: async () => ({ recovered: false }), verify: async () => { throw error; }
  }), received => received === error && received.sessionPreflight);
});

test('another account or a successful browser check without API credentials cannot authorize a task', async () => {
  for (const session of [() => ({ available: true, userId: '456' }), () => ({ available: false })]) {
    await assert.rejects(ensureTaskApiSession(config(), {
      session, recover: async () => ({ recovered: false }), verify: async () => ({ authenticated: true })
    }), { code: 'SESSION_CHECK_UNAVAILABLE' });
  }
});
