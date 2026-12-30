import fs from 'fs/promises';
import path from 'path';
import { chromium } from 'playwright';
import { launchExternalChromium } from './externalChromium.js';
import { installCookieConsentHandling } from './cookieConsent.js';
import { browserSessionDir, readConfig } from './storage.js';
import { inspectCrealityPage, inspectCrealityPageWithChallengeRecovery, normalizeCaughtError, observeCrealityPage } from './crealityDiagnostics.js';
import { isNavigationTimeout, navigateToCrealityPage } from './crealityNavigation.js';
import { confirmAuthenticatedSession } from './sessionMonitor.js';
import { rememberApiSession, clearApiSession, apiPost } from './apiSession.js';
import { captureRememberedApiAccount, recoverApiSession } from './apiSessionRecovery.js';
import { captureSessionProfileResponse } from './sessionProfileResponse.js';

const PROFILE_LOCK_FILES = ['SingletonLock', 'SingletonCookie', 'SingletonSocket', 'lock'];
const SESSION_CHECK_URL = 'https://www.crealitycloud.com/es/workbench-beta/?type=1';
const SESSION_PROFILE_API_PATH = '/api/cxy/v3/user/getInfo';
let activeContext = null;
let activeMode = '';
let activeBrowserVersion = '';
let closingContext = null;

export async function withAutomationBrowser(options, callback) {
  if (activeMode === 'interactive') {
    throw browserError(
      'REMOTE_BROWSER_OPEN',
      'El navegador remoto está abierto. La tarea se reintentará cuando termine la sesión interactiva.',
      false
    );
  }
  if (activeMode) {
    throw browserError('BROWSER_BUSY', 'Ya hay otra operación utilizando el navegador.', false);
  }

  activeMode = 'automation';
  try {
    activeContext = await launchWithRecovery(
      { ...baseOptions(), ...(options || {}) }
    );
    activeBrowserVersion = activeContext.browser()?.version() || '';
    watchContext(activeContext);
    const sessionCheck = await assertAuthenticatedSession(activeContext);
    if (!sessionCheck.allowTask) throw sessionCheckUnavailableError(Object.assign(new Error('La comprobación del perfil no confirmó una sesión autenticada.'), { technical: sessionCheck.technical }));
    if (sessionCheck.confirmAuthenticated) await confirmAuthenticatedSession();
    return await callback(activeContext);
  } catch (error) {
    throw normalizeBrowserError(error);
  } finally {
    await closeActiveContext();
  }
}

