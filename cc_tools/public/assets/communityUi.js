import { t, html, getLocale } from './i18n.js';
export const heartIcon = html('<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21S2 15 2 7.5C2 1.8 9 .5 12 5c3-4.5 10-3.2 10 2.5C22 15 12 21 12 21Z"/></svg>');
// Font Awesome Free 6.7.2, solid users, Fonticons, Inc. (CC BY 4.0).
// https://fontawesome.com/license/free — @fortawesome/free-solid-svg-icons/faUsers
const usersIcon = html('<svg viewBox="0 0 640 512" aria-hidden="true"><path d="M144 0a80 80 0 1 1 0 160A80 80 0 1 1 144 0zM512 0a80 80 0 1 1 0 160A80 80 0 1 1 512 0zM0 298.7C0 239.8 47.8 192 106.7 192l42.7 0c15.9 0 31 3.5 44.6 9.7c-1.3 7.2-1.9 14.7-1.9 22.3c0 38.2 16.8 72.5 43.3 96c-.2 0-.4 0-.7 0L21.3 320C9.6 320 0 310.4 0 298.7zM405.3 320c-.2 0-.4 0-.7 0c26.6-23.5 43.3-57.8 43.3-96c0-7.6-.7-15-1.9-22.3c13.6-6.3 28.7-9.7 44.6-9.7l42.7 0C592.2 192 640 239.8 640 298.7c0 11.8-9.6 21.3-21.3 21.3l-213.3 0zM224 224a96 96 0 1 1 192 0 96 96 0 1 1 -192 0zM128 485.3C128 411.7 187.7 352 261.3 352l117.3 0C452.3 352 512 411.7 512 485.3c0 14.7-11.9 26.7-26.7 26.7l-330.7 0c-14.7 0-26.7-11.9-26.7-26.7z"/></svg>');

