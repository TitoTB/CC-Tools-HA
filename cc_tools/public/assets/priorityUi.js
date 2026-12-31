import { t } from './i18n.js';

// Presentation only: priority never changes task ordering here. The directory
// returned by WordPress is the authority, including for manually saved authors.
export function profileHasPriority(config = {}, userId = '') {
  const id = String(userId || '').trim();
  if (!id || config.community?.enabled !== true) return false;
  return (config.community.profiles || []).some(profile => String(profile.userId) === id && profile.priority === true);
}

// Font Awesome Free 7.3.1, brands Patreon, Fonticons, Inc. (CC BY 4.0).
// https://fontawesome.com/license/free
const patreonIcon = '<svg viewBox="0 0 512 512" aria-hidden="true"><path fill="currentColor" d="M490 153.8c-.1-65.4-51-119-110.7-138.3-74.2-24-172-20.5-242.9 12.9-85.8 40.5-112.8 129.3-113.8 217.8-.8 72.8 6.4 264.4 114.6 265.8 80.3 1 92.3-102.5 129.5-152.3 26.4-35.5 60.5-45.5 102.4-55.9 72-17.8 121.1-74.7 121-150l-.1 0z"/></svg>';

export function renderPriorityAvatar(avatar, enabled) {
  if (!avatar) return;
  avatar.classList.toggle('has-profile-priority', enabled === true);
  let badge = avatar.querySelector('.priority-patreon');
  if (!badge && enabled === true) {
    badge = document.createElement('span');
    badge.className = 'priority-patreon';
    badge.setAttribute('role', 'img');
    badge.innerHTML = patreonIcon;
    avatar.append(badge);
  }
  if (badge) {
    badge.hidden = enabled !== true;
    badge.title = t('Miembro con prioridad');
    badge.setAttribute('aria-label', t('Miembro con prioridad'));
  }
}
