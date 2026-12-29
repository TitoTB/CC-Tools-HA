import crypto from 'node:crypto';
import { apiPost, apiSessionState } from './apiSession.js';
import { readConfig } from './storage.js';
import { normalizeFlowSelection, flowError } from './flowSlicerSelection.js';
import { resolveFlowPrinter } from './flowSlicerPrinter.js';
import { effectiveFavoriteProfiles } from './communityProfiles.js';

const cache = new Map(), pending = new Map(), ttl = 10 * 60 * 1000;
const validId = value => /^[a-f0-9]{24}$/i.test(String(value || ''));
const webPost = (endpoint, body) => apiPost(endpoint, body, { web: true });
export const favoriteSelectionKey = row => `${row.profileId}:${row.plateIndex}`;
export const favoritePrinterKey = deviceName => crypto.createHash('sha256').update(String(deviceName)).digest('hex');
export function favoriteAuthors(config) { return effectiveFavoriteProfiles(config).filter(p => /^\d+$/.test(String(p.userId))).map(p => ({ userId: String(p.userId), name: String(p.name || p.userId) })); }
function favoriteAccountId(config) {
  const sessionId = apiSessionState().userId, profileId = String(config.crealityProfile?.userId || '');
  if (sessionId && profileId && sessionId !== profileId) throw flowError('FAVORITE_PRINT_ACCOUNT_UNCONFIRMED', 'La sesión y el perfil guardado no corresponden a la misma cuenta. Actualiza la sesión.');
  const ownId = sessionId || profileId;
  if (!/^\d+$/.test(ownId)) throw flowError('FAVORITE_PRINT_ACCOUNT_UNCONFIRMED', 'No se pudo identificar tu cuenta para excluir los diseños propios. Actualiza la sesión.');
  return ownId;
}
export function personalFavoritePrints(config, deviceName) {
  let ownId; try { ownId = favoriteAccountId(config); } catch { return []; }
  const ids = new Set(favoriteAuthors(config).filter(a => a.userId !== ownId).map(a => a.userId));
  return (config.favoritePrintSelections?.[favoritePrinterKey(deviceName)] || []).filter(row => ids.has(String(row.authorUserId)));
}
async function remembered(key, loader, refresh = false) {
  const current = cache.get(key);
  if (!refresh && current && Date.now() - current.at < ttl) return current.value;
  if (pending.has(key)) return pending.get(key);
  const operation = loader().then(value => {
    if (cache.size > 2000) cache.clear(); cache.set(key, { value, at: Date.now() }); return value;
  }).finally(() => pending.delete(key));
  pending.set(key, operation); return operation;
}
async function read(post, endpoint, body) {
  const response = await post(endpoint, body);
  if (!response.ok) throw Object.assign(flowError(['NO_SESSION', 'LOGIN_REQUIRED'].includes(response.reason) ? 'LOGIN_REQUIRED' : 'FAVORITE_PRINT_CATALOG_UNAVAILABLE', 'No se pudo consultar el catálogo de impresión de tus autores favoritos.'), { technical: JSON.stringify({ endpoint, api: response.diagnostic || { reason: response.reason, code: response.code } }) });
  return response.result;
}
async function together(values, callback, concurrency = 3) {
  let next = 0; const result = Array(values.length);
  await Promise.all(Array.from({ length: Math.min(concurrency, values.length) }, async () => { while (next < values.length) { const i = next++; result[i] = await callback(values[i]); } }));
  return result.flat();
}
export function defaultFavoriteSelection(detail, author, group, minimum = 0, maximum = Infinity, strictMinimum = false) {
  // isAuth marks profiles supplied by the model author, not print permission.
  if (!validId(detail?.id) || detail.modelGroupId !== group.id || detail.isCanPrint === false || !detail.supportMachineInternalNames?.includes('F001')) return null;
  const plates = (detail.plateList || []).filter(p => Number(p.index) > 0 && Number(p.printTime) > 0 && Number(p.printTime) >= minimum && (!strictMinimum || Number(p.printTime) > minimum) && Number(p.printTime) < maximum && [p.x, p.y, p.z ?? p.Z].every((v, i) => Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= [220, 220, 250][i]));
  const plate = plates.sort((a, b) => Number(a.printTime) - Number(b.printTime))[0];
  if (!plate) return null;
  const url = `https://www.crealitycloud.com/es/model-detail/${encodeURIComponent(group.urlAlias || group.id)}?profileId=${detail.id}`;
  return { ...normalizeFlowSelection({ profileId: detail.id, url, plateIndex: Number(plate.index), printTime: Number(plate.printTime), title: group.groupName || detail.modelGroupName, rating: 5 }),
    modelGroupId: group.id, authorUserId: author.userId, author: author.name,
    thumbnail: String(plate.thumbnail || detail.thumbnail || group.covers?.[0]?.url || ''), key: `${detail.id}:${plate.index}` };
}

