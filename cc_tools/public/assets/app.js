import { t, html, getLocale, getLanguage, detectLanguage, configureLanguage, initializeI18n } from './i18n.js';
import { appUrl, remoteBrowserUrl } from './webPaths.js';
initializeI18n();
const remoteBrowserLink = document.getElementById('novnc-link');
if (remoteBrowserLink) remoteBrowserLink.href = remoteBrowserUrl();
import { chooseFavoriteDesigns } from './favoritePrintUi.js';
import { renderMadeToShine } from './madeToShineUi.js';
import { createCommunityUi, communityCard, effectiveFavoriteAuthors } from './communityUi.js';
import { profileHasPriority, renderPriorityAvatar } from './priorityUi.js';
import { createProfileFollowingUi } from './profileFollowingUi.js';
import { printerKey, printerReference, resolvePrinter, syncPrinterProfile, mergePrinterInventory, rebindPrinterProfile } from './printerIdentity.js';
const state = {
  finishPrintSources: {},
  finishPrintFavorites: {},
  config: null,
  scheduler: { running: false, runningTask: '' },
  nextExecutions: {},
  runtimePaths: {},
  dailyCounters: {},
  healthMetrics: {},
  latestRuns: [],
  logs: {
    page: 1,
    pageSize: 20,
    total: 0,
    totalPages: 1,
    items: []
  },
  activeView: 'home',
  activeSettingsTab: 'session',
  designs: {
    page: 1,
    totalPages: 1,
    total: 0,
    items: [],
    query: '',
    sort: { key: 'date', direction: 'desc' },
    filters: emptyDesignFilters()
  },
  finishPrintDiscovery: {
    printers: [],
    files: []
  },
  finishPrintPrinterPicker: '',
  finishPrintDraftProfiles: [],
  finishPrintStatuses: [],
  finishPrintStatusSelections: {},
  finishPrintStatusFiles: { files: [], loading: false, error: '' },
  favoriteProfilesRefreshRunning: false,
  commentDrafts: [],
  commentEditingId: '',
  schedule: {
    items: [],
    status: 'all',
    taskId: 'all'
  },
  pointsHistory: {
    unit: 'days',
    offset: 0,
    selectedKey: ''
  },
  modelCategories: {
    available: [],
    selected: []
  },
  shopCatalog: [],
  shopRegions: [{ code: 'ES', name: t('España'), area: 'Europe', imageUrl: '' }],
  shopRegionsLoaded: false,
  shopCatalogLoading: false,
  shopOrdersLoading: false,
  shopGoalInitialized: false,
  selectedShopProductId: '',
  selectedShopRegion: ''
};

let profileRefreshAttempted = false;
let setupAccountRefreshPromise = null;
let favoriteRefreshPollTimer = null;
let favoriteRefreshPollCount = 0;
const DEFAULT_FAVORITE_USER_ID = '7963944884';

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));

const fields = {
  lastRun: $('#last-run'),
  nextRun: $('#next-run'),
  crealityEnabled: $('#creality-enabled'),
  windowStart: $('#window-start'),
  windowEnd: $('#window-end'),
  sessionTimezone: $('#session-timezone'),
  sessionLanguage: $('#session-language'),
  sessionAutoLogin: $('#session-auto-login'),
  crealityDailyBadge: $('#creality-daily-badge'),
  finishPrintLastRun: $('#finish-print-last-run'),
  finishPrintNextRun: $('#finish-print-next-run'),
  finishPrintEnabled: $('#finish-print-enabled'),
  finishPrintDailyBadge: $('#finish-print-daily-badge'),
  finishPrintConfigModal: $('#finish-print-config-modal'),
  finishPrintRequirements: $('#finish-print-requirements'),
  finishPrintSetup: $('#finish-print-setup'),
  finishPrinterStatusList: $('#finish-printer-status-list'),
  printerErrorModal: $('#printer-error-modal'),
  printerErrorName: $('#printer-error-name'),
  printerErrorMessage: $('#printer-error-message'),
  printerErrorGuidance: $('#printer-error-guidance'),
  printerErrorState: $('#printer-error-state'),
  printerErrorGcode: $('#printer-error-gcode'),
  printerErrorObserved: $('#printer-error-observed'),
  printerErrorDetails: $('#printer-error-details'),
  finishPrinterSelect: $('#finish-printer-select'),
  finishFilesList: $('#finish-files-list'),
  finishPrintWindowStart: $('#finish-print-window-start'),
  finishPrintWindowEnd: $('#finish-print-window-end'),
  finishPrintDailyLimit: $('#finish-print-daily-limit'),
  finishPrintMinInterval: $('#finish-print-min-interval'),
  modelsLastRun: $('#models-last-run'),
  modelsNextRun: $('#models-next-run'),
  modelsEnabled: $('#models-enabled'),
  modelsDailyBadge: $('#models-daily-badge'),
  modelsWindowStart: $('#models-window-start'),
  modelsWindowEnd: $('#models-window-end'),
  modelsDailyLimit: $('#models-daily-limit'),
  modelsMinInterval: $('#models-min-interval'),
  modelsDownloadsPath: $('#models-downloads-path'),
  modelsCleanupHours: $('#models-cleanup-hours'),
  modelsPrioritizeFavorites: $('#models-prioritize-favorites'),
  modelsCategoryPicker: $('#models-category-picker'),
  modelsCategorySummary: $('#models-category-summary'),
  modelsCategoryOptions: $('#models-category-options'),
  commentsLastRun: $('#comments-last-run'),
  commentsNextRun: $('#comments-next-run'),
  commentsEnabled: $('#comments-enabled'),
  commentsDailyBadge: $('#comments-daily-badge'),
  commentsConfigModal: $('#comments-config-modal'),
  commentsWindowStart: $('#comments-window-start'),
  commentsWindowEnd: $('#comments-window-end'),
  commentsPrioritizeFavorites: $('#comments-prioritize-favorites'),
  commentsImageLimit: $('#comments-image-limit'),
  commentsTextLimit: $('#comments-text-limit'),
  commentsMinInterval: $('#comments-min-interval'),
  commentText: $('#comment-text'),
  commentImage: $('#comment-image'),
  commentImageName: $('#comment-image-name'),
  commentComposer: $('#comment-composer'),
  commentsList: $('#comments-list'),
  boostsLastRun: $('#boosts-last-run'),
  boostsNextRun: $('#boosts-next-run'),
  boostsEnabled: $('#boosts-enabled'),
  boostsDailyBadge: $('#boosts-daily-badge'),
  boostsConfigModal: $('#boosts-config-modal'),
  boostsWindowStart: $('#boosts-window-start'),
  boostsWindowEnd: $('#boosts-window-end'),
  boostsFavoritesOnly: $('#boosts-favorites-only'),
  likesLastRun: $('#likes-last-run'),
  likesNextRun: $('#likes-next-run'),
  likesEnabled: $('#likes-enabled'),
  likesDailyBadge: $('#likes-daily-badge'),
  likesWindowStart: $('#likes-window-start'),
  likesWindowEnd: $('#likes-window-end'),
  likesPrioritizeFavorites: $('#likes-prioritize-favorites'),
  collectionsLastRun: $('#collections-last-run'),
  collectionsNextRun: $('#collections-next-run'),
  collectionsEnabled: $('#collections-enabled'),
  collectionsDailyBadge: $('#collections-daily-badge'),
  collectionsWindowStart: $('#collections-window-start'),
  collectionsWindowEnd: $('#collections-window-end'),
  collectionsPrioritizeFavorites: $('#collections-prioritize-favorites'),
  collectionsConfigModal: $('#collections-config-modal'),
  telegramEnabled: $('#telegram-enabled'),
  telegramToken: $('#telegram-token'),
  telegramChat: $('#telegram-chat'),
  notifyAllSuccess: $('#notify-all-success'),
  notifyAllError: $('#notify-all-error'),
  notifySuccess: $('#notify-success'),
  notifyError: $('#notify-error'),
  notifyDesignDownload: $('#notify-design-download'),
  notifyDesignError: $('#notify-design-error'),
  notifyModelLike: $('#notify-model-like'),
  notifyModelLikeError: $('#notify-model-like-error'),
  notifyMadeToShine: $('#notify-made-to-shine'),
  notifyMadeToShineError: $('#notify-made-to-shine-error'),
  notifyModelCollection: $('#notify-model-collection'),
  notifyModelCollectionError: $('#notify-model-collection-error'),
  notifyFinishPrint: $('#notify-finish-print'),
  notifyFinishPrintError: $('#notify-finish-print-error'),
  notifyComment: $('#notify-comment'),
  notifyCommentError: $('#notify-comment-error'),
  notifyModelBoost: $('#notify-model-boost'),
  notifyModelBoostError: $('#notify-model-boost-error'),
  notifyShopRedemption: $('#notify-shop-redemption'),
  notifyShopRedemptionError: $('#notify-shop-redemption-error'),
  notifyShopOrderShipped: $('#notify-shop-order-shipped'),
  runs: $('#runs'),
  healthSummary: $('#health-summary'),
  logsPage: $('#logs-page'),
  logsPrev: $('#logs-prev'),
  logsNext: $('#logs-next'),
  downloadVisibleLogs: $('#download-visible-logs'),
  pointsCounter: $('#points-counter'),
  pointsTotal: $('#points-total'),
  pointsToday: $('#points-today'),
  pointsHistoryModal: $('#points-history-modal'),
  pointsHistoryChart: $('#points-history-chart'),
  refreshPointsHistoryFull: $('#refresh-points-history-full'),
  pointsSummaryPeriod: $('#points-summary-period'),
  pointsTaskSummary: $('#points-task-summary'),
  pointsGoalProgress: $('#points-goal-progress'),
  pointsShopProduct: $('#points-shop-product'),
  pointsShopRegionPicker: $('#points-shop-region-picker'),
  pointsShopRegionTrigger: $('#points-shop-region-trigger'),
  pointsShopRegionValue: $('#points-shop-region-value'),
  pointsShopRegionMenu: $('#points-shop-region-menu'),
  pointsShopProductPreview: $('#points-shop-product-preview'),
  pointsShopGoalStatus: $('#points-shop-goal-status'),
  pointsShopOrdersList: $('#points-shop-orders-list'),
  refreshShopOrders: $('#refresh-shop-orders'),
  programPointsShopGoal: $('#program-points-shop-goal'),
  favoriteProfileUrl: $('#favorite-profile-url'),
  favoriteProfilesList: $('#favorite-profiles-list'),
  designsTableBody: $('#designs-table-body'),
  designsPage: $('#designs-page'),
  designsSearch: $('#designs-search'),
  designsFilterPanel: $('#designs-filter-panel'),
  designsFilterFrom: $('#designs-filter-from'),
  designsFilterTo: $('#designs-filter-to'),
  designsFilterLike: $('#designs-filter-like'),
  designsFilterCollection: $('#designs-filter-collection'),
  designsFilterComment: $('#designs-filter-comment'),
  designsFilterFavoriteAuthor: $('#designs-filter-favorite-author'),
  toolConfigModal: $('#tool-config-modal'),
  modelsConfigModal: $('#models-config-modal'),
  scheduleModal: $('#schedule-modal'),
  scheduleStatusFilter: $('#schedule-status-filter'),
  scheduleTaskFilter: $('#schedule-task-filter'),
  scheduleList: $('#schedule-list'),
  likesConfigModal: $('#likes-config-modal'),
  runProgressModal: $('#run-progress-modal'),
  wizardModal: $('#wizard-modal')
};

fields.crealityUserAvatar = $('#creality-user-avatar');
fields.crealityUserAvatarImage = $('#creality-user-avatar-image');
fields.crealityUserAvatarFallback = $('#creality-user-avatar-fallback');
fields.crealitySessionIndicator = $('#creality-session-indicator');
fields.crealityUserMenu = $('#creality-user-menu');
fields.crealityProfileLink = $('#creality-profile-link');
fields.crealityUserAvatarImage.addEventListener('error', () => {
  fields.crealityUserAvatarImage.hidden = true;
  fields.crealityUserAvatarFallback.removeAttribute('hidden');
});

fields.crealityUserAvatar.addEventListener('click', (event) => {
  event.stopPropagation();
  setCrealityUserMenu(fields.crealityUserMenu.hidden);
});

fields.crealityUserMenu.addEventListener('click', (event) => {
  if (event.target.closest('[role="menuitem"]')) setCrealityUserMenu(false);
});

document.addEventListener('click', (event) => {
  if (!event.target.closest('.creality-user-menu-wrap')) setCrealityUserMenu(false);
});

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || fields.crealityUserMenu.hidden) return;
  setCrealityUserMenu(false);
  fields.crealityUserAvatar.focus();
});

const communityUi = createCommunityUi({ getConfig: () => state.config, api, refresh,
  onJoined: () => launchWizardConfetti($('#community-confetti')) });
const profileFollowingUi = createProfileFollowingUi({ getConfig: () => state.config, api, refresh, notify: toast });
const communityPriorityFields = {
  modelDownloads: fields.modelsPrioritizeFavorites,
  comments: fields.commentsPrioritizeFavorites,
  modelLikes: fields.likesPrioritizeFavorites,
  modelCollections: fields.collectionsPrioritizeFavorites,
  modelBoosts: fields.boostsFavoritesOnly
};
for (const input of Object.values(communityPriorityFields)) {
  input.addEventListener('change', async () => {
    if (!input.checked && state.config?.community?.enabled) {
      if (!confirmCommunityLeave()) { input.checked = true; return; }
      const controls = [...Object.values(communityPriorityFields),
        ...['models', 'comments', 'likes', 'collections', 'boosts'].map(name => $(`#save-${name}-config`))].filter(Boolean);
      const disabled = controls.map(control => control.disabled);
      controls.forEach(control => { control.disabled = true; });
      try {
        // Membership is independent of saving this tool's schedule. Avoid a full
        // refresh here so unrelated, unsaved form edits remain untouched.
        if (await communityUi.change(false, { refreshConfig: false })) {
          renderFavoriteProfiles(state.config.crealityFavorites || []);
        } else {
          input.checked = true;
          toast(t('No se pudo desactivar la comunidad. Inténtalo de nuevo.'));
        }
      } finally {
        controls.forEach((control, index) => { control.disabled = disabled[index]; });
      }
    }
  });
}
await refresh();
setInterval(() => {
  refreshLiveCounters().catch(() => {});
}, 60 * 1000);

setInterval(() => {
  if (state.activeView === 'logs') refreshLiveCounters().catch(() => {});
}, 10 * 1000);

$('#brand-home').addEventListener('click', (event) => {
  event.preventDefault();
  showView('home');
});

$('#nav-home').addEventListener('click', () => showView('home'));
$('#nav-designs').addEventListener('click', async () => {
  showView('designs');
  await loadDesigns(1);
});
$('#nav-schedule').addEventListener('click', showSchedulePreview);
$('#creality-menu-settings').addEventListener('click', () => showView('settings'));
$('#creality-menu-logs').addEventListener('click', () => showView('logs'));
fields.logsPrev.addEventListener('click', () => loadLogs(state.logs.page - 1));
fields.logsNext.addEventListener('click', () => loadLogs(state.logs.page + 1));
fields.downloadVisibleLogs.addEventListener('click', downloadVisibleLogs);
fields.pointsCounter.addEventListener('click', () => openPointsHistory());
$('#close-points-history').addEventListener('click', closePointsHistory);
for (const button of $$('.points-unit-button')) {
  button.addEventListener('click', () => {
    state.pointsHistory.unit = button.dataset.pointsUnit || 'days';
    state.pointsHistory.offset = 0;
    state.pointsHistory.selectedKey = '';
    renderPointsHistory(state.config?.points || {});
  });
}
$('#points-history-prev').addEventListener('click', () => {
  state.pointsHistory.offset -= 1;
  state.pointsHistory.selectedKey = '';
  renderPointsHistory(state.config?.points || {});
});
$('#points-history-next').addEventListener('click', () => {
  if (state.pointsHistory.offset >= 0) return;
  state.pointsHistory.offset += 1;
  state.pointsHistory.selectedKey = '';
  renderPointsHistory(state.config?.points || {});
});
fields.pointsHistoryChart.addEventListener('click', (event) => {
  const bar = event.target.closest('[data-period-key]');
  if (!bar) return;
  state.pointsHistory.selectedKey = bar.dataset.periodKey;
  renderPointsHistory(state.config?.points || {});
});
fields.pointsHistoryChart.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  const bar = event.target.closest('[data-period-key]');
  if (!bar) return;
  event.preventDefault();
  state.pointsHistory.selectedKey = bar.dataset.periodKey;
  renderPointsHistory(state.config?.points || {});
});
fields.pointsHistoryModal.addEventListener('click', (event) => {
  if (event.target === fields.pointsHistoryModal) closePointsHistory();
});
fields.refreshPointsHistoryFull.addEventListener('click', async () => {
  fields.refreshPointsHistoryFull.disabled = true;
  try {
    await refreshPointsHistory(true, true);
  } finally {
    fields.refreshPointsHistoryFull.disabled = false;
  }
});
fields.pointsShopProduct.addEventListener('pointerdown', () => {
  loadShopCatalog().catch(() => {});
});
fields.pointsShopProduct.addEventListener('change', () => {
  state.selectedShopProductId = fields.pointsShopProduct.value;
  renderShopGoal(state.config?.shopGoal || {});
});
fields.pointsShopRegionTrigger.addEventListener('click', async (event) => {
  event.stopPropagation();
  if (!state.shopRegionsLoaded) {
    const loaded = await loadShopCatalog();
    if (!loaded) return;
  }
  setShopRegionMenu(fields.pointsShopRegionMenu.hidden);
});
fields.pointsShopRegionMenu.addEventListener('click', async (event) => {
  const option = event.target.closest('[data-shop-region]');
  if (!option) return;
  const previousRegion = state.selectedShopRegion;
  const preferredProduct = state.shopCatalog.find((item) => item.id === state.selectedShopProductId) || null;
  state.selectedShopRegion = option.dataset.shopRegion || '';
  setShopRegionMenu(false);
  renderShopGoal(state.config?.shopGoal || {});
  const loaded = await loadShopCatalog({ force: true, preferredProduct });
  if (!loaded) {
    state.selectedShopRegion = previousRegion;
    renderShopGoal(state.config?.shopGoal || {});
  }
});
document.addEventListener('click', (event) => {
  if (!event.target.closest('.points-shop-region-picker')) setShopRegionMenu(false);
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || fields.pointsShopRegionMenu.hidden) return;
  setShopRegionMenu(false);
  fields.pointsShopRegionTrigger.focus();
});
fields.programPointsShopGoal.addEventListener('click', async () => {
  const product = state.shopCatalog.find((item) => item.id === state.selectedShopProductId);
  if (!product) return toast(t('Selecciona primero tu objetivo.'));
  if (!state.selectedShopRegion) return toast(t('Selecciona primero tu región.'));
  const region = state.shopRegions.find((item) => item.code === state.selectedShopRegion);
  fields.programPointsShopGoal.disabled = true;
  const result = await api('/api/shop/goal', {
    method: 'PUT',
    body: { product: { ...product, region: state.selectedShopRegion, regionName: region?.name || state.selectedShopRegion } }
  });
  if (!result.ok) {
    fields.programPointsShopGoal.disabled = false;
    return toast(errorMessage(result.error, result));
  }
  state.config.shopGoal = result.goal;
  renderShopGoal(result.goal);
  renderPointsCounter(state.config.points || {});
  toast(t('Canje automático programado.'));
});
fields.pointsShopProductPreview.addEventListener('click', async (event) => {
  const cancelButton = event.target.closest('[data-cancel-shop-goal]');
  if (!cancelButton) return;
  cancelButton.disabled = true;
  const result = await api('/api/shop/goal', { method: 'DELETE' });
  if (!result.ok) {
    cancelButton.disabled = false;
    return toast(errorMessage(result.error, result));
  }
  state.config.shopGoal = result.goal;
  renderShopGoal(result.goal);
  renderPointsCounter(state.config.points || {});
  toast(t('Programación del canje eliminada.'));
});
fields.pointsShopOrdersList.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-archive-shop-order], [data-dismiss-shop-order]');
  if (!button) return;
  button.disabled = true;
  const dismissing = Boolean(button.dataset.dismissShopOrder);
  const orderId = dismissing ? button.dataset.dismissShopOrder : button.dataset.archiveShopOrder;
  const action = dismissing ? 'dismiss' : 'archive';
  const result = await api(`/api/shop/orders/${encodeURIComponent(orderId)}/${action}`, {
    method: 'PATCH'
  });
  if (!result.ok) {
    button.disabled = false;
    return toast(errorMessage(result.error, result));
  }
  state.config.shopOrders = result.orders;
  renderShopOrders(result.orders);
  toast(dismissing ? t('Pedido eliminado del seguimiento.') : t('Pedido archivado.'));
});

fields.refreshShopOrders.addEventListener('click', () => {
  refreshShopOrders({ force: true, announce: true });
});

async function openPointsHistory() {
  fields.pointsHistoryModal.hidden = false;
  renderPointsHistory(state.config?.points || {});
  renderShopGoal(state.config?.shopGoal || {});
  renderShopOrders(state.config?.shopOrders || {});
  refreshShopOrders().catch(() => {});
}

async function refreshShopOrders({ force = false, announce = false } = {}) {
  if (state.shopOrdersLoading) {
    if (announce) toast(t('Ya se están actualizando los pedidos.'));
    return false;
  }
  state.shopOrdersLoading = true;
  fields.refreshShopOrders.disabled = true;
  fields.refreshShopOrders.classList.add('is-loading');
  try {
    const endpoint = `/api/shop/orders/refresh${force ? '?force=1' : ''}`;
    const result = await api(endpoint, { method: 'POST' });
    if (result.orders) {
      state.config.shopOrders = result.orders;
      renderShopOrders(result.orders);
    }
    if (!result.ok) {
      if (announce) toast(errorMessage(result.error, result));
      return false;
    }
    if (announce) toast(t('Pedidos actualizados.'));
    return true;
  } catch (error) {
    if (announce) toast(t('No se pudieron actualizar los pedidos.'));
    return false;
  } finally {
    state.shopOrdersLoading = false;
    fields.refreshShopOrders.disabled = false;
    fields.refreshShopOrders.classList.remove('is-loading');
  }
}

async function loadShopCatalog({ force = false, preferredProduct = null } = {}) {
  if (state.shopCatalogLoading) {
    while (state.shopCatalogLoading && !fields.pointsHistoryModal.hidden) await pause(100);
    if (!force || fields.pointsHistoryModal.hidden) return state.shopRegionsLoaded;
    return loadShopCatalog({ force, preferredProduct });
  }
  if (!force && state.shopCatalog.length && state.shopRegionsLoaded) return true;
  state.shopCatalogLoading = true;
  fields.pointsShopProduct.disabled = true;
  const keepVisibleProduct = preferredProduct
    || state.shopCatalog.find((item) => item.id === state.selectedShopProductId)
    || null;
  if (!keepVisibleProduct) fields.pointsShopProduct.innerHTML = html('<option value="">Consultando la tienda...</option>');
  try {
    const catalogUrl = `/api/shop/catalog?region=${encodeURIComponent(state.selectedShopRegion || 'ES')}`;
    const browserWaitDeadline = Date.now() + 2 * 60 * 1000;
    let result;
    while (!fields.pointsHistoryModal.hidden) {
      result = await api(catalogUrl);
      if (result.error !== 'BROWSER_BUSY') break;
      if (!keepVisibleProduct) fields.pointsShopProduct.innerHTML = html('<option value="">Esperando al navegador...</option>');
      if (Date.now() >= browserWaitDeadline) {
        renderShopGoal(state.config?.shopGoal || {});
        toast(t('El navegador sigue ocupado. Vuelve a abrir el selector cuando termine la ejecución en curso.'));
        return false;
      }
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    if (!result || (fields.pointsHistoryModal.hidden && result.error === 'BROWSER_BUSY')) return false;
    if (!result.ok) {
      renderShopGoal(state.config?.shopGoal || {});
      toast(result.message || errorMessage(result.error, result));
      return false;
    }
    const nextCatalog = Array.isArray(result.products) ? result.products : [];
    const equivalentProduct = keepVisibleProduct
      ? findEquivalentShopProduct(nextCatalog, keepVisibleProduct)
      : null;
    state.shopCatalog = nextCatalog;
    if (keepVisibleProduct) state.selectedShopProductId = equivalentProduct?.id || '';
    if (Array.isArray(result.regions) && result.regions.length) {
      state.shopRegions = result.regions;
      state.shopRegionsLoaded = true;
    }
    const storedId = state.config?.shopGoal?.productId || '';
    if (!keepVisibleProduct && !state.selectedShopProductId && storedId) state.selectedShopProductId = storedId;
    renderShopGoal(state.config?.shopGoal || {});
    toast(keepVisibleProduct && !equivalentProduct
      ? t('El objetivo seleccionado no está disponible en esta región.')
      : t`${state.shopCatalog.length} objetivos disponibles.`);
    return true;
  } catch (error) {
    renderShopGoal(state.config?.shopGoal || {});
    toast(error?.message || t('No se pudo consultar la tienda de Creality Cloud.'));
    return false;
  } finally {
    state.shopCatalogLoading = false;
    fields.pointsShopProduct.disabled = false;
  }
}

function findEquivalentShopProduct(products, target) {
  if (!target) return null;
  return products.find((product) => product.id === target.id)
    || products.find((product) => product.name.localeCompare(target.name, 'es', { sensitivity: 'base' }) === 0
      && Number(product.points) === Number(target.points))
    || products.find((product) => product.name.localeCompare(target.name, 'es', { sensitivity: 'base' }) === 0)
    || null;
}

function closePointsHistory() {
  fields.pointsHistoryModal.hidden = true;
}

async function refreshPointsHistory(showToast = false, fullHistory = false) {
  fields.pointsCounter.disabled = true;
  const result = await api('/api/points/refresh', {
    method: 'POST',
    body: fullHistory ? { fullHistory: true } : undefined
  });
  fields.pointsCounter.disabled = false;
  if (result.points) {
    state.config.points = result.points;
    renderPointsCounter(result.points);
    renderPointsHistory(result.points);
  }
  if (showToast) toast(result.ok ? t('Historial de puntos actualizado.') : t`No se pudo actualizar el historial: ${errorMessage(result.error, result)}`);
}

fields.healthSummary.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-action="resume-automations"]');
  if (!button) return;
  button.disabled = true;
  const result = await api('/api/automation/resume', { method: 'POST' });
  if (!result.ok) {
    button.disabled = false;
    toast(errorMessage(result.error, result));
    return;
  }
  toast(result.message || t('Automatizaciones reactivadas.'));
  await refresh();
});

for (const button of $$('.tab-button')) {
  button.addEventListener('click', () => showSettingsTab(button.dataset.tab));
}

$('#add-favorite-profile').addEventListener('click', addFavoriteProfile);
$('#refresh-favorite-profiles').addEventListener('click', refreshFavoriteProfiles);
fields.favoriteProfileUrl.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  addFavoriteProfile();
});
fields.favoriteProfilesList.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-remove-favorite]');
  if (!button) return;
  if (button.dataset.removeFavorite === DEFAULT_FAVORITE_USER_ID) return;
  button.disabled = true;
  const result = await api(`/api/creality/favorites/${encodeURIComponent(button.dataset.removeFavorite)}`, {
    method: 'DELETE'
  });
  if (!result.ok) {
    button.disabled = false;
    toast(errorMessage(result.error, result));
    return;
  }
  state.config.crealityFavorites = result.favorites;
  renderFavoriteProfiles(result.favorites);
  toast(t('Perfil eliminado de favoritos.'));
});

fields.crealityEnabled.addEventListener('change', async () => {
  if (await saveConfig({ includeCreality: true })) {
    toast(fields.crealityEnabled.checked ? t('Check-in diario activado.') : t('Check-in diario desactivado.'));
  }
});

