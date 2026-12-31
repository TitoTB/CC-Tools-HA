import { DEFAULT_FAVORITE_PROFILE, normalizeFavoriteAvatarUrl, normalizeFavoriteProfiles } from './favoriteProfiles.js';

export const COMMUNITY_PRIORITY_TASKS = ['modelDownloads', 'comments', 'modelLikes', 'modelCollections'];
export const COMMUNITY_DEFAULT = Object.freeze({ enabled: false, status: 'inactive', pending: '', profileId: '', profiles: [], lastSyncAt: '', priorityCheckedAt:'', nextSyncAt: '', nextAttemptAt: '', lastError: '' });
const iso = value => Number.isFinite(Date.parse(value)) ? String(value) : '';
export function normalizeCommunity(value = {}) {
  const seen = new Set(), profiles = [];
  for (const p of Array.isArray(value.profiles) ? value.profiles.slice(0, 5000) : []) {
    const userId = String(p?.userId || '');
    if (!/^\d{1,20}$/.test(userId) || seen.has(userId)) continue;
    seen.add(userId);
    profiles.push({ userId, name: String(p.name || userId).slice(0, 160), avatarUrl: normalizeFavoriteAvatarUrl(p.avatarUrl), priority: p.priority === true,
      profileUrl: `https://www.crealitycloud.com/es/user/${userId}`, indexStatus: ['pending','syncing','ready','empty','error'].includes(p.indexStatus) ? p.indexStatus : 'pending',
      indexedAt: iso(p.indexedAt), fullIndexedAt: iso(p.fullIndexedAt), lastModelIndexedAt: iso(p.lastModelIndexedAt), indexedModelCount: Math.max(0, Math.floor(Number(p.indexedModelCount) || 0)) });
  }
  return { enabled: value.enabled === true, status: ['inactive','active','joining','leaving','error','blocked'].includes(value.status) ? value.status : 'inactive',
    pending: ['join','leave'].includes(value.pending) ? value.pending : '', profileId: /^\d{1,20}$/.test(String(value.profileId || '')) ? String(value.profileId) : '', profiles,
    lastSyncAt: iso(value.lastSyncAt), priorityCheckedAt:iso(value.priorityCheckedAt), nextSyncAt: iso(value.nextSyncAt), nextAttemptAt: iso(value.nextAttemptAt), lastError: String(value.lastError || '').slice(0, 300) };
}
export function effectiveFavoriteProfiles(config = {}) {
  const manualIds = new Set((config.crealityFavorites || []).map(p => String(p.userId)));
  const manual = normalizeFavoriteProfiles(config.crealityFavorites).filter(p => manualIds.has(p.userId)), ownId = String(config.crealityProfile?.userId || ''), seen = new Set(manual.map(p => p.userId));
  const output = [...manual];
  if (config.community?.enabled === true) for (const p of normalizeCommunity(config.community).profiles) {
    if (p.userId === ownId || seen.has(p.userId)) continue;
    seen.add(p.userId); output.push({ ...p, isDefault: false, isCommunity: true });
  }
  return output;
}
export function communityMemberCount(config = {}) {
  return normalizeCommunity(config.community).profiles.length;
}
export function enableCommunityPriority(config) {
  for (const id of COMMUNITY_PRIORITY_TASKS) if (config.tasks?.[id]) config.tasks[id].prioritizeFavorites = true;
  if (config.tasks?.modelBoosts) config.tasks.modelBoosts.favoriteOnly = true;
}
export function removesCommunityPriority(input = {}) {
  return COMMUNITY_PRIORITY_TASKS.some(id => input[id]?.prioritizeFavorites === false) || input.modelBoosts?.favoriteOnly === false;
}
