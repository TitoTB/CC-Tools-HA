import { apiPost } from './apiSession.js';
import { normalizeFavoriteAvatarUrl } from './favoriteProfiles.js';

export async function readApiFavorite(parsed, post = apiPost) {
  const body = parsed.handle ? { userAlias: parsed.handle.slice(1) } : { userId: Number(parsed.userId) };
  const response = await post('/api/cxy/v2/user/getOtherInfo', body);
  const user = response.result?.userInfo;
  const id = String(user?.userId || '');
  if (!response.ok || !/^\d+$/.test(id) || !user?.nickName) return null;
  if (parsed.userId && parsed.userId !== id) return null;
  if (parsed.handle && String(user.userAlias || '').toLowerCase() !== parsed.handle.slice(1).toLowerCase()) return null;
  return { userId: id, name: String(user.nickName), avatarUrl: normalizeFavoriteAvatarUrl(user.userAvatar), profileUrl: `https://www.crealitycloud.com/es/user/${id}`, isDefault: false };
}

export async function scanApiFavorite(identity, post = apiPost) {
  const models = new Map();
  for (let page = 1; page <= 300; page++) {
    const response = await post('/api/cxy/v3/model/listSharePage', { userId: Number(identity.userId), page, pageSize: 12, displayVersions: ['cxy-gen2'] });
    if (!response.ok || !Array.isArray(response.result?.list)) return null;
    const count = Number(response.result.count);
    if (!Number.isInteger(count) || count < 0) return null;
    if (!response.result.list.length) {
      return { models: [...models.values()], identity, complete: true, emptyConfirmed: models.size === 0, channel: 'api' };
    }
    const previousSize = models.size;
    for (const model of response.result.list) {
      if (String(model.userId || model.userInfo?.userId) !== identity.userId || !/^[a-f0-9]{24}$/i.test(String(model.id || ''))) return null;
      models.set(model.id, { modelGroupId: model.id, url: `https://www.crealitycloud.com/es/model-detail/${encodeURIComponent(model.urlAlias || model.id)}`, title: String(model.groupName || ''), ownerUserId: identity.userId, author: identity.name, authorUrl: identity.profileUrl, category: String(model.categoryName || ''), isPay: model.isPay, isCommercial: model.isCommercial });
    }
    if (models.size >= count) return { models: [...models.values()], identity, complete: true, emptyConfirmed: count === 0, channel: 'api' };
    if (models.size === previousSize) return null;
  }
  return null;
}
