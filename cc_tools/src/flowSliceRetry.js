import fs from 'node:fs/promises';
import path from 'node:path';
import { apiSessionState } from './apiSession.js';
import { summarizeApiResponse } from './apiDiagnostics.js';
import { flowError } from './flowSlicerSelection.js';

const ENDPOINT = '/api/cxy/v3/model/generalSlice';
export const flowSliceRetryDelay = failures => Math.min(360, 60 * 2 ** Math.max(0, Math.min(10, failures) - 1)) * 60000;
function diagnosed(error) {
  error.actionExecuted = false;
  error.diagnostic = { code: error.code, category: 'technical', systemic: false, message: error.message, technical: error.technical };
  return error;
}

export function createFlowSliceRetry({ directory = process.env.CCTOOLS_DATA_DIR || path.resolve('data'),
  account = () => apiSessionState().userId, now = Date.now, isSpeedUp = false } = {}) {
  const file = path.join(directory, 'flowslicer-retry.json');
  let queue = Promise.resolve();
  const locked = fn => { const result = queue.catch(() => {}).then(fn); queue = result.catch(() => {}); return result; };
  const currentAccount = () => /^\d{1,20}$/.test(String(account() || '')) ? String(account()) : '';
  // Records written before 1.0.70 belong to the formerly forced accelerated mode.
  const sameMode = record => record && (record.isSpeedUp !== false) === isSpeedUp;
  async function load() {
    try {
      const state = JSON.parse(await fs.readFile(file, 'utf8'));
      if (state.version !== 1 || !state.accounts || typeof state.accounts !== 'object' || Array.isArray(state.accounts)) throw Error('Invalid state');
      return state;
    } catch (error) {
      if (error.code === 'ENOENT') return { version: 1, accounts: {} };
      throw flowError('FLOWSLICER_RETRY_STATE_UNAVAILABLE', 'No se pudo leer el estado de reintentos de FlowSlicer. No se solicitó otro laminado.');
    }
  }
  async function save(state) {
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(file + '.tmp', JSON.stringify(state), { mode: 0o600 });
    await fs.rename(file + '.tmp', file);
  }
  function cooldown(record) {
    if (!sameMode(record) || Number(record.retryAt || 0) <= now()) return;
    const minutes = Math.max(1, Math.ceil((record.retryAt - now()) / 60000));
    const error = flowError('FLOWSLICER_SLICE_COOLDOWN', `FlowSlicer espera antes de repetir un laminado rechazado por derechos de uso. Reintento disponible en ${minutes} minutos. No se envió ninguna impresión.`);
    error.retryAt = new Date(record.retryAt).toISOString();
    error.technical = { stage: 'slice-cooldown', endpoint: ENDPOINT, responseCode: 400006,
      retryAt: error.retryAt, failureCount: record.failures, isSpeedUp, noSliceRequested: true, noPrintSubmitted: true };
    throw diagnosed(error);
  }
  return {
    async assertAvailable() {
      const userId = currentAccount();
      if (userId) cooldown((await load()).accounts[userId]);
    },
    submit(post, body) {
      return locked(async () => {
        const userId = currentAccount();
        const state = userId ? await load() : { version: 1, accounts: {} };
        cooldown(state.accounts[userId]);
        const response = await post(ENDPOINT, { ...body, isSpeedUp });
        if (!response.ok && response.reason === 'API_ERROR' && Number(response.code ?? response.diagnostic?.responseCode) === 400006) {
          const previous = sameMode(state.accounts[userId]) ? state.accounts[userId] : null;
          const failures = Math.min(10, Math.max(0, Number(previous?.failures) || 0) + 1);
          const retryAt = now() + flowSliceRetryDelay(failures);
          if (userId) { state.accounts[userId] = { failures, retryAt, isSpeedUp }; await save(state); }
          const error = flowError('FLOWSLICER_ENTITLEMENT_REJECTED', 'Creality Cloud rechazó el laminado al comprobar los derechos de uso (400006). Puede estar relacionado con permisos o cuota; comprueba el laminado desde la web de Creality. No se envió ninguna impresión.');
          error.retryAt = new Date(retryAt).toISOString();
          error.technical = { stage: 'slice-submission', endpoint: ENDPOINT,
            api: summarizeApiResponse(response, ENDPOINT), retryAt: error.retryAt, failureCount: failures, isSpeedUp,
            quotaExhaustedConfirmed: false, noPrintSubmitted: true };
          throw diagnosed(error);
        }
        if (response.ok && userId && state.accounts[userId]) { delete state.accounts[userId]; await save(state); }
        return response;
      });
    }
  };
}

export const flowSliceRetry = createFlowSliceRetry();
