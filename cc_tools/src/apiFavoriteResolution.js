import { apiPost } from './apiSession.js';
import { modelSlugFromUrl } from './modelIdentity.js';

export function matchesApiFavorite(model, favorite) {
  if (!model || !favorite) return false;
  if (favorite.modelGroupId) return String(model.id) === String(favorite.modelGroupId);
  return Boolean(model.urlAlias && modelSlugFromUrl(favorite.url) === String(model.urlAlias).toLowerCase());
}

export function hasApiCategoryMetadata(model) {
  return Boolean(model?.categoryId || model?.category?.id || model?.categories?.length || model?.category?.name || model?.categoryName);
}

const ownerOf = model => String(model?.userInfo?.userId || model?.userId || '');
const favoriteOwner = favorite => String(favorite.ownerUserId || favorite.favoriteProfileId || '');
const ready = (model, favorite, requireCategory) => model && ownerOf(model)
  && (!favoriteOwner(favorite) || ownerOf(model) === favoriteOwner(favorite))
  && (!requireCategory || hasApiCategoryMetadata(model));

// Recommendations and download history cannot resolve a newly published model.
// Read each missing author's public model list once, retaining strict identity checks.
export async function resolveApiDiscoveryFavorites(models, favorites, {
  post = apiPost, requireCategory = false, maxPages = 50, signal = AbortSignal.timeout(30000)
} = {}) {
  const resolved = new Map(models.filter(model => model && typeof model === 'object').map(model => [String(model.id), model]));
  const pending = favorites.filter(favorite => !ready([...resolved.values()].find(model => matchesApiFavorite(model, favorite)), favorite, requireCategory));
  const authors = new Map();
  let reason = '';
  for (const favorite of pending) {
    const owner = favoriteOwner(favorite);
    if (!/^\d+$/.test(owner) || !Number.isSafeInteger(Number(owner)) || Number(owner) <= 0 || (favorite.ownerUserId && favorite.favoriteProfileId
      && String(favorite.ownerUserId) !== String(favorite.favoriteProfileId))) {
      reason = 'FAVORITE_AUTHOR_UNAVAILABLE';
      continue;
    }
    if (!authors.has(owner)) authors.set(owner, []);
    authors.get(owner).push(favorite);
  }
  for (const [owner, wanted] of authors) {
    for (let page = 1; page <= maxPages; page++) {
      if (signal.aborted) { reason = 'FAVORITE_RESOLUTION_TIMEOUT'; break; }
      let response;
      try {
        response = await post('/api/cxy/v3/model/listSharePage', {
          userId: Number(owner), page, pageSize: 12, displayVersions: ['cxy-gen2']
        }, { signal });
      } catch { reason = 'FAVORITE_AUTHOR_QUERY_FAILED'; break; }
      const list = response?.result?.list;
      const count = Number(response?.result?.count);
      if (!response?.ok || !Array.isArray(list) || !Number.isInteger(count) || count < 0) {
        reason = 'FAVORITE_AUTHOR_QUERY_UNAVAILABLE'; break;
      }
      const batch = list.map(item => item?.model || item);
      if (batch.some(model => !/^[a-f0-9]{24}$/i.test(String(model?.id || '')) || ownerOf(model) !== owner)) {
        reason = 'FAVORITE_AUTHOR_IDENTITY_MISMATCH'; break;
      }
      for (const model of batch) {
        if (wanted.some(favorite => matchesApiFavorite(model, favorite))) resolved.set(String(model.id), model);
      }
      if (wanted.every(favorite => ready([...resolved.values()].find(model => matchesApiFavorite(model, favorite)), favorite, requireCategory))) break;
      if (page * 12 >= count || list.length < 12) { reason = 'FAVORITE_MODEL_NOT_RESOLVED'; break; }
      if (page === maxPages) reason = 'FAVORITE_AUTHOR_SCAN_LIMIT';
    }
  }
  const result = [...resolved.values()];
  const unresolved = favorites.filter(favorite => !ready(result.find(model => matchesApiFavorite(model, favorite)), favorite, requireCategory));
  return { models: result, unresolved, reason: unresolved.length ? reason || 'FAVORITE_MODEL_NOT_RESOLVED' : '' };
}