export function sortFavoritePrints(rows, sort = 'author', direction = 'asc') {
  const sign = direction === 'desc' ? -1 : 1;
  const pinned = (a, b) => Number(b.author.trim().toLowerCase() === 'aguacatec') - Number(a.author.trim().toLowerCase() === 'aguacatec');
  const byAuthor = (a, b) => pinned(a, b) || a.author.localeCompare(b.author, 'es', { sensitivity: 'base' });
  return [...rows].sort((a, b) => (sort === 'time'
    ? (a.printTime - b.printTime) * sign || byAuthor(a, b)
    : pinned(a, b) || a.author.localeCompare(b.author, 'es', { sensitivity: 'base' }) * sign || a.printTime - b.printTime) || a.title.localeCompare(b.title, 'es') || a.key.localeCompare(b.key));
}

export async function readFavoritePrintCatalog(deviceName, { page = 1, sort = 'author', direction = 'asc', all = false, automatic = false, make = false, refresh = false, config, post = webPost, scope = apiSessionState().userId } = {}) {
  config ||= await readConfig();
  const savedAuthors = favoriteAuthors(config);
  if (!savedAuthors.length) return { rows: [], page: 1, totalPages: 1, totalModels: 0, authors: [] };
  const ownId = favoriteAccountId(config);
  const authors = savedAuthors.filter(a => a.userId !== ownId);
  if (!authors.length) return { rows: [], page: 1, totalPages: 1, totalModels: 0, authors: [] };
  await resolveFlowPrinter(deviceName, { post });
  const prefix = `${scope}:${ownId}:`;
  const models = await remembered(prefix + 'authors:' + authors.map(a => a.userId).join(','), async () => {
    const groups = await together(authors, async author => {
      const unique = new Map();
      for (let n = 1; n <= 300; n++) {
        const result = await read(post, '/api/cxy/v3/model/listSharePage', { userId: Number(author.userId), page: n, pageSize: 12, displayVersions: ['cxy-gen2'] });
        if (!Array.isArray(result?.list) || !Number.isInteger(Number(result.count)) || Number(result.count) < 0) throw flowError('FAVORITE_PRINT_CATALOG_INVALID', 'El listado de diseños no se pudo verificar.');
        // count includes models hidden by publication/version filters. The
        // authenticated empty page marks the end of the accessible catalog.
        if (!result.list.length) return [...unique.values()];
        const previousSize = unique.size;
        for (const model of result.list) {
          if (!validId(model.id) || String(model.userId || model.userInfo?.userId) !== author.userId) throw flowError('FAVORITE_PRINT_AUTHOR_MISMATCH', 'La API devolvió un diseño que no pertenece al autor solicitado.');
          unique.set(model.id, { id: model.id, author });
        }
        if (unique.size === previousSize) throw Object.assign(flowError('FAVORITE_PRINT_PAGINATION_STALLED', `Creality repitió una página del catálogo de «${author.name}». No se puede verificar su paginación.`), { technical: JSON.stringify({ authorId: author.userId, page: n, advertisedCount: Number(result.count), accessibleCount: unique.size }) });
      }
      throw Object.assign(flowError('FAVORITE_PRINT_CATALOG_INCOMPLETE', `El catálogo de «${author.name}» supera el límite de consulta de esta función.`), { technical: JSON.stringify({ authorId: author.userId, pages: 300, accessibleCount: unique.size }) });
    });
    // Interleave authors so the first page is useful even for large catalogs.
    const byAuthor = authors.map(a => groups.filter(g => g.author.userId === a.userId)), interleaved = [];
    while (byAuthor.some(g => g.length)) for (const group of byAuthor) if (group.length) interleaved.push(group.shift());
    return interleaved;
  }, refresh);
  const rows = await together(models, model => remembered(prefix + 'model:' + model.id + ':' + automatic + ':' + make, async () => {
    const result = await read(post, '/api/cxy/v3/model/modelGroupDetail', { id: model.id }), group = result?.groupItem;
    if (group?.id !== model.id || String(group.userId) !== model.author.userId) throw flowError('FAVORITE_PRINT_AUTHOR_MISMATCH', 'No se pudo confirmar el autor del diseño.');
    const selections = await together(group.model3mfList || [], async profile => {
      if (!validId(profile.id)) return [];
      const detail = await read(post, '/api/cxy/v3/model/3mfDetail', { id: profile.id });
      const row = defaultFavoriteSelection(detail, model.author, group, make ? 900 : automatic ? 1200 : 0, make ? 5400 : Infinity, make); return row ? [row] : [];
    }, 2);
    // One design, one default profile and plate: use its quickest compatible plate.
    return selections.sort((a, b) => a.printTime - b.printTime).slice(0, 1);
  }, refresh));
  const ordered = sortFavoritePrints(rows, sort, direction);
  const size = 10, totalPages = Math.max(1, Math.ceil(ordered.length / size));
  page = Math.min(totalPages, Math.max(1, Math.floor(Number(page) || 1)));
  return { rows: all ? ordered : ordered.slice((page - 1) * size, page * size), page, totalPages, totalModels: models.length, totalCompatible: ordered.length, authors };
}

