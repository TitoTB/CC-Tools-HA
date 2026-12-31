import { apiPost } from './apiSession.js';
import { apiProgress, apiRewardAfter } from './apiRewards.js';
import { readCatalogCategoryFilter, catalogCategoryForModel } from './catalogCategories.js';
import { hasApiCategoryMetadata, matchesApiFavorite as matchesFavorite, resolveApiDiscoveryFavorites } from './apiFavoriteResolution.js';
import { orderTaskCandidates, selectionAuthorId } from './favoriteTaskPriority.js';

export async function discoverApiDesigns({ limit, ownUserId, categories, previous, excluded, favorites = [], config, selectionRuns = [], preferFavorites = true, saveFiles, recordDesign, quarantine }) {
  if (!ownUserId) return { fallbackReason: 'API_OWNER_UNKNOWN' };
  const execution = { channel: 'api', label: 'API', fallbackUsed: false };
  const before = await apiProgress('Download Models');
  if (!before) return { fallbackReason: 'API_TASK_PROGRESS_UNAVAILABLE' };
  if (before.completed) return { result: { success: true, skipped: true, message: 'La recompensa diaria de descargas ya estaba completada.', screenshots: [], details: { execution, downloaded: [], rewardVerification: { status: 'already_completed', before, after: before } } } };
  const categoryFilter = await readCatalogCategoryFilter(categories);
  if (categories.length && !categoryFilter) return { fallbackReason: 'API_CATALOG_CATEGORIES_UNAVAILABLE' };
  const response = await apiPost('/api/cxy/v3/model/recommendv4', { limit: 100, isFree: true });
  if (!response.ok || !Array.isArray(response.result?.list)) return { fallbackReason: `API_CATALOG_${response.reason || 'INVALID'}` };
  const seenIds = new Set([...previous.filter((item) => item.indexedOnly !== true), ...excluded].map((item) => String(item.modelGroupId || '')).filter(Boolean));
  const seenUrls = new Set([...previous.filter((item) => item.indexedOnly !== true), ...excluded].map((item) => String(item.url || '').split('?')[0]));
  const pendingFavorites = favorites.filter((item) => !seenUrls.has(String(item.url || '').split('?')[0]) && !seenIds.has(String(item.modelGroupId || '')));
  const pool = response.result.list.map((item) => item.model || item);
  const cloudUsed = [];
  let historyComplete = false;
  for (let page = 1; page <= 50; page++) {
    const used = await apiPost('/api/cxy/v3/model/listUsed', { page, pageSize: 100, keyword: '' });
    if (!used.ok || !Array.isArray(used.result?.list)) return { fallbackReason: 'API_DOWNLOAD_HISTORY_UNAVAILABLE' };
    cloudUsed.push(...used.result.list.map((item) => item.model || item));
    const count = Number(used.result.count);
    if (used.result.list.length < 100 || (Number.isFinite(count) && page * 100 >= count)) { historyComplete = true; break; }
  }
  if (!historyComplete) return { fallbackReason: 'API_DOWNLOAD_HISTORY_INCOMPLETE' };
  pool.push(...cloudUsed.filter((model) => pendingFavorites.some((favorite) => matchesFavorite(model, favorite))));
  const cloudUsedIds = new Set(cloudUsed.map((item) => String(item.id)));
  const alreadyApplied = [];
  const resolution = await resolveApiDiscoveryFavorites(pool, pendingFavorites, { requireCategory: categories.length > 0 });
  if (resolution.unresolved.length && !config) return { fallbackReason: 'API_FAVORITES_REQUIRE_RESOLUTION', fallbackContext: { reason: resolution.reason, unresolvedFavorites: resolution.unresolved.length } };
  const deferredIds = new Set(resolution.unresolved.map(selectionAuthorId));
  const selectionDeferredAuthors = [...deferredIds].filter(Boolean).map(userId => ({userId,code:resolution.reason || 'API_FAVORITES_REQUIRE_RESOLUTION'}));
  const resolvedFavorites = pendingFavorites.filter(favorite => !deferredIds.has(selectionAuthorId(favorite)));
  const ordered = orderApiDiscoveryModels(resolution.models.filter(model => !deferredIds.has(String(model.userInfo?.userId || model.userId || ''))), resolvedFavorites);
  ordered.models = orderTaskCandidates(ordered.models.map(model => ({...model,ownerUserId:String(model.userInfo?.userId || model.userId || '')})),config,'',previous,{preferFavorites,runs:selectionRuns,taskId:'modelDownloads'});
  for (const favorite of resolvedFavorites) {
    const model = ordered.models.find((item) => matchesFavorite(item, favorite));
    if (!model?.userInfo?.userId && !model?.userId) return { fallbackReason: 'API_FAVORITE_OWNER_UNKNOWN' };
    if (categories.length && !hasApiCategoryMetadata(model)) return { fallbackReason: 'API_FAVORITE_CATEGORY_UNKNOWN' };
  }
  const downloaded = [];
  let lastReward = null;
  for (const item of ordered.models) {
    const model = item.model || item;
    const id = String(model.id || '');
    const owner = String(model.userInfo?.userId || model.userId || '');
    const category = categoryFilter ? catalogCategoryForModel(model, categoryFilter) : String(model.category?.name || model.categoryName || '');
    if (!/^[a-f0-9]{24}$/i.test(id) || !owner || owner === String(ownUserId) || model.isPay || model.isCommercial || seenIds.has(id)) continue;
    if (categories.length && !category) continue;
    const alias = String(model.urlAlias || id);
    const url = `https://www.crealitycloud.com/es/model-detail/${encodeURIComponent(alias)}`;
    if (seenUrls.has(url)) continue;
    const favorite = pendingFavorites.find((item) => matchesFavorite(model, item));
    const candidate = { ...(favorite || {}), modelGroupId: id, title: String(model.groupName || model.name || id), url, ownerUserId: owner, author: String(model.userInfo?.nickName || ''), category, source: favorite ? 'favorite' : 'random', indexedOnly: false };
    if (cloudUsedIds.has(id)) {
      const record = await recordDesign({ ...candidate, downloadVerified: true, downloadMethod: 'cloud-history', rewardStatus: 'unverified', previouslyDownloaded: true });
      alreadyApplied.push({ ...record, previousAction: 'download' });
      seenIds.add(id);
      continue;
    }
    const files = await apiPost('/api/cxy/v3/model/fileListPage', { modelId: id, page: 1, pageSize: 100 });
    const list = files.ok && Array.isArray(files.result?.list) ? files.result.list : [];
    if (!list.length || list.length >= 100 || list.some((file) => !/^[a-f0-9]{24}$/i.test(String(file.id || '')))) continue;
    const progress = downloaded.length ? await apiProgress('Download Models') : before;
    if (!progress || progress.completed) break;
    try {
      const request = await apiPost('/api/cxy/v3/model/memberDownload', { modelId: id, trailType: 2, fileIds: list.map((file) => file.id) });
      if (!request.ok) throw new Error(`Solicitud no confirmada: ${request.reason}`);
      const urls = request.result?.downloadUrls;
      if (!Array.isArray(urls) || !urls.length || urls.some((file) => !file?.url)) throw new Error('Enlaces de descarga incompletos.');
      const saved = await saveFiles(urls, candidate.title);
      const confirmation = await apiPost('/api/cxy/v3/model/downloadSuccess', { modelId: id, status: 2 });
      if (!confirmation.ok) throw new Error('No se pudo confirmar la descarga guardada.');
      lastReward = await apiRewardAfter('Download Models', progress);
      const record = await recordDesign({ ...candidate, fileName: saved.name, fileSize: saved.size, downloadVerified: true, downloadMethod: 'api', rewardStatus: lastReward.status, rewardVerification: lastReward });
      downloaded.push(record);
      seenIds.add(id);
      if (lastReward.status !== 'credited' || downloaded.length >= limit) break;
    } catch (error) {
      await quarantine(candidate);
      return { result: { success: false, message: 'Descarga API sin confirmar; no se repetirá automáticamente.', screenshots: [], details: { execution, selectionDeferredAuthors, downloaded, failures: [{ ...candidate, error: error.message }], rewardVerification: { status: 'unverified', before: progress } } } };
    }
  }
  if (!downloaded.length && alreadyApplied.length) return { result: { success: true, skipped: true, message: 'Los diseños verificables ya estaban descargados. Se registraron y se omitieron sin repetir la descarga.', screenshots: [], details: { execution, downloaded: [], alreadyApplied, failures: [] } } };
  if (!downloaded.length && selectionDeferredAuthors.length) return { result:{success:true,skipped:true,message:'Hay autores pendientes de reintento; sus diseños no se consideran agotados.',screenshots:[],details:{execution,selectionDeferredAuthors,retryableToday:true,downloaded:[],failures:[]}} };
  if (!downloaded.length) return { fallbackReason: 'API_NO_VERIFIABLE_CANDIDATES' };
  return { result: { success: lastReward?.status === 'credited', message: `Diseños descargados por API: ${downloaded.length}/${limit}.`, screenshots: [], details: { execution, selectionDeferredAuthors, downloaded, alreadyApplied, failures: [], rewardVerification: lastReward } } };
}

export function orderApiDiscoveryModels(models, favorites) {
  const selected = [];
  const seen = new Set();
  const unresolved = [];
  for (const favorite of favorites) {
    const model = models.find((item) => matchesFavorite(item, favorite));
    if (!model) { unresolved.push(favorite); continue; }
    if (!seen.has(String(model.id))) { selected.push(model); seen.add(String(model.id)); }
  }
  for (const model of models) {
    if (!seen.has(String(model.id))) { selected.push(model); seen.add(String(model.id)); }
  }
  return { models: selected, unresolved };
}