export async function withIsolatedBrowser(options, callback) {
  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage']
  });
  const context = await browser.newContext({
    viewport: { width: 1366, height: 768 },
    colorScheme: 'light',
    locale: process.env.CCTOOLS_BROWSER_LOCALE || 'es-ES',
    timezoneId: process.env.TZ || 'Europe/Madrid',
    ...(options || {})
  });
  try {
    await installCookieConsentHandling(context);
    return await callback(context);
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

export async function withParallelSessionBrowser(options, callback) {
  if (activeMode !== 'automation' || !activeContext) {
    return withAutomationBrowser(options, callback);
  }

  const storageState = await activeContext.storageState().catch(() => null);
  if (!storageState) {
    throw browserError('BROWSER_BUSY', 'Ya hay otra operación utilizando el navegador.', false);
  }
  return withIsolatedBrowser({ ...(options || {}), storageState }, callback);
}

export async function restartAutomationBrowser(options = {}) {
  if (activeMode && activeMode !== 'automation') {
    throw browserError('BROWSER_BUSY', 'Otra operación está utilizando el navegador.', false);
  }

  await closeActiveContext();
  activeMode = 'automation';
  try {
    activeContext = await launchWithRecovery(
      { ...baseOptions(), ...options }
    );
    activeBrowserVersion = activeContext.browser()?.version() || '';
    watchContext(activeContext);
    return activeContext;
  } catch (error) {
    activeMode = '';
    throw error;
  }
}

export async function openInteractiveBrowser(url) {
  if (activeMode && activeMode !== 'interactive') {
    throw browserError('BROWSER_BUSY', 'Hay otra operación utilizando el navegador. Inténtalo de nuevo cuando termine.', false);
  }

  if (!activeContext) {
    activeMode = 'interactive';
    try {
      activeContext = await launchWithRecovery({ ...baseOptions(), headless: false });
      activeBrowserVersion = activeContext.browser()?.version() || '';
      watchContext(activeContext);
    } catch (error) {
      activeMode = '';
      throw error;
    }
  }

  const page = activeContext.pages()[0] || await activeContext.newPage();
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  return page;
}

export async function closeInteractiveBrowser() {
  if (activeMode !== 'interactive') return false;
  await closeActiveContext();
  return true;
}

export async function verifyPersistedSession() {
  if (activeMode !== 'interactive') {
    const response = await apiPost(SESSION_PROFILE_API_PATH, {});
    if (response.ok && profileSessionState({ code: 0, result: response.result }, 200) === 'authenticated') {
      const session = await confirmAuthenticatedSession();
      return { checked: true, ...session, authenticated: true, channel: 'api' };
    }
    if (response.reason === 'LOGIN_REQUIRED') throw browserError('LOGIN_REQUIRED', 'La sesión de Creality Cloud ha caducado.', true);
  }
  if (activeMode === 'automation') {
    throw browserError('BROWSER_BUSY', 'Ya hay otra operación utilizando el navegador.', false);
  }

  if (activeMode === 'interactive' && activeContext) {
    const page = activeContext.pages().find((candidate) => isCrealityApplicationPage(candidate.url()));
    if (!page) {
      return { checked: false, authenticated: false, reason: 'LOGIN_IN_PROGRESS' };
    }
    const sessionCheck = await assertAuthenticatedSession(activeContext, page);
    if (!sessionCheck.confirmAuthenticated) {
      return {
        checked: false,
        authenticated: false,
        reason: 'SESSION_CHECK_INCONCLUSIVE'
      };
    }
    const session = await confirmAuthenticatedSession();
    return { checked: true, ...session };
  }

  let session = null;
  await withAutomationBrowser({}, async () => {
    session = { authenticated: true };
  });
  return { checked: true, ...(session || {}), authenticated: true };
}

export async function verifyPersistedChallenge(challengeUrl = '') {
  const targetUrl = isCrealityApplicationPage(challengeUrl) ? challengeUrl : SESSION_CHECK_URL;
  let result = null;
  await withAutomationBrowser({}, async (context) => {
    const page = context.pages()[0] || await context.newPage();
    const observer = observeCrealityPage(page, 'challenge-recheck');
    try {
      await navigateToCrealityPage(page, targetUrl, { timeout: 45_000, attempts: 1 });
      await page.waitForTimeout(2_000);
      const diagnostic = await inspectCrealityPageWithChallengeRecovery(page, observer, {
        requireBody: true,
        challengeTargetUrl: targetUrl,
        challengeTimeout: 60_000
      });
      if (diagnostic) throw diagnosticBrowserError(diagnostic);
      result = {
        checked: true,
        authenticated: true,
        checkedAt: new Date().toISOString(),
        url: page.url()
      };
    } finally {
      observer.stop();
    }
  });
  return result || { checked: false, authenticated: false, reason: 'CHALLENGE_CHECK_INCONCLUSIVE' };
}

export async function attemptRememberedSessionLogin(options = {}) {
  const expectedUserId = String(options.expectedUserId || '').trim();
  if (activeMode !== 'interactive') {
    const response = await apiPost(SESSION_PROFILE_API_PATH, {});
    const payload = { code: 0, result: response.result };
    const userId = profileSessionUserId(payload);
    if (response.ok && profileSessionState(payload, 200) === 'authenticated' && (!expectedUserId || userId === expectedUserId)) {
      const session = await confirmAuthenticatedSession();
      return { attempted: true, ...session, authenticated: true, channel: 'api', userId };
    }
    const config = await readConfig();
    const automatic = await recoverApiSession({ enabled: config.crealitySession?.autoLoginEnabled === true, expectedUserId: expectedUserId || config.crealityProfile?.userId || '', timezone: config.timezone });
    if (automatic.authenticated) {
      const session = await confirmAuthenticatedSession();
      return { ...automatic, ...session };
    }
  }
  if (activeMode) {
    return {
      attempted: false,
      authenticated: false,
      reason: activeMode === 'interactive' ? 'LOGIN_IN_PROGRESS' : 'BROWSER_BUSY'
    };
  }

  activeMode = 'automation';
  try {
    activeContext = await launchWithRecovery(
      { ...baseOptions(), headless: false }
    );
    activeBrowserVersion = activeContext.browser()?.version() || '';
    watchContext(activeContext);
    const page = activeContext.pages()[0] || await activeContext.newPage();

    await page.goto(SESSION_CHECK_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    if (isCrealityIdentityPage(page.url())) {
      const rememberedAccounts = await page.evaluate(() => window.localStorage.getItem('id-application-user'));
      const selection = prioritizeRememberedAccount(rememberedAccounts, expectedUserId);
      if (!selection.ok) {
        return {
          attempted: true,
          authenticated: false,
          reason: 'MANUAL_LOGIN_REQUIRED',
          message: rememberedAccountFailureMessage(selection.reason),
          url: page.url()
        };
      }
      if (selection.serialized !== rememberedAccounts) {
        await page.evaluate((serialized) => {
          window.localStorage.setItem('id-application-user', serialized);
        }, selection.serialized);
      }
      await page.goto(rememberedAccountAutoLoginUrl(page.url()), {
        waitUntil: 'domcontentloaded',
        timeout: 30000
      });
      await page.waitForURL(
        (url) => isCrealityApplicationPage(url.toString()),
        { timeout: 20000, waitUntil: 'domcontentloaded' }
      ).catch(() => null);
    }

    if (!isCrealityApplicationPage(page.url())) {
      return {
        attempted: true,
        authenticated: false,
        reason: 'MANUAL_LOGIN_REQUIRED',
        message: 'Creality Cloud requiere completar el inicio de sesión manualmente.',
        url: page.url()
      };
    }

    const sessionCheck = await assertAuthenticatedSession(activeContext, page);
    if (!sessionCheck.confirmAuthenticated) {
      return {
        attempted: true,
        authenticated: false,
        reason: 'SESSION_CHECK_INCONCLUSIVE',
        url: page.url()
      };
    }
    if (expectedUserId && sessionCheck.userId && sessionCheck.userId !== expectedUserId) {
      return {
        attempted: true,
        authenticated: false,
        reason: 'MANUAL_LOGIN_REQUIRED',
        message: 'La cuenta recuperada no coincide con el perfil configurado en CC Tools.',
        url: page.url()
      };
    }
    const session = await confirmAuthenticatedSession();
    return { attempted: true, ...session, authenticated: true, url: page.url() };
  } catch (error) {
    const normalized = normalizeBrowserError(error);
    if (normalized?.code === 'LOGIN_REQUIRED') {
      return {
        attempted: true,
        authenticated: false,
        reason: 'MANUAL_LOGIN_REQUIRED',
        message: 'La cuenta recordada ya no permite iniciar sesión automáticamente.',
        url: activeContext?.pages?.()[0]?.url?.() || ''
      };
    }
    throw normalized;
  } finally {
    await closeActiveContext();
  }
}

export function browserManagerState() {
  return {
    mode: activeMode || 'idle',
    active: Boolean(activeContext),
    engine: 'chromium',
    version: activeBrowserVersion
  };
}

export async function shutdownBrowser() {
  await closeActiveContext();
}

export async function abortAutomationBrowser() {
  if (activeMode !== 'automation') return false;
  await closeActiveContext();
  return true;
}

export function normalizeBrowserError(error) {
  error = normalizeCaughtError(error, {
    code: 'EMPTY_BROWSER_ERROR',
    category: 'technical',
    message: 'El navegador no devolvió información sobre el error.',
    phase: 'automatización del navegador'
  });
  const text = error?.message || String(error);
  if (/\bPage crashed\b|Target crashed|page\.waitForTimeout: Page crashed/i.test(text)) {
    const normalized = browserError(
      'BROWSER_CRASHED',
      'La pestaña de Chromium se cerró inesperadamente durante la ejecución.',
      false,
      text
    );
    normalized.silentRetry = true;
    return normalized;
  }
  if (/page\.goto: Timeout \d+ms exceeded|Navigation timeout/i.test(text)) {
    return crealityServiceUnavailableError(error);
  }
  if (error?.code) return error;
  if (isDisplayError(error)) {
    return browserError(
      'DISPLAY_UNAVAILABLE',
      'La pantalla virtual del navegador no estaba disponible.',
      false,
      text
    );
  }
  if (isProfileLockError(error)) {
    return browserError(
      'BROWSER_PROFILE_LOCKED',
      'Chromium no pudo iniciar porque el perfil de sesión estaba bloqueado.',
      true,
      text
    );
  }
  if (/Target page, context or browser has been closed|browser.*closed/i.test(text)) {
    return browserError(
      'BROWSER_CLOSED',
      'Chromium se cerró de forma inesperada durante la ejecución.',
      true,
      text
    );
  }
  return error;
}

function crealityServiceUnavailableError(error) {
  const normalized = browserError(
    'CREALITY_SERVICE_UNAVAILABLE',
    'Creality Cloud no respondió dentro del tiempo esperado.',
    false,
    error?.message || String(error)
  );
  normalized.silentRetry = true;
  return normalized;
}

async function launchWithRecovery(options) {
  const preflightRecovery = await recoverBrowserProfile();
  if (!preflightRecovery.recovered) {
    const error = browserError(
      'BROWSER_PROFILE_LOCKED',
      'Chromium no pudo iniciar porque el perfil de sesión seguía siendo utilizado por otro proceso.',
      true,
      `Procesos que siguen usando el perfil: ${preflightRecovery.remainingProcesses.join(', ')}`
    );
    error.recovery = preflightRecovery;
    throw error;
  }

  try {
    return await launchExternalChromium(chromiumSessionDir(), options);
  } catch (error) {
    throw normalizeBrowserError(error);
  }
}

async function recoverBrowserProfile() {
  const processes = await findProfileChromiumProcesses();
  for (const pid of processes) {
    await terminateProcess(pid);
  }

  const remaining = await findProfileChromiumProcesses();
  if (remaining.length) {
    return { recovered: false, terminatedProcesses: processes, remainingProcesses: remaining, removedLocks: [] };
  }

  const removedLocks = [];
  for (const filename of PROFILE_LOCK_FILES) {
    const lockPath = path.join(chromiumSessionDir(), filename);
    try {
      await fs.unlink(lockPath);
      removedLocks.push(filename);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }

  return { recovered: true, terminatedProcesses: processes, remainingProcesses: [], removedLocks };
}

async function findProfileChromiumProcesses() {
  if (process.platform !== 'linux') return [];
  const entries = await fs.readdir('/proc', { withFileTypes: true }).catch(() => []);
  const profile = chromiumSessionDir();
  const matches = [];

  for (const entry of entries) {
    if (!entry.isDirectory() || !/^\d+$/.test(entry.name)) continue;
    const cmdline = await fs.readFile(`/proc/${entry.name}/cmdline`, 'utf8').catch(() => '');
    if (/(?:chrome|chromium)/i.test(cmdline) && cmdline.includes(profile)) {
      matches.push(Number(entry.name));
    }
  }
  return matches;
}

async function terminateProcess(pid) {
  try {
    process.kill(pid, 'SIGTERM');
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
    return;
  }

  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    if (!isProcessAlive(pid)) return;
    await delay(100);
  }

  try {
    process.kill(pid, 'SIGKILL');
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
}

function isProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function closeActiveContext() {
  if (closingContext) return closingContext;
  const context = activeContext;
  if (!context) { activeMode = ''; activeBrowserVersion = ''; return; }
  activeContext = null;
  activeMode = 'closing';
  activeBrowserVersion = '';
  // Do not let another task recover or open this profile until Chromium exits.
  closingContext = Promise.resolve().then(async () => {
    // Capture while Chromium is alive; API recovery can then run after a restart.
    await captureApiAccountFromBrowser(context).catch(() => {});
    await context.close();
  }).catch(() => {}).finally(() => {
    closingContext = null;
    activeMode = '';
  });
  return closingContext;
}

async function captureApiAccountFromBrowser(context, requestHeaders = {}) {
  const config = await readConfig();
  const enabled = config.crealitySession?.autoLoginEnabled === true;
  let timer;
  let state = null;
  if (enabled) {
    try {
      state = await Promise.race([context.storageState(), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Account snapshot timed out')), 3000); })]);
    } finally { clearTimeout(timer); }
  }
  await captureRememberedApiAccount(state, enabled, config.crealityProfile?.userId || '', undefined, { requestHeaders, timezone: config.timezone });
}

async function assertAuthenticatedSession(context, preferredPage = null) {
  const page = preferredPage || context.pages()[0] || await context.newPage();
  const observer = observeCrealityPage(page, 'session-check');
  const profileResponses = captureSessionProfileResponse(page, { endpoint: SESSION_PROFILE_API_PATH });
  try {
    await navigateToCrealityPage(page, SESSION_CHECK_URL, {
      timeout: 30000,
      attempts: 2
    });
    await page.waitForTimeout(750);
    const diagnostic = await inspectCrealityPageWithChallengeRecovery(page, observer, {
      challengeTargetUrl: SESSION_CHECK_URL,
      challengeTimeout: 60_000
    });
    if (diagnostic && ['LOGIN_REQUIRED', 'SECURITY_CHALLENGE'].includes(diagnostic.code)) {
      const error = new Error(diagnostic.message);
      error.code = diagnostic.code;
      error.systemic = true;
      error.diagnostic = diagnostic;
      throw error;
    }
    const profileResponse = await profileResponses.wait();
    let profileState = 'unknown';
    let userId = '';
    if (profileResponse) {
      const payload = await profileResponse.json().catch(() => null);
      profileState = profileSessionState(payload, profileResponse.status());
      userId = profileSessionUserId(payload);
      if (profileState === 'authenticated') {
        const requestHeaders = await profileResponse.request().allHeaders().catch(() => ({}));
        rememberApiSession(requestHeaders);
        await captureApiAccountFromBrowser(context, requestHeaders).catch(() => {});
      }
      if (profileState === 'logged_out') {
        clearApiSession();
        const diagnostic = {
          code: 'LOGIN_REQUIRED',
          category: 'session',
          systemic: true,
          message: 'La sesión de Creality Cloud ha caducado o no está iniciada.',
          detectedAt: new Date().toISOString(),
          url: page.url(),
          httpStatus: profileResponse.status(),
          technical: profileSessionTechnical(payload, profileResponse.status())
        };
        const error = new Error(diagnostic.message);
        error.code = diagnostic.code;
        error.systemic = true;
        error.diagnostic = diagnostic;
        throw error;
      }
    }
    return { ...sessionCheckOutcome(profileState), userId, technical: profileResponses.diagnostic() };
  } catch (error) {
    const diagnostic = await inspectCrealityPage(page, observer).catch(() => null);
    if (diagnostic && ['LOGIN_REQUIRED', 'SECURITY_CHALLENGE'].includes(diagnostic.code)) {
      const diagnosedError = new Error(diagnostic.message);
      diagnosedError.code = diagnostic.code;
      diagnosedError.systemic = true;
      diagnosedError.diagnostic = diagnostic;
      throw diagnosedError;
    }
    if (isNavigationTimeout(error) || error?.code === 'NAVIGATION_TARGET_MISMATCH') {
      throw sessionCheckUnavailableError(error, page.url());
    }
    throw error;
  } finally {
    profileResponses.stop();
    observer.stop();
  }
}

function diagnosticBrowserError(diagnostic) {
  const error = new Error(diagnostic.message || 'Creality Cloud devolvió un diagnóstico de navegación.');
  error.code = diagnostic.code || 'CREALITY_PAGE_ERROR';
  error.category = diagnostic.category || 'page';
  error.systemic = Boolean(diagnostic.systemic);
  error.diagnostic = diagnostic;
  return error;
}

export function sessionCheckOutcome(profileState = 'unknown') {
  const authenticated = profileState === 'authenticated';
  return {
    allowTask: authenticated,
    confirmAuthenticated: authenticated,
    state: authenticated ? 'authenticated' : 'inconclusive'
  };
}

export function isCrealityApplicationPage(url) {
  try {
    return new URL(String(url || '')).hostname === 'www.crealitycloud.com';
  } catch {
    return false;
  }
}

export function isCrealityIdentityPage(url) {
  try {
    return new URL(String(url || '')).hostname === 'id.creality.com';
  } catch {
    return false;
  }
}

export function rememberedAccountAutoLoginUrl(value) {
  try {
    const url = new URL(String(value || ''));
    if (url.hostname !== 'id.creality.com') return '';
    url.searchParams.set('auto_login', '1');
    return url.toString();
  } catch {
    return '';
  }
}

export function prioritizeRememberedAccount(value, expectedUserId = '', now = Date.now()) {
  let accounts;
  try {
    accounts = JSON.parse(String(value || ''));
  } catch {
    return { ok: false, reason: 'REMEMBERED_ACCOUNT_INVALID' };
  }
  if (!Array.isArray(accounts) || !accounts.length) {
    return { ok: false, reason: 'REMEMBERED_ACCOUNT_NOT_FOUND' };
  }

  const validAccounts = accounts.filter((account) => String(account?.userId || '').trim());
  if (!validAccounts.length) return { ok: false, reason: 'REMEMBERED_ACCOUNT_NOT_FOUND' };

  const targetUserId = String(expectedUserId || '').trim();
  const selected = targetUserId
    ? validAccounts.find((account) => String(account.userId) === targetUserId)
    : validAccounts.length === 1 ? validAccounts[0] : null;
  if (!selected) {
    return {
      ok: false,
      reason: targetUserId ? 'REMEMBERED_ACCOUNT_NOT_FOUND' : 'REMEMBERED_ACCOUNT_AMBIGUOUS'
    };
  }

  const latestTime = Math.max(Number(now) || Date.now(), ...validAccounts.map((account) => Number(account.time) || 0));
  selected.time = latestTime + 1;
  return {
    ok: true,
    userId: String(selected.userId),
    serialized: JSON.stringify(accounts)
  };
}

function rememberedAccountFailureMessage(reason) {
  if (reason === 'REMEMBERED_ACCOUNT_AMBIGUOUS') {
    return 'Hay varias cuentas recordadas y no se pudo identificar cuál corresponde a CC Tools.';
  }
  if (reason === 'REMEMBERED_ACCOUNT_INVALID') {
    return 'Los datos de la cuenta recordada no son válidos.';
  }
  return 'No se encontró en el navegador la cuenta configurada en CC Tools.';
}

export function profileSessionState(payload, httpStatus = 200) {
  if ([401, 403].includes(Number(httpStatus))) return 'logged_out';
  if (!payload || typeof payload !== 'object') return 'unknown';

  const base = payload?.result?.profileUserInfo?.base || {};
  if (base.userId || base.nickName || base.avatar) return 'authenticated';

  const code = Number(payload.code);
  const message = String(payload.msg || payload.message || '');
  if (code === 4 || /invalid\s*token|unauthori[sz]ed|not\s+logged|login\s+required|iniciar\s+sesi[oó]n/i.test(message)) {
    return 'logged_out';
  }
  if (code === 0 && Object.hasOwn(payload, 'result')) return 'logged_out';
  return 'unknown';
}

export function profileSessionUserId(payload) {
  return String(payload?.result?.profileUserInfo?.base?.userId || '').trim();
}

function profileSessionTechnical(payload, httpStatus) {
  const code = payload && typeof payload === 'object' ? payload.code : '';
  const message = payload && typeof payload === 'object' ? payload.msg || payload.message : '';
  return [
    `Consulta de perfil: HTTP ${Number(httpStatus) || 'desconocido'}.`,
    code !== '' && code !== undefined ? `Código: ${code}.` : '',
    message ? `Respuesta: ${String(message).slice(0, 200)}.` : ''
  ].filter(Boolean).join(' ');
}

export function sessionCheckUnavailableError(error, currentUrl = '') {
  const technical = [
    error?.message || String(error),
    error?.technical ? JSON.stringify(error.technical) : '',
    `Página final: ${currentUrl || 'desconocida'}.`,
    'La sesión no se ha considerado cerrada porque Creality Cloud no llegó a responder.'
  ].join(' ');
  const normalized = browserError(
    'SESSION_CHECK_UNAVAILABLE',
    'Creality Cloud no respondió al comprobar la sesión.',
    false,
    technical
  );
  normalized.silentRetry = true;
  return normalized;
}

function watchContext(context) {
  context.once('close', () => {
    if (activeContext !== context) return;
    activeContext = null;
    activeMode = '';
    activeBrowserVersion = '';
  });
}

function baseOptions() {
  const locale = process.env.CCTOOLS_BROWSER_LOCALE || 'es-ES';
  return {
    headless: false,
    viewport: { width: 1366, height: 768 },
    screen: { width: 1366, height: 768 },
    deviceScaleFactor: 1,
    colorScheme: 'light',
    acceptDownloads: true,
    timeout: 45000,
    locale,
    timezoneId: process.env.TZ || 'Europe/Madrid',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
    env: { ...process.env }
  };
}

function isProfileLockError(error) {
  return /already running|profile(?: directory)? (?:is |appears to be )?(?:in use|locked)|ProcessSingleton|SingletonLock|user data directory is already in use/i.test(error?.message || '');
}

function isDisplayError(error) {
  return /without having an? XServer|Missing X server|Missing X server or \$DISPLAY|ozone_platform_x11.*Missing X server/i.test(error?.message || '');
}

function chromiumSessionDir() {
  return path.join(browserSessionDir(), 'chromium');
}

function browserError(code, message, systemic, technical = '') {
  const error = new Error(message);
  error.code = code;
  error.systemic = systemic;
  error.technical = technical;
  return error;
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