fields.finishPrintEnabled.addEventListener('change', async () => {
  if (await saveConfig({ includeFinishPrint: true })) {
    toast(fields.finishPrintEnabled.checked ? t('Envío de impresiones activado.') : t('Envío de impresiones desactivado.'));
  }
});

fields.modelsEnabled.addEventListener('change', async () => {
  if (!fields.modelsEnabled.checked) {
    fields.likesEnabled.checked = false;
    fields.collectionsEnabled.checked = false;
  }
  if (await saveConfig({ includeModels: true })) {
    toast(fields.modelsEnabled.checked ? t('Descarga de diseños activada.') : t('Descarga de diseños desactivada.'));
  }
});

fields.likesEnabled.addEventListener('change', async () => {
  if (fields.likesEnabled.checked && !fields.modelsEnabled.checked) {
    fields.likesEnabled.checked = false;
    toast(t('Activa primero la descarga de diseños.'));
    return;
  }
  if (await saveConfig({ includeLikes: true })) {
    toast(fields.likesEnabled.checked ? t('Me gusta activado.') : t('Me gusta desactivado.'));
  }
});

fields.collectionsEnabled.addEventListener('change', async () => {
  if (fields.collectionsEnabled.checked && !fields.modelsEnabled.checked) {
    fields.collectionsEnabled.checked = false;
    toast(t('Activa primero la descarga de diseños.'));
    return;
  }
  if (await saveConfig({ includeCollections: true })) {
    toast(fields.collectionsEnabled.checked ? t('Colecciones activadas.') : t('Colecciones desactivadas.'));
  }
});

$('#open-collections-config').addEventListener('click', () => { fields.collectionsConfigModal.hidden = false; });
$('#close-collections-config').addEventListener('click', () => { fields.collectionsConfigModal.hidden = true; });
fields.collectionsConfigModal.addEventListener('click', (event) => {
  if (event.target === fields.collectionsConfigModal) fields.collectionsConfigModal.hidden = true;
});
$('#save-collections-config').addEventListener('click', async () => {
  if (await programTool(fields.collectionsEnabled, () => saveConfig({ includeCollections: true }))) toast(t('Colecciones programadas.'));
});
$('#run-collections-now').addEventListener('click', runCollectionsWithProgress);

$('#open-tool-config').addEventListener('click', () => {
  fields.toolConfigModal.hidden = false;
});

$('#close-tool-config').addEventListener('click', () => {
  fields.toolConfigModal.hidden = true;
});

fields.toolConfigModal.addEventListener('click', (event) => {
  if (event.target === fields.toolConfigModal) fields.toolConfigModal.hidden = true;
});

$('#open-finish-print-config').addEventListener('click', async () => {
  collapseFinishPrintSections();
  state.finishPrintLiveInventory = null;
  fields.finishPrintConfigModal.hidden = false;
  try {
    await refresh();
    state.finishPrintDraftProfiles = finishPrintProfilesFromConfig();
    renderFinishPrinterProfiles();
    loadFinishPrinterStatuses();
    const inventory = await api('/api/tasks/finish-print/discover-printers', { method: 'POST' });
    if (inventory.ok) {
      state.finishPrintLiveInventory = inventory.printers || [];
      applyPrinterInventory(inventory.printers || []);
      renderFinishPrinterProfiles();
    }
  } catch (error) {
    toast(t`No se pudo preparar la configuración: ${error.message}`);
  }
});

fields.commentsEnabled.addEventListener('change', async () => {
  if (await saveConfig({ includeComments: true })) {
    toast(fields.commentsEnabled.checked ? t('Comentarios activados.') : t('Comentarios desactivados.'));
  }
});

fields.boostsEnabled.addEventListener('change', async () => {
  if (await saveConfig({ includeModelBoosts: true })) {
    toast(fields.boostsEnabled.checked ? t('Impulsar diseños activado.') : t('Impulsar diseños desactivado.'));
  }
});

$('#close-finish-print-config').addEventListener('click', () => {
  closeFinishPrintConfig();
});

fields.finishPrintConfigModal.addEventListener('click', (event) => {
  if (event.target === fields.finishPrintConfigModal) closeFinishPrintConfig();
});

function closeFinishPrintConfig() {
  closePrinterErrorModal();
  fields.finishPrintConfigModal.hidden = true;
  collapseFinishPrintSections();
}

function collapseFinishPrintSections() {
  fields.finishPrintRequirements.hidden = true;
  fields.finishPrintSetup.hidden = true;
  $('#toggle-finish-print-requirements').setAttribute('aria-expanded', 'false');
  $('#toggle-finish-print-setup').setAttribute('aria-expanded', 'false');
}

$('#toggle-finish-print-requirements').addEventListener('click', () => {
  fields.finishPrintRequirements.hidden = !fields.finishPrintRequirements.hidden;
  $('#toggle-finish-print-requirements').setAttribute('aria-expanded', String(!fields.finishPrintRequirements.hidden));
});

$('#toggle-finish-print-setup').addEventListener('click', () => {
  fields.finishPrintSetup.hidden = !fields.finishPrintSetup.hidden;
  $('#toggle-finish-print-setup').setAttribute('aria-expanded', String(!fields.finishPrintSetup.hidden));
});

fields.finishPrintSetup.addEventListener('click', handleFinishPrintProfileAction);
fields.finishPrintSetup.addEventListener('change', handleFinishPrintProfileChange);
fields.finishPrinterStatusList.addEventListener('click', handleFinishPrinterStatusAction);
fields.finishPrinterStatusList.addEventListener('change', handleFinishPrinterStatusChange);
$('#refresh-finish-printer-status').addEventListener('click', () => loadFinishPrinterStatuses({ notify: true }));
$('#open-finish-printer-favorites').addEventListener('click', openFinishPrinterFavorites);
$('#close-printer-error').addEventListener('click', closePrinterErrorModal);
fields.printerErrorModal.addEventListener('click', (event) => {
  if (event.target === fields.printerErrorModal) closePrinterErrorModal();
});
$('#open-models-config').addEventListener('click', async () => {
  fields.modelsConfigModal.hidden = false;
  await loadModelCategories();
});

$('#close-models-config').addEventListener('click', () => {
  fields.modelsConfigModal.hidden = true;
});

for (const link of $$('.favorite-settings-link')) {
  link.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    link.closest('.modal').hidden = true;
    showView('settings');
    showSettingsTab('favorites');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
}

fields.modelsConfigModal.addEventListener('click', (event) => {
  if (event.target === fields.modelsConfigModal) fields.modelsConfigModal.hidden = true;
});

fields.modelsCategoryOptions.addEventListener('change', () => {
  state.modelCategories.selected = Array.from(
    fields.modelsCategoryOptions.querySelectorAll('input[type="checkbox"]:checked'),
    (input) => input.value
  );
  renderModelCategorySummary();
});

$('#open-likes-config').addEventListener('click', () => {
  fields.likesConfigModal.hidden = false;
});

$('#close-likes-config').addEventListener('click', () => {
  fields.likesConfigModal.hidden = true;
});

fields.likesConfigModal.addEventListener('click', (event) => {
  if (event.target === fields.likesConfigModal) fields.likesConfigModal.hidden = true;
});

$('#save-config').addEventListener('click', async () => {
  if (await programTool(fields.crealityEnabled, () => saveConfig({ includeCreality: true }))) {
    toast(t('Configuración guardada.'));
  }
});

$('#save-models-config').addEventListener('click', async () => {
  if (await programTool(fields.modelsEnabled, () => saveConfig({ includeModels: true }))) {
    toast(t('Configuración guardada.'));
  }
});

$('#save-likes-config').addEventListener('click', async () => {
  if (await programTool(fields.likesEnabled, () => saveConfig({ includeLikes: true }))) {
    toast(t('Configuración guardada.'));
  }
});

$('#save-telegram').addEventListener('click', async () => {
  if (await saveConfig({ includeTelegram: true })) toast(t('Ajustes de notificaciones guardados.'));
});

$('#test-telegram').addEventListener('click', async () => {
  const result = await api('/api/telegram/test', { method: 'POST' });
  toast(result.ok ? t('Mensaje enviado.') : result.error);
});

fields.notifyAllSuccess.addEventListener('change', () => {
  setNotificationGroup(notificationSuccessFields(), fields.notifyAllSuccess.checked);
  syncNotificationMasters();
});

fields.notifyAllError.addEventListener('change', () => {
  setNotificationGroup(notificationErrorFields(), fields.notifyAllError.checked);
  syncNotificationMasters();
});

for (const field of [...notificationSuccessFields(), ...notificationErrorFields()]) {
  field.addEventListener('change', syncNotificationMasters);
}

$('#run-now').addEventListener('click', runCheckinWithProgress);
$('#run-models-now').addEventListener('click', runModelsWithProgress);
$('#run-likes-now').addEventListener('click', runLikesWithProgress);

$('#close-run-progress').addEventListener('click', () => {
  fields.runProgressModal.hidden = true;
});

$('#close-schedule').addEventListener('click', () => {
  fields.scheduleModal.hidden = true;
});

fields.scheduleModal.addEventListener('click', (event) => {
  if (event.target === fields.scheduleModal) fields.scheduleModal.hidden = true;
});

fields.scheduleStatusFilter.addEventListener('change', () => {
  state.schedule.status = fields.scheduleStatusFilter.value;
  renderScheduleItems();
});

fields.scheduleTaskFilter.addEventListener('change', () => {
  state.schedule.taskId = fields.scheduleTaskFilter.value;
  renderScheduleItems();
});

$('#designs-prev').addEventListener('click', async () => {
  await loadDesigns(Math.max(1, state.designs.page - 1));
});

$('#designs-next').addEventListener('click', async () => {
  await loadDesigns(Math.min(state.designs.totalPages, state.designs.page + 1));
});

$('#open-comments-config').addEventListener('click', () => {
  state.commentDrafts = structuredClone(state.config.tasks.comments.comments || []);
  renderCommentDrafts();
  collapseCommentComposer();
  fields.commentsConfigModal.hidden = false;
});

$('#close-comments-config').addEventListener('click', () => {
  closeCommentsConfig();
});

fields.commentsConfigModal.addEventListener('click', (event) => {
  if (event.target === fields.commentsConfigModal) closeCommentsConfig();
});

$('#toggle-comment-composer').addEventListener('click', () => {
  if (fields.commentComposer.hidden) openCommentComposer();
  else collapseCommentComposer();
});

function closeCommentsConfig() {
  fields.commentsConfigModal.hidden = true;
  collapseCommentComposer();
}

function collapseCommentComposer() {
  fields.commentComposer.hidden = true;
  state.commentEditingId = '';
  fields.commentText.value = '';
  fields.commentImage.value = '';
  updateCommentImageName();
  $('#comment-composer-title').textContent = t('Añadir comentario');
  $('#add-comment').textContent = t('Añadir');
  $('#toggle-comment-composer').setAttribute('aria-expanded', 'false');
}

function openCommentComposer(comment = null) {
  state.commentEditingId = comment?.id || '';
  fields.commentText.value = comment?.text || '';
  fields.commentImage.value = '';
  updateCommentImageName(comment?.image?.name || '');
  $('#comment-composer-title').textContent = comment ? t('Editar comentario') : t('Añadir comentario');
  $('#add-comment').textContent = comment ? t('Guardar cambios') : t('Añadir');
  fields.commentComposer.hidden = false;
  $('#toggle-comment-composer').setAttribute('aria-expanded', 'true');
  fields.commentText.focus();
}

$('#add-comment').addEventListener('click', addCommentDraft);
fields.commentImage.addEventListener('change', () => {
  const existing = state.commentDrafts.find((comment) => comment.id === state.commentEditingId);
  updateCommentImageName(existing?.image?.name || '');
});
$('#save-comments-config').addEventListener('click', async () => {
  if (fields.commentText.value.trim() && !(await addCommentDraft())) return;
  if (await programTool(fields.commentsEnabled, () => saveConfig({ includeComments: true }))) {
    toast(t('Configuración guardada.'));
  }
});
$('#run-comments-now').addEventListener('click', runCommentsWithProgress);

$('#open-boosts-config').addEventListener('click', () => {
  fields.boostsConfigModal.hidden = false;
});

$('#close-boosts-config').addEventListener('click', () => {
  fields.boostsConfigModal.hidden = true;
});

fields.boostsConfigModal.addEventListener('click', (event) => {
  if (event.target === fields.boostsConfigModal) fields.boostsConfigModal.hidden = true;
});

$('#save-boosts-config').addEventListener('click', async () => {
  if (await programTool(fields.boostsEnabled, () => saveConfig({ includeModelBoosts: true }))) {
    toast(t('Configuración guardada.'));
  }
});

$('#run-boosts-now').addEventListener('click', runBoostsWithProgress);

fields.commentsList.addEventListener('change', (event) => {
  const toggle = event.target.closest('[data-comment-toggle]');
  if (!toggle) return;
  const entry = state.commentDrafts.find((comment) => comment.id === toggle.dataset.commentToggle);
  if (entry) entry.enabled = toggle.checked;
});

fields.commentsList.addEventListener('click', (event) => {
  const editButton = event.target.closest('[data-comment-edit]');
  if (editButton) {
    const comment = state.commentDrafts.find((entry) => entry.id === editButton.dataset.commentEdit);
    if (comment) openCommentComposer(comment);
    return;
  }

  const deleteButton = event.target.closest('[data-comment-delete]');
  if (!deleteButton) return;
  state.commentDrafts = state.commentDrafts.filter((comment) => comment.id !== deleteButton.dataset.commentDelete);
  if (state.commentEditingId === deleteButton.dataset.commentDelete) collapseCommentComposer();
  renderCommentDrafts();
});

let designsSearchTimer = null;
let designsRequestSequence = 0;
fields.designsSearch.addEventListener('input', () => {
  clearTimeout(designsSearchTimer);
  state.designs.query = fields.designsSearch.value.trim();
  designsSearchTimer = setTimeout(() => loadDesigns(1), 180);
});

$('#toggle-design-filters').addEventListener('click', () => {
  const expanded = fields.designsFilterPanel.hidden;
  fields.designsFilterPanel.hidden = !expanded;
  $('#toggle-design-filters').setAttribute('aria-expanded', String(expanded));
});

$('#apply-design-filters').addEventListener('click', async () => {
  state.designs.filters = readDesignFilters();
  updateDesignFilterButton();
  await loadDesigns(1);
});

$('#clear-design-filters').addEventListener('click', async () => {
  setDesignFilterFields(emptyDesignFilters());
  state.designs.filters = emptyDesignFilters();
  updateDesignFilterButton();
  await loadDesigns(1);
});

fields.designsTableBody.addEventListener('click', async (event) => {
  const actionButton = event.target.closest('[data-design-action]');
  if (actionButton) {
    const design = state.designs.items.find((item) => item.id === actionButton.dataset.designId);
    const action = actionButton.dataset.designAction;
    if (!design || !['like', 'collection'].includes(action)) return;

    const completedField = action === 'collection' ? 'collectionCompleted' : 'likeCompleted';
    actionButton.disabled = true;
    const result = await api(
      `/api/designs/${encodeURIComponent(design.id)}/actions/${action}`,
      { method: 'PATCH', body: { completed: !design[completedField] } }
    );
    if (!result.ok) {
      actionButton.disabled = false;
      toast(errorMessage(result.error, result));
      return;
    }

    await loadDesigns(1);
    toast(result.design[completedField] ? t('Tarea marcada como completada.') : t('Tarea marcada como pendiente.'));
  }
});

$('.designs-table thead').addEventListener('click', async (event) => {
  const button = event.target.closest('[data-design-sort]');
  if (!button) return;
  const key = button.dataset.designSort;
  state.designs.sort = state.designs.sort.key === key
    ? { key, direction: state.designs.sort.direction === 'asc' ? 'desc' : 'asc' }
    : { key, direction: 'asc' };
  await loadDesigns(1);
});

$('#wizard-open-login').addEventListener('click', async () => {
  await openCrealityViewer();
});

$('#wizard-next').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  if (button.disabled) return;
  button.disabled = true;
  try {
    await advanceWizard();
  } catch (error) {
    toast(error?.message || t('No se pudo continuar con la configuración.'));
  } finally {
    button.disabled = false;
  }
});
$('#skip-wizard').addEventListener('click', async (event) => {
  event.preventDefault();
  await completeWizard();
});

$('#wizard-test-telegram').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  const originalText = button.textContent;
  button.disabled = true;
  button.textContent = 'Enviando…';
  try {
    const saved = await saveWizardTelegram({ requireCredentials: true });
    if (!saved) return;
    const result = await api('/api/telegram/test', { method: 'POST' });
    toast(result.ok ? t('Mensaje enviado.') : (result.error || t('No se pudo enviar el mensaje de prueba.')));
  } catch (error) {
    toast(t`No se pudo enviar el mensaje de prueba: ${error?.message || String(error)}`);
  } finally {
    button.disabled = false;
    button.textContent = originalText;
  }
});

$('#open-login').addEventListener('click', async () => {
  await openCrealityViewer();
});

$('#close-login').addEventListener('click', async () => {
  const result = await api('/api/tasks/creality/login/close', { method: 'POST' });
  toast(result.ok ? result.result.message : (result.message || result.error));
  if (result.ok) {
    profileRefreshAttempted = false;
    state.config.crealityProfile = result.profile || state.config.crealityProfile || {};
    state.config.crealitySession = result.session || { authenticated: true };
    await refresh();
  }
});

$('#save-session').addEventListener('click', async () => {
  if (await saveConfig({ includeSession: true })) toast(t('Ajustes de sesión guardados.'));
});

fields.sessionLanguage.addEventListener('change', async () => {
  const previous = state.config.interface?.language || 'auto';
  const selection = fields.sessionLanguage.value;
  fields.sessionLanguage.disabled = true;
  try {
    const result = await api('/api/settings/language', { method: 'POST', body: { language: selection, detectedLanguage: detectLanguage() } });
    if (!result.ok) throw new Error(t('No se pudo guardar el idioma.'));
    state.config.interface = result.interface;
    configureLanguage(selection);
    render();
    if (state.activeView === 'designs') await loadDesigns(state.designs.page);
    if (state.activeView === 'logs') await loadLogs(state.logs.page);
    toast(t('Idioma guardado.'));
  } catch (error) {
    fields.sessionLanguage.value = previous;
    toast(t(error.message || t('No se pudo guardar el idioma.')));
  } finally { fields.sessionLanguage.disabled = false; }
});

async function programTool(toggle, save) {
  const previous = toggle.checked;
  toggle.checked = true;
  let saved = false;
  try {
    saved = await save();
    return saved;
  } finally {
    if (!saved) toggle.checked = previous;
  }
}

async function saveConfig(options = {}) {
  const body = {};

  if (options.includeSession) {
    body.session = {
      timezone: fields.sessionTimezone.value,
      autoLoginEnabled: fields.sessionAutoLogin.checked
    };
  }

  if (options.includeCreality) {
    if (fields.crealityEnabled.checked && fields.windowStart.value === fields.windowEnd.value) {
      toast(errorMessage('WINDOW_START_EQUALS_END'));
      return false;
    }
    body.creality = {
      enabled: fields.crealityEnabled.checked,
      windowStart: fields.windowStart.value,
      windowEnd: fields.windowEnd.value
    };
  }

  if (options.includeFinishPrint) {
    body.finishPrint = {
      enabled: fields.finishPrintEnabled.checked,
      printerProfiles: finishPrintProfilesFromConfig()
    };
  }

  if (options.includeModels) {
    const requiredMinutes = requiredModelWindowMinutes();
    if (modelWindowDurationMinutes() < requiredMinutes) {
      fields.modelsWindowEnd.value = addMinutesToClock(fields.modelsWindowStart.value, requiredMinutes);
      toast(t`Necesitas al menos ${requiredMinutes} minutos de ventana. He ajustado la hora de fin.`);
    }

    body.modelDownloads = {
      enabled: fields.modelsEnabled.checked,
      windowStart: fields.modelsWindowStart.value,
      windowEnd: fields.modelsWindowEnd.value,
      dailyLimit: Number(fields.modelsDailyLimit.value),
      minIntervalMinutes: Number(fields.modelsMinInterval.value),
      cleanupAfterHours: Number(fields.modelsCleanupHours.value),
      prioritizeFavorites: fields.modelsPrioritizeFavorites.checked,
      catalogCategories: state.modelCategories.selected
    };
  }

  if (options.includeComments) {
    const imageDailyLimit = Math.min(5, Math.max(0, Number(fields.commentsImageLimit.value) || 0));
    const textDailyLimit = Math.min(1, Math.max(0, Number(fields.commentsTextLimit.value) || 0));
    const minIntervalMinutes = Math.max(10, Number(fields.commentsMinInterval.value) || 10);
    const requiredMinutes = (imageDailyLimit + textDailyLimit) * (minIntervalMinutes + 2);
    if (windowDurationMinutes(fields.commentsWindowStart.value, fields.commentsWindowEnd.value) < requiredMinutes) {
      fields.commentsWindowEnd.value = addMinutesToClock(fields.commentsWindowStart.value, requiredMinutes);
      toast(t`Necesitas al menos ${requiredMinutes} minutos de ventana. He ajustado la hora de fin.`);
    }
    body.comments = {
      enabled: fields.commentsEnabled.checked,
      windowStart: fields.commentsWindowStart.value,
      windowEnd: fields.commentsWindowEnd.value,
      prioritizeFavorites: fields.commentsPrioritizeFavorites.checked,
      imageDailyLimit,
      textDailyLimit,
      minIntervalMinutes,
      comments: state.commentDrafts
    };
  }

  if (options.includeModelBoosts) {
    body.modelBoosts = {
      enabled: fields.boostsEnabled.checked,
      windowStart: fields.boostsWindowStart.value,
      windowEnd: fields.boostsWindowEnd.value,
      favoriteOnly: true
    };
  }

  if (options.includeLikes) {
    if (fields.likesEnabled.checked && !fields.modelsEnabled.checked) {
      fields.likesEnabled.checked = false;
      toast(t('Activa primero la descarga de diseños.'));
      render();
      return false;
    }
    body.modelLikes = {
      enabled: fields.likesEnabled.checked,
      windowStart: fields.likesWindowStart.value,
      windowEnd: fields.likesWindowEnd.value,
      prioritizeFavorites: fields.likesPrioritizeFavorites.checked
    };
  }

  if (options.includeCollections) {
    if (fields.collectionsEnabled.checked && !fields.modelsEnabled.checked) {
      fields.collectionsEnabled.checked = false;
      toast(t('Activa primero la descarga de diseños.'));
      render();
      return false;
    }
    body.modelCollections = {
      enabled: fields.collectionsEnabled.checked,
      windowStart: fields.collectionsWindowStart.value,
      windowEnd: fields.collectionsWindowEnd.value,
      prioritizeFavorites: fields.collectionsPrioritizeFavorites.checked
    };
  }

  if (options.includeTelegram) {
    body.telegram = {
      enabled: fields.telegramEnabled.checked,
      botToken: fields.telegramToken.value,
      chatId: fields.telegramChat.value,
      notifyOnSuccess: fields.notifySuccess.checked,
      notifyOnError: fields.notifyError.checked,
      notifyOnDesignDownload: fields.notifyDesignDownload.checked,
      notifyOnDesignError: fields.notifyDesignError.checked,
      notifyOnModelLike: fields.notifyModelLike.checked,
      notifyOnModelLikeError: fields.notifyModelLikeError.checked,
      notifyOnMadeToShine: fields.notifyMadeToShine.checked,
      notifyOnMadeToShineError: fields.notifyMadeToShineError.checked,
      notifyOnModelCollection: fields.notifyModelCollection.checked,
      notifyOnModelCollectionError: fields.notifyModelCollectionError.checked,
      notifyOnFinishPrint: fields.notifyFinishPrint.checked,
      notifyOnFinishPrintError: fields.notifyFinishPrintError.checked,
      notifyOnComment: fields.notifyComment.checked,
      notifyOnCommentError: fields.notifyCommentError.checked,
      notifyOnModelBoost: fields.notifyModelBoost.checked,
      notifyOnModelBoostError: fields.notifyModelBoostError.checked,
      notifyOnShopRedemption: fields.notifyShopRedemption.checked,
      notifyOnShopRedemptionError: fields.notifyShopRedemptionError.checked,
      notifyOnShopOrderShipped: fields.notifyShopOrderShipped.checked
    };
  }

  if (state.config?.community?.enabled) {
    const changed = Object.entries(communityPriorityFields).filter(([key]) =>
      body[key]?.prioritizeFavorites === false || body[key]?.favoriteOnly === false);
    if (changed.length) {
      if (!confirmCommunityLeave()) {
        for (const [, input] of changed) input.checked = true;
        return false;
      }
      body.confirmCommunityLeave = true;
    }
  }
  const result = await api('/api/config', { method: 'PATCH', body });
  if (!result.ok) {
    toast(result.message || errorMessage(result.error, result));
    render();
    return false;
  }
  state.config = result.config;
  state.nextExecutions = result.nextExecutions || {};
  render();
  maybeShowWizard();
  return true;
}

function confirmCommunityLeave() {
  return window.confirm(t('Al desmarcar la prioridad de favoritos se desactivará la comunidad y tu perfil dejará de compartirse. Las demás casillas se mantendrán como están. ¿Quieres continuar?'));
}

async function refresh() {
  const result = await api('/api/status');
  if (!result.ok) throw new Error(errorMessage(result.error, result));
  state.config = result.config;
  if (result.printerInventory?.length) applyPrinterInventory(result.printerInventory);
  state.scheduler = result.scheduler || { running: false, runningTask: '' };
  configureLanguage(state.config.interface?.language || 'auto');
  if ((!state.config.interface || state.config.interface.language === 'auto') && state.config.interface?.detectedLanguage !== detectLanguage()) {
    try {
      const languageResult = await api('/api/settings/language', { method: 'POST', body: { language: 'auto', detectedLanguage: detectLanguage() } });
      if (languageResult.ok) state.config.interface = languageResult.interface;
    } catch { /* Local UI detection still works if persisting the notification language is temporarily unavailable. */ }
  }
  state.nextExecutions = result.nextExecutions || {};
  state.runtimePaths = result.runtimePaths || {};
  state.favoriteProfilesRefreshRunning = result.favoriteProfilesRefreshRunning === true;
  state.commentDrafts = structuredClone(result.config.tasks.comments?.comments || []);
  state.dailyCounters = result.dailyCounters || {};
  state.healthMetrics = result.healthMetrics || {};
  state.latestRuns = result.latestRuns || [];
  state.madeToShine = result.madeToShine || {};
  if (state.logs.page === 1) state.logs.items = state.latestRuns;
  render();
  profileFollowingUi.render();
  setFavoriteRefreshButtonLoading(state.favoriteProfilesRefreshRunning);
  if (state.favoriteProfilesRefreshRunning && !favoriteRefreshPollTimer) startFavoriteRefreshPolling();
  maybeShowWizard();
  refreshCrealityProfile(result.browser).catch(() => {});
}

async function refreshCrealityProfile(browser = { mode: 'idle' }, { force = false } = {}) {
  if (!force && !state.config?.setup?.assistantCompleted) return;

  const profile = state.config?.crealityProfile || {};
  const updatedAt = Date.parse(profile.updatedAt || '');
  const stale = !Number.isFinite(updatedAt) || Date.now() - updatedAt >= 24 * 60 * 60 * 1000;
  if (profileRefreshAttempted || (!force && !stale) || browser?.mode !== 'idle') return;

  profileRefreshAttempted = true;
  const result = await api('/api/creality/profile/refresh', { method: 'POST' });
  if (!result.ok || !result.profile) {
    profileRefreshAttempted = false;
    return;
  }
  state.config.crealityProfile = result.profile;
  state.config.crealitySession = result.session || state.config.crealitySession || {};
  renderCrealityProfile(result.profile);
}