export async function validateFavoritePrint(row, deviceName, { config, post = webPost, minimum = 0, make = false } = {}) {
  config ||= await readConfig();
  const author = favoriteAuthors(config).find(a => a.userId === String(row?.authorUserId));
  if (!author || !validId(row?.modelGroupId) || !validId(row?.profileId)) throw flowError('FAVORITE_PRINT_SELECTION_INVALID', 'El diseño seleccionado ya no pertenece a tus autores favoritos.');
  const ownId = favoriteAccountId(config);
  if (author.userId === ownId) throw flowError('FAVORITE_PRINT_OWN_MODEL', 'Los diseños de tu propia cuenta no se pueden imprimir desde Favoritos.');
  const result = await read(post, '/api/cxy/v3/model/modelGroupDetail', { id: row.modelGroupId }), group = result?.groupItem;
  if (String(group?.userId) === ownId) throw flowError('FAVORITE_PRINT_OWN_MODEL', 'El autor real del diseño es tu propia cuenta. No se enviará la impresión.');
  if (group?.id !== row.modelGroupId || String(group.userId) !== author.userId || !group.model3mfList?.some(p => p.id === row.profileId)) throw flowError('FAVORITE_PRINT_SELECTION_INVALID', 'El perfil del diseño ya no está disponible para este autor.');
  const detail = await read(post, '/api/cxy/v3/model/3mfDetail', { id: row.profileId });
  const canonical = defaultFavoriteSelection(detail, author, group, make ? 900 : minimum, make ? 5400 : Infinity, make);
  if (!canonical) throw flowError('FLOWSLICER_PROFILE_INCOMPATIBLE', 'Este diseño ya no es compatible con la Ender-3 V3.');
  return canonical;
}

export function rotateFavoriteCandidates(rows, authors, lastAuthor = '') {
  const start = Math.max(0, authors.findIndex(a => a.userId === lastAuthor) + 1);
  const ordered = [...authors.slice(start), ...authors.slice(0, start)];
  return ordered.flatMap(author => rows.filter(r => r.authorUserId === author.userId && Number(r.printTime) >= 1200).sort((a, b) => a.printTime - b.printTime));
}
