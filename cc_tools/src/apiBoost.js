import { apiPost } from './apiSession.js';
import { modelSlugFromUrl } from './modelIdentity.js';
import { assertCommentValidation } from './apiCommentImage.js';

export async function tryApiBoost(candidates, ownUserId, { markBoosted, raffle, verify, post = apiPost }) {
  if (!ownUserId || !candidates.length) return null;
  const stock = await post('/api/cxy/v2/boost/list', { page: 1, pageSize: 1, state: 1 });
  const ticketsAvailable = Number(stock.result?.count);
  if (!stock.ok || !Number.isInteger(ticketsAvailable) || ticketsAvailable < 0) return null;
  const execution = { channel: 'api', label: 'API', fallbackUsed: false };
  if (!ticketsAvailable) return { success: true, skipped: true, message: 'No hay boosts disponibles.', screenshots: [], details: { execution, ticketsAvailable: 0, availabilityCheckedAt: new Date().toISOString() } };
  for (const design of candidates) {
    const target = await post('/api/cxy/v3/model/modelGroupDetail', { id: design.modelGroupId || modelSlugFromUrl(design.url) });
    const model = target.result?.groupItem;
    const owner = String(model?.userInfo?.userId || model?.userId || '');
    if (!target.ok || !/^[a-f0-9]{24}$/i.test(String(model?.id || '')) || !owner || owner === String(ownUserId)) continue;
    const permission = await post('/api/cxy/v2/boost/checkPermission', { modelGroupId: model.id });
    if (!permission.ok || Number(permission.result?.failType) !== 0) continue;
    const text = '¡Gran diseño!';
    const safety = await post('/api/cxy/v2/green/content', { sourceType: 'comment', contents: [{ dataId: 'modelCommentDesc', content: text }] });
    try { assertCommentValidation(safety, 'texto'); } catch { continue; }
    const details = { execution, ticketsAvailable, availabilityCheckedAt: new Date().toISOString(), acted: [], failures: [] };
    const boost = await post('/api/cxy/v2/boost/boost', { modelId: model.id });
    if (!boost.ok) {
      // A lost response can mean the ticket was consumed. Suppress later automatic boosts too.
      if (boost.reason === 'NETWORK_ERROR') {
        await markBoosted(design.id);
        details.boostConsumed = true;
        details.boostOutcome = 'ambiguous';
      }
      return { success: false, message: 'No se pudo confirmar el boost por API. No se repetirá mediante el navegador.', screenshots: [], details: { ...details, failures: [{ title: design.title, url: design.url, error: boost.reason }] } };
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