function refreshSetupAccountData() {
  if (setupAccountRefreshPromise) return setupAccountRefreshPromise;

  setupAccountRefreshPromise = (async () => {
    await refreshCrealityProfile({ mode: 'idle' }, { force: true });
    await refreshPointsHistory(false, true);
    await refreshShopOrders();
  })().catch(() => {
    profileRefreshAttempted = false;
  }).finally(() => {
    setupAccountRefreshPromise = null;
  });

  return setupAccountRefreshPromise;
}

async function refreshLiveCounters() {
  const result = await api('/api/status');
  if (!result.ok) return;

  state.dailyCounters = result.dailyCounters || {};
  state.scheduler = result.scheduler || { running: false, runningTask: '' };
  state.nextExecutions = result.nextExecutions || {};
  state.healthMetrics = result.healthMetrics || {};
  state.latestRuns = result.latestRuns || [];
  if (state.logs.page === 1) state.logs.items = state.latestRuns;
  state.config.crealityFavorites = result.config?.crealityFavorites || state.config.crealityFavorites || [];
  state.config.crealitySession = result.config?.crealitySession || state.config.crealitySession || {};
  if (result.config?.community) state.config.community = result.config.community;
  renderNextExecutions();
  renderDailyCounters();
  renderFavoriteProfiles(state.config.crealityFavorites);
  renderCrealityProfile(state.config.crealityProfile || {});
  renderRuns();
  renderHealthSummary();
  if (state.activeView === 'logs') await loadLogs(state.logs.page);
}

async function loadLogs(page = 1) {
  const requestedPage = Math.max(1, Number(page) || 1);
  const result = await api(`/api/runs?page=${requestedPage}&pageSize=${state.logs.pageSize}`);
  if (!result.ok) {
    toast(errorMessage(result.error, result));
    return;
  }
  state.logs = {
    ...state.logs,
    page: result.page || 1,
    pageSize: result.pageSize || state.logs.pageSize,
    total: result.total || 0,
    totalPages: result.totalPages || 1,
    items: result.items || []
  };
  renderRuns();
}

