import test from 'node:test';
import assert from 'node:assert/strict';
import { profileHasPriority, renderPriorityAvatar } from '../public/assets/priorityUi.js';
import { configureLanguage } from '../public/assets/i18n.js';

test('priority decoration uses directory identity, not favorite or account flags', () => {
  const config = { crealityProfile: { userId: '42', priority: true },
    crealityFavorites: [{ userId: '43', priority: true }],
    community: { enabled: true, profiles: [{ userId: '42', priority: true }, { userId: '43', priority: false }, { userId: '44', priority: 'true' }] } };
  assert.equal(profileHasPriority(config, '42'), true);
  for (const id of ['43', '44', '99', '']) assert.equal(profileHasPriority(config, id), false);
  config.community.enabled = false;
  assert.equal(profileHasPriority(config, '42'), false);
  assert.equal(profileHasPriority(), false);
});

test('priority refreshes add only one badge, translate it and remove revoked decoration', () => {
  const previous = globalThis.document;
  const classes = new Set(), children = [];
  globalThis.document = { documentElement: {}, createElement: () => ({ attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } }) };
  const avatar = { classList: { toggle(key, value) { if (value) classes.add(key); else classes.delete(key); } },
    querySelector: () => children[0], append: child => children.push(child) };
  try {
    configureLanguage('es');
    renderPriorityAvatar(avatar, true);
    assert.ok(classes.has('has-profile-priority'));
    assert.equal(children[0].title, 'Miembro con prioridad');
    assert.ok(children[0].innerHTML.includes('viewBox="0 0 512 512"'));
    configureLanguage('en');
    renderPriorityAvatar(avatar, true);
    assert.equal(children.length, 1);
    assert.equal(children[0].attrs['aria-label'], 'Priority member');
    renderPriorityAvatar(avatar, false);
    assert.equal(classes.size, 0);
    assert.equal(children[0].hidden, true);
    renderPriorityAvatar(avatar, 'true');
    assert.equal(children[0].hidden, true);
  } finally { globalThis.document = previous; configureLanguage('es'); }
});