export function communityProfiles(config = {}, { includeOwn = false } = {}) {
  const ownId = String(config.crealityProfile?.userId || config.community?.profileId || '').trim();
  const seen = new Set(includeOwn ? [] : [ownId]);
  return (config.community?.profiles || []).filter(profile => {
    const id = String(profile?.userId || '').trim();
    if (!/^\d+$/.test(id) || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

export function effectiveFavoriteAuthors(config = {}) {
  const seen = new Set();
  const ownId = String(config.crealityProfile?.userId || config.community?.profileId || '').trim();
  return [...(config.crealityFavorites || []), ...(config.community?.enabled ? communityProfiles(config) : [])]
    .filter(profile => {
      const id = String(profile?.userId || '').trim();
      if (!id || id === ownId || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
}

export function communityMessage(community = {}) {
  if (community.pending === 'join' || community.status === 'joining') {
    return t('Alta pendiente: si la web comunitaria no está disponible, se reintentará automáticamente cuando vuelva a estarlo.');
  }
  if (community.pending === 'leave' || community.status === 'leaving') {
    return t('Baja pendiente: tu perfil se retirará del listado cuando la web comunitaria vuelva a estar disponible. La comunidad ya está desactivada en CC Tools.');
  }
  if (community.status === 'blocked') return community.lastError || t('Confirma tu sesión de Creality Cloud para compartir tu perfil.');
  if (community.status === 'error') return community.lastError || t('No se pudo sincronizar con la web comunitaria. Se volverá a intentar automáticamente.');
  return community.enabled ? t('Estás ganando puntos extra gracias a la comunidad!') : '';
}

export function communityCard(config = {}) {
  const enabled = config.community?.enabled === true;
  const profiles = enabled ? communityProfiles(config, { includeOwn: true }) : [];
  const ids = new Set(profiles.map(profile => String(profile.userId)));
  const latest = [...profiles, ...(config.crealityFavorites || []).filter(profile => ids.has(String(profile.userId)))]
    .reduce((time, profile) => Math.max(time, Date.parse(profile.lastModelIndexedAt || '') || 0), 0);
  const lastDesign = latest ? new Intl.DateTimeFormat(getLocale(), {
    day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit'
  }).format(new Date(latest)) : '-';
  return html`<article class="favorite-profile-card community-card">
    <button class="favorite-profile-link community-details" type="button" data-community-open>
      <span class="favorite-profile-avatar community-avatar">${usersIcon}</span>
      <span class="favorite-profile-identity"><strong>Comunidad</strong><small>Ayuda y gana más puntos!</small></span>
    </button>
    <div class="favorite-profile-metrics" aria-label="Estado de la comunidad">
      <span class="favorite-profile-metric"><small>Estado</small><strong class="favorite-index-status ${enabled ? 'is-ready' : 'is-inactive'}">${enabled ? t('Activado') : t('Desactivado')}</strong></span>
      <span class="favorite-profile-metric"><small>Perfiles</small><strong>${profiles.length}</strong></span>
      <span class="favorite-profile-metric"><small>Último diseño</small><strong>${lastDesign}</strong></span>
    </div>
    <button class="favorite-profile-default community-heart" type="button" data-community-toggle aria-label="Compartir mi perfil" aria-pressed="${enabled}" title="${enabled ? t('Desactivar') : t('Activar')} comunidad">${heartIcon}</button>
  </article>`;
}

export function createCommunityUi({ getConfig, api, refresh, onJoined = () => {} }) {
  const $ = id => document.getElementById(id);
  const modal = $('community-modal');
  const toggle = $('community-enabled');
  const message = $('community-message');
  const refreshButton = $('community-refresh');
  const button = $('open-community');
  let busy = false;
  let error = '';
  let notice = '';
  let returnFocus = button;
  button.innerHTML = heartIcon;

  function render() {
    const community = getConfig()?.community || {};
    const enabled = community.enabled === true;
    toggle.checked = enabled;
    toggle.disabled = busy;
    if (refreshButton) refreshButton.disabled = busy || !enabled || Boolean(community.pending);
    button.title = `Comunidad: ${enabled ? t('Activado') : t('Desactivado')}`;
    message.textContent = t(error || (busy ? t('Guardando…') : notice || communityMessage(community)));
    document.querySelectorAll('[data-community-toggle]').forEach(control => {
      control.disabled = busy;
      control.setAttribute('aria-pressed', String(enabled));
    });
  }
  function open(source = button) {
    returnFocus = source;
    error = '';
    notice = '';
    modal.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    render();
    $('community-close').focus();
  }
  function close() {
    modal.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    (returnFocus.isConnected ? returnFocus : button).focus();
  }
  async function change(enabled, { refreshConfig = true } = {}) {
    if (busy) return false;
    const wasEnabled = getConfig()?.community?.enabled === true;
    busy = true;
    error = '';
    notice = '';
    render();
    try {
      const result = await api('/api/community', { method: 'POST', body: { enabled } });
      if (!result.ok) throw new Error(result.message || result.error || t('No se pudo actualizar la comunidad.'));
      // Only the backend can confirm membership and the account session.
      getConfig().community = result.community;
      if (refreshConfig) await refresh();
      if (enabled && !wasEnabled && result.community?.status === 'active' && getConfig()?.community?.enabled) onJoined();
      return true;
    } catch (reason) {
      error = reason.message || t('No se pudo conectar con CC Tools. Inténtalo de nuevo.');
      return false;
    } finally {
      busy = false;
      render();
    }
  }
  button.addEventListener('click', () => open());
  refreshButton?.addEventListener('click', async () => {
    if (busy) return;
    busy = true; error = ''; notice = ''; render();
    try {
      const result = await api('/api/community/refresh', { method: 'POST', body: {} });
      if (result.community) getConfig().community = result.community;
      if (!result.ok) throw new Error(result.message || t('No se pudo actualizar la comunidad.'));
      await refresh();
      notice = t('Comunidad actualizada. Los catálogos se actualizarán en segundo plano.');
    } catch (reason) { error = reason.message || t('No se pudo actualizar la comunidad.'); }
    finally { busy = false; render(); }
  });
  $('community-close').addEventListener('click', close);
  toggle.addEventListener('change', () => change(toggle.checked));
  modal.addEventListener('click', event => { if (event.target === modal) close(); });
  document.addEventListener('keydown', event => {
    if (modal.hidden) return;
    if (event.key === 'Escape') close();
    if (event.key === 'Tab') {
      const controls = [...modal.querySelectorAll('button:not(:disabled), input:not(:disabled)')];
      const target = event.shiftKey ? controls.at(-1) : controls[0];
      if (document.activeElement === (event.shiftKey ? controls[0] : controls.at(-1))) {
        event.preventDefault();
        target.focus();
      }
    }
  });
  $('favorite-profiles-list').addEventListener('click', event => {
    const control = event.target.closest('[data-community-toggle], [data-community-open]');
    if (!control) return;
    open(control);
    if (control.hasAttribute('data-community-toggle')) change(getConfig()?.community?.enabled !== true);
  });
  return { render, change };
}