async function addCommentDraft() {
  const text = fields.commentText.value.trim();
  if (!text) {
    toast(t('Escribe el texto del comentario.'));
    return false;
  }

  const button = $('#add-comment');
  button.disabled = true;
  try {
    const file = fields.commentImage.files?.[0];
    const existingIndex = state.commentDrafts.findIndex((comment) => comment.id === state.commentEditingId);
    const existing = existingIndex >= 0 ? state.commentDrafts[existingIndex] : null;
    let image = existing?.image || null;
    if (file) {
      const allowed = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
      if (!allowed.includes(file.type)) throw new Error(t('Solo se admiten imágenes JPG, PNG, GIF o WebP.'));
      const response = await fetch(appUrl('/api/tasks/comments/images'), {
        method: 'POST',
        headers: { 'Content-Type': file.type, 'X-File-Name': encodeURIComponent(file.name) },
        body: file
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error(errorMessage(payload.error, payload));
      image = payload.image;
    }
    if (existing) {
      state.commentDrafts[existingIndex] = { ...existing, text, image };
    } else {
      state.commentDrafts.push({
        id: createClientId('comment'),
        text,
        enabled: true,
        usageCount: 0,
        image
      });
    }
    fields.commentText.value = '';
    fields.commentImage.value = '';
    updateCommentImageName();
    renderCommentDrafts();
    if (existing) collapseCommentComposer();
    return true;
  } catch (error) {
    toast(error.message || t('No se pudo añadir el comentario.'));
    return false;
  } finally {
    button.disabled = false;
  }
}

function updateCommentImageName(existingName = '') {
  const name = fields.commentImage.files?.[0]?.name || existingName || t('Sin archivo seleccionado');
  fields.commentImageName.textContent = name;
  fields.commentImageName.title = name;
}

function createClientId(prefix = 'item') {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  if (globalThis.crypto?.getRandomValues) {
    const bytes = new Uint8Array(12);
    globalThis.crypto.getRandomValues(bytes);
    return `${prefix}-${[...bytes].map((value) => value.toString(16).padStart(2, '0')).join('')}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function renderCommentDrafts() {
  fields.commentsList.innerHTML = '';
  if (!state.commentDrafts.length) {
    fields.commentsList.innerHTML = html('<p class="muted">Añade al menos un comentario.</p>');
    return;
  }
  for (const comment of state.commentDrafts) {
    const row = document.createElement('div');
    row.className = 'comment-library-item';
    row.innerHTML = html`
      <label class="comment-library-toggle" title="Activar o desactivar comentario">
        <input type="checkbox" data-comment-toggle="${escapeHtml(comment.id)}" aria-label="Activar o desactivar comentario" ${comment.enabled !== false ? 'checked' : ''}>
      </label>
      <div class="comment-library-copy">
        <strong title="${escapeHtml(comment.text)}">${escapeHtml(comment.text)}</strong>
        ${comment.image ? html`<small title="${escapeHtml(comment.image.name || t('Imagen'))}">Imagen: ${escapeHtml(comment.image.name || 'adjunta')}</small>` : html('<small>Sin imagen asociada</small>')}
      </div>
      <span class="comment-usage-badge">x${Math.max(0, Number(comment.usageCount) || 0)}</span>
      <button class="comment-edit-button" type="button" data-comment-edit="${escapeHtml(comment.id)}" title="Editar comentario" aria-label="Editar comentario"><svg viewBox="0 0 512 512" aria-hidden="true"><path d="M410.3 231l11.3-11.3-33.9-33.9-62.1-62.1-33.9-33.9-11.3 11.3-22.6 22.6L58.6 322.9c-10.4 10.4-18 23.3-22.2 37.4L1 480.7c-2.5 8.4-.2 17.5 6.1 23.7s15.3 8.5 23.7 6.1l120.3-35.4c14.1-4.2 27-11.8 37.4-22.2L387.7 253.7 410.3 231zM160 399.4l-9.1 22.7c-4 3.1-8.5 5.4-13.3 6.9L59.4 452l23-78.1c1.4-4.9 3.8-9.4 6.9-13.3l22.7-9.1V384c0 8.8 7.2 16 16 16h32zM485.4 46.1L465.9 26.6C430.5-8.8 373.2-8.8 337.8 26.6l-9.7 9.7-11.3 11.3 33.9 33.9 62.1 62.1 33.9 33.9 11.3-11.3 9.7-9.7c35.4-35.4 35.4-92.7 0-128.1z"></path></svg></button>
      <button class="comment-delete-button" type="button" data-comment-delete="${escapeHtml(comment.id)}" title="Eliminar comentario" aria-label="Eliminar comentario">×</button>
    `;
    fields.commentsList.append(row);
  }
}

function finishPrintProfilesFromConfig() {
  const task = state.config.tasks.finishPrint;
  if (Array.isArray(task.printerProfiles) && task.printerProfiles.length) {
    return structuredClone(task.printerProfiles).filter((profile) => profile.printerName);
  }
  const legacyProfile = {
    id: 'printer-1',
    windowStart: task.windowStart || '08:00',
    windowEnd: task.windowEnd || '20:00',
    dailyLimit: Math.min(10, Math.max(0, Number(task.dailyLimit) || 0)),
    minIntervalMinutes: Math.max(10, Number(task.minIntervalMinutes) || 10),
    printMode: task.printMode || 'random',
    printerName: task.printerName || '',
    printerDeviceId: task.printerDeviceId || '',
    printerDeviceName: task.printerDeviceName || '',
    printerTelemetryId: task.printerTelemetryId || '',
    printerInterName: task.printerInterName || '',
    printerDeviceType: task.printerDeviceType,
    printerImageUrl: task.printerImageUrl || '',
    cloudFiles: task.cloudFiles || [],
    cloudFileRecords: task.cloudFileRecords || [],
    fileUsageCounts: task.fileUsageCounts || {}
  };
  return legacyProfile.printerName ? [legacyProfile] : [];
}

function knownFinishPrinters() {
  const printers = finishPrintProfilesFromConfig().map((profile) => ({
    name: profile.printerName,
    deviceId: profile.printerDeviceId || '',
    deviceName: profile.printerDeviceName || '',
    telemetryId: profile.printerTelemetryId || '',
    printerInterName: profile.printerInterName || '',
    deviceType: profile.printerDeviceType ?? null,
    imageUrl: profile.printerImageUrl || ''
  }));
  return mergePrinterInventory([...printers, ...state.finishPrintDiscovery.printers]);
}

function applyPrinterInventory(printers) {
  const selected = knownFinishPrinters().find(p => printerKey(p) === state.finishPrintPrinterPicker || p.name === state.finishPrintPrinterPicker);
  if ($$('.finish-printer-profile').length) state.finishPrintDraftProfiles = collectFinishPrinterProfiles();
  const before = JSON.stringify(state.finishPrintDraftProfiles);
  state.finishPrintDiscovery.printers = mergePrinterInventory([...state.finishPrintDiscovery.printers, ...printers]);
  const inventory = state.finishPrintDiscovery.printers;
  state.finishPrintDraftProfiles = state.finishPrintDraftProfiles.map(profile => syncPrinterProfile(profile, inventory));
  const task = state.config?.tasks?.finishPrint;
  if (task?.printerProfiles) task.printerProfiles = task.printerProfiles.map(profile => syncPrinterProfile(profile, inventory));
  state.finishPrintStatuses = state.finishPrintStatuses.map(status => {
    const p = resolvePrinter(status, inventory);
    return p ? { ...status, printerName: p.name, deviceName: p.deviceName, deviceId: p.deviceId,
      telemetryId: p.telemetryId || status.telemetryId, imageUrl: p.imageUrl || status.imageUrl } : status;
  });
  if (selected) { const updated = resolvePrinter(selected, inventory); if (updated) state.finishPrintPrinterPicker = printerKey(updated); }
  if (JSON.stringify(state.finishPrintDraftProfiles) !== before) renderFinishPrinterProfiles();
  if (state.finishPrintStatuses.length) renderFinishPrinterStatuses();
}

async function loadFinishPrinterStatuses({ notify = false } = {}) {
  const button = $('#refresh-finish-printer-status');
  const section = $('#finish-printer-status-section');
  if (!fields.finishPrinterStatusList || section?.hidden || button?.disabled) return;
  if (button) button.disabled = true;
  fields.finishPrinterStatusList.innerHTML = html('<p class="muted finish-printer-empty">Consultando el estado de las impresoras...</p>');
  try {
    const result = await apiWhenBrowserAvailable('/api/tasks/finish-print/status', { method: 'POST' }, button);
    if (result.cancelled) return;
    if (!result.ok) {
      fields.finishPrinterStatusList.innerHTML = finishPrinterStatusErrorMarkup(result);
      if (notify) toast(result.message || errorMessage(result.error, result));
      return;
    }
    state.finishPrintStatuses = result.printers || [];
    for (const printer of state.finishPrintStatuses) {
      state.finishPrintFavorites[printer.deviceName] = printer.favoritePrintSelections || [];
    }
    applyPrinterInventory(state.finishPrintStatuses);
    renderFinishPrinterStatuses();
    await loadFinishPrinterStatusFiles({ force: notify, button });
    if (notify) toast(t('Estado de impresoras actualizado.'));
  } finally {
    if (button) button.disabled = false;
  }
}

async function loadFinishPrinterStatusFiles({ force = false, button } = {}) {
  const hasInactivePrinter = (state.finishPrintStatuses || []).some((printer) =>
    printer.connected !== false
    && Number(printer.state) === 0
    && !printer.pending
  );
  if (!hasInactivePrinter) return;
  const cached = state.finishPrintStatusFiles;
  if (!force && cached.files.length && !cached.error) return;
  state.finishPrintStatusFiles = { files: cached.files || [], loading: true, error: '' };
  renderFinishPrinterStatuses();
  const result = await apiWhenBrowserAvailable('/api/tasks/finish-print/discover-library', { method: 'POST' }, button);
  if (result.cancelled) return;
  state.finishPrintStatusFiles = result.ok
    ? { files: result.files || [], loading: false, error: '' }
    : result.error === 'FINISH_PRINT_GCODES_NOT_FOUND'
      ? { files: [], loading: false, error: '' }
      : { files: [], loading: false, error: result.error || 'FINISH_PRINT_GCODE_DISCOVERY_FAILED' };
  renderFinishPrinterStatuses();
}

function finishPrinterStatusErrorMarkup(result) {
  const message = result.message || errorMessage(result.error, result);
  const diagnostics = result.diagnostics;
  if (!diagnostics || typeof diagnostics !== 'object') {
    return html`<p class="muted finish-printer-empty">${escapeHtml(message)}</p>`;
  }
  const requests = Array.isArray(diagnostics.observedRequests) ? diagnostics.observedRequests : [];
  const lines = [
    t`Código: ${result.error || 'FINISH_PRINT_STATUS_ERROR'}`,
    t`Página final: ${diagnostics.pageUrl || 'desconocida'}`,
    t`Peticiones API observadas: ${Number(diagnostics.apiRequestCount) || 0}`,
    t`Sesión autenticada detectada: ${diagnostics.authenticatedRequestObserved ? t('sí') : 'no'}`,
    t`Impresoras guardadas disponibles: ${Number(diagnostics.knownPrinterCount) || 0}`
  ];
  if (requests.length) {
    lines.push('', t('Endpoints observados:'));
    for (const request of requests) {
      const methods = Array.isArray(request.methods) && request.methods.length ? request.methods.join(',') : '-';
      const statuses = Array.isArray(request.statuses) && request.statuses.length ? request.statuses.join(',') : '-';
      lines.push(t`${methods} ${request.path || '/'} · HTTP ${statuses} · token ${request.hasToken ? t('sí') : 'no'} · usuario ${request.hasUid ? t('sí') : 'no'}`);
    }
  }
  return html`<div class="finish-printer-status-diagnostic">
    <p class="muted finish-printer-empty">${escapeHtml(message)}</p>
    <details><summary>Ver datos de diagnóstico</summary><pre>${escapeHtml(lines.join('\n'))}</pre></details>
  </div>`;
}

function renderFinishPrinterStatuses() {
  const printers = state.finishPrintStatuses || [];
  if (!printers.length) {
    fields.finishPrinterStatusList.innerHTML = html('<p class="muted finish-printer-empty">No se encontraron impresoras vinculadas.</p>');
    return;
  }
  fields.finishPrinterStatusList.innerHTML = printers.map((printer) => {
    const progress = Math.min(100, Math.max(0, Number(printer.progress) || 0));
    const idle = printer.state !== null && printer.state !== undefined && Number(printer.state) === 0;
    const hasError = printer.state === 3 || Number(printer.printError) > 0 || Boolean(printer.error);
    const successfullyFinished = Number(printer.state) === 2 && !hasError;
    const uncertainSubmission = Boolean(printer.submissionIntent?.uncertain);
    const canKill = Boolean(printer.pending) || uncertainSubmission;
    const killLabel = uncertainSubmission ? t('Resolver envío pendiente') : t('Eliminar proceso bloqueado');
    const disconnected = printer.connected === false;
    const canSelectGcode = !printer.pending && !uncertainSubmission && !disconnected && idle;
    const stateClass = disconnected
      ? 'is-offline'
      : printer.stateUncertain ? 'is-uncertain'
      : hasError
      ? 'is-error'
      : printer.active ? 'is-printing' : successfullyFinished ? 'is-success' : 'is-idle';
    const showProgress = printer.active || successfullyFinished;
    const progressKnown = printer.progress !== null && printer.progress !== undefined && Number.isFinite(Number(printer.progress));
    const remainingKnown = printer.remainingSeconds !== null && printer.remainingSeconds !== undefined;
    const reportDiscrepancy = printer.diagnostics?.printStatus?.code && printer.diagnostics.printStatus.reportDiscrepancy !== false;
    const warning = reportDiscrepancy
      ? printer.awaitingDeviceConfirmation
        ? html('<span class="finish-printer-warning-badge" title="El envío está aceptado, pero la telemetría aún no confirma el inicio. Consulta Estado de impresoras en los logs.">Confirmación pendiente</span>')
        : html('<span class="finish-printer-warning-badge" title="El registro de impresión y los datos del dispositivo requieren contraste. Consulta Estado de impresoras en los logs.">Datos discrepantes</span>') : '';
    const progressMarkup = showProgress
      ? html`<span style="width:${progressKnown ? progress : 0}%"></span><strong><small>${printer.active ? remainingKnown ? `Restante: ${escapeHtml(formatDuration(printer.remainingSeconds))}` : t('Tiempo por confirmar') : t('Finalizada')}</small><b>${progressKnown ? `${Math.round(progress)}%` : '—'}</b></strong>`
      : html`<em>${escapeHtml(printer.statusMessage || (printer.stateUncertain ? t('Estado sin confirmar') : t('Sin impresión en curso')))}</em>`;
    const pauseLabel = printer.paused ? t('Reanudar impresión') : t('Pausar impresión');
    const pauseIcon = printer.paused
      ? html('<svg viewBox="0 0 448 512" aria-hidden="true"><path d="M424.4 214.7 72.4 6.6C43.8-10.3 0 6.1 0 47.9V464c0 37.5 40.7 60.6 72.4 41.3l352-208c31.4-18.5 31.5-64.1 0-82.6z"/></svg>')
      : html('<svg viewBox="0 0 320 512" aria-hidden="true"><path d="M48 64C21.5 64 0 85.5 0 112V400c0 26.5 21.5 48 48 48H96c26.5 0 48-21.5 48-48V112c0-26.5-21.5-48-48-48H48zm176 0c-26.5 0-48 21.5-48 48V400c0 26.5 21.5 48 48 48h48c26.5 0 48-21.5 48-48V112c0-26.5-21.5-48-48-48H224z"/></svg>');
    const imageUrl = safePrinterImageUrl(printer.imageUrl);
    const image = imageUrl
      ? html`<img src="${escapeHtml(imageUrl)}" alt="${escapeHtml(printer.printerName)}">`
      : html('<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v8H6z"/></svg>');
    const fileState = state.finishPrintStatusFiles;
    const identity = printerKey(printer);
    const favoriteSource = state.finishPrintSources[identity] === 'favorites';
    const files = favoriteSource ? favoritePrintFilesForPrinter(printer) : finishStatusFilesForPrinter(printer.printerName);
    const selectedFileId = files.some((file) => file.id === state.finishPrintStatusSelections[identity])
      ? state.finishPrintStatusSelections[identity]
      : '';
    const lockedGcodeLabel = uncertainSubmission ? printer.submissionIntent.accepted
      ? t`Envío aceptado; confirmación pendiente: ${printer.submissionIntent.fileName}`
      : t`Envío sin confirmar: ${printer.submissionIntent.fileName}` : printer.gcodeName
      || (disconnected ? t('Impresora desconectada') : successfullyFinished ? t('Impresión finalizada') : t('Selector no disponible'));
    const selectorEmptyLabel = favoriteSource ? t('Selecciona diseños con el corazón') : fileState.loading
      ? t('Buscando G-code compatibles...')
      : fileState.error
        ? t('No se pudieron cargar los G-code')
        : t('No hay G-code compatibles');
    const selectorOptions = canSelectGcode
      ? html`<option value="">${files.length ? favoriteSource ? t('Selecciona un diseño favorito') : t('Selecciona un G-code') : selectorEmptyLabel}</option>
        ${files.map((file) => html`<option value="${escapeHtml(file.id)}" ${file.id === selectedFileId ? 'selected' : ''}>${escapeHtml(file.name)}</option>`).join('')}`
      : html`<option value="">${escapeHtml(lockedGcodeLabel)}</option>`;
    const jobMarkup = html`<div class="finish-printer-idle-job">
      <select data-printer-source aria-label="Origen de la impresión" ${canSelectGcode ? '' : 'disabled'}><option value="library" ${!favoriteSource ? 'selected' : ''}>Biblioteca</option><option value="favorites" ${favoriteSource ? 'selected' : ''}>Favoritos</option></select>
      <select data-printer-gcode aria-label="Selecciona el archivo o diseño para ${escapeHtml(printer.printerName)}" ${canSelectGcode && files.length && (favoriteSource || !fileState.loading) ? '' : 'disabled'}>
        ${selectorOptions}
      </select>
    </div>`;
    const canPrint = canSelectGcode && Boolean(selectedFileId);
    return html`<article class="finish-printer-status-card ${stateClass}" data-printer-key="${escapeHtml(identity)}" data-printer-name="${escapeHtml(printer.printerName)}" data-device-name="${escapeHtml(printer.deviceName || '')}" data-intent-revision="${escapeHtml(printer.submissionIntent?.revision || '')}">
      <div class="finish-printer-image">${image}</div>
      <div class="finish-printer-status-content">
        <div class="finish-printer-status-heading">
          <div class="finish-printer-status-title"><h4>${escapeHtml(printer.printerName)}</h4><span class="finish-printer-state">${escapeHtml(`${printer.stateLabel || t('No disponible')}${uncertainSubmission ? t(' · envío sin confirmar') : printer.pending && !printer.active && !printer.awaitingDeviceConfirmation ? t(' · verificación pendiente') : ''}`)}</span>${hasError ? html('<button class="finish-printer-error-badge" type="button" data-printer-error title="Ver detalle del error">Error</button>') : ''}${warning}</div>
          <div class="finish-printer-progress ${showProgress ? '' : 'is-empty'}" ${showProgress ? `role="progressbar" aria-valuemin="0" aria-valuemax="100" ${progressKnown ? `aria-valuenow="${progress}"` : 'aria-valuetext="Progreso sin confirmar"'}` : 'role="status"'}>${progressMarkup}</div>
        </div>
        <div class="finish-printer-operation-row">
          ${jobMarkup}
          <div class="finish-printer-status-actions">
            <button class="icon-action-button finish-printer-print" type="button" data-printer-print title="Imprimir ahora" aria-label="Imprimir ahora" ${canPrint ? '' : 'disabled'}><svg viewBox="0 0 448 512" aria-hidden="true"><path d="M424 215 72 7C40-12 0 12 0 48v416c0 36 40 60 72 41l352-208c32-19 32-63 0-82Z"/></svg></button>
            <button class="secondary icon-action-button finish-printer-pause" type="button" data-printer-control="${printer.paused ? 'resume' : 'pause'}" title="${pauseLabel}" aria-label="${pauseLabel}" ${printer.canPause ? '' : 'disabled'}>${pauseIcon}</button>
            <button class="icon-action-button finish-printer-stop" type="button" data-printer-control="stop" title="Detener impresión" aria-label="Detener impresión" ${printer.canStop ? '' : 'disabled'}><svg viewBox="0 0 448 512" aria-hidden="true"><path d="M0 96C0 43 43 0 96 0H352c53 0 96 43 96 96V416c0 53-43 96-96 96H96c-53 0-96-43-96-96V96z"/></svg></button>
            <button class="icon-action-button finish-printer-kill" type="button" data-printer-control="${uncertainSubmission ? 'resolve' : 'kill'}" title="${killLabel}" aria-label="${killLabel}" ${canKill ? '' : 'disabled'}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a9 9 0 0 0-9 9c0 3.2 1.7 6.1 4.5 7.7V22h3v-2h3v2h3v-3.3A8.9 8.9 0 0 0 21 11a9 9 0 0 0-9-9Zm-3 12a2 2 0 1 1 0-4 2 2 0 0 1 0 4Zm6 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4Zm-4.5 3 1.5-2 1.5 2h-3Z"/></svg></button>
          </div>
        </div>
      </div>
    </article>`;
  }).join('');
}

function availablePersonalFavoritePrints(rows) {
  const ownId = String(state.config?.crealityProfile?.userId || '');
  if (!/^\d+$/.test(ownId)) return [];
  const authors = new Set(effectiveFavoriteAuthors(state.config || {}).map(p => String(p.userId)).filter(id => id !== ownId));
  return (rows || []).filter(row => authors.has(String(row.authorUserId)));
}

function favoritePrintFilesForPrinter(reference) {
  const printer = resolvePrinter(typeof reference === 'string' ? { name: reference } : reference, knownFinishPrinters());
  const rows = state.finishPrintFavorites[printer?.deviceName] || [];
  return availablePersonalFavoritePrints(rows).map(row => ({ ...row, id: `${row.profileId}:${row.plateIndex}`, favoriteKey: `${row.profileId}:${row.plateIndex}`, name: String(row.title || t('Diseño favorito')) }));
}

function finishStatusFilesForPrinter(printerName) {
  const sources = state.finishPrintStatusFiles.files || [];
  const files = new Map();
  for (const source of sources) {
    if (!source || typeof source !== 'object') continue;
    const id = String(source.id || source.gcodeId || '').trim();
    const name = String(source.name || source.fileName || '').trim();
    if (id && name && !files.has(id)) files.set(id, { ...source, id, name });
  }
  return [...files.values()];
}

function safePrinterImageUrl(value) {
  try {
    const url = new URL(String(value || ''));
    return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}

function openFinishPrinterFavorites() {
  const printers = knownFinishPrinters().filter(p => p.deviceName);
  if (!printers.length) return toast(t('Actualiza las impresoras.'));
  chooseFavoriteDesigns({ api, printer: printers[0], printers, onSaved: async (selected, printer) => {
    state.finishPrintFavorites[printer.deviceName] = selected;
    state.finishPrintSources[printerKey(printer)] = 'favorites';
    state.finishPrintStatusSelections[printerKey(printer)] = '';
    renderFinishPrinterStatuses();
    toast(t('Selección de diseños favoritos guardada.'));
  }});
}

async function handleFinishPrinterStatusAction(event) {
  const errorBadge = event.target.closest('[data-printer-error]');
  if (errorBadge) {
    const card = errorBadge.closest('[data-printer-name]');
    const printer = state.finishPrintStatuses.find((item) => printerKey(item) === card?.dataset.printerKey);
    if (printer) openPrinterErrorModal(printer);
    return;
  }
  const printButton = event.target.closest('[data-printer-print]');
  if (printButton) {
    const card = printButton.closest('[data-printer-name]');
    const printerName = card?.dataset.printerName || '';
    const fileId = card?.querySelector('[data-printer-gcode]')?.value || '';
    const printer = knownFinishPrinters().find((item) => printerKey(item) === card?.dataset.printerKey);
    const favoriteSource = state.finishPrintSources[card?.dataset.printerKey] === 'favorites';
    const file = (favoriteSource ? favoritePrintFilesForPrinter(printer) : finishStatusFilesForPrinter(printerName)).find((item) => item.id === fileId);
    if (!printer || !file) return toast(t('Selecciona un archivo o diseño favorito.'));
    if (!confirm(t`¿Imprimir ${file.name} en ${printer.name}?`)) return;
    await sendSelectedFinishPrint(printer, file, printButton, { refreshStatus: true });
    return;
  }
  const button = event.target.closest('[data-printer-control]');
  if (!button || button.disabled) return;
  const card = button.closest('[data-printer-name]');
  const printerName = card?.dataset.printerName || '';
  const action = button.dataset.printerControl;
  const labels = { pause: t('pausar'), resume: t('reanudar'), stop: t('detener'), kill: t('eliminar el proceso pendiente de') };
  const warning = action === 'resolve'
    ? t`¿Quieres resolver el envío sin confirmar de ${printerName}? Se intentará recuperar su seguimiento por API. Si no se identifica el trabajo, solo se liberará el intento si la impresora está conectada e inactiva. No se enviará ninguna impresión ni orden de parada.`
    : action === 'kill'
    ? t`¿Quieres eliminar el seguimiento pendiente de ${printerName}? Se volverá a consultar su estado. Si no se puede confirmar el resultado, solo se eliminará si la impresora está conectada, inactiva y sin trabajo identificado. El resultado quedará como desconocido y los puntos como no verificados. Se liberará la programación. No se enviará ninguna orden de parada a la impresora.`
    : t`¿Quieres ${labels[action]} la impresión de ${printerName}?`;
  if (!confirm(warning)) return;
  button.disabled = true;
  try {
    const result = await api('/api/tasks/finish-print/control', {
      method: 'POST',
      body: { printerName, action, deviceName: card?.dataset.deviceName || '', intentRevision: card?.dataset.intentRevision || '', confirmLostTracking: action === 'kill' }
    });
    toast(result.ok
      ? action === 'resolve'
        ? result.message
        : action === 'kill'
        ? result.message || t('Proceso pendiente eliminado y cola de impresiones desbloqueada.')
        : action === 'stop'
        ? t`Impresión detenida${result.releasedPending ? ' y bloqueo liberado' : ''}.`
        : t`Impresión ${action === 'pause' ? 'pausada' : 'reanudada'}.`
      : result.message || errorMessage(result.error, result));
    if (result.ok) await loadFinishPrinterStatuses();
  } finally {
    button.disabled = false;
  }
}

function handleFinishPrinterStatusChange(event) {
  const source = event.target.closest('[data-printer-source]');
  if (source) {
    const identity = source.closest('[data-printer-name]')?.dataset.printerKey;
    state.finishPrintSources[identity] = source.value;
    state.finishPrintStatusSelections[identity] = '';
    renderFinishPrinterStatuses();
    return;
  }
  const select = event.target.closest('[data-printer-gcode]');
  if (!select) return;
  const card = select.closest('[data-printer-name]');
  state.finishPrintStatusSelections[card?.dataset.printerKey] = select.value;
  const button = card?.querySelector('[data-printer-print]');
  if (button) button.disabled = !select.value;
}

function openPrinterErrorModal(printer) {
  const code = Number(printer.printError) > 0 ? String(printer.printError) : String(printer.error || t('No disponible'));
  const reportedDetail = String(printer.printErrorDetail || printer.error || '').trim();
  const hasDescription = reportedDetail && !/^Código de error:/i.test(reportedDetail);
  const stateLabel = printer.stateLabel || t('No disponible');
  const summary = hasDescription
    ? reportedDetail
    : Number(printer.state) === 2
      ? t('La impresión figura como finalizada, pero Creality Cloud también ha comunicado una incidencia.')
      : t('La impresora ha comunicado una incidencia durante la impresión.');
  const guidance = hasDescription
    ? t('Revisa la pantalla de la impresora antes de continuar o enviar otro trabajo.')
    : t`Creality Cloud solo ha devuelto el código técnico ${code}, sin una descripción de la causa. Revisa la pantalla de la impresora o el Banco de trabajo para identificarla.`;
  const details = [
    t`Código técnico: ${code}`,
    t`Estado interno: ${stateLabel} (${printer.state ?? '-'})`,
    `G-code: ${printer.gcodeName || t('No disponible')}`,
    t`ID de impresión: ${printer.printId || t('No disponible')}`,
    t`Última telemetría: ${printer.diagnostics?.lastTelemetryUpdate || t('No disponible')}`
  ];
  fields.printerErrorName.textContent = printer.printerName || t('Impresora');
  fields.printerErrorMessage.textContent = summary;
  fields.printerErrorGuidance.textContent = guidance;
  fields.printerErrorState.textContent = stateLabel;
  fields.printerErrorGcode.textContent = printer.gcodeName || t('No disponible');
  fields.printerErrorObserved.textContent = formatPrinterTelemetryTime(printer.diagnostics?.lastTelemetryUpdate);
  fields.printerErrorDetails.textContent = details.join('\n');
  fields.printerErrorModal.hidden = false;
}

function formatPrinterTelemetryTime(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return t('No disponible');
  const milliseconds = numeric < 1e12 ? numeric * 1000 : numeric;
  return formatDate(milliseconds);
}

function closePrinterErrorModal() {
  fields.printerErrorModal.hidden = true;
}

async function sendSelectedFinishPrint(printer, file, button, { refreshStatus = false } = {}) {
  button.disabled = true;
  toast(t`Enviando ${file.name} a ${printer.name}...`);
  try {
    const result = await api('/api/tasks/finish-print/run-selected', {
      method: 'POST',
      body: file.favoriteKey ? { printer, favoriteKey: file.favoriteKey } : { printer, file }
    });
    toast(result.ok
      ? result.message || t('Envío aceptado. Esperando confirmación de la impresora.')
      : result.message || errorMessage(result.error, result));
    if (result.ok) {
      await refresh();
      if (refreshStatus) await loadFinishPrinterStatuses();
    }
  } finally {
    button.disabled = false;
  }
}

async function relinkFinishPrinterProfile(profile, printer) {
  try {
    rebindPrinterProfile(profile, printer, state.finishPrintLiveInventory || [],
      state.finishPrintDraftProfiles, state.config?.tasks?.finishPrint?.pendingVerification);
    const result = await api('/api/tasks/finish-print/discover-files', { method: 'POST', body: {
      printerName: printer.name, deviceName: printer.deviceName, deviceId: printer.deviceId,
      printerInterName: printer.printerInterName, deviceType: printer.deviceType
    } });
    if (!result.ok) { toast(result.message || errorMessage(result.error, result)); return; }
    state.finishPrintDraftProfiles = collectFinishPrinterProfiles();
    const current = state.finishPrintDraftProfiles.find(item => item.id === profile.id);
    if (!current) return;
    const updated = rebindPrinterProfile(current, printer, state.finishPrintLiveInventory || [],
      state.finishPrintDraftProfiles, state.config?.tasks?.finishPrint?.pendingVerification);
    Object.assign(updated, { availableFiles: result.files || [], discoveryUpdatedAt: new Date().toISOString(), libraryMessage: result.message || '' });
    state.finishPrintDraftProfiles = state.finishPrintDraftProfiles.map(item => item.id === profile.id ? updated : item);
    renderFinishPrinterProfiles();
    toast(t('Programación revinculada. Selecciona de nuevo los archivos compatibles y guarda los cambios.'));
  } catch (error) { toast(t(error.message)); }
}

async function addFinishPrinterProfile(scheduleType = 'print') {
  state.finishPrintDraftProfiles = collectFinishPrinterProfiles();
  const selectedKey = fields.finishPrintSetup.querySelector('[data-finish-printer-picker]')?.value || '';
  const printer = knownFinishPrinters().find(item => printerKey(item) === selectedKey);
  const printerName = printer?.name || '';
  if (!printer) {
    toast(t('Selecciona una impresora para añadir su programación.'));
    return;
  }
  const existing = state.finishPrintDraftProfiles.find((profile) => printerKey(profile) === printerKey(printer) && (profile.scheduleType || 'print') === scheduleType);
  if (existing) {
    const card = [...fields.finishPrintSetup.querySelectorAll('.finish-printer-profile')]
      .find((item) => item.dataset.printerProfileId === existing.id);
    card?.querySelector('.finish-gcode-search')?.focus();
    return;
  }
  const orphans = state.finishPrintLiveInventory && state.finishPrintDraftProfiles.filter(profile =>
    (profile.scheduleType || 'print') === scheduleType && !resolvePrinter(profile, state.finishPrintLiveInventory));
  if (orphans?.length) {
    if (orphans.length === 1 && confirm(t('Hay una programación de una impresora antigua. ¿Quieres revincularla conservando sus horarios y límites?'))) {
      await relinkFinishPrinterProfile(orphans[0], printer);
    } else toast(t('Revincula la programación antigua desde su bloque antes de añadir otra.'));
    return;
  }
  state.finishPrintDraftProfiles.push({
    id: `printer-${crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`}`,
    scheduleType,
    printSource: scheduleType === 'make' ? 'favorites' : 'gcode',
    makeAuthorQueue: [],
    makeNextDuration: 'short',
    windowStart: '08:00',
    windowEnd: '20:00',
    dailyLimit: scheduleType === 'make' ? 10 : 1,
    minIntervalMinutes: 10,
    printMode: 'random',
    printerName,
    printerDeviceId: printer.deviceId || '',
    printerDeviceName: printer.deviceName || '',
    printerTelemetryId: printer.telemetryId || '',
    printerInterName: printer.printerInterName || '',
    printerDeviceType: printer.deviceType ?? null,
    printerImageUrl: printer.imageUrl || '',
    cloudFiles: [],
    cloudFileRecords: [],
    fileUsageCounts: {}
  });
  state.finishPrintPrinterPicker = '';
  fields.finishPrintSetup.hidden = false;
  $('#toggle-finish-print-setup').setAttribute('aria-expanded', 'true');
  renderFinishPrinterProfiles();
}

function renderFinishPrinterProfiles() {
  const profiles = state.finishPrintDraftProfiles;
  const statusSection = $('#finish-printer-status-section');
  if (statusSection) statusSection.hidden = false;
  const configuredKeys = new Set(profiles.map(printerKey));
  const printers = state.finishPrintLiveInventory || mergePrinterInventory([...profiles, ...knownFinishPrinters()]);
  if (!printers.some(printer => printerKey(printer) === state.finishPrintPrinterPicker)) {
    state.finishPrintPrinterPicker = '';
  }
  const options = [
    html('<option value="">Selecciona una impresora</option>'),
    ...printers.map(printer => {
      const key = printerKey(printer), name = printer.name;
      const label = configuredKeys.has(key) ? `${name} (programada)` : name;
      return html`<option value="${escapeHtml(key)}" ${key === state.finishPrintPrinterPicker ? 'selected' : ''}>${escapeHtml(label)}</option>`;
    })
  ].join('');
  const schedules = profiles.length
    ? profiles.map((profile) => finishPrinterProfileMarkup(profile)).join('')
    : html('<p class="muted finish-printer-empty">Añade una impresora para configurar sus G-code y su programación.</p>');
  fields.finishPrintSetup.innerHTML = html`<div class="finish-printer-toolbar">
    <label class="inline-setting-field finish-printer-select-field">
      <span>Listado de impresoras</span>
      <select data-finish-printer-picker>${options}</select>
    </label>
    <div class="finish-printer-toolbar-actions">
      <button class="favorite-print-heart icon-action-button" type="button" data-finish-profile-action="add-make" title="Crear programación Make" aria-label="Crear programación Make"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.8 4.7a5.5 5.5 0 0 0-7.8 0L12 5.8l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.5a5.5 5.5 0 0 0 0-7.8Z"/></svg></button>
      <button class="secondary icon-action-button finish-printer-add" type="button" data-finish-profile-action="add" title="Añadir o editar programación" aria-label="Añadir o editar programación"><svg viewBox="0 0 448 512" aria-hidden="true"><path d="M256 80c0-17.7-14.3-32-32-32s-32 14.3-32 32V224H48c-17.7 0-32 14.3-32 32s14.3 32 32 32H192V432c0 17.7 14.3 32 32 32s32-14.3 32-32V288H400c17.7 0 32-14.3 32-32s-14.3-32-32-32H256V80z"/></svg></button>
      <button class="secondary icon-action-button" type="button" data-finish-profile-action="discover-printers" title="Actualizar impresoras" aria-label="Actualizar impresoras"><svg viewBox="0 0 512 512" aria-hidden="true"><path d="M105.1 202.6c7.7-21.8 20.2-42.3 37.8-59.8c62.5-62.5 163.8-62.5 226.3 0L386.3 160H352c-17.7 0-32 14.3-32 32s14.3 32 32 32H463.5c17.7 0 32-14.3 32-32V80c0-17.7-14.3-32-32-32s-32 14.3-32 32v35.2L414.4 97.6c-87.5-87.5-229.3-87.5-316.8 0C73.2 122 55.6 150.7 44.8 181.4c-5.9 16.7 2.9 34.9 19.5 40.8s34.9-2.9 40.8-19.6zM39 289.3c-5 1.5-9.8 4.2-13.7 8.2c-4 4-6.7 8.8-8.1 14c-.8 2.9-1.2 5.9-1.2 8.9V432c0 17.7 14.3 32 32 32s32-14.3 32-32V396.9l17.6 17.5c87.5 87.4 229.3 87.4 316.7 0c24.4-24.4 42.1-53.1 52.9-83.8c5.9-16.7-2.9-34.9-19.5-40.8s-34.9 2.9-40.8 19.5c-7.7 21.8-20.2 42.3-37.8 59.8c-62.5 62.5-163.8 62.5-226.3 0L125.6 352H160c17.7 0 32-14.3 32-32s-14.3-32-32-32H48.4c-3.2 0-6.4 .5-9.4 1.3z"/></svg></button>
      <a class="button-like secondary icon-action-button" href="https://www.crealitycloud.com/es/workbench-beta/?type=1" target="_blank" rel="noopener noreferrer" title="Abrir Banco de trabajo" aria-label="Abrir Banco de trabajo"><svg viewBox="0 0 512 512" aria-hidden="true"><path d="M78.6 5C69.1-2.4 55.6-1.5 47 7L7 47c-8.5 8.5-9.4 22-2.1 31.6l80 104c4.5 5.9 11.6 9.4 19 9.4h54.1l109 109c-14.7 29-10 65.4 14.3 89.6l112 112c12.5 12.5 32.8 12.5 45.3 0l64-64c12.5-12.5 12.5-32.8 0-45.3l-112-112c-24.2-24.2-60.6-29-89.6-14.3l-109-109v-54.1c0-7.5-3.5-14.5-9.4-19L78.6 5zM19.9 396.1C7.2 408.8 0 426.1 0 444.1C0 481.6 30.4 512 67.9 512c18 0 35.3-7.2 48-19.9L233.7 374.3c-7.8-20.9-9-43.6-3.6-65.1l-61.7-61.7L19.9 396.1zM512 144c0-10.5-1.1-20.7-3.2-30.5c-2.4-11.2-16.1-14.1-24.2-6l-58.3 58.3-45.2-7.5-7.5-45.2 58.3-58.3c8.1-8.1 5.2-21.8-6-24.2C278.7 1.1 268.5 0 258 0c-54.7 0-102.2 30.4-126.6 75.2l42.3 55c6 7.8 9.3 17.4 9.3 27.2v12.9l65.2 65.2c14.6-8.5 31.5-13.5 49.6-13.5c6.5 0 12.8 .6 19 1.8l10.8-10.8C374.6 232.6 512 199.2 512 144z"/></svg></a>
    </div>
  </div>
  <div class="finish-printer-profiles">${schedules}</div>
  <div class="finish-print-program-footer">
    <button id="save-finish-print-setup" type="button" data-finish-profile-action="save"><svg viewBox="0 0 512 512" aria-hidden="true"><path d="M256 512A256 256 0 1 0 256 0a256 256 0 1 0 0 512zM232 120c0-13.3 10.7-24 24-24s24 10.7 24 24V243.2l71.1 47.4c11 7.4 14 22.3 6.7 33.3s-22.3 14-33.3 6.7l-81.8-54.5c-6.7-4.5-10.7-12-10.7-20V120z"/></svg><span>Programar</span></button>
  </div>`;
}

function finishPrinterProfileMarkup(profile) {
  const availableFiles = Array.isArray(profile.availableFiles)
    ? profile.availableFiles
    : profile.cloudFileRecords?.length ? profile.cloudFileRecords : profile.cloudFiles || [];
  const selectedRecords = profile.cloudFileRecords?.length ? profile.cloudFileRecords : profile.cloudFiles || [];
  const selected = new Set(selectedRecords
    .flatMap((file) => typeof file === 'string' ? [file] : [String(file.id || ''), String(file.name || '')]));
  const quantities = new Map(selectedRecords.flatMap((file) => typeof file === 'string'
    ? [[file, 1]]
    : [[String(file.id || ''), Math.max(1, Number(file.quantity) || 1)], [String(file.name || ''), Math.max(1, Number(file.quantity) || 1)]]));
  const orderedFiles = availableFiles.map((file, index) => ({ file, index })).sort((left, right) => {
    const leftRecord = typeof left.file === 'string' ? { id: '', name: left.file } : left.file;
    const rightRecord = typeof right.file === 'string' ? { id: '', name: right.file } : right.file;
    const leftSelected = selected.has(String(leftRecord.id || '')) || selected.has(String(leftRecord.name || ''));
    const rightSelected = selected.has(String(rightRecord.id || '')) || selected.has(String(rightRecord.name || ''));
    return Number(rightSelected) - Number(leftSelected) || left.index - right.index;
  }).map(({ file }) => file);
  const files = orderedFiles.length
    ? orderedFiles.map((file) => finishFileOptionMarkup(file, selected, quantities, profile)).join('')
    : html`<p class="muted">${escapeHtml(t(profile.libraryMessage || 'No hay archivos sincronizados.'))}</p>`;
  const make = profile.scheduleType === 'make' || profile.printMode === 'favorites';
  const printMode = ['quantities', 'ordered', 'random'].includes(profile.printMode) ? profile.printMode : 'random';
  const favoriteSource = make || profile.printSource === 'favorites';
  const favoriteRows = availablePersonalFavoritePrints(state.finishPrintFavorites[profile.printerDeviceName] || profile.flowProfiles || []);
  return html`<article class="finish-printer-profile ${make ? 'finish-make-profile' : ''}" data-printer-profile-id="${escapeHtml(profile.id)}" data-printer-name="${escapeHtml(profile.printerName)}">
    ${state.finishPrintLiveInventory && !resolvePrinter(profile, state.finishPrintLiveInventory) ? html`<div class="finish-printer-relink">
      <p>${t('Esta programación apunta a una impresora que ya no está en tu cuenta. Selecciona la impresora actual y vuelve a comprobar los archivos.')}</p>
      <select data-relink-printer aria-label="${t('Impresora actual')}"><option value="">${t('Selecciona una impresora')}</option>${state.finishPrintLiveInventory.map(printer => html`<option value="${escapeHtml(printerKey(printer))}">${escapeHtml(printer.name)}</option>`).join('')}</select>
      <button type="button" data-finish-profile-action="relink">${t('Revincular programación')}</button>
    </div>` : ''}
    <div class="finish-printer-profile-heading">
      <h4>${make ? t('Programación Make · ') : ''}${escapeHtml(profile.printerName)}</h4>
      <div class="finish-printer-profile-actions">
        <label class="finish-print-mode-field"><span>Origen</span><select data-finish-profile-field="printSource" ${printMode === 'favorites' ? 'disabled' : ''}><option value="gcode" ${!favoriteSource ? 'selected' : ''}>Biblioteca</option><option value="favorites" ${favoriteSource ? 'selected' : ''}>Favoritos</option></select></label>
        <button type="button" class="icon-action-button favorite-print-heart" data-finish-profile-action="add-flow" ${favoriteSource ? '' : 'hidden'} ${printMode === 'favorites' ? 'disabled' : ''} title="Seleccionar diseños favoritos" aria-label="Seleccionar diseños favoritos"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.8 4.7a5.5 5.5 0 0 0-7.8 0L12 5.8l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.5a5.5 5.5 0 0 0 0-7.8Z"/></svg></button>
        <button class="finish-gcode-search icon-action-button" type="button" data-finish-profile-action="discover-files" ${favoriteSource ? 'hidden' : ''} title="Buscar G-code en la biblioteca" aria-label="Buscar G-code en la biblioteca"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3h4v18H3zM9 3h4v18H9zM15 4l4-1 4 17-4 1z"/></svg></button>
        <label class="finish-print-mode-field"><span>Modo</span><select data-finish-profile-field="printMode"><option value="quantities" ${printMode === 'quantities' ? 'selected' : ''}>Cantidades</option><option value="ordered" ${printMode === 'ordered' ? 'selected' : ''}>En orden</option><option value="random" ${printMode === 'random' ? 'selected' : ''}>Aleatorio</option></select></label>
        <a class="button-like secondary icon-action-button" href="https://www.crealitycloud.com/es/flowslicer/project?tab=gcode" target="_blank" rel="noopener noreferrer" title="Abrir archivos G-code" aria-label="Abrir archivos G-code"><svg viewBox="0 0 512 512" aria-hidden="true"><path d="M64 0C28.7 0 0 28.7 0 64V448c0 35.3 28.7 64 64 64H448c35.3 0 64-28.7 64-64V160H384c-17.7 0-32-14.3-32-32V0H64zM384 0V128H512L384 0z"/></svg></a>
        <button class="icon-action-button finish-printer-remove" type="button" data-finish-profile-action="remove" title="Eliminar programación" aria-label="Eliminar programación"><svg viewBox="0 0 448 512" aria-hidden="true"><path d="M135.2 17.7L128 32H32C14.3 32 0 46.3 0 64S14.3 96 32 96H416c17.7 0 32-14.3 32-32S433.7 32 416 32H320l-7.2-14.3C307.4 6.8 296.3 0 284.2 0H163.8c-12.1 0-23.2 6.8-28.6 17.7zM416 128H32L53.2 467c1.6 25.3 22.6 45 48 45H346.8c25.4 0 46.5-19.7 48-45L416 128z"/></svg></button>
      </div>
    </div>
    <div class="setup-control-row">
      <div class="finish-favorite-auto finish-make-description" ${make ? '' : 'hidden'}><p>Imprime y califica los modelos de tus diseñadores favoritos y gana puntos adicionales.</p></div>
      <div class="finish-flow-list finish-files-list" ${favoriteSource && !make ? '' : 'hidden'}>${favoriteRows.map((p, index) => html`<label class="finish-file-option"><input type="checkbox" data-flow-selected="${index}" ${!Array.isArray(profile.flowProfiles) || profile.flowProfiles.some(r => r.profileId === p.profileId && r.plateIndex === p.plateIndex) ? 'checked' : ''}><span title="${escapeHtml(p.title || t('Diseño favorito'))}">${escapeHtml(p.title || t('Diseño favorito'))}</span>${printMode === 'quantities' ? html`<input class="finish-flow-quantity" aria-label="Cantidad de impresiones" type="number" min="1" max="99" value="${Number(profile.flowProfiles?.find(r => r.profileId === p.profileId && r.plateIndex === p.plateIndex)?.quantity || p.quantity || 1)}" data-flow-quantity="${index}">` : ''}<strong class="finish-file-time">${formatGcodeDuration(Number(p.printTime || 0))}</strong></label>`).join('') || html('<p class="muted">Selecciona diseños con el corazón amarillo.</p>')}</div>
      <div class="finish-files-list" ${favoriteSource ? 'hidden' : ''}>${files}</div>
    </div>
    <div class="finish-print-schedule-config">
      <div class="form-grid finish-print-schedule-grid">
        <label class="inline-setting-field time-control-field"><span>Desde las</span><input data-finish-profile-field="windowStart" type="time" value="${escapeHtml(profile.windowStart || '08:00')}"></label>
        <label class="inline-setting-field time-control-field"><span>Hasta las</span><input data-finish-profile-field="windowEnd" type="time" value="${escapeHtml(profile.windowEnd || '20:00')}"></label>
      </div>
      <div class="form-grid finish-print-schedule-grid finish-print-schedule-values">
        <label class="inline-setting-field time-control-field"><span>Impresiones por día</span><input data-finish-profile-field="dailyLimit" type="number" min="0" max="10" value="${Math.min(10, Math.max(0, Number(profile.dailyLimit) || 0))}"></label>
        <label class="inline-setting-field time-control-field"><span>Intervalo mínimo (min)</span><input data-finish-profile-field="minIntervalMinutes" type="number" min="10" value="${Math.max(10, Number(profile.minIntervalMinutes) || 10)}"></label>
      </div>
      <p class="muted finish-print-zero-warning" role="status" ${Number(profile.dailyLimit) === 0 ? '' : 'hidden'}>Con 0 impresiones al día, esta programación no realizará envíos.</p>
    </div>
  </article>`;
}

function finishFileOptionMarkup(file, selected, quantities, profile) {
  const record = typeof file === 'string' ? { id: '', name: file, printTime: 0 } : file;
  const name = String(record?.name || '').trim();
  if (!name) return '';
  const usageCount = Math.max(0, Number(profile.fileUsageCounts?.[record.id] ?? profile.fileUsageCounts?.[name]) || 0);
  const printTime = Math.max(0, Number(record.printTime) || 0);
  const quantity = Math.min(99, Math.max(1, Number(quantities.get(String(record.id || '')) ?? quantities.get(name)) || 1));
  const quantityControl = profile.printMode === 'quantities'
    ? html`<div class="finish-file-quantity" aria-label="Cantidad de impresiones"><button type="button" data-finish-profile-action="quantity-decrement" aria-label="Reducir cantidad">−</button><strong data-file-quantity>${quantity}</strong><button type="button" data-finish-profile-action="quantity-increment" aria-label="Aumentar cantidad">+</button></div>`
    : '';
  return html`<label class="finish-file-option"><input type="checkbox" data-file-id="${escapeHtml(record.id || '')}" data-file-name="${escapeHtml(name)}" data-print-time="${printTime}" ${selected.has(String(record.id || '')) || selected.has(name) ? 'checked' : ''}><span title="${escapeHtml(name)}">${escapeHtml(name)}</span>${quantityControl}<strong class="finish-file-time">${printTime ? formatGcodeDuration(printTime) : '--'}</strong><strong class="finish-file-usage ${usageCount < 50 ? 'is-low' : usageCount <= 100 ? 'is-medium' : 'is-high'}">x${usageCount}</strong></label>`;
}

function collectFinishPrinterProfiles() {
  return $$('.finish-printer-profile').map((card) => {
    const previous = state.finishPrintDraftProfiles.find((profile) => profile.id === card.dataset.printerProfileId) || {};
    const printer = resolvePrinter(previous, knownFinishPrinters()) || printerReference(previous);
    const printerName = printer.name || card.dataset.printerName || previous.printerName || '';
    const cloudFileRecords = Array.from(card.querySelectorAll('.finish-files-list input[data-file-name]:checked')).map((input) => ({
      id: input.dataset.fileId || '',
      name: input.dataset.fileName || '',
      printTime: Math.max(0, Number(input.dataset.printTime) || 0),
      quantity: Math.min(99, Math.max(1, Number(input.closest('.finish-file-option')?.querySelector('[data-file-quantity]')?.textContent) || 1))
    })).filter((file) => file.id && file.name);
    return {
      ...previous,
      id: card.dataset.printerProfileId,
      printerName,
      printerDeviceId: printer.deviceId || printer.printerDeviceId || '',
      printerDeviceName: printer.deviceName || printer.printerDeviceName || '',
      printerTelemetryId: printer.telemetryId || printer.printerTelemetryId || '',
      printerInterName: printer.printerInterName || '',
      printerDeviceType: printer.deviceType ?? printer.printerDeviceType ?? null,
      printerImageUrl: printer.imageUrl || printer.printerImageUrl || '',
      windowStart: card.querySelector('[data-finish-profile-field="windowStart"]').value,
      windowEnd: card.querySelector('[data-finish-profile-field="windowEnd"]').value,
      dailyLimit: Number(card.querySelector('[data-finish-profile-field="dailyLimit"]').value),
      minIntervalMinutes: Number(card.querySelector('[data-finish-profile-field="minIntervalMinutes"]').value),
      printMode: previous.scheduleType === 'make' ? 'random' : card.querySelector('[data-finish-profile-field="printMode"]')?.value || previous.printMode || 'random',
      printSource: previous.scheduleType === 'make' ? 'favorites' : card.querySelector('[data-finish-profile-field="printSource"]')?.value || 'gcode',
      flowProfiles: availablePersonalFavoritePrints(state.finishPrintFavorites[previous.printerDeviceName] || previous.flowProfiles || []).map((p, index) => ({ ...p, quantity: Math.min(99, Math.max(1, Number(card.querySelector('[data-flow-quantity="' + index + '"]')?.value) || previous.flowProfiles?.find(row => row.profileId === p.profileId && row.plateIndex === p.plateIndex)?.quantity || p.quantity || 1)) })).filter((p, index) => card.querySelector('[data-flow-selected="' + index + '"]')?.checked ?? true),
      cloudFiles: cloudFileRecords.map((file) => file.name),
      cloudFileRecords,
      discoveryUpdatedAt: previous.discoveryUpdatedAt || ''
    };
  });
}

async function handleFinishPrintProfileAction(event) {
  const button = event.target.closest('[data-finish-profile-action]');
  if (!button) return;
  const action = button.dataset.finishProfileAction;
  if (action === 'add' || action === 'add-make') {
    await addFinishPrinterProfile(action === 'add-make' ? 'make' : 'print');
    return;
  }
  if (action === 'save') {
    await programTool(fields.finishPrintEnabled, saveFinishPrinterProfiles);
    return;
  }
  if (action === 'discover-printers') {
    state.finishPrintDraftProfiles = collectFinishPrinterProfiles();
    button.disabled = true;
    const result = await apiWhenBrowserAvailable('/api/tasks/finish-print/discover-printers', { method: 'POST' }, button);
    button.disabled = false;
    if (result.cancelled) return;
    if (!result.ok) return toast(result.message || errorMessage(result.error, result));
    state.finishPrintLiveInventory = result.printers || [];
    applyPrinterInventory(result.printers || []);
    renderFinishPrinterProfiles();
    return toast(t`${result.printers.length} impresora(s) encontrada(s).`);
  }
  const card = button.closest('.finish-printer-profile');
  const id = card?.dataset.printerProfileId;
  state.finishPrintDraftProfiles = collectFinishPrinterProfiles();
  const profile = state.finishPrintDraftProfiles.find((item) => item.id === id);
  if (action === 'relink' && profile) {
    const key = card.querySelector('[data-relink-printer]')?.value;
    const printer = state.finishPrintLiveInventory?.find(item => printerKey(item) === key);
    if (printer) await relinkFinishPrinterProfile(profile, printer);
    return;
  }
  if (action === 'add-flow' && profile) {
    chooseFavoriteDesigns({ api, printer: { ...profile, name: profile.printerName, deviceName: profile.printerDeviceName }, onSaved: async selected => {
      state.finishPrintDraftProfiles = collectFinishPrinterProfiles();
      state.finishPrintFavorites[profile.printerDeviceName] = selected;
      const current = state.finishPrintDraftProfiles.find(p => p.id === id);
      if (current) { current.flowProfiles = selected; current.printSource = 'favorites'; }
      renderFinishPrinterProfiles(); renderFinishPrinterStatuses();
    }}); return;
  }
  if (action === 'remove') {
    state.finishPrintDraftProfiles = state.finishPrintDraftProfiles.filter((item) => item.id !== id);
    renderFinishPrinterProfiles();
    return;
  }
  if (action === 'quantity-decrement' || action === 'quantity-increment') {
    event.preventDefault();
    event.stopPropagation();
    const quantityNode = button.closest('.finish-file-quantity')?.querySelector('[data-file-quantity]');
    if (!quantityNode) return;
    const delta = action === 'quantity-increment' ? 1 : -1;
    quantityNode.textContent = String(Math.min(99, Math.max(1, Number(quantityNode.textContent) + delta)));
    state.finishPrintDraftProfiles = collectFinishPrinterProfiles();
    return;
  }
  button.disabled = true;
  if (action === 'discover-files') {
    if (!profile?.printerName) {
      button.disabled = false;
      return toast(t('Selecciona primero una impresora.'));
    }
    const result = await apiWhenBrowserAvailable('/api/tasks/finish-print/discover-files', {
      method: 'POST',
      body: {
        profileId: profile.id,
        printerName: profile.printerName,
        deviceName: profile.printerDeviceName,
        deviceId: profile.printerDeviceId,
        printerInterName: profile.printerInterName,
        deviceType: profile.printerDeviceType
      }
    }, button);
    button.disabled = false;
    if (result.cancelled) return;
    if (!result.ok) return toast(result.message || errorMessage(result.error, result));
    state.finishPrintDraftProfiles = collectFinishPrinterProfiles();
    const currentProfile = state.finishPrintDraftProfiles.find((item) => item.id === id);
    if (!currentProfile) return;
    const discovered = result.files || [];
    currentProfile.availableFiles = discovered;
    currentProfile.discoveryUpdatedAt = new Date().toISOString();
    currentProfile.libraryMessage = result.message || '';
    if (result.printer) applyPrinterInventory([result.printer]);
    renderFinishPrinterProfiles();
    return toast(result.message ? t(result.message) : t`${result.files.length} archivo(s) G-code encontrado(s).`);
  }
}

function handleFinishPrintProfileChange(event) {
  if (event.target.matches('[data-finish-profile-field="dailyLimit"]')) {
    const warning = event.target.closest('.finish-printer-profile')?.querySelector('.finish-print-zero-warning');
    if (warning) warning.hidden = Number(event.target.value) !== 0;
  }
  const picker = event.target.closest('[data-finish-printer-picker]');
  if (picker) {
    state.finishPrintPrinterPicker = picker.value;
    return;
  }
  if (event.target.matches('[data-finish-profile-field="printMode"], [data-finish-profile-field="printSource"], .finish-file-option input[type="checkbox"]')) {
    state.finishPrintDraftProfiles = collectFinishPrinterProfiles();
    renderFinishPrinterProfiles();
  }
}

async function saveFinishPrinterProfiles() {
  const profiles = collectFinishPrinterProfiles();
  if (profiles.some((profile) => !profile.printerName)) {
    toast(t('Selecciona una impresora en todos los bloques.'));
    return false;
  }
  if (new Set(profiles.map((profile) => `${profile.printerDeviceName || profile.printerName}:${profile.scheduleType || 'print'}`)).size !== profiles.length) {
    toast(t('Cada impresora puede tener una programación normal y una Make.'));
    return false;
  }
  for (const profile of profiles) {
    if (profile.printSource === 'favorites' && profile.scheduleType !== 'make' && !profile.flowProfiles?.length) { toast(t('Selecciona diseños con el corazón amarillo.')); return false; }
    const records = profile.printSource === 'favorites' ? profile.flowProfiles || [] : profile.cloudFileRecords || [];
    const durations = records.map((file) => Math.ceil(Math.max(0, Number(file.printTime) || 0) / 60)).filter(Boolean);
    const required = profile.dailyLimit * ((profile.scheduleType === 'make' ? 60 : durations.length ? Math.max(...durations) : 10) + profile.minIntervalMinutes + 5);
    if (required > 1440) {
      toast(t`La programación de ${profile.printerName} no cabe en una ventana diaria.`);
      return false;
    }
    if (windowDurationMinutes(profile.windowStart, profile.windowEnd) < required) {
      profile.windowEnd = addMinutesToClock(profile.windowStart, required);
      toast(t`He ampliado la ventana de ${profile.printerName} al mínimo necesario.`);
    }
  }
  const button = $('#save-finish-print-setup');
  button.disabled = true;
  const result = await api('/api/config', { method: 'PATCH', body: { finishPrint: { enabled: fields.finishPrintEnabled.checked, printerProfiles: profiles } } });
  button.disabled = false;
  if (!result.ok) {
    toast(errorMessage(result.error, result));
    return false;
  }
  state.config = result.config;
  state.finishPrintDraftProfiles = finishPrintProfilesFromConfig();
  render();
  renderFinishPrinterProfiles();
  toast(t('Cambios guardados correctamente.'));
  return true;
}

function renderFinishPrintSetup() {
  const config = state.config.tasks.finishPrint;
  fields.finishPrintWindowStart.value = config.windowStart || '08:00';
  fields.finishPrintWindowEnd.value = config.windowEnd || '20:00';
  fields.finishPrintDailyLimit.value = Math.min(10, Math.max(0, Number(config.dailyLimit) || 0));
  fields.finishPrintMinInterval.value = Math.max(10, Number(config.minIntervalMinutes) || 10);
  const printers = state.finishPrintDiscovery.printers.length
    ? state.finishPrintDiscovery.printers
    : config.printerName ? [{
        name: config.printerName,
        deviceId: config.printerDeviceId || '',
        deviceName: config.printerDeviceName || '',
        printerInterName: config.printerInterName || '',
        deviceType: config.printerDeviceType
      }] : [];
  renderFinishPrinterOptions(printers, config.printerName || '');
  const files = state.finishPrintDiscovery.files.length
    ? state.finishPrintDiscovery.files
    : config.cloudFileRecords?.length ? config.cloudFileRecords : config.cloudFiles || [];
  renderFinishFiles(files, config.cloudFileRecords?.length ? config.cloudFileRecords : config.cloudFiles || []);
}

async function discoverFinishPrinters() {
  const button = $('#discover-finish-printers');
  button.disabled = true;
  toast(t('Consultando el Banco de trabajo...'));
  const result = await api('/api/tasks/finish-print/discover-printers', { method: 'POST' });
  button.disabled = false;
  if (!result.ok) {
    toast(result.message || errorMessage(result.error, result));
    return;
  }

  state.finishPrintDiscovery.printers = result.printers || [];
  const savedName = state.config.tasks.finishPrint.printerName || '';
  const selected = result.printers.some((printer) => printer.name === savedName)
    ? savedName
    : result.printers[0]?.name || '';
  renderFinishPrinterOptions(result.printers, selected);
  state.finishPrintDiscovery.files = selected === savedName
    ? state.config.tasks.finishPrint.cloudFileRecords?.length
      ? state.config.tasks.finishPrint.cloudFileRecords
      : state.config.tasks.finishPrint.cloudFiles || []
    : [];
  renderFinishFiles(state.finishPrintDiscovery.files, state.finishPrintDiscovery.files);
  toast(t`${result.printers.length} impresora(s) encontrada(s).`);
}

async function discoverFinishFiles() {
  const printerName = fields.finishPrinterSelect.value;
  if (!printerName) {
    toast(t('Selecciona primero una impresora.'));
    return;
  }

  const button = $('#discover-finish-files');
  const printer = selectedFinishPrinter();
  button.disabled = true;
  toast(t('Consultando los archivos de la impresora...'));
  const result = await api('/api/tasks/finish-print/discover-files', {
    method: 'POST',
    body: {
      printerName,
      deviceName: printer?.deviceName || '',
      printerInterName: printer?.printerInterName || '',
      deviceType: printer?.deviceType
    }
  });
  button.disabled = false;
  if (!result.ok) {
    toast(result.message || errorMessage(result.error, result));
    return;
  }

  state.finishPrintDiscovery.files = result.files || [];
  const saved = state.config.tasks.finishPrint;
  const selected = printerName === saved.printerName
    ? saved.cloudFileRecords?.length ? saved.cloudFileRecords : saved.cloudFiles || []
    : [];
  renderFinishFiles(result.files, selected);
  toast(t`${result.files.length} archivo(s) G-code encontrado(s).`);
}

function formatDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainingSeconds = total % 60;
  return [
    hours ? `${hours} h` : '',
    minutes ? `${minutes} min` : '',
    remainingSeconds || (!hours && !minutes) ? `${remainingSeconds} s` : ''
  ].filter(Boolean).join(' ');
}

function formatGcodeDuration(seconds) {
  const minutes = Math.floor(Math.max(0, Number(seconds) || 0) / 60);
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}min` : `${minutes} min`;
}

async function saveFinishPrintSetup() {
  const printerName = fields.finishPrinterSelect.value;
  const printer = selectedFinishPrinter();
  const cloudFileRecords = selectedFinishFileRecords();
  const cloudFiles = cloudFileRecords.map((file) => file.name);
  if (!printerName) {
    toast(t('Selecciona una impresora.'));
    return false;
  }

  if (!adjustFinishPrintWindow(cloudFileRecords)) return false;

  const button = $('#save-finish-print-setup');
  button.disabled = true;
  const result = await api('/api/config', {
    method: 'PATCH',
    body: {
      finishPrint: {
        enabled: fields.finishPrintEnabled.checked,
        windowStart: fields.finishPrintWindowStart.value,
        windowEnd: fields.finishPrintWindowEnd.value,
        dailyLimit: Number(fields.finishPrintDailyLimit.value),
        minIntervalMinutes: Number(fields.finishPrintMinInterval.value),
        printerName,
        printerDeviceId: printer?.deviceId || '',
        printerDeviceName: printer?.deviceName || '',
        printerInterName: printer?.printerInterName || '',
        printerDeviceType: printer?.deviceType,
        cloudFiles,
        cloudFileRecords,
        discoveryUpdatedAt: new Date().toISOString()
      }
    }
  });
  button.disabled = false;
  if (!result.ok) {
    toast(errorMessage(result.error, result));
    return false;
  }

  state.config = result.config;
  state.finishPrintDiscovery.files = cloudFileRecords;
  render();
  renderFinishPrintSetup();
  toast(t('Cambios guardados correctamente.'));
  return true;
}

function selectedFinishFileRecords() {
  const knownByName = new Map([
    ...(state.config.tasks.finishPrint.cloudFileRecords || []),
    ...state.finishPrintDiscovery.files
  ].filter((file) => file && typeof file === 'object' && file.id && file.name)
    .map((file) => [String(file.name), {
      id: String(file.id),
      name: String(file.name),
      printTime: Math.max(0, Number(file.printTime) || 0)
    }]));

  return $$('#finish-files-list input[type="checkbox"]:checked').map((input) => {
    const name = input.dataset.fileName || input.value;
    const id = input.dataset.fileId || knownByName.get(name)?.id || '';
    return {
      id,
      name,
      printTime: Math.max(
        0,
        Number(input.dataset.printTime) || Number(knownByName.get(name)?.printTime) || 0
      )
    };
  }).filter((file) => file.id && file.name);
}

function selectedFinishPrinter() {
  const printerName = fields.finishPrinterSelect.value;
  const discovered = state.finishPrintDiscovery.printers.find((printer) => printer.name === printerName);
  if (discovered) return discovered;
  const saved = state.config.tasks.finishPrint;
  if (saved.printerName !== printerName) return null;
  return {
    name: saved.printerName,
    deviceId: saved.printerDeviceId || '',
    deviceName: saved.printerDeviceName || '',
    printerInterName: saved.printerInterName || '',
    deviceType: saved.printerDeviceType
  };
}

function renderFinishPrinterOptions(printers, selected) {
  fields.finishPrinterSelect.innerHTML = html('<option value="">Sin seleccionar</option>');
  for (const printer of printers) {
    const option = document.createElement('option');
    option.value = printer.name;
    option.textContent = printer.name;
    option.selected = printer.name === selected;
    fields.finishPrinterSelect.append(option);
  }
}

function renderFinishFiles(files, selectedFiles = []) {
  fields.finishFilesList.innerHTML = '';
  if (!files.length) {
    fields.finishFilesList.innerHTML = html('<p class="muted">No hay archivos sincronizados.</p>');
    return;
  }
  const selected = new Set(selectedFiles.flatMap((file) => typeof file === 'string'
    ? [file]
    : [String(file?.id || ''), String(file?.name || '')]));
  for (const file of files) {
    const record = finishPrintRecordWithKnownDuration(file);
    const name = String(record?.name || '').trim();
    if (!name) continue;
    const label = document.createElement('label');
    label.className = 'finish-file-option';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.value = name;
    input.dataset.fileId = String(record?.id || '');
    input.dataset.fileName = name;
    input.dataset.printTime = String(Math.max(0, Number(record?.printTime) || 0));
    input.checked = selected.has(input.dataset.fileId) || selected.has(name);
    const text = document.createElement('span');
    text.textContent = name;
    text.title = name;
    const printTime = Math.max(0, Number(record?.printTime) || 0);
    const duration = document.createElement('strong');
    duration.className = 'finish-file-time';
    duration.textContent = printTime ? formatGcodeDuration(printTime) : '--';
    duration.title = printTime ? t`Tiempo de impresión: ${formatGcodeDuration(printTime)}` : t('Tiempo de impresión no disponible');
    duration.setAttribute('aria-label', duration.title);
    const usageCount = finishPrintUsageCount(record);
    const usage = document.createElement('strong');
    usage.className = `finish-file-usage ${usageCount < 50 ? 'is-low' : usageCount <= 100 ? 'is-medium' : 'is-high'}`;
    usage.textContent = `x${usageCount}`;
    usage.title = usageCount === 1 ? t('1 impresión virtual') : t`${usageCount} impresiones virtuales`;
    usage.setAttribute('aria-label', usage.title);
    label.append(input, text, duration, usage);
    fields.finishFilesList.append(label);
  }
}

function finishPrintRecordWithKnownDuration(file) {
  const record = typeof file === 'string' ? { id: '', name: file, printTime: 0 } : { ...file };
  const id = String(record?.id || '').trim();
  const name = String(record?.name || '').trim();
  const saved = (state.config?.tasks?.finishPrint?.cloudFileRecords || []).find((item) =>
    (id && String(item?.id || '').trim() === id)
      || (name && String(item?.name || '').trim() === name));
  if (!(Number(record.printTime) > 0) && Number(saved?.printTime) > 0) {
    record.printTime = Number(saved.printTime);
  }
  return record;
}

function finishPrintUsageCount(file) {
  const counts = state.config?.tasks?.finishPrint?.fileUsageCounts || {};
  const id = String(file?.id || '').trim();
  const name = String(file?.name || '').trim();
  return Math.max(0, Number(counts[id] ?? counts[name]) || 0);
}

async function loadDesigns(page = state.designs.page) {
  const sequence = ++designsRequestSequence;
  const query = state.designs.query || '';
  const filters = state.designs.filters || emptyDesignFilters();
  const sort = state.designs.sort || { key: 'date', direction: 'desc' };
  const params = new URLSearchParams({ page: String(page), q: query, ...filters, sort: sort.key, direction: sort.direction });
  const result = await api(`/api/designs?${params.toString()}`);
  if (sequence !== designsRequestSequence) return;
  if (!result.ok) {
    toast(result.error || t('No se pudieron cargar los diseños.'));
    return;
  }
  state.designs = {
    page: result.page,
    totalPages: result.totalPages,
    total: result.total,
    items: result.designs,
    query,
    sort: {
      key: result.sort || sort.key,
      direction: result.direction || sort.direction
    },
    filters
  };
  renderDesigns();
}

function emptyDesignFilters() {
  return { from: '', to: '', like: 'all', collection: 'all', comment: 'all', favoriteAuthor: 'all' };
}

function readDesignFilters() {
  return {
    from: fields.designsFilterFrom.value,
    to: fields.designsFilterTo.value,
    like: fields.designsFilterLike.value,
    collection: fields.designsFilterCollection.value,
    comment: fields.designsFilterComment.value,
    favoriteAuthor: fields.designsFilterFavoriteAuthor.value
  };
}

function setDesignFilterFields(filters) {
  fields.designsFilterFrom.value = filters.from || '';
  fields.designsFilterTo.value = filters.to || '';
  fields.designsFilterLike.value = filters.like || 'all';
  fields.designsFilterCollection.value = filters.collection || 'all';
  fields.designsFilterComment.value = filters.comment || 'all';
  fields.designsFilterFavoriteAuthor.value = filters.favoriteAuthor || 'all';
}

function designFiltersAreActive(filters = state.designs.filters) {
  return Boolean(filters?.from || filters?.to
    || filters?.like !== 'all'
    || filters?.collection !== 'all'
    || filters?.comment !== 'all'
    || filters?.favoriteAuthor !== 'all');
}

function updateDesignFilterButton() {
  $('#toggle-design-filters').classList.toggle('is-active', designFiltersAreActive());
}

async function showSchedulePreview() {
  const result = await api('/api/schedule/preview');
  if (!result.ok) {
    toast(errorMessage(result.error, result));
    return;
  }

  state.schedule.items = [...(result.items || [])]
    .sort((left, right) => new Date(left.runAt).getTime() - new Date(right.runAt).getTime());
  renderScheduleTaskOptions();
  renderScheduleItems();

  fields.scheduleModal.hidden = false;
}

function renderScheduleTaskOptions() {
  const taskTypes = new Map();
  for (const item of state.schedule.items) {
    const taskId = item.taskId || 'task';
    if (!taskTypes.has(taskId)) taskTypes.set(taskId, scheduleTaskTypeText(taskId, item.label));
  }

  if (state.schedule.taskId !== 'all' && !taskTypes.has(state.schedule.taskId)) {
    state.schedule.taskId = 'all';
  }

  fields.scheduleTaskFilter.replaceChildren(new Option(t('Todas'), 'all'));
  for (const [taskId, label] of [...taskTypes.entries()].sort((left, right) => left[1].localeCompare(right[1], 'es'))) {
    fields.scheduleTaskFilter.add(new Option(label, taskId));
  }
  fields.scheduleTaskFilter.value = state.schedule.taskId;
  fields.scheduleStatusFilter.value = state.schedule.status;
}

function renderScheduleItems() {
  fields.scheduleList.innerHTML = '';
  const visibleItems = state.schedule.items.filter((item) => (
    (state.schedule.status === 'all' || scheduleFilterStatus(item.status) === state.schedule.status)
    && (state.schedule.taskId === 'all' || (item.taskId || 'task') === state.schedule.taskId)
  ));

  if (!visibleItems.length) {
    fields.scheduleList.innerHTML = html`<p class="muted">${state.schedule.items.length
      ? t('No hay ejecuciones que coincidan con los filtros.')
      : t('No hay ejecuciones programadas.')}</p>`;
    return;
  }

  for (const item of visibleItems) {
    const row = document.createElement('div');
    row.className = `schedule-item schedule-${item.taskId || 'task'} schedule-${item.status || 'pending'}`;
    row.innerHTML = html`
      <div>
        <strong>${escapeHtml(item.label || t('Tarea'))}</strong>
        <span>${escapeHtml(item.detail || '')}</span>
      </div>
      <div class="schedule-time">
        <strong>${formatTime(item.runAt)}</strong>
        <span class="schedule-badge schedule-badge-${item.status || 'pending'}">${scheduleStatusText(item.status)}</span>
      </div>
    `;
    fields.scheduleList.append(row);
  }
}

function scheduleFilterStatus(status) {
  if (status === 'done') return 'done';
  if (status === 'failed') return 'failed';
  return 'pending';
}

function scheduleTaskTypeText(taskId, fallback = t('Tarea')) {
  return ({
    creality: t('Check-in diario'),
    finishPrint: t('Enviar una impresión'),
    modelDownloads: t('Descarga de diseños'),
    comments: t('Comentarios'),
    modelBoosts: t('Impulsar diseños'),
    modelLikes: t('Dar me gusta'),
    madeToShine: 'Made to Shine',
    modelCollections: t('Añadir a la colección')
  })[taskId] || fallback || t('Tarea');
}

async function runCheckinWithProgress() {
  await runWithProgress({
    title: t('Check-in diario'),
    steps: [t('Abriendo el navegador...'), t('Haciendo check-in'), t('Resultado')],
    activeMessage: t('Accediendo al perfil y realizando el check-in...'),
    endpoint: '/api/tasks/creality/run'
  });
}

async function loadModelCategories() {
  if (state.modelCategories.available.length) {
    renderModelCategoryOptions();
    return;
  }

  const result = await api('/api/tasks/model-downloads/categories');
  if (!result.ok) {
    toast(result.message || result.error || t('No se pudieron cargar las categorías del catálogo.'));
    return;
  }
  state.modelCategories.available = Array.isArray(result.categories) ? result.categories : [];
  const availableNames = new Set(state.modelCategories.available.map((category) => category.name));
  state.modelCategories.selected = state.modelCategories.selected.filter((name) => availableNames.has(name));
  renderModelCategoryOptions();
}

function renderModelCategoryOptions() {
  if (!fields.modelsCategoryOptions || !fields.modelsCategorySummary) return;
  fields.modelsCategoryOptions.innerHTML = state.modelCategories.available.map((category, index) => {
    const checked = state.modelCategories.selected.includes(category.name) ? ' checked' : '';
    return html`
      <label class="models-category-option" for="models-category-${index}">
        <input id="models-category-${index}" type="checkbox" value="${escapeHtml(category.name)}"${checked}>
        <span>${escapeHtml(category.name)}</span>
      </label>
    `;
  }).join('');
  renderModelCategorySummary();
}

function renderModelCategorySummary() {
  const count = state.modelCategories.selected.length;
  fields.modelsCategorySummary.textContent = count === 0
    ? t('Todas las categorías')
    : count === 1
      ? state.modelCategories.selected[0]
      : t`${count} categorías seleccionadas`;
}

async function runModelsWithProgress() {
  if (!(await saveConfig({ includeModels: true }))) return;
  fields.modelsConfigModal.hidden = true;
  await runWithProgress({
    title: t('Descubrir diseños'),
    steps: [t('Abriendo el catálogo...'), t('Descargando diseños'), t('Resultado')],
    activeMessage: t('Buscando modelos nuevos y descargando archivos...'),
    endpoint: '/api/tasks/model-downloads/run',
    body: { test: true },
    after: async () => loadDesigns(1)
  });
}

async function runLikesWithProgress() {
  const button = $('#run-likes-now');
  if (button.disabled) return;
  if (!(await saveConfig({ includeLikes: true }))) return;
  button.disabled = true;
  fields.likesConfigModal.hidden = true;
  try {
    await runWithProgress({
      title: t('Dar me gusta'),
      steps: [t('Abriendo el diseño...'), t('Marcando me gusta'), t('Resultado')],
      activeMessage: t('Buscando un diseño y marcándolo con me gusta...'),
      endpoint: '/api/tasks/model-likes/run',
      body: { test: true },
      after: async () => loadDesigns(state.designs.page)
    });
  } finally {
    button.disabled = state.scheduler?.running === true;
  }
}

async function runCollectionsWithProgress() {
  const button = $('#run-collections-now');
  if (button.disabled || !(await saveConfig({ includeCollections: true }))) return;
  button.disabled = true;
  fields.collectionsConfigModal.hidden = true;
  try {
    await runWithProgress({
      title: t('Añadir a la colección'),
      steps: [t('Comprobando la colección...'), t('Guardando el diseño por API'), t('Resultado')],
      activeMessage: t('Buscando un diseño pendiente y comprobando su recompensa...'),
      endpoint: '/api/tasks/model-collections/run',
      body: {},
      after: async () => loadDesigns(state.designs.page)
    });
  } finally { button.disabled = state.scheduler?.running === true; }
}

async function runWithProgress({ title, steps, activeMessage, endpoint, body, after }) {
  fields.runProgressModal.hidden = false;
  $('#run-progress-title').textContent = title;
  $('#progress-open').textContent = steps[0];
  $('#progress-checkin').textContent = steps[1];
  $('#progress-result').textContent = steps[2];
  setProgress('open', 'active');
  setProgress('checkin', 'pending');
  setProgress('result', 'pending');
  $('#progress-message').textContent = t('Preparando ejecución manual...');

  await pause(500);
  setProgress('open', 'done');
  setProgress('checkin', 'active');
  $('#progress-message').textContent = activeMessage;

  const result = await api(endpoint, { method: 'POST', body });

  setProgress('checkin', result.ok ? 'done' : 'error');
  setProgress('result', result.ok ? 'done' : 'error');
  $('#progress-message').textContent = result.ok
    ? result.message || result.result?.message || t('Ejecución terminada correctamente.')
    : result.message || result.error || t('La ejecución ha fallado.');
  await refresh();
  if (result.ok && after) await after();
}

async function openCrealityViewer() {
  const viewer = window.open('about:blank', '_blank');
  if (!viewer) {
    toast(t('El navegador ha bloqueado la ventana emergente. Permite popups para abrir el visor remoto.'));
    return;
  }

  viewer.document.write(html('<!doctype html><title>CC Tools</title><body style="margin:0;background:#0b0d10;color:#f4f7f6;font-family:system-ui;display:grid;place-items:center;height:100vh">Preparando Creality Cloud...</body>'));

  const viewerWarmup = fetch(appUrl(`/novnc/vnc.html?preflight=${Date.now()}`), {
    cache: 'no-store',
    credentials: 'same-origin'
  }).catch(() => null);
  const result = await api('/api/tasks/creality/login/open', { method: 'POST' });
  if (result.ok) {
    await viewerWarmup;
    const viewerUrl = remoteBrowserUrl(result.url);
    viewer.location.href = viewerUrl;
    retryViewerConnection(viewer, viewerUrl);
    toast(t('Creality Cloud abierto en el visor remoto.'));
  } else {
    viewer.close();
    toast(result.error);
  }
}

function showView(view) {
  state.activeView = view;
  for (const section of $$('.view')) {
    section.classList.toggle('is-visible', section.id === `view-${view}`);
  }
  for (const button of ['home', 'designs', 'settings', 'logs']) {
    $(`#nav-${button}`)?.classList.toggle('is-active', button === view);
  }
  if (view === 'logs') {
    refreshLiveCounters().catch(() => {});
  }
}

