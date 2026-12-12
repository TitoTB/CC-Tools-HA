import { apiSessionState } from './apiSession.js';
import { verifyPersistedSession } from './browserManager.js';
import { attemptAutomaticSessionRecovery } from './sessionRecovery.js';

// Missing in-memory credentials are not evidence of an expired server session.
// Recover before any action, retaining cooldowns and requiring the configured account.
export async function ensureTaskApiSession(config, {
  session = apiSessionState, recover = attemptAutomaticSessionRecovery, verify = verifyPersistedSession
} = {}) {
  const expected = String(config.crealityProfile?.userId || '');
  const ready = () => {
    const current = session();
    return current.available && (!expected || String(current.userId) === expected);
  };
  if (ready()) return { ready: true, recovered: false };
  const recovery = await recover(config, { preflight: true });
  if (ready()) return { ready: true, recovered: Boolean(recovery.recovered) };
  let verification;
  try {
    verification = await verify();
    if (verification.authenticated && ready()) return { ready: true, recovered: true };
  } catch (error) {
    if (['LOGIN_REQUIRED', 'SECURITY_CHALLENGE'].includes(error?.code)) {
      error.sessionPreflight = true;
      throw error;
    }
    verification = { authenticated: false, reason: error?.code || 'SESSION_CHECK_UNAVAILABLE' };
  }
  const error = new Error('No se pudo verificar la sesión de Creality Cloud antes de ejecutar la tarea. No se ha enviado ninguna acción.');
  Object.assign(error, {
    code: 'SESSION_CHECK_UNAVAILABLE', category: 'session', systemic: false, silentRetry: true, sessionPreflight: true,
    execution: { channel: 'api', label: 'API (comprobación de sesión)', fallbackUsed: false },
    technical: {
      stage: 'task-session-preflight', automaticLoginEnabled: config.crealitySession?.autoLoginEnabled === true,
      recovery: { attempted: recovery.attempted === true, recovered: recovery.recovered === true, reason: recovery.reason || '' },
      verification: { authenticated: verification?.authenticated === true, reason: verification?.reason || 'API_SESSION_NOT_VERIFIED' }
    }
  });
  throw error;
}
