import { apiPost, apiSessionState } from './apiSession.js';
import { readConfig } from './storage.js';
import { validateFavoritePrint } from './favoritePrintCatalog.js';
import { startFlowPrint } from './flowSlicerApi.js';
import { flowError } from './flowSlicerSelection.js';
import { createMakeHistory, makePreparationKey } from './makeHistory.js';
import { readGeneralMakeCatalog, validateGeneralMakePrint } from './generalMakeCatalog.js';
import { readMakeFavoriteCatalog } from './makeFavoriteCatalog.js';
import { selectionGroupResolver } from './favoriteTaskPriority.js';

const webPost = (endpoint, body) => apiPost(endpoint, body, { web: true });
const eligible = row => Number(row.printTime) > 900 && Number(row.printTime) < 5400;
function shuffle(values, random) {
  const rows = [...values];
  for (let i = rows.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [rows[i], rows[j]] = [rows[j], rows[i]]; }
  return rows;
}

// Every eligible author gets a turn before reshuffling. The queue is committed
// only after a confirmed submission, together with the next duration band.
export function makePrintCandidates(rows, authors, task, random = Math.random) {
  const ids = authors.map(a => String(a.userId)).filter(id => rows.some(r => String(r.authorUserId) === id && eligible(r)));
  let queue = [...new Set(task.makeAuthorQueue || [])].filter(id => ids.includes(id));
  if (!queue.length) {
    queue = shuffle(ids, random);
    if (queue.length > 1 && queue[0] === task.lastFavoriteAuthorId) [queue[0], queue[1]] = [queue[1], queue[0]];
  }
  const wanted = task.makeNextDuration === 'long' ? 'long' : 'short';
  const times = rows.filter(eligible).map(r => Number(r.printTime)).sort((a, b) => a - b);
  const middle = times[Math.ceil(times.length / 2) - 1];
  const candidates = [wanted, wanted === 'short' ? 'long' : 'short'].flatMap(band => queue.flatMap(authorId =>
    shuffle(rows.filter(r => String(r.authorUserId) === authorId && eligible(r)
      && (band === 'short' ? Number(r.printTime) <= middle : Number(r.printTime) > middle)), random)
      .map(row => ({ row, band, remainingAuthors: queue.filter(id => id !== authorId) }))));
  return [...candidates.filter(c => c.row.authorUserId !== task.lastFavoriteAuthorId),
    ...candidates.filter(c => c.row.authorUserId === task.lastFavoriteAuthorId)];
}

export async function hasOwnMakeRating(modelGroupId, ownUserId, { post = webPost, assertActive } = {}) {
  if (!/^\d+$/.test(String(ownUserId || ''))) throw flowError('MAKE_SESSION_IDENTITY_UNCONFIRMED', 'No se pudo identificar tu cuenta para comprobar las valoraciones.');
  const seen = new Set();
  for (let page = 1; page <= 50; page++) {
    assertActive?.();
    const response = await post('/api/cxy/comment/modelFeedList', { modelGroupId, page, pageSize: 100, sortBy: 'time' });
    if (['LOGIN_REQUIRED', 'NO_SESSION'].includes(response.reason)) throw flowError('LOGIN_REQUIRED', 'Inicia sesión en Creality Cloud para comprobar las valoraciones de Make.');
    if (!response.ok || !Array.isArray(response.result?.list)) throw flowError('MAKE_RATING_HISTORY_UNAVAILABLE', 'No se pudo comprobar si ya has valorado el diseño. No se enviará una impresión sin verificarlo.');
    const rows = response.result.list;
    if (!rows.length) return false;
    let added = 0;
    for (const item of rows) {
      const comment = item.comment || item;
      if (!comment.id) throw flowError('MAKE_RATING_HISTORY_UNAVAILABLE', 'El historial de valoraciones no se pudo verificar.');
      if (!seen.has(String(comment.id))) { seen.add(String(comment.id)); added++; }
      if (!(Number(comment.avgScore) > 0) || comment.isDel === true || comment.commentIsDel === true) continue;
      const author = String(comment.userId ?? comment.userInfo?.userId ?? '');
      if (!author) throw flowError('MAKE_RATING_HISTORY_UNAVAILABLE', 'No se pudo identificar al autor de una valoración.');
      if (author === String(ownUserId)) return true;
    }
    if (!added) throw flowError('MAKE_RATING_HISTORY_UNAVAILABLE', 'Creality repitió una página del historial de valoraciones.');
  }
  throw flowError('MAKE_RATING_HISTORY_UNAVAILABLE', 'El historial de valoraciones supera el límite de consulta. No se imprimió.');
}