function retryViewerConnection(viewer, url) {
  let checks = 0;
  let reloads = 0;
  let lastReloadAt = 0;

  const checkConnection = () => {
    if (viewer.closed) return;
    checks += 1;
    try {
      const status = viewer.document.querySelector('#noVNC_status')?.textContent?.trim() || '';
      const stalled = /conectando|connecting|desconectado|disconnected|fall[oó]|failed|error/i.test(status);
      if (!stalled) return;

      const now = Date.now();
      if (reloads < 2 && now - lastReloadAt >= 5000) {
        const retryUrl = new URL(url, window.location.href);
        retryUrl.searchParams.set('retry', String(now));
        reloads += 1;
        lastReloadAt = now;
        viewer.location.replace(retryUrl.href);
      }
    } catch {
      // The viewer may still be navigating; keep checking until its document is available.
    }

    if (checks < 10) window.setTimeout(checkConnection, 2500);
  };

  window.setTimeout(checkConnection, 4000);
}

function showSettingsTab(tab) {
  state.activeSettingsTab = tab;
  for (const button of $$('.tab-button')) {
    button.classList.toggle('is-active', button.dataset.tab === tab);
  }
  for (const panel of $$('.tab-panel')) {
    panel.classList.toggle('is-visible', panel.id === `tab-${tab}`);
  }
}

