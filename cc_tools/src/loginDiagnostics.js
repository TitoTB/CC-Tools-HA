import { appendRun } from './storage.js';
import { diagnoseTaskError } from './crealityDiagnostics.js';

export async function recordLoginConfirmationError(error, { startedAt = new Date().toISOString(), append = appendRun,
  diagnose = diagnoseTaskError, now = () => new Date().toISOString() } = {}) {
  const diagnostic = await diagnose(error, null, null, {
    code: error.code || 'LOGIN_CONFIRMATION_FAILED', category: 'session',
    message: error.message || 'No se pudo confirmar la sesión de Creality Cloud.'
  });
  await append({ taskId: 'crealitySession', source: 'login', status: 'error', startedAt, finishedAt: now(),
    message: diagnostic.message, screenshots: [],
    details: { execution: { channel: 'browser', label: 'Navegador (Playwright)', fallbackUsed: false },
      actionExecuted: false, diagnostics: [diagnostic], loginPhase: 'close-and-confirm' } });
  return diagnostic;
}
