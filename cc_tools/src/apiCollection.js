import { apiPost } from './apiSession.js';
import { summarizeApiResponse, diagnosticDesign } from './apiDiagnostics.js';
import { createApiModelIdentityResolver } from './apiModelIdentity.js';
import { findIncentiveTaskRecord, progressFromIncentiveTaskRecord, compareIncentiveProgress } from './incentiveTasks.js';

const TITLE = 'Collection Models';
const execution = { channel: 'api', label: 'API', fallbackUsed: false };
const actionKey = 'add_to_collection';
const failure = (code, message, systemic = false) => Object.assign(new Error(message), { code, category: systemic ? 'session' : 'action', systemic, execution });

export async function runCollectionWithSession(candidates, ownUserId, { bootstrap, ...dependencies }) {
  try { return await runApiCollection(candidates, ownUserId, dependencies); }
  catch (error) {
    if (error.code !== 'API_SESSION_NOT_CAPTURED') throw error;
    const outcome = await bootstrap(async () => {
      try { return await runApiCollection(candidates, ownUserId, dependencies); }
      catch (cause) {
        if (cause.code === 'API_SESSION_NOT_CAPTURED') throw failure('SESSION_CHECK_UNAVAILABLE', 'No se pudo capturar una sesión API verificable del navegador.');
        throw cause;
      }
    });
    return { ...outcome, details: { ...outcome.details, execution: { channel: 'api', label: 'API (sesión con Playwright)', fallbackUsed: true, fallbackReason: 'API_SESSION_NOT_CAPTURED' } } };
  }
}