function render() {
  renderMadeToShine(state.config, state.madeToShine, { api, refresh });
  const checkin = state.config.tasks.creality;
  const finishPrint = state.config.tasks.finishPrint;
  const models = state.config.tasks.modelDownloads;
  const comments = state.config.tasks.comments;
  const boosts = state.config.tasks.modelBoosts;
  const likes = state.config.tasks.modelLikes;
  const collections = state.config.tasks.modelCollections;
  renderPointsCounter(state.config.points || {});
  renderShopGoal(state.config.shopGoal || {});
  renderShopOrders(state.config.shopOrders || {});
  renderCrealityProfile(state.config.crealityProfile || {});
  renderFavoriteProfiles(state.config.crealityFavorites || []);
  renderDesignFavoriteAuthorFilter(effectiveFavoriteAuthors(state.config));

  renderLastExecution(fields.lastRun, checkin);
  fields.crealityEnabled.checked = checkin.enabled;
  fields.windowStart.value = checkin.windowStart;
  fields.windowEnd.value = checkin.windowEnd;
  renderTimezoneOptions(state.config.timezone || checkin.timezone || 'Europe/Madrid');
  fields.sessionAutoLogin.checked = state.config.crealitySession?.autoLoginEnabled === true;
  fields.sessionLanguage.value = state.config.interface?.language || 'auto';
  renderDailyCounters();

  renderLastExecution(fields.finishPrintLastRun, finishPrint);
  fields.finishPrintEnabled.checked = finishPrint.enabled;
  fields.finishPrintEnabled.disabled = false;
  fields.finishPrintEnabled.closest('label').title = t('Activar envío de impresiones');
  renderLastExecution(fields.modelsLastRun, models);
  fields.modelsEnabled.checked = models.enabled;
  fields.modelsWindowStart.value = models.windowStart;
  fields.modelsWindowEnd.value = models.windowEnd;
  fields.modelsDailyLimit.value = Math.max(0, Math.min(10, Number(models.dailyLimit) || 0));
  fields.modelsMinInterval.value = Math.max(10, Number(models.minIntervalMinutes) || 10);
  fields.modelsDownloadsPath.value = state.runtimePaths.downloads || 'data/temp-downloads';
  fields.modelsCleanupHours.value = Math.min(168, Math.max(1, Number(models.cleanupAfterHours) || 1));
  fields.modelsPrioritizeFavorites.checked = models.prioritizeFavorites !== false;
  state.modelCategories.selected = Array.isArray(models.catalogCategories)
    ? [...models.catalogCategories]
    : [];
  renderModelCategoryOptions();
  renderLastExecution(fields.commentsLastRun, comments);
  fields.commentsEnabled.checked = comments.enabled;
  fields.commentsWindowStart.value = comments.windowStart || '08:00';
  fields.commentsWindowEnd.value = comments.windowEnd || '20:00';
  fields.commentsPrioritizeFavorites.checked = comments.prioritizeFavorites !== false;
  fields.commentsImageLimit.value = Math.min(5, Math.max(0, Number(comments.imageDailyLimit) || 0));
  fields.commentsTextLimit.value = Math.min(1, Math.max(0, Number(comments.textDailyLimit) || 0));
  fields.commentsMinInterval.value = Math.max(10, Number(comments.minIntervalMinutes) || 10);
  renderLastExecution(fields.boostsLastRun, boosts);
  fields.boostsEnabled.checked = boosts.enabled;
  fields.boostsWindowStart.value = boosts.windowStart || '08:00';
  fields.boostsWindowEnd.value = boosts.windowEnd || '12:00';
  fields.boostsFavoritesOnly.checked = true;
  $('#run-boosts-now').disabled = Math.max(0, Number(boosts.availableBoosts) || 0) <= 0
    || Math.max(0, Number(state.dailyCounters.modelBoosts) || 0) >= 1;
  renderLastExecution(fields.likesLastRun, likes);
  fields.likesEnabled.checked = likes.enabled;
  fields.likesWindowStart.value = likes.windowStart;
  fields.likesWindowEnd.value = likes.windowEnd;
  fields.likesPrioritizeFavorites.checked = likes.prioritizeFavorites !== false;
  $('#run-likes-now').disabled = state.scheduler?.running === true;
  renderLastExecution(fields.collectionsLastRun, collections);
  fields.collectionsEnabled.checked = collections.enabled;
  fields.collectionsWindowStart.value = collections.windowStart;
  fields.collectionsWindowEnd.value = collections.windowEnd;
  fields.collectionsPrioritizeFavorites.checked = collections.prioritizeFavorites !== false;
  $('#run-collections-now').disabled = state.scheduler?.running === true;
  renderDailyCounters();
  renderNextExecutions();

  fields.telegramEnabled.checked = state.config.telegram.enabled;
  fields.telegramChat.value = state.config.telegram.chatId || '';
  fields.telegramToken.placeholder = state.config.telegram.botToken ? state.config.telegram.botToken : '';
  fields.notifySuccess.checked = state.config.telegram.notifyOnSuccess !== false;
  fields.notifyError.checked = state.config.telegram.notifyOnError !== false;
  fields.notifyDesignDownload.checked = state.config.telegram.notifyOnDesignDownload !== false;
  fields.notifyDesignError.checked = state.config.telegram.notifyOnDesignError !== false;
  fields.notifyModelLike.checked = state.config.telegram.notifyOnModelLike !== false;
  fields.notifyModelLikeError.checked = state.config.telegram.notifyOnModelLikeError !== false;
  fields.notifyMadeToShine.checked = state.config.telegram.notifyOnMadeToShine !== false;
  fields.notifyMadeToShineError.checked = state.config.telegram.notifyOnMadeToShineError !== false;
  fields.notifyModelCollection.checked = state.config.telegram.notifyOnModelCollection !== false;
  fields.notifyModelCollectionError.checked = state.config.telegram.notifyOnModelCollectionError !== false;
  fields.notifyFinishPrint.checked = state.config.telegram.notifyOnFinishPrint !== false;
  fields.notifyFinishPrintError.checked = state.config.telegram.notifyOnFinishPrintError !== false;
  fields.notifyComment.checked = state.config.telegram.notifyOnComment !== false;
  fields.notifyCommentError.checked = state.config.telegram.notifyOnCommentError !== false;
  fields.notifyModelBoost.checked = state.config.telegram.notifyOnModelBoost !== false;
  fields.notifyModelBoostError.checked = state.config.telegram.notifyOnModelBoostError !== false;
  fields.notifyShopRedemption.checked = state.config.telegram.notifyOnShopRedemption !== false;
  fields.notifyShopRedemptionError.checked = state.config.telegram.notifyOnShopRedemptionError !== false;
  fields.notifyShopOrderShipped.checked = state.config.telegram.notifyOnShopOrderShipped !== false;
  syncNotificationMasters();

  renderRuns();
  renderHealthSummary();
}

function renderNextExecutions() {
  const next = state.nextExecutions || {};
  const checkinCompletedToday = (Number(state.dailyCounters?.creality) || 0) > 0;
  fields.nextRun.textContent = checkinCompletedToday
    ? formatDateOnly(next.creality)
    : formatDate(next.creality);
  fields.finishPrintNextRun.textContent = formatDate(next.finishPrint);
  fields.modelsNextRun.textContent = formatDate(next.modelDownloads);
  fields.commentsNextRun.textContent = formatDate(next.comments);
  fields.boostsNextRun.textContent = formatDate(next.modelBoosts);
  fields.likesNextRun.textContent = formatDate(next.modelLikes);
  fields.collectionsNextRun.textContent = formatDate(next.modelCollections);
}

function renderLastExecution(node, task = {}) {
  node.textContent = formatDate(task.lastRunAt);
  node.classList.toggle('is-success', task.lastStatus === 'success');
  node.classList.toggle('is-error', ['failed', 'error'].includes(task.lastStatus));
}

function renderTimezoneOptions(selectedTimezone = 'Europe/Madrid') {
  const preferred = ['Europe/Madrid', 'Atlantic/Canary', 'UTC'];
  let supported = [];
  try {
    supported = typeof Intl.supportedValuesOf === 'function'
      ? Intl.supportedValuesOf('timeZone')
      : [];
  } catch {
    supported = [];
  }

  const selected = String(selectedTimezone || 'Europe/Madrid');
  const preferredSet = new Set(preferred);
  const allZones = [...new Set([...preferred, selected, ...supported])];
  const remaining = allZones
    .filter((timezone) => !preferredSet.has(timezone))
    .sort((left, right) => left.localeCompare(right));
  fields.sessionTimezone.innerHTML = [
    html`<optgroup label="Zonas habituales">${preferred.map(timezoneOption).join('')}</optgroup>`,
    html`<optgroup label="Todas las zonas">${remaining.map(timezoneOption).join('')}</optgroup>`
  ].join('');
  fields.sessionTimezone.value = selected;
}

function timezoneOption(timezone) {
  return html`<option value="${escapeHtml(timezone)}">${escapeHtml(timezone)}</option>`;
}

function notificationSuccessFields() {
  return [
    fields.notifySuccess,
    fields.notifyDesignDownload,
    fields.notifyModelLike,
    fields.notifyMadeToShine,
    fields.notifyModelCollection,
    fields.notifyFinishPrint,
    fields.notifyComment,
    fields.notifyModelBoost,
    fields.notifyShopRedemption,
    fields.notifyShopOrderShipped
  ];
}

function notificationErrorFields() {
  return [
    fields.notifyError,
    fields.notifyDesignError,
    fields.notifyModelLikeError,
    fields.notifyMadeToShineError,
    fields.notifyModelCollectionError,
    fields.notifyFinishPrintError,
    fields.notifyCommentError,
    fields.notifyModelBoostError,
    fields.notifyShopRedemptionError
  ];
}

function setNotificationGroup(group, checked) {
  for (const field of group) field.checked = checked;
}

function syncNotificationMasters() {
  syncNotificationMaster(fields.notifyAllSuccess, notificationSuccessFields());
  syncNotificationMaster(fields.notifyAllError, notificationErrorFields());
}

function syncNotificationMaster(master, group) {
  const checkedCount = group.filter((field) => field.checked).length;
  master.checked = checkedCount === group.length;
  master.indeterminate = checkedCount > 0 && checkedCount < group.length;
}

function renderPointsCounter(points) {
  const total = typeof points.total === 'number' ? points.total : Number.NaN;
  const hasTotal = Number.isFinite(total);
  const timezone = state.config.timezone || state.config.tasks.creality.timezone || 'Europe/Madrid';
  const today = localDateKey(new Date(), timezone);
  const earnedToday = (Array.isArray(points.transactions) ? points.transactions : [])
    .filter((transaction) => transaction?.date === today && Number(transaction?.amount) > 0)
    .reduce((sum, transaction) => sum + Number(transaction.amount), 0);
  fields.pointsTotal.textContent = hasTotal ? new Intl.NumberFormat(getLocale()).format(total) : '-';
  fields.pointsToday.textContent = `+${new Intl.NumberFormat(getLocale()).format(earnedToday)}`;
  fields.pointsCounter.classList.toggle('is-stale', points.status === 'stale');
  const goal = state.config?.shopGoal || {};
  const goalPoints = Number(goal.points);
  const goalProgress = goal.productId && Number.isFinite(total) && goalPoints > 0
    ? Math.min(100, Math.max(0, total / goalPoints * 100))
    : 0;
  fields.pointsCounter.classList.toggle('has-goal', Boolean(goal.productId && goalPoints > 0));
  fields.pointsGoalProgress.style.width = `${goalProgress}%`;
  const updated = points.updatedAt ? formatDate(points.updatedAt) : t('pendiente de la primera comprobación');
  fields.pointsCounter.title = t`Puntos de Creality Cloud · actualizado ${updated}`;
  fields.pointsCounter.setAttribute(
    'aria-label',
    hasTotal ? t`${total} puntos totales, ${earnedToday} sumados hoy` : t('Puntos pendientes de comprobación')
  );
}

function renderShopGoal(goal = {}) {
  if (!state.shopGoalInitialized) {
    state.selectedShopRegion = goal.productId ? (goal.region || 'ES') : '';
    state.selectedShopProductId = goal.productId || '';
    state.shopGoalInitialized = true;
  }
  const catalog = state.shopCatalog;
  const storedProduct = goal.productId ? {
    id: goal.productId,
    name: goal.name,
    imageUrl: goal.imageUrl,
    points: goal.points,
    available: goal.available !== false
  } : null;
  const options = [...catalog];
  if (storedProduct
    && state.selectedShopProductId === storedProduct.id
    && !options.some((item) => item.id === storedProduct.id)) options.push(storedProduct);
  fields.pointsShopProduct.innerHTML = [
    html('<option value="">Selecciona tu objetivo</option>'),
    ...options.map((product) => html`<option value="${escapeHtml(product.id)}" ${product.id === state.selectedShopProductId ? 'selected' : ''}>${escapeHtml(product.name)} · ${formatPoints(product.points)} puntos${product.available === false ? t(' · No disponible') : ''}</option>`)
  ].join('');
  const selectedRegion = state.shopRegions.find((region) => region.code === state.selectedShopRegion);
  fields.pointsShopRegionValue.innerHTML = selectedRegion ? html`
    ${selectedRegion.imageUrl ? html`<span class="points-shop-region-flag"><img src="${escapeHtml(selectedRegion.imageUrl)}" alt=""></span>` : ''}
    <span>${escapeHtml(selectedRegion.code)}</span>
  ` : html('<span>Región</span>');
  fields.pointsShopRegionMenu.innerHTML = state.shopRegions.map((region) => html`
    <button class="points-shop-region-option" type="button" role="option" data-shop-region="${escapeHtml(region.code)}" aria-selected="${region.code === state.selectedShopRegion}">
      ${region.imageUrl ? html`<span class="points-shop-region-flag"><img src="${escapeHtml(region.imageUrl)}" alt=""></span>` : html('<span class="points-shop-region-image-placeholder"></span>')}
      <span>${escapeHtml(region.code)}</span>
    </button>
  `).join('');
  const selected = options.find((item) => item.id === state.selectedShopProductId)
    || (state.selectedShopProductId === storedProduct?.id ? storedProduct : null);
  const scheduledForSelected = Boolean(goal.enabled
    && selected
    && goal.productId === selected.id
    && (goal.region || 'ES') === (state.selectedShopRegion || 'ES'));
  const currentPoints = Number(state.config?.points?.total);
  const requiredPoints = Number(selected?.points);
  const goalProgress = scheduledForSelected && Number.isFinite(currentPoints) && requiredPoints > 0
    ? Math.min(100, Math.max(0, currentPoints / requiredPoints * 100))
    : 0;
  const goalProgressLabel = `${Math.round(goalProgress)}%`;
  fields.programPointsShopGoal.disabled = !selected || selected.available === false || !state.selectedShopRegion;
  fields.pointsShopProductPreview.hidden = !selected;
  fields.pointsShopProductPreview.innerHTML = selected ? html`
    ${selected.imageUrl ? html`<img src="${escapeHtml(selected.imageUrl)}" alt="">` : html('<span class="points-shop-product-placeholder"></span>')}
    <div class="points-shop-product-preview-details">
      <strong>${escapeHtml(selected.name)}</strong>
      ${scheduledForSelected ? html`
        <div class="points-shop-goal-progress" role="progressbar" aria-label="Progreso del objetivo" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(goalProgress)}">
          <span class="points-shop-goal-progress-fill" style="width: ${goalProgress}%"></span>
          <span class="points-shop-goal-progress-label">${goalProgressLabel}</span>
          <span class="points-shop-goal-progress-points ${goalProgress > 50 ? 'is-over-half' : ''}">${formatPoints(selected.points)} puntos</span>
        </div>
      ` : ''}
      ${scheduledForSelected ? '' : html`<span class="points-shop-product-points">${formatPoints(selected.points)} puntos</span>`}
    </div>
    ${scheduledForSelected ? html`
      <div class="points-shop-schedule-actions">
        <span class="points-shop-scheduled-icon" title="Canje programado" aria-label="Canje programado"><svg viewBox="0 0 512 512" aria-hidden="true"><path d="M256 512A256 256 0 1 0 256 0a256 256 0 1 0 0 512zM232 120c0-13.3 10.7-24 24-24s24 10.7 24 24V243.2l71.1 47.4c11 7.4 14 22.3 6.7 33.3s-22.3 14-33.3 6.7l-81.8-54.5c-6.7-4.5-10.7-12-10.7-20V120z"/></svg></span>
        <button class="points-shop-cancel-goal" type="button" data-cancel-shop-goal title="Eliminar programación" aria-label="Eliminar programación del canje"><svg viewBox="0 0 448 512" aria-hidden="true"><path d="M135.2 17.7L128 32H32C14.3 32 0 46.3 0 64S14.3 96 32 96H416c17.7 0 32-14.3 32-32S433.7 32 416 32H320l-7.2-14.3C307.4 6.8 296.3 0 284.2 0H163.8c-12.1 0-23.2 6.8-28.6 17.7zM416 128H32L53.2 467c1.6 25.3 22.6 45 48 45H346.8c25.4 0 46.5-19.7 48-45L416 128z"/></svg></button>
      </div>
    ` : ''}
  ` : '';
  const status = goal.productId ? shopGoalStatusText(goal) : '';
  fields.pointsShopGoalStatus.hidden = !status;
  fields.pointsShopGoalStatus.textContent = status;
}

function renderShopOrders(value = {}) {
  const orders = (Array.isArray(value.items) ? value.items : []).filter((order) => !order.archived);
  if (!orders.length) {
    const message = value.lastStatus === 'error'
      ? t('No se pudieron actualizar los pedidos. Se conservará la última información disponible.')
      : t('No hay pedidos pendientes de seguimiento.');
    fields.pointsShopOrdersList.innerHTML = html`<p class="points-shop-orders-empty">${escapeHtml(message)}</p>`;
    return;
  }

  fields.pointsShopOrdersList.innerHTML = orders.map((order) => html`
    <article class="points-shop-order is-${escapeHtml(order.statusKind || 'neutral')}">
      ${order.imageUrl
        ? html`<img class="points-shop-order-image" src="${escapeHtml(order.imageUrl)}" alt="">`
        : html('<span class="points-shop-order-image points-shop-order-image-placeholder"></span>')}
      <div class="points-shop-order-details">
        <strong>${escapeHtml(order.title)}</strong>
        <span class="points-shop-order-price"><img src="assets/points.png" alt="">${formatPoints(order.points)} puntos</span>
        ${order.statusKind === 'available' && order.useUrl
          ? html`<a class="points-shop-order-status points-shop-order-status-link" href="${escapeHtml(order.useUrl)}" target="_blank" rel="noopener noreferrer" title="Usar ahora">
              <span>${escapeHtml(t(order.status))}</span>
              <svg viewBox="0 0 512 512" aria-hidden="true"><path d="M320 0c-17.7 0-32 14.3-32 32s14.3 32 32 32H402.7L201.4 265.4c-12.5 12.5-12.5 32.8 0 45.3s32.8 12.5 45.3 0L448 109.3V192c0 17.7 14.3 32 32 32s32-14.3 32-32V32c0-17.7-14.3-32-32-32H320zM80 32C35.8 32 0 67.8 0 112V432c0 44.2 35.8 80 80 80H400c44.2 0 80-35.8 80-80V320c0-17.7-14.3-32-32-32s-32 14.3-32 32V432c0 8.8-7.2 16-16 16H80c-8.8 0-16-7.2-16-16V112c0-8.8 7.2-16 16-16H192c17.7 0 32-14.3 32-32s-14.3-32-32-32H80z"/></svg>
            </a>`
          : html`<span class="points-shop-order-status">${escapeHtml(t(order.status))}</span>`}
      </div>
      ${order.statusKind === 'shipped' ? html`
        <button class="points-shop-order-archive" type="button" data-archive-shop-order="${escapeHtml(order.id)}" title="Archivar pedido" aria-label="Archivar ${escapeHtml(order.title)}">
          <svg viewBox="0 0 448 512" aria-hidden="true"><path d="M438.6 105.4c12.5 12.5 12.5 32.8 0 45.3l-256 256c-12.5 12.5-32.8 12.5-45.3 0l-128-128c-12.5-12.5-12.5-32.8 0-45.3s32.8-12.5 45.3 0L160 338.7 393.4 105.4c12.5-12.5 32.8-12.5 45.3 0z"/></svg>
        </button>
      ` : ''}
      ${order.statusKind === 'available' || order.status === 'Cancelado' ? html`
        <button class="points-shop-order-dismiss" type="button" data-dismiss-shop-order="${escapeHtml(order.id)}" title="Eliminar del seguimiento" aria-label="Eliminar ${escapeHtml(order.title)} del seguimiento">
          <svg viewBox="0 0 448 512" aria-hidden="true"><path d="M135.2 17.7L128 32H32C14.3 32 0 46.3 0 64S14.3 96 32 96H416c17.7 0 32-14.3 32-32S433.7 32 416 32H320l-7.2-14.3C307.4 6.8 296.3 0 284.2 0H163.8c-12.1 0-23.2 6.8-28.6 17.7zM416 128H32L53.2 467c1.6 25.3 22.6 45 48 45H346.8c25.4 0 46.5-19.7 48-45L416 128z"/></svg>
        </button>
      ` : ''}
    </article>
  `).join('');
}

function setShopRegionMenu(open) {
  const shouldOpen = Boolean(open);
  fields.pointsShopRegionMenu.hidden = !shouldOpen;
  fields.pointsShopRegionTrigger.setAttribute('aria-expanded', String(shouldOpen));
}

function shopGoalStatusText(goal) {
  if (goal.lastStatus === 'submitting') return t('Canje iniciado. Si se interrumpió, revisa los pedidos de Creality Cloud antes de volver a pulsar Programar.');
  if (goal.lastStatus === 'paused') return goal.lastMessage || t('Canje pausado. Revisa los pedidos antes de volver a pulsar Programar.');
  if (goal.lastStatus === 'success') return t`Canje completado el ${formatDate(goal.redeemedAt)}.`;
  if (goal.lastStatus === 'unavailable') return t('Objetivo no disponible temporalmente. Se volverá a comprobar.');
  if (goal.lastStatus === 'error') return t`Último intento: ${goal.lastMessage || t('no se pudo completar el canje')}`;
  if (goal.enabled) return '';
  return '';
}

function renderCrealityProfile(profile = {}) {
  const name = String(profile.name || '').trim();
  const avatarUrl = String(profile.avatarUrl || '').trim();
  const userId = String(profile.userId || '').trim();
  const explicitSession = state.config?.crealitySession?.authenticated;
  const sessionClosedByHealth = state.healthMetrics?.reasonCode === 'LOGIN_REQUIRED';
  const sessionOpen = typeof explicitSession === 'boolean'
    ? explicitSession && !sessionClosedByHealth
    : Boolean(userId) && !sessionClosedByHealth;
  const sessionLabel = sessionOpen ? t('Abierta') : t('Cerrada');
  fields.crealitySessionIndicator.classList.toggle('is-open', sessionOpen);
  fields.crealitySessionIndicator.title = t`Sesión: ${sessionLabel}`;
  fields.crealityUserAvatar.title = t`${name || t('Usuario de Creality Cloud')} · Sesión ${sessionLabel.toLocaleLowerCase('es-ES')}`;
  fields.crealityUserAvatar.setAttribute('aria-label', name
    ? t`Usuario de Creality Cloud: ${name}. Sesión ${sessionLabel.toLocaleLowerCase('es-ES')}`
    : t`Usuario de Creality Cloud. Sesión ${sessionLabel.toLocaleLowerCase('es-ES')}`);
  const priority = profileHasPriority(state.config, userId);
  renderPriorityAvatar(fields.crealityUserAvatar, priority);
  if (priority) {
    fields.crealityUserAvatar.title += ` · ${t('Miembro con prioridad')}`;
    fields.crealityUserAvatar.setAttribute('aria-label', `${fields.crealityUserAvatar.getAttribute('aria-label')}. ${t('Miembro con prioridad')}`);
  }
  if (userId) {
    fields.crealityProfileLink.href = `https://www.crealitycloud.com/es/user/${encodeURIComponent(userId)}`;
    fields.crealityProfileLink.removeAttribute('aria-disabled');
  } else {
    fields.crealityProfileLink.removeAttribute('href');
    fields.crealityProfileLink.setAttribute('aria-disabled', 'true');
  }
  if (!avatarUrl) {
    fields.crealityUserAvatarImage.hidden = true;
    fields.crealityUserAvatarImage.removeAttribute('src');
    fields.crealityUserAvatarFallback.removeAttribute('hidden');
    return;
  }
  if (fields.crealityUserAvatarImage.src !== avatarUrl) {
    fields.crealityUserAvatarImage.src = avatarUrl;
  }
  fields.crealityUserAvatarImage.hidden = false;
  fields.crealityUserAvatarFallback.setAttribute('hidden', '');
}

