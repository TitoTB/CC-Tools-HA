import { apiPost } from './apiSession.js';
import { createApiModelIdentityResolver } from './apiModelIdentity.js';
import { assertCommentValidation } from './apiCommentImage.js';
import { summarizeApiResponse, diagnosticDesign } from './apiDiagnostics.js';

export async function tryApiBoost(candidates, ownUserId, { markBoosted, persistIdentity, raffle, verify, post = apiPost, trace = {} }) {
  trace.checks = [];
  const recordFallback = (reason, stage, response, endpoint, design = null, extra = {}) => {
    trace.fallbackReason = reason;
    if (trace.checks.length < 15) trace.checks.push({ stage, ...(design ? { design: diagnosticDesign(design) } : {}),
      ...(response ? { api: summarizeApiResponse(response, endpoint) } : {}), ...extra });
  };
  if (!ownUserId || !candidates.length) {
    recordFallback(!ownUserId ? 'API_BOOST_USER_UNAVAILABLE' : 'API_BOOST_CANDIDATES_UNAVAILABLE', 'preparation');
    return null;
  }
  const stock = await post('/api/cxy/v2/boost/list', { page: 1, pageSize: 1, state: 1 });
  const ticketsAvailable = Number(stock.result?.count);
  if (!stock.ok || !Number.isInteger(ticketsAvailable) || ticketsAvailable < 0) {
    recordFallback('API_BOOST_STOCK_UNAVAILABLE', 'stock', stock, '/api/cxy/v2/boost/list');
    return null;
  }
  const execution = { channel: 'api', label: 'API', fallbackUsed: false };
  if (!ticketsAvailable) return { success: true, skipped: true, message: 'No hay boosts disponibles.', screenshots: [], details: { execution, ticketsAvailable: 0, availabilityCheckedAt: new Date().toISOString() } };
  const resolveIdentity = createApiModelIdentityResolver({ post, persistIdentity });
  for (const design of candidates) {
    const identity = await resolveIdentity(design);
    if (!identity.id) {
      recordFallback('API_BOOST_MODEL_ID_UNRESOLVED', 'model-identity', null, '', design, { resolution: identity.diagnostic });
      continue;
    }
    const target = await post('/api/cxy/v3/model/modelGroupDetail', { id: identity.id });
    const model = target.result?.groupItem;
    const owner = String(model?.userInfo?.userId || model?.userId || '');
    if (!target.ok || String(model?.id || '').toLowerCase() !== identity.id || !owner || owner === String(ownUserId)
      || (design.ownerUserId && String(design.ownerUserId) !== owner)) {
      recordFallback('API_BOOST_MODEL_UNAVAILABLE', 'model-detail', target, '/api/cxy/v3/model/modelGroupDetail', design);
      continue;
    }
    const permission = await post('/api/cxy/v2/boost/checkPermission', { modelGroupId: model.id });
    if (!permission.ok || Number(permission.result?.failType) !== 0) {
      recordFallback(permission.ok ? 'API_BOOST_PERMISSION_DENIED' : 'API_BOOST_PERMISSION_UNAVAILABLE', 'permission', permission,
        '/api/cxy/v2/boost/checkPermission', design, { failType: Number.isFinite(Number(permission.result?.failType)) ? Number(permission.result.failType) : null });
      continue;
    }
    const text = '¡Gran diseño!';
    const safety = await post('/api/cxy/v2/green/content', { sourceType: 'comment', contents: [{ dataId: 'modelCommentDesc', content: text }] });
    try { assertCommentValidation(safety, 'texto'); } catch (error) {
      recordFallback('API_BOOST_VALIDATION_FAILED', 'text-validation', safety, '/api/cxy/v2/green/content', design, { validationCode: error.code });
      continue;
    }
    const details = { execution, ticketsAvailable, availabilityCheckedAt: new Date().toISOString(), acted: [], failures: [] };
    const boost = await post('/api/cxy/v2/boost/boost', { modelId: model.id });
    if (!boost.ok) {
      // A lost response can mean the ticket was consumed. Suppress later automatic boosts too.
      if (boost.reason === 'NETWORK_ERROR') {
        await markBoosted(design.id);
        details.boostConsumed = true;
        details.boostOutcome = 'ambiguous';
      }
      return { success: false, message: 'No se pudo confirmar el boost por API. No se repetirá mediante el navegador.', screenshots: [], details: { ...details, failures: [{ title: design.title, url: design.url, error: boost.reason,
        diagnostic: { code: 'BOOST_API_RESULT_UNCONFIRMED', category: 'action', systemic: false, message: 'No se confirmó el boost. No se repetirá mediante el navegador.',
          technical: { stage: 'boost-submit', api: summarizeApiResponse(boost, '/api/cxy/v2/boost/boost'), design: diagnosticDesign(design) } } }] } };
    }
    details.boostConsumed = true;
    const updated = await markBoosted(design.id);
    details.acted = [{ ...(updated || design), modelGroupId: model.id }];
    details.boosted = details.acted;
    const comment = await post('/api/cxy/comment/postComment', { item: { type: 1, contentItems: [{ text, label: '[!有创意/创新]Creativo', type: 104 }], isBoost: true, targetId: model.id } });
    if (!comment.ok) details.failures.push({ title: design.title, url: design.url, error: 'Boost aplicado; comentario especial no confirmado.' });
    let result;
    try { result = await raffle(); }
    catch { result = { success: false, status: 'draw_failed', prizes: [], reason: 'No se pudo completar la lotería después de aplicar el boost.' }; }
    details.raffle = result;
    if (result?.pointsSummary) details.pointsSummary = result.pointsSummary;
    details.rewardVerification = verify(result);
    details.execution = result?.channel === 'browser'
      ? { channel: 'mixed', label: 'API (boost) + Playwright (lotería)', fallbackUsed: true, fallbackReason: result.fallbackReason }
      : execution;
    details.acted[0].rewardVerification = details.rewardVerification;
    const success = details.rewardVerification.status === 'lottery_completed' && comment.ok;
    return { success, message: success ? `Boost aplicado a ${design.title}. Lotería ejecutada.` : 'Boost aplicado; hay pasos posteriores sin confirmar.', screenshots: result?.screenshots || [], details };
  }
  return null;
}
