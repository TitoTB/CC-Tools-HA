import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { EventEmitter } from 'node:events';

function fixture() {
  const launches = [];
  const page = { goto: async () => {}, url: () => 'https://www.crealitycloud.com/es/test' };
  const scope = vm.createContext({ process, path, console, setTimeout, clearTimeout,
    browserSessionDir: () => '/data/browser-session',
    normalizeCaughtError: error => error,
    confirmAuthenticatedSession: async () => ({ authenticated: true }),
    apiPost: async () => ({ ok: false, reason: 'NO_SESSION' }),
    readConfig: async () => ({ crealitySession: { autoLoginEnabled: false }, crealityProfile: { userId: '123' } }),
    recoverApiSession: async () => ({ authenticated: false, reason: 'AUTO_LOGIN_DISABLED' }),
    captureRememberedApiAccount: async () => false,
    launchExternalChromium: async (profile, options) => {
      const context = new EventEmitter();
      context.browser = () => ({ version: () => 'fixture' });
      context.pages = () => [page];
      context.close = async () => { context.closed = true; context.emit('close'); };
      launches.push({ profile, options, context });
      return context;
    }
  });
  const source = fs.readFileSync(new URL('../src/browserManager.js', import.meta.url), 'utf8')
    .replace(/^import[^\n]+;\r?$/gm, '').replace(/^export /gm, '');
  vm.runInContext(source + `
    recoverBrowserProfile = async () => ({ recovered: true });
    assertAuthenticatedSession = async () => ({ allowTask: true, confirmAuthenticated: true });
  `, scope);
  return { scope, launches };
}

test('automatización, recuperación y acceso manual usan el mismo perfil externo visible', async () => {
  const { scope, launches } = fixture();
  await scope.withAutomationBrowser({ downloadsPath: '/data/downloads/batch' }, async context => {
    assert.equal(context, launches[0].context);
    assert.equal(scope.browserManagerState().mode, 'automation');
    await assert.rejects(scope.openInteractiveBrowser('https://www.crealitycloud.com/es/test'), { code: 'BROWSER_BUSY' });
  });
  assert.equal(launches[0].context.closed, true);
  assert.equal(launches[0].options.downloadsPath, '/data/downloads/batch');
  await scope.attemptRememberedSessionLogin();
  await scope.openInteractiveBrowser('https://www.crealitycloud.com/es/test');
  await assert.rejects(scope.withAutomationBrowser({}, () => {}), { code: 'REMOTE_BROWSER_OPEN' });
  await scope.closeInteractiveBrowser();
  assert.equal(launches.length, 3);
  for (const launch of launches) {
    assert.equal(launch.profile, path.join('/data/browser-session', 'chromium'));
    assert.equal(launch.options.headless, false);
    assert.equal(launch.context.closed, true);
  }
});

test('a browser with an inconclusive session closes without executing the task callback', async () => {
  const { scope, launches } = fixture();
  scope.assertAuthenticatedSession = async () => ({ allowTask: false, confirmAuthenticated: false });
  let executed = false;
  await assert.rejects(scope.withAutomationBrowser({}, async () => { executed = true; }), {
    code: 'SESSION_CHECK_UNAVAILABLE', systemic: false
  });
  assert.equal(executed, false);
  assert.equal(launches[0].context.closed, true);
});

test('una sesión API válida evita abrir Chromium para comprobar o recuperar el acceso', async () => {
  const { scope, launches } = fixture();
  scope.apiPost = async () => ({ ok: true, result: { profileUserInfo: { base: { userId: '123' } } } });
  const checked = await scope.verifyPersistedSession();
  assert.equal(checked.channel, 'api');
  assert.equal(checked.authenticated, true);
  const recovered = await scope.attemptRememberedSessionLogin({ expectedUserId: '123' });
  assert.equal(recovered.channel, 'api');
  assert.equal(recovered.userId, '123');
  assert.equal(launches.length, 0);
});

test('el reinicio de una descarga cierra el proceso anterior y conserva su directorio', async () => {
  const { scope, launches } = fixture();
  await scope.withAutomationBrowser({}, async () => {
    await scope.restartAutomationBrowser({ downloadsPath: '/data/downloads/retry' });
    assert.equal(launches[0].context.closed, true);
    assert.equal(launches[1].options.downloadsPath, '/data/downloads/retry');
    assert.equal(launches[1].profile, launches[0].profile);
  });
  assert.equal(launches[1].context.closed, true);
});

test('el fallo de una tarea y el apagado cierran Chromium externo', async () => {
  const { scope, launches } = fixture();
  await assert.rejects(scope.withAutomationBrowser({}, async () => { throw new Error('fixture failure'); }), /fixture failure/);
  assert.equal(launches[0].context.closed, true);
  await scope.openInteractiveBrowser('https://www.crealitycloud.com/es/test');
  await scope.shutdownBrowser();
  assert.equal(launches[1].context.closed, true);
  assert.equal(scope.browserManagerState().active, false);
});

test('bloquea tareas y acceso manual hasta que Chromium termina de cerrar el perfil', async () => {
  const { scope, launches } = fixture();
  let entered, finish;
  const closing = new Promise(resolve => { entered = resolve; });
  const gate = new Promise(resolve => { finish = resolve; });
  const task = scope.withAutomationBrowser({}, async context => {
    const close = context.close;
    context.close = async () => { entered(); await gate; await close(); };
  });
  await closing;
  assert.equal(scope.browserManagerState().mode, 'closing');
  await assert.rejects(scope.withAutomationBrowser({}, async () => {}), { code: 'BROWSER_BUSY' });
  await assert.rejects(scope.openInteractiveBrowser('https://www.crealitycloud.com/es/test'), { code: 'BROWSER_BUSY' });
  let stopped = false;
  const stop = scope.shutdownBrowser().then(() => { stopped = true; });
  await Promise.resolve();
  assert.equal(stopped, false);
  finish(); await Promise.all([task, stop]);
  assert.equal(launches[0].context.closed, true);
  assert.equal(scope.browserManagerState().mode, 'idle');
});
