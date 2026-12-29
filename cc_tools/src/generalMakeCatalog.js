import { apiPost } from './apiSession.js';
import { defaultFavoriteSelection } from './favoritePrintCatalog.js';
import { resolveFlowPrinter } from './flowSlicerPrinter.js';
import { flowError } from './flowSlicerSelection.js';

const webPost = (endpoint, body) => apiPost(endpoint, body, { web: true });
const validId = value => /^[a-f0-9]{24}$/i.test(String(value || ''));
async function read(post, endpoint, body) {
  const response = await post(endpoint, body);
  if (['LOGIN_REQUIRED', 'NO_SESSION'].includes(response.reason)) throw flowError('LOGIN_REQUIRED', 'Inicia sesión para consultar el catálogo de Make.');
  if (!response.ok) throw flowError('MAKE_CATALOG_UNAVAILABLE', 'No se pudo consultar el catálogo general de Make.');
  return response.result;
}
function verifiedGroup(group, row) {
  if (!group || group.id !== row.modelGroupId || String(group.userId) !== String(row.authorUserId)) throw flowError('MAKE_CATALOG_DESIGN_CHANGED', 'No se pudo confirmar la identidad del diseño del catálogo.');
}
export async function readGeneralMakeCatalog(deviceName, { page = 1, excluded = new Set(), ownUserId, post = webPost, assertActive } = {}) {
  assertActive?.();
  await resolveFlowPrinter(deviceName, { post });
  const response = await read(post, '/api/cxy/v3/model/listTrend', { page, pageSize: 20, categoryIds: [], filterType: 1, trendType: 2, promoType: 0, multiMark: 0, isPay: 0, isVip: 0 });
  if (!Array.isArray(response?.list)) throw flowError('MAKE_CATALOG_UNAVAILABLE', 'El catálogo general no devolvió un listado verificable.');
  if (!response.list.length) return { rows: [], authors: [], nextPage: 1, end: true, modelIds: [] };
  const rows = [], modelIds = [], authors = new Map();
  for (const item of response.list) {
    assertActive?.();
    const model = item.model || item, modelId = String(model.id || '');
    if (modelIds.includes(modelId)) continue;
    modelIds.push(modelId);
    const owner = String(model.userId || model.userInfo?.userId || '');
    if (!validId(modelId) || !/^\d+$/.test(owner) || owner === String(ownUserId) || model.isPay || model.isCommercial || excluded.has(modelId)) continue;
    const row = { modelGroupId: modelId, authorUserId: owner };
    const group = (await read(post, '/api/cxy/v3/model/modelGroupDetail', { id: modelId }))?.groupItem;
    verifiedGroup(group, row);
    if (group.isPay || group.isCommercial) continue;
    const author = { userId: owner, name: String(model.userInfo?.nickName || group.userInfo?.nickName || owner) };
    const choices = [];
    for (const profile of group.model3mfList || []) {
      assertActive?.();
      if (!validId(profile.id)) continue;
      const detail = await read(post, '/api/cxy/v3/model/3mfDetail', { id: profile.id });
      const selected = defaultFavoriteSelection(detail, author, group, 900, 5400, true);
      if (selected) choices.push(selected);
    }
    choices.sort((a, b) => a.printTime - b.printTime);
    if (choices[0]) { rows.push({ ...choices[0], makeSource: 'catalog' }); authors.set(owner, author); }
  }
  return { rows, authors: [...authors.values()], nextPage: page + 1, end: false, modelIds };
}

export async function validateGeneralMakePrint(row, deviceName, { ownUserId, post = webPost, assertActive } = {}) {
  assertActive?.();
  await resolveFlowPrinter(deviceName, { post });
  if (!validId(row.modelGroupId) || !validId(row.profileId) || !/^\d+$/.test(String(row.authorUserId)) || String(row.authorUserId) === String(ownUserId)) throw flowError('MAKE_CATALOG_DESIGN_CHANGED', 'No se pudo confirmar el autor del diseño.');
  const group = (await read(post, '/api/cxy/v3/model/modelGroupDetail', { id: row.modelGroupId }))?.groupItem;
  verifiedGroup(group, row);
  if (group.isPay || group.isCommercial || !group.model3mfList?.some(p => p.id === row.profileId)) throw flowError('MAKE_CATALOG_DESIGN_CHANGED', 'El perfil del diseño ya no está disponible.');
  const detail = await read(post, '/api/cxy/v3/model/3mfDetail', { id: row.profileId });
  const selected = defaultFavoriteSelection(detail, { userId: row.authorUserId, name: row.author }, group, 900, 5400, true);
  if (!selected) throw flowError('FLOWSLICER_PROFILE_INCOMPATIBLE', 'Este perfil no cumple los requisitos de Make.');
  return { ...selected, makeSource: 'catalog' };
}