function renderFavoriteProfiles(profiles = []) {
  const orderedProfiles = [...profiles].sort((a, b) => Number(String(b.userId) === DEFAULT_FAVORITE_USER_ID) - Number(String(a.userId) === DEFAULT_FAVORITE_USER_ID));
  const cards = orderedProfiles.map((profile) => {
    const name = String(profile.name || t('Perfil de Creality Cloud')).trim();
    const initial = name.charAt(0).toLocaleUpperCase('es-ES') || '?';
    const avatar = profile.avatarUrl
      ? html`<img src="${escapeHtml(profile.avatarUrl)}" alt="" loading="lazy">`
      : '';
    const isDefault = profile.isDefault || String(profile.userId || '') === DEFAULT_FAVORITE_USER_ID;
    const remove = isDefault
      ? html('<button class="favorite-profile-default" type="button" title="Perfil favorito predeterminado" aria-label="Perfil favorito predeterminado"><svg viewBox="0 0 512 512" aria-hidden="true"><path d="M241 87.1l15 20.7 15-20.7C296 52.5 336.2 32 378.9 32 452.4 32 512 91.6 512 165.1l0 2.6c0 112.2-139.9 242.5-212.9 298.2-12.4 9.4-27.6 14.1-43.1 14.1s-30.8-4.6-43.1-14.1C139.9 410.2 0 279.9 0 167.7l0-2.6C0 91.6 59.6 32 133.1 32 175.8 32 216 52.5 241 87.1z"/></svg></button>')
      : html`<button class="favorite-profile-remove" type="button" data-remove-favorite="${escapeHtml(profile.userId)}" title="Eliminar de favoritos" aria-label="Eliminar ${escapeHtml(name)} de favoritos"><svg viewBox="0 0 448 512" aria-hidden="true"><path d="M135.2 17.7L128 32H32C14.3 32 0 46.3 0 64S14.3 96 32 96H416c17.7 0 32-14.3 32-32s-14.3-32-32-32H320l-7.2-14.3C307.4 6.8 296.3 0 284.2 0H163.8c-12.1 0-23.2 6.8-28.6 17.7zM416 128H32L53.2 467c1.6 25.3 22.6 45 48 45H346.8c25.4 0 46.5-19.7 48-45L416 128z"/></svg></button>`;
    const status = favoriteIndexStatus(profile.indexStatus);
    const indexedCount = Math.max(0, Number(profile.indexedModelCount) || 0);
    const lastIndexed = profile.lastModelIndexedAt ? formatShortDate(profile.lastModelIndexedAt) : '-';
    return html`<article class="favorite-profile-card">
      <a class="favorite-profile-link" href="${escapeHtml(profile.profileUrl)}" target="_blank" rel="noreferrer">
        <span class="favorite-profile-avatar"><span>${escapeHtml(initial)}</span>${avatar}</span>
        <span class="favorite-profile-identity"><strong>${escapeHtml(name)}</strong><small>ID ${escapeHtml(profile.userId)}</small></span>
      </a>
      <div class="favorite-profile-metrics" aria-label="Estado del índice">
        <span class="favorite-profile-metric"><small>Estado</small><strong class="favorite-index-status is-${escapeHtml(status.key)}">${escapeHtml(status.label)}</strong></span>
        <span class="favorite-profile-metric"><small>Diseños</small><strong>${indexedCount}</strong></span>
        <span class="favorite-profile-metric"><small>Último diseño</small><strong>${escapeHtml(lastIndexed)}</strong></span>
      </div>
      ${remove}
    </article>`;
  });
  const defaultIndex = orderedProfiles.findIndex(profile => String(profile.userId) === DEFAULT_FAVORITE_USER_ID);
  cards.splice(defaultIndex + 1, 0, communityCard(state.config || {}));
  fields.favoriteProfilesList.innerHTML = cards.join('');
  communityUi.render();
  renderDesignFavoriteAuthorFilter(effectiveFavoriteAuthors(state.config || {}));

  for (const image of fields.favoriteProfilesList.querySelectorAll('img')) {
    image.addEventListener('error', () => { image.hidden = true; });
  }
}

function favoriteIndexStatus(value) {
  return ({
    pending: { key: 'pending', label: t('Pendiente') },
    syncing: { key: 'syncing', label: t('Indexando') },
    ready: { key: 'ready', label: t('Actualizado') },
    empty: { key: 'ready', label: t('Sin diseños') },
    error: { key: 'error', label: 'Error' }
  })[value] || { key: 'pending', label: t('Pendiente') };
}

async function addFavoriteProfile() {
  const url = fields.favoriteProfileUrl.value.trim();
  if (!url) {
    toast(t('Introduce la URL del perfil de Creality Cloud.'));
    return;
  }

  const button = $('#add-favorite-profile');
  button.disabled = true;
  try {
    const result = await api('/api/creality/favorites', { method: 'POST', body: { url } });
    if (!result.ok) {
      toast(errorMessage(result.error, result));
      return;
    }
    state.config.crealityFavorites = result.favorites;
    fields.favoriteProfileUrl.value = '';
    renderFavoriteProfiles(result.favorites);
    toast(t('Perfil añadido a favoritos.'));
  } finally {
    button.disabled = false;
  }
}

async function refreshFavoriteProfiles() {
  const button = $('#refresh-favorite-profiles');
  setFavoriteRefreshButtonLoading(true, 'Iniciando...');
  let started = false;
  try {
    const result = await api('/api/creality/favorites/refresh', { method: 'POST' });
    if (!result.ok) {
      toast(errorMessage(result.error, result));
      return;
    }
    state.config.crealityFavorites = result.favorites || [];
    state.favoriteProfilesRefreshRunning = true;
    renderFavoriteProfiles(state.config.crealityFavorites);
    started = true;
    setFavoriteRefreshButtonLoading(true);
    startFavoriteRefreshPolling();
    toast(result.alreadyRunning
      ? t('La actualización de perfiles continúa en segundo plano.')
      : t('Actualización de perfiles iniciada en segundo plano.'));
  } finally {
    if (!started) setFavoriteRefreshButtonLoading(false);
  }
}

function startFavoriteRefreshPolling() {
  if (favoriteRefreshPollTimer) clearInterval(favoriteRefreshPollTimer);
  favoriteRefreshPollCount = 0;

  const poll = async () => {
    favoriteRefreshPollCount += 1;
    const result = await api('/api/status');
    if (!result.ok) return;

    const profiles = result.config?.crealityFavorites || [];
    state.config.crealityFavorites = profiles;
    renderFavoriteProfiles(profiles);
    const active = result.favoriteProfilesRefreshRunning === true;
    state.favoriteProfilesRefreshRunning = active;
    setFavoriteRefreshButtonLoading(active);
    if (!active || favoriteRefreshPollCount >= 600) {
      clearInterval(favoriteRefreshPollTimer);
      favoriteRefreshPollTimer = null;
      setFavoriteRefreshButtonLoading(false);
    }
  };

  favoriteRefreshPollTimer = setInterval(poll, 3000);
  poll().catch(() => {});
}

function setFavoriteRefreshButtonLoading(loading, label = 'Actualizando...') {
  const button = $('#refresh-favorite-profiles');
  button.disabled = loading;
  button.textContent = loading ? label : t('Actualizar');
  button.setAttribute('aria-busy', String(loading));
}

function setCrealityUserMenu(open) {
  fields.crealityUserMenu.hidden = !open;
  fields.crealityUserAvatar.setAttribute('aria-expanded', String(open));
  if (open) {
    fields.crealityUserMenu.querySelector('[role="menuitem"]:not([aria-disabled="true"])')?.focus();
  }
}

function renderPointsHistory(points = {}) {
  const timezone = state.config?.timezone || state.config?.tasks?.creality?.timezone || 'Europe/Madrid';
  const transactions = Array.isArray(points.transactions) ? points.transactions : [];
  const { periods, currentKey } = buildPointPeriods(state.pointsHistory.unit, state.pointsHistory.offset, timezone);
  const availableKeys = new Set(periods.map((period) => period.key));
  const selectedKey = availableKeys.has(state.pointsHistory.selectedKey)
    ? state.pointsHistory.selectedKey
    : currentKey;
  state.pointsHistory.selectedKey = selectedKey;
  const totals = Object.fromEntries(periods.map((period) => [period.key, 0]));
  const byTask = new Map();
  const legacyDoubleCheckins = legacyDoubleCheckinKeys(transactions);
  for (const transaction of transactions) {
    const amount = Number(transaction?.amount) || 0;
    const period = periods.find((candidate) => candidate.key === pointPeriodKey(transaction?.date, state.pointsHistory.unit));
    if (amount <= 0 || !period) continue;
    totals[period.key] += amount;
    if (period.key !== selectedKey) continue;
    const occurrenceKey = pointTransactionOccurrenceKey(transaction);
    const storedTask = legacyDoubleCheckins.has(occurrenceKey)
      && !transaction.sourceType
      && pointsTaskLabel(transaction.type) === t('Descargas realizadas')
      ? t('Check-in diario')
      : transaction.type || transaction.sourceType || t('Otros');
    const task = pointsTaskLabel(storedTask, amount);
    byTask.set(task, (byTask.get(task) || 0) + amount);
  }

  const max = Math.max(1, ...Object.values(totals));
  fields.pointsHistoryChart.innerHTML = periods.map((period) => {
    const amount = totals[period.key];
    const height = Math.max(4, Math.round((amount / max) * 100));
    return html`<div class="points-history-bar ${period.key === currentKey ? 'is-current' : ''} ${period.key === selectedKey ? 'is-selected' : ''}" data-period-key="${escapeHtml(period.key)}" role="button" tabindex="0" title="${escapeHtml(period.title)}: ${formatPoints(amount)} puntos" aria-label="${escapeHtml(period.title)}: ${formatPoints(amount)} puntos">
      <div class="points-history-bar-value">${formatPoints(amount)}</div>
      <span style="height:${height}%"></span>
      <small>${escapeHtml(period.label)}</small>
    </div>`;
  }).join('');

  const rows = limitPointSummaryRows([...byTask.entries()].sort((left, right) => right[1] - left[1]));
  const selectedPeriod = periods.find((period) => period.key === selectedKey) || periods[periods.length - 1];
  fields.pointsSummaryPeriod.innerHTML = html`<span>${escapeHtml(selectedPeriod.label)}</span><strong>+${formatPoints(totals[selectedKey])} pts</strong>`;
  fields.pointsTaskSummary.innerHTML = rows.length
    ? html`<table class="points-summary-table"><tbody>${rows.map(([task, amount]) => html`<tr><th scope="row">${escapeHtml(task)}</th><td>+${formatPoints(amount)}</td></tr>`).join('')}</tbody></table>`
    : html('<p class="muted">Todavía no hay movimientos de puntos disponibles.</p>');
  for (const button of $$('.points-unit-button')) {
    button.classList.toggle('is-active', button.dataset.pointsUnit === state.pointsHistory.unit);
  }
  $('#points-history-next').disabled = state.pointsHistory.offset >= 0;
}

function legacyDoubleCheckinKeys(transactions) {
  const groups = new Map();
  for (const transaction of transactions) {
    if (transaction?.sourceType || Number(transaction?.amount) <= 1) continue;
    const task = pointsTaskLabel(transaction?.type || t('Otros'));
    if (task !== 'Check-in diario' && task !== 'Descargas realizadas') continue;
    const key = pointTransactionOccurrenceKey(transaction);
    const tasks = groups.get(key) || new Set();
    tasks.add(task);
    groups.set(key, tasks);
  }
  return new Set([...groups.entries()]
    .filter(([, tasks]) => tasks.has(t('Check-in diario')) && tasks.has(t('Descargas realizadas')))
    .map(([key]) => key));
}

function pointTransactionOccurrenceKey(transaction = {}) {
  return `${transaction.date || ''}|${transaction.time || ''}|${Number(transaction.amount) || 0}`;
}

function limitPointSummaryRows(rows, maximum = 7) {
  if (rows.length <= maximum) return rows;
  const namedRows = rows.filter(([task]) => task !== 'Otros');
  const visibleRows = namedRows.slice(0, maximum - 1);
  const visibleTasks = new Set(visibleRows.map(([task]) => task));
  const otherAmount = rows.reduce((total, [task, amount]) => (
    visibleTasks.has(task) ? total : total + amount
  ), 0);
  return [...visibleRows, [t('Otros'), otherAmount]];
}

function pointsTaskLabel(value, amount = 0) {
  const task = String(value || '').replace(/\s+/g, ' ').trim();
  const normalized = task.toLowerCase();
  if (/^qualified model points reward\b/.test(normalized)) return t('Modelos cualificados');
  if (normalized === 'convert') return t('Conversión');
  if (normalized === 'add a device') return t('Añadir dispositivo');
  if (normalized === 'edit profile') return t('Completar perfil');
  if (normalized === 'upload models') return t('Subida de diseños');
  if (/^add(?: a)? make$/.test(normalized)) return t('Valoración');
  if (/lucky draw|lottery|loter[ií]a|raffle/.test(normalized)) return t('Lotería');
  if (/model has received the support of|ha recibido el apoyo de|support of/.test(normalized) || /^(?:got the support|impulsos|impulsos recibidos)$/.test(normalized)) return t('Impulsos recibidos');
  if (/model has reached \d+ usage|ha alcanzado \d+ usos|reached \d+ usage|^descargas(?: de tus diseños| recibidas)?$/.test(normalized)) return t('Descargas recibidas');
  if (/^download models$|^descargas realizadas$/.test(normalized)) return t('Descargas realizadas');
  if (normalized === 'descarga de diseños') return Number(amount) > 1 ? t('Descargas recibidas') : t('Descargas realizadas');
  if (/download|descarga/.test(normalized)) return t('Descargas realizadas');
  if (/like|me gusta|favorite|favorito/.test(normalized)) return t('Dar me gusta');
  if (/comment|comentario/.test(normalized)) return t('Comentarios');
  if (/finish|print|impres|imprimir/.test(normalized)) return t('Enviar una impresión');
  if (/^model boost$|^impulsos dados$/.test(normalized)) return t('Impulsos dados');
  if (normalized === 'impulsar diseños') return Number(amount) > 1 ? t('Impulsos recibidos') : t('Impulsos dados');
  if (/boost|impuls/.test(normalized)) return t('Impulsos dados');
  if (/check.?in|checkin|registro diario/.test(normalized)) return t('Check-in diario');
  if (/collection|colecci/.test(normalized)) return t('Añadir a la colección');
  return task || t('Otros');
}

function buildPointPeriods(unit, offset, timezone) {
  const today = dateFromKey(localDateKey(new Date(), timezone));
  const currentStart = pointStart(today, unit);
  shiftPointPeriod(currentStart, unit, offset);
  const periods = Array.from({ length: 7 }, (_, index) => {
    const start = new Date(currentStart);
    shiftPointPeriod(start, unit, -(6 - index));
    const key = pointPeriodKey(localDateKey(start, timezone), unit);
    const end = new Date(start);
    shiftPointPeriod(end, unit, 1);
    end.setDate(end.getDate() - 1);
    return {
      key,
      label: pointPeriodLabel(start, unit, timezone),
      title: pointPeriodTitle(start, end, unit, timezone)
    };
  });
  return { periods, currentKey: pointPeriodKey(localDateKey(currentStart, timezone), unit) };
}

function pointPeriodKey(dateValue, unit) {
  if (!dateValue) return '';
  const date = dateFromKey(dateValue);
  return localDateKey(pointStart(date, unit), 'UTC');
}

function pointStart(date, unit) {
  const start = new Date(date);
  if (unit === 'weeks') {
    const day = start.getDay() || 7;
    start.setDate(start.getDate() - day + 1);
  } else if (unit === 'months') {
    start.setDate(1);
  } else if (unit === 'years') {
    start.setMonth(0, 1);
  }
  start.setHours(12, 0, 0, 0);
  return start;
}

function shiftPointPeriod(date, unit, amount) {
  if (unit === 'weeks') date.setDate(date.getDate() + amount * 7);
  else if (unit === 'months') date.setMonth(date.getMonth() + amount);
  else if (unit === 'years') date.setFullYear(date.getFullYear() + amount);
  else date.setDate(date.getDate() + amount);
}

function dateFromKey(value) {
  return new Date(`${value}T12:00:00`);
}

function pointPeriodLabel(start, unit, timezone) {
  let label;
  if (unit === 'years') label = new Intl.DateTimeFormat(getLocale(), { timeZone: timezone, year: 'numeric' }).format(start);
  else if (unit === 'months') label = new Intl.DateTimeFormat(getLocale(), { timeZone: timezone, month: 'short', year: '2-digit' }).format(start).replace('.', '');
  else if (unit === 'weeks') label = new Intl.DateTimeFormat(getLocale(), { timeZone: timezone, day: '2-digit', month: 'short' }).format(start).replace('.', '');
  else label = new Intl.DateTimeFormat(getLocale(), { timeZone: timezone, weekday: 'short', day: 'numeric' }).format(start).replace('.', '');
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function pointPeriodTitle(start, end, unit, timezone) {
  if (unit === 'years') return new Intl.DateTimeFormat(getLocale(), { timeZone: timezone, year: 'numeric' }).format(start);
  if (unit === 'months') return new Intl.DateTimeFormat(getLocale(), { timeZone: timezone, month: 'long', year: 'numeric' }).format(start);
  return `${formatPointsDate(localDateKey(start, timezone), timezone)} - ${formatPointsDate(localDateKey(end, timezone), timezone)}`;
}

function formatPoints(value) {
  return new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 0 }).format(value);
}

function formatPointsDate(date, timezone) {
  return new Intl.DateTimeFormat(getLocale(), { timeZone: timezone, day: '2-digit', month: '2-digit' }).format(new Date(`${date}T12:00:00`));
}

function formatPointsChartDate(date, timezone) {
  return new Intl.DateTimeFormat(getLocale(), { timeZone: timezone, weekday: 'short', day: 'numeric' }).format(new Date(`${date}T12:00:00`)).replace('.', '');
}

