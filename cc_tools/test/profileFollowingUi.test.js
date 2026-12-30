import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { createProfileFollowingUi } from '../public/assets/profileFollowingUi.js';
import { configureLanguage } from '../public/assets/i18n.js';

test('initial status refresh completes before Settings navigation is registered', async () => {
  const source = await fs.readFile(new URL('../public/assets/app.js', import.meta.url), 'utf8');
  // Replay these actual startup statements in their original source order. The
  // first refresh calls the following controller; a late const aborts startup
  // before the Settings listener is registered, even when unit controls work.
  const declarations = [...source.matchAll(/const profileFollowingUi = createProfileFollowingUi\([^;]+;/g)];
  const firstRefresh = /^await refresh\(\);/m.exec(source);
  const navigation = /^\$\('#creality-menu-settings'\)\.addEventListener\([^\n]+/m.exec(source);
  assert.equal(declarations.length, 1);
  assert.ok(firstRefresh && navigation);
  const statements = [declarations[0], firstRefresh, navigation].sort((a, b) => a.index - b.index).map(match => match[0]).join('\n');
  const events = [];
  const context = { state: { config: {} }, api() {}, toast() {}, showView: view => events.push(view),
    createProfileFollowingUi: () => ({ render: () => events.push('render') }),
    $: () => ({ addEventListener: (event, callback) => { events.push('navigation'); callback(); } }) };
  await vm.runInNewContext(`(async () => { async function refresh() { profileFollowingUi.render(); } ${statements} })()`, context);
  assert.deepEqual(events, ['render', 'navigation', 'settings']);
});

test('following control requires an explicit action, preserves confirmed server state and restores rejected changes', async () => {
  const previous = globalThis.document;
  configureLanguage('en');
  const toggle = { checked: false, disabled: false, addEventListener(event, callback) { this.change = callback; } };
  const communityToggle = { checked: false, disabled: false, addEventListener(event, callback) { this.change = callback; } };
  const message = { textContent: '' };
  const communityMessage = { textContent: '' };
  globalThis.document = { getElementById: id => ({ 'profile-following-enabled': toggle, 'profile-following-status': message,
    'community-following-enabled': communityToggle, 'community-following-status': communityMessage })[id] };
  try {
    let config = { profileFollowing: { enabled: false } }, allowed = true, requests = [], refreshes = 0;
    const ui = createProfileFollowingUi({ getConfig: () => config,
      api: async (url, opts) => { requests.push({ url, opts }); return allowed ? { ok: true, following: { enabled: opts.body.enabled } } : { ok: false, message: 'No se pudo confirmar la cuenta para el seguimiento automático.' }; },
      refresh: async () => { refreshes++; } });
    ui.render();
    assert.equal(requests.length, 0);
    assert.equal(message.textContent, '');
    toggle.checked = true; await toggle.change();
    assert.equal(requests[0].url, '/api/profile-following');
    assert.deepEqual(requests[0].opts.body, { enabled: true });
    assert.equal(refreshes, 1);
    assert.equal(toggle.checked, true);
    assert.equal(communityToggle.checked, true);
    assert.equal(message.textContent, '');
    assert.equal(communityMessage.textContent, '');
    allowed = false; toggle.checked = false; await toggle.change();
    assert.equal(toggle.checked, true);
    assert.equal(toggle.disabled, false);
    assert.equal(communityToggle.checked, true);
    assert.equal(communityMessage.textContent, message.textContent);
    assert.match(message.textContent, /account could not be confirmed/);
    config = { profileFollowing: { enabled: false } };
    allowed = true; toggle.checked = true; await toggle.change();
    assert.equal(toggle.checked, true);
    communityToggle.checked = false; await communityToggle.change();
    assert.equal(toggle.checked, false);
    assert.equal(communityToggle.checked, false);
    assert.deepEqual(requests.at(-1).opts.body, { enabled: false });
  } finally { globalThis.document = previous; configureLanguage('es'); }
});
