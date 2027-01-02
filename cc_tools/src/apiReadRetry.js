import { setTimeout as pause } from 'node:timers/promises';
import { summarizeApiResponse } from './apiDiagnostics.js';

// For read-only endpoints only. Never wrap print, comment, vote or slice submissions.
export async function readApiWithRetry(post, endpoint, body, { code, message, sleep = pause, assertActive, attempts = 3 } = {}) {
  let response;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    assertActive?.();
    response = await post(endpoint, body);
    if (response.ok) return response.result;
    const api = summarizeApiResponse(response, endpoint);
    const authentication = ['LOGIN_REQUIRED', 'NO_SESSION'].includes(response.reason);
    const transient = !authentication && (response.reason === 'NETWORK_ERROR' || api.httpStatus === 429 || api.httpStatus >= 500);
    if (!transient || attempt === attempts) {
      throw Object.assign(new Error(authentication ? 'Inicia sesión en Creality Cloud para continuar.' : message), {
        code: authentication ? 'LOGIN_REQUIRED' : code,
        execution: { channel: 'api', label: 'API', fallbackUsed: false },
        technical: { stage: 'read-only-query', api, attempts: attempt, retryable: transient, noPrintSubmitted: true }
      });
    }
    await sleep(attempt * 1000);
  }
}
