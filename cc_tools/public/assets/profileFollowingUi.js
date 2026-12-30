import { t } from './i18n.js';

export function createProfileFollowingUi({ getConfig, api, refresh, notify }) {
  const toggles = ['profile-following-enabled', 'community-following-enabled'].map(id => document.getElementById(id)).filter(Boolean);
  const messages = ['profile-following-status', 'community-following-status'].map(id => document.getElementById(id)).filter(Boolean);
  let busy = false, error = '';
  function render() {
    const state = getConfig()?.profileFollowing || {};
    for (const toggle of toggles) {
      toggle.checked = state.enabled === true;
      toggle.disabled = busy;
    }
    const text = t(error || (busy ? 'Guardando…' : state.lastError || (state.enabled
      ? 'Seguimiento automático activado. Los perfiles se comprobarán en segundo plano.'
      : '')));
    for (const message of messages) message.textContent = text;
  }
  for (const toggle of toggles) toggle.addEventListener('change', async () => {
    if (busy) return;
    const enabled = toggle.checked;
    busy = true; error = ''; render();
    try {
      const result = await api('/api/profile-following', { method: 'POST', body: { enabled } });
      if (!result.ok) throw new Error(result.message || t('El seguimiento automático no está disponible. Se reintentará más tarde.'));
      getConfig().profileFollowing = result.following;
      await refresh();
    } catch (reason) { error = reason.message; notify?.(t(error)); }
    finally { busy = false; render(); }
  });
  return { render };
}
