import { apiPost } from './apiSession.js';
import { modelSlugFromUrl } from './modelIdentity.js';
import { summarizeApiResponse, diagnosticDesign } from './apiDiagnostics.js';

const validId = value => /^[a-f0-9]{24}$/i.test(String(value || ''));
const ownerOf = model => String(model?.userInfo?.userId || model?.userId || '');

// Local design UUIDs and URL aliases are not modelGroupDetail identifiers.
// Share one bounded, read-only history scan across candidates in this run.
export function createApiModelIdentityResolver({
  post = apiPost, persistIdentity = async () => {}, maxPages = 50,
  signal = AbortSignal.timeout(30000)
} = {}) {
  let history;
  let diagnostic;
  const loadHistory = async () => {
    const models = new Map();
    for (let page = 1; page <= maxPages; page++) {
      if (signal.aborted) { diagnostic = { reason: 'MODEL_IDENTITY_TIMEOUT' }; break; }
      const response = await post('/api/cxy/v3/model/listUsed', { page, pageSize: 100, keyword: '' }, { signal });
      if (['NO_SESSION', 'LOGIN_REQUIRED'].includes(response.reason)) throw Object.assign(new Error('No se pudo consultar la identidad de los diseños con la sesión actual.'), {
        code: response.reason === 'NO_SESSION' ? 'API_SESSION_NOT_CAPTURED' : 'LOGIN_REQUIRED',
        category: 'session', systemic: response.reason === 'LOGIN_REQUIRED',
        execution: { channel: 'api', label: 'API', fallbackUsed: false }
      });
      if (!response.ok || !Array.isArray(response.result?.list)) {
        diagnostic = { reason: 'MODEL_IDENTITY_HISTORY_UNAVAILABLE', api: summarizeApiResponse(response, '/api/cxy/v3/model/listUsed') };
        break;
      }
      for (const item of response.result.list) {
        const model = item?.model || item;
        if (validId(model?.id)) models.set(String(model.id).toLowerCase(), model);
      }
      const count = Number(response.result.count);
      if (response.result.list.length < 100 || (Number.isFinite(count) && page * 100 >= count)) break;
      if (page === maxPages) diagnostic = { reason: 'MODEL_IDENTITY_SCAN_LIMIT' };
    }
    return [...models.values()];
  };
  return async design => {
    const slug = modelSlugFromUrl(design.url);
    const direct = validId(design.modelGroupId) ? design.modelGroupId : validId(slug) ? slug : '';
    if (direct) {
      const id = String(direct).toLowerCase();
      if (design.modelGroupId !== id) {
        await persistIdentity(design.id, { modelGroupId: id });
        design.modelGroupId = id;
      }
      return { id };
    }
    history ||= loadHistory();
    const models = await history;
    const matches = models.filter(model => slug && String(model.urlAlias || '').trim().toLowerCase() === slug
      && ownerOf(model) && (!design.ownerUserId || String(design.ownerUserId) === ownerOf(model)));
    if (matches.length !== 1 || diagnostic) return { id: '', diagnostic: {
      stage: 'model-identity', design: diagnosticDesign(design),
      reason: matches.length > 1 ? 'MODEL_IDENTITY_AMBIGUOUS' : diagnostic?.reason || 'MODEL_IDENTITY_NOT_FOUND',
      ...(diagnostic?.api ? { api: diagnostic.api } : {})
    } };
    const model = matches[0];
    const metadata = { modelGroupId: String(model.id).toLowerCase(), ownerUserId: ownerOf(model) };
    await persistIdentity(design.id, metadata);
    Object.assign(design, metadata);
    return { id: metadata.modelGroupId };
  };
}