function localDateKey(date, timezone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function renderHealthSummary() {
  const health = state.healthMetrics || {};
  const paused = health.state === 'paused';
  const degraded = health.state === 'degraded';
  const sessionRequired = paused && health.reasonCode === 'LOGIN_REQUIRED';
  const status = sessionRequired ? t('Sesión cerrada') : paused ? t('Detenido') : degraded ? t('Intermitente') : t('Activo');
  const pauseDetail = sessionRequired
    ? t('Automatizaciones pausadas hasta que vuelvas a iniciar sesión')
    : paused && health.pausedUntil
    ? t`Hasta ${formatDate(health.pausedUntil)}${health.pauseSource === 'retry-after' ? t(' · indicado por Retry-After') : ''}`
    : paused ? (health.reason || '')
      : degraded ? t('Tasa de éxito inferior al 80%') : t('Automatizaciones disponibles');
  const attempts = Math.max(0, Number(health.attempts) || 0);
  const successes = Math.max(0, Number(health.successes) || 0);
  const incidents = Math.max(0, Number(health.failures) || 0);
  const latestExecution = health.latestExecution || { status: 'none', label: t('Sin datos'), detail: '' };
  const latestDetail = latestExecution.detail ? formatDate(latestExecution.detail) : t('Todavía no hay ejecuciones');

  fields.healthSummary.innerHTML = html`
    <div class="health-cell health-state ${paused ? 'is-paused' : degraded ? 'is-degraded' : 'is-active'}">
      <span>Estado</span><strong>${escapeHtml(status)}</strong><small>${escapeHtml(pauseDetail)}</small>
      ${paused ? html('<button class="health-resume-button" type="button" data-action="resume-automations">Reactivar</button>') : ''}
    </div>
    <div class="health-cell"><span>Éxito · 24 h</span><strong>${successes}/${attempts}</strong><small>${Math.max(0, Number(health.successRate) || 0)}%</small></div>
    <div class="health-cell"><span>Fallos · 24 h</span><strong>${incidents}</strong><small>Ejecuciones no completadas</small></div>
    <div class="health-cell latest-execution is-${escapeHtml(latestExecution.status)}"><span>Última ejecución</span><strong>${escapeHtml(t(latestExecution.label))}</strong><small>${escapeHtml(latestDetail)}</small></div>
  `;
}

function renderRuns() {
  fields.runs.innerHTML = '';
  for (const run of state.logs.items) {
    const item = document.createElement('article');
    item.className = `run run-${run.status}`;
    item.innerHTML = html`
      <div class="run-header"><div>
        <strong>${taskLabel(run.taskId)} · ${labelStatus(run.status)}</strong>
        <span>${formatDate(run.finishedAt || run.createdAt)} · ${escapeHtml(run.source || '')}</span>
      </div>
      ${renderRunIndicators(run)}
      </div>
      <p>${escapeHtml(t(run.message || ''))}</p>
      ${renderRunDetails(run)}
      ${renderScreenshots(run.screenshots || [])}
    `;
    fields.runs.append(item);
  }

  if (!state.logs.items.length) {
    fields.runs.innerHTML = html('<p class="muted">Todavía no hay ejecuciones registradas.</p>');
  }
  fields.logsPage.textContent = t`Página ${state.logs.page} de ${state.logs.totalPages}`;
  fields.logsPrev.disabled = state.logs.page <= 1;
  fields.logsNext.disabled = state.logs.page >= state.logs.totalPages;
  fields.downloadVisibleLogs.disabled = !state.logs.items.length;
}

function renderRunIndicators(run) {
  const details = run.details || {};
  const channel = t(details.execution?.label || t('Desconocido'));
  const executed = typeof details.actionExecuted === 'boolean' ? (details.actionExecuted ? t('Sí') : 'No') : details.checkin?.status === 'already_done' ? t('Ya realizada') : (details.publicationConfirmed || details.commented?.length || details.acted?.length || details.downloaded?.length || details.printId || details.orderNumber || details.printRecord?.completed || details.checkin?.status === 'completed_now')
    ? t('Sí') : run.status === 'skipped' ? 'No' : t('No confirmado');
  const statuses = [details.rewardVerification?.status, ...(details.downloaded || []).map((item) => item.rewardStatus || item.rewardVerification?.status), ...(details.acted || []).map((item) => item.rewardVerification?.status)].filter(Boolean);
  const reward = statuses.includes('credited') ? t('Sí') : statuses.includes('pending') ? t('Pendiente') : statuses.includes('not_credited') ? 'No' : t('No verificado');
  const channelStyle = details.execution?.channel === 'api' ? 'is-positive'
    : details.execution?.channel === 'browser' || /playwright/i.test(channel) ? 'is-browser' : '';
  const stateStyle = (value) => value === t('Sí') ? 'is-positive' : value === 'No' ? 'is-negative' : value === t('Pendiente') ? 'is-browser' : '';
  return html`<div class="run-indicators" aria-label="Indicadores de ejecución"><span class="${channelStyle}">Canal: ${escapeHtml(channel)}</span><span class="${stateStyle(executed)}">Ejecutada: ${executed}</span><span class="${stateStyle(reward)}">Puntos: ${reward}</span></div>`;
}

function downloadVisibleLogs() {
  if (!state.logs.items.length) return;
  const exportedAt = new Date();
  const lines = [
    t('CC Tools - Logs'),
    t`Exportados: ${formatDate(exportedAt.toISOString())}`,
    t`Página: ${state.logs.page} de ${state.logs.totalPages}`,
    ''
  ];

  for (const run of state.logs.items) {
    lines.push('='.repeat(72));
    lines.push(`${taskLabel(run.taskId)} · ${labelStatus(run.status)}`);
    lines.push(t`Fecha: ${formatDate(run.finishedAt || run.createdAt)} · Origen: ${run.source || '-'}`);
    if (run.scheduledFor) lines.push(t`Programada para: ${formatDate(run.scheduledFor)}`);
    if (run.message) lines.push('', t(run.message));
    if (run.details && Object.keys(run.details).length) {
      lines.push('', t('Datos técnicos:'), JSON.stringify(run.details, null, 2));
    }
    if (run.screenshots?.length) lines.push('', t`Capturas: ${run.screenshots.join(', ')}`);
    lines.push('');
  }

  const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const stamp = exportedAt.toISOString().replace(/[:.]/g, '-');
  link.href = url;
  link.download = `cc-tools-logs-${stamp}.txt`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function renderDailyCounters() {
  if (!state.config) return;
  const tasks = state.config.tasks;
  renderDailyBadge(fields.crealityDailyBadge, state.dailyCounters.creality, 1);
  renderDailyBadge(fields.finishPrintDailyBadge, state.dailyCounters.finishPrint, tasks.finishPrint.totalDailyLimit || tasks.finishPrint.dailyLimit || 10);
  renderDailyBadge(fields.modelsDailyBadge, state.dailyCounters.modelDownloads, tasks.modelDownloads.dailyLimit);
  renderDailyBadge(fields.commentsDailyBadge, state.dailyCounters.comments, tasks.comments.dailyLimit || 0);
  renderDailyBadge(fields.boostsDailyBadge, state.dailyCounters.modelBoosts, tasks.modelBoosts.availableBoosts || 0);
  renderDailyBadge(fields.likesDailyBadge, state.dailyCounters.modelLikes, tasks.modelLikes.dailyLimit || 1);
  renderDailyBadge(fields.collectionsDailyBadge, state.dailyCounters.modelCollections, tasks.modelCollections.dailyLimit || 1);
}

function renderDailyBadge(node, count, max) {
  const safeCount = Math.max(0, Number(count) || 0);
  const safeMax = Math.max(0, Number(max) || 0);
  node.textContent = `${safeCount}/${safeMax}`;
  node.classList.toggle('is-complete', safeMax > 0 && safeCount >= safeMax);
}

function requiredModelWindowMinutes() {
  const dailyLimit = Math.max(0, Math.min(10, Number(fields.modelsDailyLimit.value) || 0));
  const minIntervalMinutes = Math.max(10, Number(fields.modelsMinInterval.value) || 10);
  return dailyLimit * (minIntervalMinutes + 2);
}

async function runCommentsWithProgress() {
  if (!(await saveConfig({ includeComments: true }))) return;
  fields.commentsConfigModal.hidden = true;
  await runWithProgress({
    title: t('Comentarios'),
    steps: [t('Abriendo el diseño...'), t('Publicando comentario'), t('Resultado')],
    activeMessage: t('Verificando su recompensa diaria...'),
    endpoint: '/api/tasks/comments/run',
    after: async () => loadDesigns(1)
  });
}

async function runBoostsWithProgress() {
  if (!(await saveConfig({ includeModelBoosts: true }))) return;
  fields.boostsConfigModal.hidden = true;
  await runWithProgress({
    title: t('Impulsar diseños'),
    steps: [t('Consultando boletos...'), t('Aplicando boost'), t('Verificando recompensa y lotería')],
    activeMessage: t('Buscando diseños...'),
    endpoint: '/api/tasks/model-boosts/run',
    after: async () => loadDesigns(1)
  });
}

function requiredFinishPrintWindowMinutes(records = []) {
  const dailyLimit = Math.max(0, Math.min(10, Number(fields.finishPrintDailyLimit.value) || 0));
  const minIntervalMinutes = Math.max(10, Number(fields.finishPrintMinInterval.value) || 10);
  const knownDurations = records
    .map((file) => Math.ceil(Math.max(0, Number(file?.printTime) || 0) / 60))
    .filter((minutes) => minutes > 0);
  const durationMinutes = knownDurations.length ? Math.max(...knownDurations) : 10;
  return dailyLimit * (durationMinutes + minIntervalMinutes + 5);
}

function adjustFinishPrintWindow(records = []) {
  const requiredMinutes = requiredFinishPrintWindowMinutes(records);
  if (requiredMinutes > 24 * 60) {
    toast(t`La programación necesita ${requiredMinutes} minutos y no cabe en una ventana diaria. Reduce las impresiones, el intervalo o la duración de los archivos.`);
    return false;
  }
  if (finishPrintWindowDurationMinutes() >= requiredMinutes) return true;
  fields.finishPrintWindowEnd.value = addMinutesToClock(fields.finishPrintWindowStart.value, requiredMinutes);
  toast(t`Necesitas al menos ${requiredMinutes} minutos de ventana. He ajustado la hora de fin.`);
  return true;
}

function finishPrintWindowDurationMinutes() {
  return windowDurationMinutes(fields.finishPrintWindowStart.value, fields.finishPrintWindowEnd.value);
}

function modelWindowDurationMinutes() {
  return windowDurationMinutes(fields.modelsWindowStart.value, fields.modelsWindowEnd.value);
}

function windowDurationMinutes(startValue, endValue) {
  const start = clockToMinutes(startValue);
  const end = clockToMinutes(endValue);
  let minutes = end - start;
  if (minutes <= 0) minutes += 24 * 60;
  return minutes;
}

function clockToMinutes(value) {
  const match = String(value || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return 0;
  return Math.min(23, Math.max(0, Number(match[1]))) * 60
    + Math.min(59, Math.max(0, Number(match[2])));
}

function addMinutesToClock(value, minutesToAdd) {
  const total = (clockToMinutes(value) + Math.max(0, Number(minutesToAdd) || 0)) % (24 * 60);
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function renderDesigns() {
  fields.designsTableBody.innerHTML = '';
  for (const heading of $$('.designs-table th[data-design-sort-column]')) {
    const active = heading.dataset.designSortColumn === state.designs.sort.key;
    const direction = active ? state.designs.sort.direction : '';
    heading.setAttribute('aria-sort', active ? (direction === 'asc' ? 'ascending' : 'descending') : 'none');
    const indicator = heading.querySelector('.design-sort-indicator');
    if (indicator) indicator.textContent = active ? (direction === 'asc' ? '↑' : '↓') : '↕';
    heading.querySelector('.design-sort-button')?.classList.toggle('is-active', active);
  }

  for (const design of state.designs.items) {
    const row = document.createElement('tr');
    row.classList.toggle('is-favorite-author', designBelongsToFavoriteAuthor(design));
    row.innerHTML = html`
      <td>${formatShortDate(design.updatedAt || design.downloadedAt)}</td>
      <td><a class="design-title" href="${escapeHtml(design.url)}" title="${escapeHtml(design.title || t('Diseño sin título'))}" target="_blank" rel="noreferrer">${escapeHtml(design.title || t('Diseño sin título'))}</a></td>
      <td>${designAuthorCell(design)}</td>
      <td>${designCategoryCell(design)}</td>
      <td>${statusIcon('heart', design.likeCompleted, design.likeActionState, design.id, 'like')}</td>
      <td>${statusIcon('bookmark', design.collectionCompleted, design.collectionActionState, design.id, 'collection')}</td>
      <td>${commentStatusIcon(design.commentCompleted)}</td>
      <td>${boostStatusIcon(design.boostCount)}</td>
      <td>${makeRatingStatusIcon(design)}</td>
    `;
    fields.designsTableBody.append(row);
  }

  if (!state.designs.items.length) {
    const message = state.designs.query || designFiltersAreActive()
      ? t('No se encontraron diseños que coincidan con la búsqueda o los filtros.')
      : t('Todavía no hay diseños descargados.');
    fields.designsTableBody.innerHTML = html`<tr><td colspan="9">${message}</td></tr>`;
  }

  fields.designsPage.textContent = t`Página ${state.designs.page} de ${state.designs.totalPages}`;
  $('#designs-prev').disabled = state.designs.page <= 1;
  $('#designs-next').disabled = state.designs.page >= state.designs.totalPages;
}

function designBelongsToFavoriteAuthor(design = {}) {
  const authorId = String(design.ownerUserId || design.favoriteProfileId || '').trim();
  if (!authorId) return false;
  return effectiveFavoriteAuthors(state.config || {})
    .some((profile) => String(profile?.userId || '').trim() === authorId);
}

function renderDesignFavoriteAuthorFilter(profiles = []) {
  const selected = fields.designsFilterFavoriteAuthor.value
    || state.designs.filters?.favoriteAuthor
    || 'all';
  fields.designsFilterFavoriteAuthor.innerHTML = [
    html('<option value="all">Todos</option>'),
    ...profiles.map((profile) => html`<option value="${escapeHtml(profile.userId)}">${escapeHtml(profile.name || t`Perfil ${profile.userId}`)}</option>`)
  ].join('');
  fields.designsFilterFavoriteAuthor.value = profiles.some((profile) => profile.userId === selected) ? selected : 'all';
}

async function advanceWizard() {
  const active = $('.wizard-step.is-visible');
  const step = Number(active.dataset.wizardStep);

  if (step === 1) {
    const result = await api('/api/tasks/creality/login/close', { method: 'POST' });
    if (!result.ok) {
      toast(result.message || result.error);
      return;
    }
    profileRefreshAttempted = false;
    refreshSetupAccountData();
  }

  if (step === 2) {
    const saved = await saveWizardTelegram();
    if (!saved) return;
  }

  if (step === 3) {
    await completeWizard();
    return;
  }

  showWizardStep(step + 1);
}

async function saveWizardTelegram({ requireCredentials = false } = {}) {
  const token = $('#wizard-telegram-token').value.trim();
  const chatId = $('#wizard-telegram-chat').value.trim();
  const hasSavedToken = Boolean(state.config.telegram.botToken);

  if (!token && !chatId && !state.config.telegram.enabled && !requireCredentials) {
    return true;
  }

  if ((!token && !hasSavedToken) || !chatId) {
    toast(t('Introduce el Bot token y el Chat ID para configurar Telegram.'));
    return false;
  }

  fields.telegramEnabled.checked = true;
  fields.telegramToken.value = token;
  fields.telegramChat.value = chatId;
  fields.notifySuccess.checked = true;
  fields.notifyError.checked = true;
  fields.notifyDesignDownload.checked = true;
  fields.notifyDesignError.checked = true;
  fields.notifyModelLike.checked = true;
  fields.notifyModelLikeError.checked = true;
  fields.notifyModelCollection.checked = true;
  fields.notifyModelCollectionError.checked = true;
  return saveConfig({ includeTelegram: true });
}

function maybeShowWizard() {
  if (!state.config.setup?.assistantCompleted) {
    if (!fields.wizardModal.hidden) return;
    $('#wizard-telegram-chat').value = fields.telegramChat.value;
    const visibleStep = Number($('.wizard-step.is-visible')?.dataset.wizardStep);
    showWizardStep(Number.isFinite(visibleStep) && visibleStep > 0 ? visibleStep : 1);
    fields.wizardModal.hidden = false;
  }
}

function showWizardStep(step) {
  for (const panel of $$('.wizard-step')) {
    panel.classList.toggle('is-visible', Number(panel.dataset.wizardStep) === step);
  }
  $('#wizard-next').textContent = step === 3 ? t('Finalizar') : t('Siguiente paso');
  if (step === 3) {
    launchWizardConfetti();
  }
}

function launchWizardConfetti(container = $('#wizard-confetti')) {
  if (!container || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  container.replaceChildren();
  const colors = ['#20bf55', '#72d572', '#f5b942', '#ffffff', '#31d47d'];
  for (let index = 0; index < 54; index += 1) {
    const piece = document.createElement('span');
    piece.style.setProperty('--confetti-x', `${Math.random() * 100}%`);
    piece.style.setProperty('--confetti-delay', `${Math.random() * 0.65}s`);
    piece.style.setProperty('--confetti-duration', `${1.8 + Math.random() * 1.5}s`);
    piece.style.setProperty('--confetti-drift', `${-70 + Math.random() * 140}px`);
    piece.style.setProperty('--confetti-rotation', `${180 + Math.random() * 540}deg`);
    piece.style.backgroundColor = colors[index % colors.length];
    container.append(piece);
  }
}

async function completeWizard() {
  const result = await api('/api/config', {
    method: 'PATCH',
    body: { setup: { assistantCompleted: true } }
  });
  if (result.ok) {
    state.config = result.config;
    if ((!state.config.crealityProfile?.userId || state.config.points?.historyComplete !== true)
      && !setupAccountRefreshPromise) {
      refreshSetupAccountData();
    }
  }
  fields.wizardModal.hidden = true;
}

function setProgress(step, status) {
  const node = $(`#progress-${step}`);
  node.classList.remove('is-active', 'is-done', 'is-error');
  if (status === 'active') node.classList.add('is-active');
  if (status === 'done') node.classList.add('is-done');
  if (status === 'error') node.classList.add('is-error');
}

function renderScreenshots(screenshots) {
  if (!screenshots.length) return '';
  return html`<div class="screenshots">${screenshots.map((src) => html`<a href="${escapeHtml(appUrl(src))}" target="_blank" rel="noreferrer">Captura</a>`).join('')}</div>`;
}

function renderRunDetails(run) {
  const failures = run.details?.failures || [];
  const downloaded = run.details?.downloaded || [];
  const acted = run.details?.acted || [];
  const alreadyApplied = run.details?.alreadyApplied || [];
  const diagnostics = uniqueDiagnostics([
    ...(run.details?.diagnostics || []),
    ...(run.details?.incident ? [run.details.incident] : []),
    ...failures.map((failure) => failure.diagnostic).filter(Boolean)
  ]);
  const items = [];

  const originLabels = { priority:t('Autores con prioridad'), favorites:t('Otros autores favoritos'), public:t('Catálogo público') };
  for (const group of [...new Set((run.details?.selectionOrigins || []).map(origin => origin.group))]) {
    if (originLabels[group]) items.push(html`<li><strong>Origen del diseño</strong>: ${escapeHtml(originLabels[group])}</li>`);
  }
  if (run.details?.selectionDeferredAuthors?.length) {
    items.push(html`<li><strong>Autores con reintento pendiente</strong>: ${escapeHtml(run.details.selectionDeferredAuthors.map(author => author.name || author.userId).join(', '))}</li>`);
  }

  if (run.details?.execution?.label) {
    const fallback = run.details.execution.fallbackUsed ? ' · respaldo activado' : '';
    items.push(html`<li><strong>Canal de ejecución</strong>: ${escapeHtml(t(run.details.execution.label))}${t(fallback)}</li>`);
    if (run.details.execution.fallbackReason) items.push(html`<li><strong>Motivo del respaldo</strong>: ${escapeHtml(run.details.execution.fallbackReason)}</li>`);
  }

  if (run.details?.printResolution?.message) {
    items.push(html`<li><strong>Resultado final de la impresión</strong>: ${escapeHtml(t(run.details.printResolution.message))}</li>`);
  }

  for (const failure of failures) {
    const title = escapeHtml(failure.title || t('Diseño desconocido'));
    const error = escapeHtml(t(failure.error || t('Error desconocido')));
    const linkLabel = run.taskId === 'favoriteProfiles' ? t('Abrir perfil') : t('Abrir modelo');
    const url = failure.url ? html` · <a href="${escapeHtml(failure.url)}" target="_blank" rel="noreferrer">${linkLabel}</a>` : '';
    items.push(html`<li><strong>${title}</strong>: ${error}${url}</li>`);
  }

  for (const design of downloaded) {
    const title = escapeHtml(design.title || t('Diseño sin título'));
    const url = design.url ? html` · <a href="${escapeHtml(design.url)}" target="_blank" rel="noreferrer">Abrir modelo</a>` : '';
    const meta = [];
    if (design.downloadMethod === '3mf-direct') meta.push(t('3MF directo'));
    if (design.rewardStatus === 'unverified') meta.push(t('puntos no verificados'));
    const suffix = meta.length ? html` <span class="muted">(${meta.map(escapeHtml).join(' · ')})</span>` : '';
    items.push(html`<li><strong>${title}</strong>: descarga realizada${suffix}${url}</li>`);
  }

  for (const design of acted) {
    const title = escapeHtml(design.title || t('Diseño sin título'));
    const url = design.url ? html` · <a href="${escapeHtml(design.url)}" target="_blank" rel="noreferrer">Abrir modelo</a>` : '';
    const reward = actionRewardText(design.rewardVerification);
    const rewardSuffix = reward ? html` <span class="muted">(${escapeHtml(reward)})</span>` : '';
    items.push(html`<li><strong>${title}</strong>: ${actionDoneText(run.taskId)}${rewardSuffix}${url}</li>`);
  }

  for (const design of alreadyApplied) {
    const title = escapeHtml(design.title || t('Diseño sin título'));
    const url = design.url ? html` · <a href="${escapeHtml(design.url)}" target="_blank" rel="noreferrer">Abrir modelo</a>` : '';
    const action = design.previousAction === 'download' || run.taskId === 'modelDownloads' ? t('ya estaba descargado') : design.previousAction === 'comment' || run.taskId === 'comments' ? t('ya tenía un comentario del usuario') : t('ya tenía el me gusta aplicado');
    items.push(html`<li><strong>${title}</strong>: ${action}; se registró y se omitió${url}</li>`);
  }

  if (run.taskId === 'modelBoosts' && run.details?.raffle) {
    const prizes = Array.isArray(run.details.raffle.prizes) ? run.details.raffle.prizes.filter(Boolean) : [];
    const result = prizes.length ? prizes.join(', ') : run.details.raffle.status === 'no_tickets' ? t('Sin boletos disponibles') : t('Procesada');
    items.push(html`<li><strong>Lotería</strong>: ${escapeHtml(result)}</li>`);
  }

  const resultDetails = items.length ? html`<ul class="run-details">${items.join('')}</ul>` : '';
  return `${resultDetails}${renderDiagnostics(diagnostics)}`;
}

function renderDiagnostics(diagnostics) {
  if (!diagnostics.length) return '';
  return html`<div class="diagnostic-list">${diagnostics.map((diagnostic) => {
    const responses = Array.isArray(diagnostic.responses) ? diagnostic.responses : [];
    const responseSummary = responses.length
      ? responses.map((response) => {
        const headers = Object.entries(response.headers || {})
          .map(([name, value]) => `${name}: ${value}`)
          .join(' · ');
        const timing = [response.startedAt, Number.isFinite(response.durationMs) ? `${response.durationMs} ms` : '']
          .filter(Boolean)
          .join(' · ');
        const requestBody = response.requestBody ? t`\n  Envío: ${response.requestBody}` : '';
        const body = response.body ? t`\n  Respuesta: ${response.body}` : '';
        return `${response.method || 'GET'} ${response.status} ${response.resourceType || 'request'} · ${response.url || ''}${timing ? `\n  ${timing}` : ''}${headers ? `\n  ${headers}` : ''}${requestBody}${body}`;
      }).join('\n')
      : '';
    const failedRequests = Array.isArray(diagnostic.failedRequests) ? diagnostic.failedRequests : [];
    const failedSummary = failedRequests.map((request) => {
      const requestBody = request.requestBody ? t`\n  Envío: ${request.requestBody}` : '';
      return t`${request.method || 'GET'} FALLÓ ${request.resourceType || 'request'} · ${request.url || ''}\n  ${request.error || t('Error de red')}${requestBody}`;
    }).join('\n');
    const progress = diagnostic.before?.found || diagnostic.after?.found
      ? t`Incentivo: ${diagnostic.before?.found ? `${diagnostic.before.done}/${diagnostic.before.valid}` : t('no disponible')} → ${diagnostic.after?.found ? `${diagnostic.after.done}/${diagnostic.after.valid}` : t('no disponible')}`
      : '';
    const network = diagnostic.network
      ? t`Red: ${diagnostic.network.code || 'SIN_CLASIFICAR'} · ${diagnostic.network.message || ''}\nCooldown confirmado: ${diagnostic.network.cooldownConfirmed ? t('sí') : 'no'}${diagnostic.network.retryAfter ? `\nRetry-After: ${diagnostic.network.retryAfter}` : ''}`
      : '';
    const actionEvidence = diagnostic.actionEvidence
      ? t`Estado de la acción: ${JSON.stringify(diagnostic.actionEvidence)}`
      : '';
    const taskCompletion = diagnostic.taskCompletion
      ? t`Confirmación de tarea: ${JSON.stringify(diagnostic.taskCompletion)}`
      : '';
    const technical = [
      formatTechnicalDetails(diagnostic.technical),
      progress,
      network,
      responseSummary,
      failedSummary,
      actionEvidence,
      taskCompletion,
      diagnostic.retryAfter ? `Retry-After: ${diagnostic.retryAfter}` : '',
      diagnostic.recovery ? t`Recuperación: ${JSON.stringify(diagnostic.recovery)}` : ''
    ].filter(Boolean).join('\n');
    return html`
      <section class="diagnostic-entry">
        <div><strong>Diagnóstico:</strong> ${escapeHtml(t(diagnostic.message || t('Error no identificado')))}</div>
        <div class="diagnostic-meta">
          <code>${escapeHtml(diagnostic.code || 'UNKNOWN')}</code>
          <span>${escapeHtml(diagnostic.category || 'technical')}</span>
          ${diagnostic.systemic ? html('<span>incidencia general</span>') : ''}
        </div>
        ${diagnostic.url ? html`<a href="${escapeHtml(diagnostic.url)}" target="_blank" rel="noreferrer">Abrir página detectada</a>` : ''}
        ${technical ? html`<details><summary>Datos técnicos</summary><pre>${escapeHtml(technical)}</pre></details>` : ''}
      </section>
    `;
  }).join('')}</div>`;
}

function uniqueDiagnostics(values) {
  const seen = new Set();
  return values.filter((value) => {
    if (!value) return false;
    const key = `${value.code || ''}|${value.detectedAt || ''}|${value.url || ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function api(url, options = {}) {
  const method = options.method || 'GET';
  const requestUrl = method === 'GET'
    ? `${url}${url.includes('?') ? '&' : '?'}_=${Date.now()}`
    : url;
  const response = await fetch(appUrl(requestUrl), {
    method,
    cache: 'no-store',
    headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const body = await response.json().catch(() => ({ ok: false, error: t('Respuesta no válida.') }));
  if (typeof body.message === 'string') body.message = t(body.message);
  if (typeof body.result?.message === 'string') body.result.message = t(body.result.message);
  return body;
}

function formatTechnicalDetails(value) {
  if (!value) return '';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

async function apiWhenBrowserAvailable(url, options, button) {
  const text = button?.querySelector('span');
  const originalText = text?.textContent || '';
  const originalTitle = button?.title || '';
  while (!fields.finishPrintConfigModal.hidden && button?.isConnected) {
    const result = await api(url, options);
    if (result.error !== 'BROWSER_BUSY') {
      if (text) text.textContent = originalText;
      button.title = originalTitle;
      button.classList.remove('is-browser-waiting');
      return result;
    }
    if (text) text.textContent = t('Esperando...');
    button.title = t('Esperando a que termine la operación en curso');
    button.classList.add('is-browser-waiting');
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  button?.classList.remove('is-browser-waiting');
  return { ok: false, cancelled: true };
}

function toast(message) {
  const node = $('#toast');
  node.textContent = t(message);
  node.hidden = false;
  clearTimeout(node.timer);
  node.timer = setTimeout(() => { node.hidden = true; }, 3500);
}

function errorMessage(error, payload = {}) {
  if (error === 'INVALID_TIMEZONE') {
    return t('La zona horaria no es válida. Usa un identificador como Europe/Madrid.');
  }
  if (error === 'WINDOW_TOO_SHORT') {
    return t`Necesitas al menos ${payload.requiredMinutes || 0} minutos de ventana.`;
  }
  if (error === 'WINDOW_START_EQUALS_END') {
    return t('La hora de inicio y la hora de fin deben ser diferentes para programar el check-in.');
  }
  return ({
    FAVORITE_PROFILE_URL_INVALID: t('Introduce una URL válida de un perfil de Creality Cloud.'),
    FAVORITE_PROFILE_IS_OWN: t('No puedes añadir tu propio perfil a favoritos.'),
    FAVORITE_PROFILE_DUPLICATE: t('Este perfil ya está en favoritos.'),
    FAVORITE_PROFILE_EMPTY: t('Este perfil no tiene diseños publicados y no puede añadirse como favorito.'),
    SHOP_ORDER_NOT_ARCHIVABLE: t('Este pedido no se puede archivar todavía.'),
    SHOP_ORDER_NOT_DISMISSIBLE: t('Este pedido no se puede eliminar del seguimiento.'),
    FAVORITE_PROFILE_NOT_FOUND: t('No se pudo encontrar ese perfil en Creality Cloud.'),
    FAVORITE_PROFILE_DEFAULT: t('El perfil predeterminado no se puede eliminar.'),
    FAVORITE_PROFILE_UNAVAILABLE: t('No se pudieron obtener los datos del perfil.'),
    FINISH_PRINT_PRINTER_DUPLICATE: t('Cada impresora solo puede aparecer en un bloque.'),
    FINISH_PRINT_PRINTER_REQUIRED: t('Selecciona una impresora en cada bloque.'),
    FINISH_PRINT_PROFILE_PENDING: t('No puedes eliminar la impresora que tiene una impresión pendiente de verificar.'),
    BROWSER_BUSY: t('Hay otra operación utilizando el navegador. Inténtalo de nuevo cuando termine.')
  })[error] || error || t('No se pudo completar la acción.');
}

function labelStatus(status) {
  return ({
    never: t('Sin ejecutar'),
    success: t('Correcto'),
    cancelled: t('Cancelada manualmente'),
    failed: t('Fallido'),
    error: 'Error',
    skipped: t('Sin trabajo pendiente'),
    started: t('Iniciado'),
    diagnostic: t('Diagnóstico')
  })[status] || status || '-';
}

function taskLabel(taskId) {
  return ({
    finishPrintDiscovery: t('Catálogo de impresión'),
    crealitySession: t('Sesión de Creality Cloud'),
    creality: t('Check-in diario'),
    finishPrint: t('Enviar una impresión'),
    finishPrintStatus: t('Estado de impresoras'),
    modelDownloads: t('Descarga de diseños'),
    comments: t('Comentarios'),
    modelBoosts: t('Impulsar diseños'),
    modelLikes: t('Dar me gusta'),
    madeToShine: 'Made to Shine',
    modelCollections: t('Añadir a la colección'),
    favoriteProfiles: t('Perfiles favoritos'),
    shopRedemption: t('Canje de objetivo')
  })[taskId] || taskId || '-';
}

function actionDoneText(taskId) {
  return ({
    modelLikes: t('me gusta completado'),
    modelCollections: t('añadido a la colección'),
    comments: t('comentario publicado'),
    modelBoosts: t('boost aplicado')
  })[taskId] || t('acción completada');
}

function statusIcon(type, completed, actionState = 'pending', designId = '', action = '') {
  const paths = {
    heart: 'M241 87.1l15 20.7 15-20.7C296 52.5 336.2 32 378.9 32 452.4 32 512 91.6 512 165.1l0 2.6c0 112.2-139.9 242.5-212.9 298.2-12.4 9.4-27.6 14.1-43.1 14.1s-30.8-4.6-43.1-14.1C139.9 410.2 0 279.9 0 167.7l0-2.6C0 91.6 59.6 32 133.1 32 175.8 32 216 52.5 241 87.1z',
    bookmark: 'M0 48C0 21.5 21.5 0 48 0h288c26.5 0 48 21.5 48 48v440c0 9-5 17.2-13 21.3s-17.6 3.4-24.9-1.8L192 400 37.9 507.5c-7.4 5.2-17 5.9-24.9 1.8S0 497 0 488V48z'
  };
  const warning = ['applied_uncredited', 'ambiguous'].includes(actionState);
  const className = completed ? 'is-done' : warning ? 'is-warning' : '';
  const title = actionState === 'manual_completed'
    ? t('Marcado manualmente como completado. Pulsa para dejarlo pendiente')
    : actionState === 'already_applied'
    ? t('Ya completado fuera de CC Tools')
    : completed
    ? t('Completado con recompensa. Pulsa para dejarlo pendiente')
    : warning ? t('Acción enviada sin recompensa; pulsa para cambiar el estado') : t('Pendiente. Pulsa para marcar como completado');
  return html`<button class="design-status ${className}" type="button" data-design-id="${escapeHtml(designId)}" data-design-action="${action}" aria-pressed="${completed}" title="${title}" aria-label="${title}"><svg viewBox="0 0 ${type === 'bookmark' ? '384 512' : '512 512'}" aria-hidden="true"><path d="${paths[type]}"></path></svg></button>`;
}

function designAuthorCell(design = {}) {
  const author = String(design.author || '').trim();
  if (!author) return html('<span class="design-author-missing">Desconocido</span>');
  const authorUrl = safeCrealityProfileUrl(design.authorUrl);
  return authorUrl
    ? html`<a href="${escapeHtml(authorUrl)}" target="_blank" rel="noreferrer">${escapeHtml(author)}</a>`
    : escapeHtml(author);
}

function designCategoryCell(design = {}) {
  const category = String(design.category || '').trim();
  return category
    ? html`<span class="design-category" title="${escapeHtml(category)}">${escapeHtml(category)}</span>`
    : html('<span class="design-category-missing">-</span>');
}

function safeCrealityProfileUrl(value) {
  try {
    const url = new URL(String(value || '').trim());
    const allowedHost = url.hostname === 'crealitycloud.com' || url.hostname.endsWith('.crealitycloud.com');
    return url.protocol === 'https:' && allowedHost && /^\/(?:[a-z]{2}\/)?user\/[^/]+\/?$/i.test(url.pathname)
      ? url.toString()
      : '';
  } catch {
    return '';
  }
}

function makeRatingStatusIcon(design) {
  const completed = design.makeCompleted === true;
  const score = Number(design.makeScore);
  const label = completed ? (Number.isInteger(score) && score >= 1 && score <= 5 ? `${score}/5` : t('Sí')) : '—';
  const title = completed ? t`Valoración Make confirmada: ${label}. La acreditación de puntos se comprueba por separado.` : t('Sin valoración Make confirmada');
  return html`<span class="design-make-rating ${completed ? 'is-done' : ''}" title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2 3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01Z"/></svg></span>`;
}

function commentStatusIcon(completed) {
  const title = completed ? t('El diseño ha recibido un comentario') : t('El diseño no ha recibido ningún comentario');
  return html`<span class="design-status is-static ${completed ? 'is-done' : ''}" title="${title}" aria-label="${title}"><svg viewBox="0 0 512 512" aria-hidden="true"><path d="M512 240c0 114.9-114.6 208-256 208c-37.1 0-72.3-6.4-104.1-17.9L34.8 510.7c-5.8 4-13.6 4.5-19.8 1.2S5.5 501.5 7.3 494.7l32.7-121.4C14.8 337.8 0 296.1 0 251.3V240C0 125.1 114.6 32 256 32s256 93.1 256 208z"></path></svg></span>`;
}

function boostStatusIcon(count) {
  const total = Math.max(0, Number(count) || 0);
  const title = total ? t`Este diseño ha recibido ${total} boost${total === 1 ? '' : 's'}` : t('Este diseño todavía no ha recibido ningún boost');
  return html`<span class="design-status boost-status-icon is-static ${total ? 'is-done' : ''}" title="${title}" aria-label="${title}"><svg viewBox="0 0 512 512" aria-hidden="true"><path d="M256 32C174 78 128 166 128 272v72l-56 56 40 40 64-40v56l48-32 32 56 32-56 48 32v-56l64 40 40-40-56-56v-72C384 166 338 78 256 32Zm0 112a48 48 0 1 1 0 96 48 48 0 0 1 0-96Z"></path></svg></span>`;
}

function formatDate(value) {
  if (!value) return '-';
  return new Intl.DateTimeFormat(getLocale(), {
    dateStyle: 'short',
    timeStyle: 'short'
  }).format(new Date(value));
}

function formatDateOnly(value) {
  if (!value) return '-';
  return new Intl.DateTimeFormat(getLocale(), {
    dateStyle: 'short'
  }).format(new Date(value));
}

function formatShortDate(value) {
  if (!value) return '-';
  return new Intl.DateTimeFormat(getLocale(), {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  }).format(new Date(value));
}

function actionRewardText(verification = {}) {
  const label = ({
    credited: t('punto acreditado'),
    not_credited: t('punto no acreditado'),
    already_completed: t('recompensa diaria ya completada'),
    unverified: t('recompensa no verificada'),
    lottery_completed: t('lotería ejecutada'),
    lottery_unverified: t('lotería no confirmada')
  })[verification.status] || '';
  const before = verification.before;
  const after = verification.after;
  const progress = before?.found && after?.found
    ? `${before.done}/${before.valid} → ${after.done}/${after.valid}`
    : '';
  return label && progress ? `${label}: ${progress}` : label;
}

function formatTime(value) {
  if (!value) return t('Sin programar');
  return new Intl.DateTimeFormat(getLocale(), {
    hour: '2-digit',
    minute: '2-digit'
  }).format(new Date(value));
}

function scheduleStatusText(status) {
  return ({
    done: t('Ejecutada'),
    failed: t('Fallida'),
    pending: t('Programada'),
    waiting: t('Pendiente'),
    disabled: t('Desactivada')
  })[status] || t('Programada');
}

function pause(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;'
  })[char]);
}