export async function runApiCollection(candidates, ownUserId, { markAction, persistIdentity, post = apiPost, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  const blocked = new Set(['credited', 'already_applied', 'applied_uncredited', 'ambiguous']);
  candidates = candidates.filter((design) => !design.collectionCompleted && design.indexedOnly !== true && !blocked.has(design.collectionActionState));
  const details = { execution, acted: [], alreadyApplied: [], failures: [] };
  const result = (success, message, extra = {}) => ({ success, message, screenshots: [], details, ...extra });
  if (!candidates.length) return result(true, 'No hay diseños descargados pendientes de añadir a la colección.', { skipped: true });
  const read = async (endpoint, body = {}, design = null) => {
    const response = await post(endpoint, body);
    if (!response.ok) {
      const error = response.reason === 'NO_SESSION' ? failure('API_SESSION_NOT_CAPTURED', 'La sesión API todavía no se ha capturado.')
        : response.reason === 'LOGIN_REQUIRED' ? failure('LOGIN_REQUIRED', 'La sesión de Creality Cloud no está disponible para añadir a la colección.', true)
          : failure('COLLECTION_READ_UNAVAILABLE', design
            ? `No se pudo consultar el diseño para añadirlo a la colección (${response.code ?? response.reason}).`
            : `No se pudo comprobar la cuenta para añadir a la colección (${response.code ?? response.reason}).`);
      error.design = diagnosticDesign(design);
      error.technical = JSON.stringify({ stage: design ? 'model-detail' : 'account-check', api: summarizeApiResponse(response, endpoint),
        ...(design ? { design: error.design, requestedModelId: String(body.id || '').slice(0, 160) } : {}) });
      throw error;
    }
    return response.result;
  };
  const profile = await read('/api/cxy/v3/user/getInfo');
  const userId = String(profile?.profileUserInfo?.base?.userId || '');
  if (!userId || (ownUserId && userId !== String(ownUserId))) throw failure('LOGIN_REQUIRED', 'No se pudo confirmar la cuenta configurada en CC Tools.', true);
  let progressDiagnostic;
  const readProgress = async (afterAction = false) => {
    const response = await post('/api/cxy/v2/task/taskResponse', { page: 1, pageSize: 100, rewardType: 1 });
    progressDiagnostic = summarizeApiResponse(response, '/api/cxy/v2/task/taskResponse');
    if (!afterAction && ['NO_SESSION', 'LOGIN_REQUIRED'].includes(response.reason)) throw failure('LOGIN_REQUIRED', 'La sesión ha caducado al comprobar la recompensa de colección.', true);
    const match = response.ok ? findIncentiveTaskRecord(response.result, TITLE) : null;
    return progressFromIncentiveTaskRecord(match?.record, TITLE);
  };
  const before = await readProgress();
  if (!before) throw Object.assign(failure('COLLECTION_REWARD_UNAVAILABLE', 'No se pudo comprobar la recompensa Collection Models. No se ha guardado ningún diseño.'), {
    technical: JSON.stringify({ stage: 'reward-check', api: progressDiagnostic })
  });
  if (before.completed) {
    details.rewardVerification = { status: 'already_completed', before, after: before };
    return result(true, 'La recompensa diaria de colección ya estaba completada.', { skipped: true });
  }
  const resolveIdentity = createApiModelIdentityResolver({ post, persistIdentity });
  const unresolved = [];
  for (const design of candidates) {
    const identity = await resolveIdentity(design);
    const id = identity.id;
    if (!id) { unresolved.push(identity.diagnostic); continue; }
    let target;
    try { target = await read('/api/cxy/v3/model/modelGroupDetail', { id }, design); }
    catch(error) {
      if(error.systemic || error.code!=='COLLECTION_READ_UNAVAILABLE') throw error;
      details.retryableToday=true;
      details.selectionDeferredAuthors ||= [];
      const diagnostic={code:error.code,category:'technical',systemic:false,message:error.message,url:design.url,technical:error.technical};
      details.diagnostics ||= [];
      details.diagnostics.push(diagnostic);
      details.selectionDeferredAuthors.push({userId:String(design.ownerUserId || design.favoriteProfileId || ''),name:design.author || '',code:error.code,diagnostic});
      continue;
    }
    const model = target?.groupItem;
    const modelId = String(model?.id || '');
    const owner = String(model?.userInfo?.userId || model?.userId || '');
    const identityMatches = /^[a-f0-9]{24}$/i.test(id) ? id.toLowerCase() === modelId.toLowerCase() : String(model?.urlAlias || '').toLowerCase() === id.toLowerCase();
    if (!/^[a-f0-9]{24}$/i.test(modelId) || !identityMatches || !owner || owner === userId
      || (design.ownerUserId && String(design.ownerUserId) !== owner) || typeof model.isCollection !== 'boolean') continue;
    if (model.isCollection) {
      const verification = { status: 'already_applied', checkedAt: new Date().toISOString() };
      const updated = await markAction(design.id, actionKey, 'already_applied', verification);
      details.alreadyApplied.push({ ...(updated || design), previousAction: 'collection', rewardVerification: verification });
      continue;
    }
    // Reserve persistently before sending. A crash or lost response must not replay this mutation.
    const reservation = await markAction(design.id, actionKey, 'ambiguous', { status: 'unverified', before });
    if (!reservation) throw failure('COLLECTION_RESERVATION_FAILED', 'No se pudo registrar el intento de guardado. No se ha enviado la acción.');
    let sent;
    try { sent = await post('/api/cxy/v3/model/modelGroupCollection', { id: modelId, action: true }); }
    catch { sent = { ok: false, reason: 'NETWORK_ERROR' }; }
    if (!sent.ok) {
      const rejected = sent.reason === 'LOGIN_REQUIRED' || (sent.reason === 'API_ERROR' && sent.code != null && Number(sent.code) !== 0);
      if (rejected) await markAction(design.id, actionKey, 'pending', { status: 'unverified', before });
      if (sent.reason === 'LOGIN_REQUIRED') throw failure('LOGIN_REQUIRED', 'Creality Cloud rechazó el guardado porque la sesión ha caducado.', true);
      const message = rejected ? `Creality Cloud rechazó el guardado (código ${sent.code}).` : 'No se pudo confirmar el guardado. Este diseño no se volverá a enviar automáticamente.';
      const diagnostic = { code: rejected ? 'COLLECTION_REJECTED' : 'COLLECTION_OUTCOME_UNKNOWN', category: 'action', systemic: false, message,
        technical: { stage: 'collection-submit', modelGroupId: modelId, api: summarizeApiResponse(sent, '/api/cxy/v3/model/modelGroupCollection') } };
      details.failures.push({ title: design.title, url: design.url, error: message, diagnostic });
      details.diagnostics = [diagnostic];
      details.rewardVerification = { status: 'unverified', before };
      return result(false, message);
    }
    // Accepted action and reward are separate facts. Never undo/repeat the save to obtain points.
    await markAction(design.id, actionKey, 'applied_uncredited', { status: 'unverified', before });
    let after = null;
    for (const delay of [0, 3000, 5000]) {
      if (delay) await sleep(delay);
      after = await readProgress(true);
      if (after?.done > before.done) break;
    }
    const verification = compareIncentiveProgress(before, after);
    const updated = await markAction(design.id, actionKey, verification.status === 'credited' ? 'credited' : 'applied_uncredited', verification);
    details.acted.push({ ...(updated || design), modelGroupId: modelId, rewardVerification: verification });
    details.rewardVerification = verification;
    if (verification.status !== 'credited') {
      const message = verification.status === 'not_credited' ? 'Diseño añadido a la colección; Creality Cloud no acreditó la recompensa.' : 'Diseño añadido a la colección; no se pudo verificar la recompensa.';
      const diagnostic = { code: 'COLLECTION_REWARD_UNCONFIRMED', category: 'reward', systemic: false, message };
      details.failures.push({ title: design.title, url: design.url, error: message, diagnostic });
      details.diagnostics = [diagnostic];
      return result(false, message);
    }
    return result(true, 'Diseño añadido a la colección. Recompensa acreditada.');
  }
  if (details.alreadyApplied.length) return result(true, 'Los diseños comprobados ya estaban en la colección; se han registrado sin repetirlos.', { skipped: true });
  if(details.selectionDeferredAuthors?.length) { details.retryableToday=true; return result(true,'Hay autores pendientes de reintento; sus diseños no se consideran agotados.',{skipped:true}); }
  const error = failure('COLLECTION_TARGET_NOT_VERIFIED', 'No se encontró un diseño descargado cuyo estado y propietario se pudieran comprobar. No se ha enviado ninguna acción.');
  if (unresolved.length) error.technical = JSON.stringify({ stage: 'model-identity', unresolved: unresolved.slice(0, 15) });
  throw error;
}