export async function startMakePrint(task, { config, catalog = readMakeFavoriteCatalog,
  generalCatalog = readGeneralMakeCatalog, validate = (row, device, options) => row.makeSource === 'catalog' ? validateGeneralMakePrint(row, device, options) : validateFavoritePrint(row, device, options),
  history = createMakeHistory(), execute = startFlowPrint, post = webPost, ownUserId = apiSessionState().userId, random = Math.random, assertActive } = {}) {
  if (task.pendingVerification?.printId) throw flowError('FINISH_PRINT_VERIFICATION_PENDING', 'Hay una impresión pendiente de finalizar y verificar.');
  config ||= await readConfig();
  ownUserId = String(ownUserId || config.crealityProfile?.userId || '');
  if (!/^\d+$/.test(ownUserId)) throw flowError('MAKE_SESSION_IDENTITY_UNCONFIRMED', 'No se pudo identificar tu cuenta para comprobar las valoraciones.');
  if (config.crealityProfile?.userId && String(config.crealityProfile.userId) !== ownUserId) throw flowError('MAKE_SESSION_IDENTITY_UNCONFIRMED', 'La sesión y el perfil guardado no corresponden a la misma cuenta. Actualiza la sesión.');
  assertActive?.();
  const previous = await history.read(ownUserId);
  const excluded = new Set(Object.keys(previous.designs));
  const examined = new Set();
  const skippedCandidates = [];
  const selectionDeferredAuthors = [];
  const groupOf = selectionGroupResolver(config);
  let preparations = 0;
  async function tryCatalog(available, source) {
    selectionDeferredAuthors.push(...(available.deferredAuthors || []));
    skippedCandidates.push(...(available.deferredDesigns || []).map(item => ({ modelGroupId: item.modelGroupId, profileId: item.profileId,
      diagnostic: { code: 'MAKE_CATALOG_UNAVAILABLE', category: 'technical', message: 'No se pudo completar una parte del catálogo de Make. Se conserva la página para reintentar.', technical: item } })));
    const rows = available.rows.filter(row => String(row.authorUserId) !== ownUserId && !excluded.has(row.modelGroupId));
    const candidates = [...makePrintCandidates(rows, available.authors, task, random),
      ...(task.makeAuthorQueue?.length ? makePrintCandidates(rows, available.authors, { ...task, makeAuthorQueue: [] }, random) : [])]
      .sort((a,b) => ({priority:0,favorites:1,public:2})[groupOf(a.row)] - ({priority:0,favorites:1,public:2})[groupOf(b.row)]);
    for (const candidate of candidates) {
      assertActive?.();
      const row = candidate.row;
      if (examined.has(row.modelGroupId)) continue;
      examined.add(row.modelGroupId);
      const cached = previous.preparations?.[makePreparationKey(row, task.printerDeviceName)];
      if (Number(cached?.expiresAt) > Date.now()) {
        skippedCandidates.push({ profileId: row.profileId, modelGroupId: row.modelGroupId, title: row.title,
          diagnostic: { code: cached.code, category: 'technical', message: 'Preparación descartada anteriormente; se comprobará de nuevo al caducar la caché.',
            technical: { cached: true, expiresAt: cached.expiresAt, noPrintSubmitted: true } } });
        continue;
      }
      if (await hasOwnMakeRating(row.modelGroupId, ownUserId, { post, assertActive })) continue;
      let reservation;
      try {
        const canonical = await validate(row, task.printerDeviceName, { config, make: true, ownUserId, post, assertActive });
        if (String(canonical.authorUserId) === ownUserId) throw flowError('MAKE_OWN_MODEL', 'Make excluye los diseños de tu propia cuenta.');
        assertActive?.();
        if (preparations >= 4) throw Object.assign(flowError('MAKE_PREPARATION_LIMIT', 'Se alcanzó el límite de laminados de esta ejecución. Se conservan los candidatos restantes para otro intento.'), {
          actionExecuted: false, retryAt: new Date(Date.now() + 10 * 60000).toISOString(),
          technical: { preparations, limit: 4, profileId: row.profileId, modelGroupId: row.modelGroupId, noPrintSubmitted: true }
        });
        preparations++;
        const execution = await execute({ ...canonical, make: true, rating: 5 }, task.printerDeviceName, {
          assertActive,
          tracking: { source: 'schedule', printerProfileId: task.activePrinterProfileId || '', printerName: task.printerName, timezone: task.timezone },
          beforeSubmit: async () => {
            if (await hasOwnMakeRating(canonical.modelGroupId, ownUserId, { post, assertActive })) throw flowError('MAKE_ALREADY_RATED', 'El diseño ya ha sido valorado. Se buscará otro.');
            reservation = await history.reserve(ownUserId, canonical);
            if (!reservation) throw flowError('MAKE_ALREADY_USED', 'Este diseño ya tiene una impresión o un intento protegido. Se buscará otro.');
            excluded.add(canonical.modelGroupId);
          }
        });
        return { success: true, message: execution.submissionPending
          ? `Envío Make aceptado: ${execution.file.name}. Confirmación pendiente; se recuperará automáticamente sin repetir la impresión.`
          : execution.recoveredSubmission
          ? `Seguimiento Make recuperado: ${execution.file.name}. No se envió otra impresión.`
          : `Envío Make aceptado (${source === 'catalog' ? 'catálogo general' : 'autores favoritos'}): ${execution.file.name}. Esperando confirmación de la impresora.`,
          details: { ...execution, printerProfileId: task.activePrinterProfileId || '', printerName: task.printerName,
            deviceName: task.printerDeviceName, scheduleType: 'make', flowCursor: execution.recoveredSubmission ? task.flowCursor || 0 : (task.flowCursor || 0) + 1,
            ...(!execution.recoveredSubmission ? { lastFavoriteAuthorId: row.authorUserId, makeAuthorQueue: candidate.remainingAuthors,
              makeNextDuration: candidate.band === 'short' ? 'long' : 'short' } : {}),
            selectionDeferredAuthors,
            makeSelection: { author: execution.flowSlicer?.author || row.author, authorUserId:row.authorUserId, modelGroupId: execution.flowSlicer?.modelGroupId || row.modelGroupId,
              durationBand: execution.recoveredSubmission ? 'recovered' : candidate.band, source, rating: 5 }, makeAccountUserId: ownUserId,
            ...(skippedCandidates.length ? { skippedCandidates, diagnostics: [...(execution.diagnostics || []), ...skippedCandidates.map(item => item.diagnostic)] } : {}) } };
      } catch (error) {
        if (!reservation && ['MAKE_DURATION_OUT_OF_RANGE', 'FLOWSLICER_PROFILE_INCOMPATIBLE'].includes(error.code)) {
          await history.rememberPreparation?.(ownUserId, row, task.printerDeviceName, error.code);
          skippedCandidates.push({ profileId: row.profileId, modelGroupId: row.modelGroupId, title: row.title,
            diagnostic: { code: error.code, category: 'technical', message: error.message, technical: error.technical || { noPrintSubmitted: true } } });
        }
        if (reservation && error.code === 'FLOWSLICER_PRINT_REJECTED') await history.releaseRejected(ownUserId, row.modelGroupId, reservation);
        // A bad model archive is local to this candidate. Parameter-package,
        // network and uncertain-submission errors must still stop the run.
        if (!reservation && error.code === 'FLOWSLICER_ARCHIVE_INVALID' && error.technical?.archiveRole === 'model-3mf'
          && error.technical?.preparationStage === 'prepare-3mf' && error.technical?.noPrintSubmitted === true) {
          await history.rememberPreparation?.(ownUserId, row, task.printerDeviceName, error.code);
          skippedCandidates.push({ profileId: row.profileId, modelGroupId: row.modelGroupId, title: row.title, url: row.url,
            diagnostic: { code: error.code, category: 'technical', systemic: false, message: error.message, url: row.url || '', technical: error.technical } });
          continue;
        }
        if (!['MAKE_ALREADY_RATED', 'MAKE_ALREADY_USED', 'MAKE_OWN_MODEL', 'MAKE_DURATION_OUT_OF_RANGE', 'MAKE_CATALOG_DESIGN_CHANGED', 'FLOWSLICER_PROFILE_INCOMPATIBLE'].includes(error.code)) {
          if (skippedCandidates.length) error.technical = { ...(error.technical && typeof error.technical === 'object' ? error.technical : {}), skippedCandidates };
          throw error;
        }
      }
    }
    return null;
  }
  // An unreadable favorite catalog is not proof of exhaustion: let the error
  // propagate. Every run starts here, so newly added favorites regain priority.
  const favoriteResult = await tryCatalog(await catalog(task.printerDeviceName, { config, all: true, make: true }), 'favorites');
  if (favoriteResult) return favoriteResult;
  let page = Math.max(1, Math.floor(Number(previous.catalogPage) || 1));
  const signatures = new Set();
  for (let scanned = 0; scanned < 5; scanned++) {
    assertActive?.();
    const available = await generalCatalog(task.printerDeviceName, { page, excluded, ownUserId, post, assertActive });
    const signature = (available.modelIds || available.rows.map(r => r.modelGroupId)).join('|');
    if (signature && signatures.has(signature)) throw flowError('MAKE_CATALOG_PAGINATION_STALLED', 'Creality repitió una página del catálogo. No se reenviará ningún diseño.');
    if (signature) signatures.add(signature);
    const result = await tryCatalog(available, 'catalog');
    if (result) return result;
    if (available.deferredDesigns?.length) throw Object.assign(flowError('MAKE_CATALOG_UNAVAILABLE', 'No se pudo completar una parte del catálogo de Make. Se conserva la página para reintentar.'), {
      technical: { page, deferredDesigns: available.deferredDesigns, noPrintSubmitted: true }
    });
    page = Math.max(1, Number(available.nextPage) || page + 1);
    await history.setCatalogPage(ownUserId, page);
    if (available.end) throw Object.assign(flowError('MAKE_NO_DESIGNS', 'No hay diseños nuevos y compatibles para Make en el catálogo consultado.'), { technical: { skippedCandidates, selectionDeferredAuthors }, selectionDeferredAuthors });
  }
  throw Object.assign(flowError('MAKE_CATALOG_SEARCH_PENDING', 'No se encontró un diseño nuevo en estas páginas. La siguiente ejecución continuará buscando en el catálogo sin repetir diseños.'), { technical: { skippedCandidates, selectionDeferredAuthors }, selectionDeferredAuthors });
}
