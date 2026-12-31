import { modelSlugFromUrl } from './modelIdentity.js';

export function selectApiLikeCandidate(candidates, models, ownUserId) {
  for (const candidate of candidates) {
    const model = models.find((item) => {
      const owner = String(item.userInfo?.userId || item.userId || '');
      if (!/^[a-f0-9]{24}$/i.test(String(item.id || '')) || item.isLike !== false || !owner || owner === String(ownUserId)) return false;
      if (candidate.ownerUserId && String(candidate.ownerUserId) !== owner) return false;
      if (candidate.modelGroupId) return String(item.id) === String(candidate.modelGroupId);
      return Boolean(item.urlAlias && modelSlugFromUrl(candidate.url) === String(item.urlAlias).toLowerCase());
    });
    if (model) return { candidate, model };
  }
  return null;
}
