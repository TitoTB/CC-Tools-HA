import fs from 'node:fs/promises';
import path from 'node:path';
import { apiPost, apiSessionState } from './apiSession.js';
import { readConfig } from './storage.js';
import { DEFAULT_FAVORITE_PROFILE } from './favoriteProfiles.js';

const DAY = 86400000;
const validId = value => /^\d{1,20}$/.test(String(value || '')) && Number.isSafeInteger(Number(value)) && Number(value) > 0;
const failure = (code, message) => Object.assign(new Error(message), { code });
const webPost = (endpoint, body) => apiPost(endpoint, body, { web: true });

export function followingTargets(config = {}, accountId = '') {
  const targets = new Set([DEFAULT_FAVORITE_PROFILE.userId]);
  const community = config.community;
  if (community?.enabled && community.status === 'active' && !community.pending && String(community.profileId) === accountId) {
    for (const profile of community.profiles || []) if (validId(profile.userId)) targets.add(String(profile.userId));
  }
  targets.delete(accountId);
  return [...targets];
}

// Persist separately from config so unrelated settings saves cannot overwrite a
// submitted intent. Consent and all progress belong to one authenticated account.
export function createProfileFollowingService({ loadConfig = readConfig, post = webPost, session = apiSessionState,
  directory = process.env.CCTOOLS_DATA_DIR || path.resolve('data'), now = Date.now, logger = console } = {}) {
  const file = path.join(directory, 'profile-following.json');
  let queue = Promise.resolve(), timer;
  const locked = fn => { const result = queue.catch(() => {}).then(fn); queue = result.catch(() => {}); return result; };
  async function load() {
    try {
      const state = JSON.parse(await fs.readFile(file, 'utf8'));
      if (state.version !== 1 || !validId(state.accountId) || typeof state.enabled !== 'boolean'
        || !state.records || typeof state.records !== 'object' || Array.isArray(state.records)) throw Error('Invalid state');
      return state;
    } catch (error) {
      if (error.code === 'ENOENT') return { version: 1, accountId: '', enabled: false, records: {}, nextAt: 0, lastError: '' };
      throw failure('PROFILE_FOLLOWING_STORAGE_ERROR', 'No se pudo leer el seguimiento automático. No se realizará ningún seguimiento.');
    }
  }
  async function save(state) {
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(file + '.tmp', JSON.stringify(state), { mode: 0o600 });
    await fs.rename(file + '.tmp', file);
  }
  function ready(config, accountId) {
    const current = session();
    return current.available && validId(accountId) && String(current.userId) === accountId
      && String(config.crealityProfile?.userId || '') === accountId;
  }
  async function identify(config, accountId) {
    if (!ready(config, accountId)) throw failure('PROFILE_FOLLOWING_LOGIN_REQUIRED', 'Confirma tu sesión de Creality Cloud antes de activar el seguimiento.');
    const response = await post('/api/cxy/v3/user/getInfo', {});
    const actual = String(response.result?.profileUserInfo?.base?.userId || '');
    if (!response.ok || actual !== accountId || !ready(await loadConfig(), accountId)) {
      throw failure('PROFILE_FOLLOWING_IDENTITY_UNCONFIRMED', 'No se pudo confirmar la cuenta para el seguimiento automático.');
    }
  }
  async function status(config = undefined) {
    const c = config || await loadConfig();
    let state;
    try { state = await load(); } catch (error) { return { enabled: false, consentRequired: true, confirmed: 0, pending: 0, lastError: error.message }; }
    const accountId = String(c.crealityProfile?.userId || '');
    const enabled = state.enabled === true && state.accountId === accountId;
    const targets = enabled ? followingTargets(c, accountId) : [];
    const confirmed = targets.filter(id => state.records[id]?.status === 'following').length;
    return { enabled, consentRequired: !enabled, confirmed, pending: targets.length - confirmed,
      lastError: state.accountId === accountId ? state.lastError || '' : '' };
  }
  async function setEnabled(enabled) {
    if (typeof enabled !== 'boolean') throw failure('PROFILE_FOLLOWING_INPUT_INVALID', 'Selecciona si quieres activar el seguimiento automático.');
    return locked(async () => {
      const config = await loadConfig(), accountId = String(config.crealityProfile?.userId || '');
      const state = await load();
      if (!enabled) {
        state.enabled = false;
        state.lastError = '';
        // A missing account is allowed only for a new, disabled installation.
        if (state.accountId) await save(state);
        return status(config);
      }
      await identify(config, accountId);
      await save({ version: 1, accountId, enabled: true, consentAt: new Date(now()).toISOString(),
        records: state.accountId === accountId ? state.records : {}, nextAt: 0, lastError: '' });
      return status(config);
    });
  }
  async function relation(targetId) {
    const response = await post('/api/cxy/v2/user/getOtherInfo', { userId: Number(targetId) });
    const user = response.result?.userInfo;
    if (!response.ok || String(user?.userId || '') !== targetId || ![0, 1, 2, 3].includes(user.relationship)) {
      throw failure('PROFILE_FOLLOWING_READ_UNAVAILABLE', 'No se pudo comprobar si ya sigues este perfil. Se reintentará más tarde.');
    }
    return user.relationship === 1 || user.relationship === 3;
  }
  async function tick() {
    return locked(async () => {
      const config = await loadConfig(), state = await load(), accountId = state.accountId;
      if (!state.enabled || !ready(config, accountId) || Number(state.nextAt || 0) > now()) return;
      const targetId = followingTargets(config, accountId).find(id => {
        const record = state.records[id];
        return !record || (record.status === 'following' ? Number(record.checkedAt || 0) + DAY <= now() : Number(record.retryAt || 0) <= now());
      });
      if (!targetId) return;
      let record = state.records[targetId] || { attempts: 0 };
      try {
        await identify(config, accountId);
        let followed = await relation(targetId);
        if (!followed) {
          // Revalidate membership and account immediately before the mutation.
          const current = await loadConfig();
          if (!ready(current, accountId) || !followingTargets(current, accountId).includes(targetId)) return;
          record = { ...record, status: 'pending', attempts: Number(record.attempts || 0) + 1, submittedAt: now() };
          state.records[targetId] = record;
          await save(state);
          // Explicit set-to-follow, never a toggle and never action:false. Even
          // on timeout/rejection, a read must settle the result before any retry.
          await post('/api/user/follow', { userIds: [Number(targetId)], action: true });
          if (!ready(await loadConfig(), accountId)) throw failure('PROFILE_FOLLOWING_IDENTITY_UNCONFIRMED', 'La cuenta ha cambiado; el seguimiento queda pendiente de comprobar.');
          followed = await relation(targetId);
          if (!followed) throw failure('PROFILE_FOLLOWING_NOT_CONFIRMED', 'Creality no confirmó el seguimiento. Se comprobará antes de reintentarlo.');
        }
        state.records[targetId] = { status: 'following', checkedAt: now(), attempts: 0 };
        state.lastError = '';
        state.nextAt = now() + 30000;
        await save(state);
        logger.info(`[profile-following] API · ${targetId} · seguimiento confirmado`);
      } catch (error) {
        const attempts = Math.min(10, Math.max(1, Number(record.attempts || 0) + 1));
        state.records[targetId] = { ...record, status: 'pending', attempts,
          retryAt: now() + Math.min(6 * 3600000, 600000 * 2 ** (attempts - 1)) };
        // Do not store API payloads, headers or arbitrary exception messages.
        state.lastError = error.code?.startsWith('PROFILE_FOLLOWING_') ? error.message : 'El seguimiento automático no está disponible. Se reintentará más tarde.';
        state.nextAt = now() + 600000;
        await save(state);
        logger.warn(`[profile-following] API · ${targetId} · ${error.code?.startsWith('PROFILE_FOLLOWING_') ? error.code : 'UNAVAILABLE'}`);
      }
    });
  }
  return { status, setEnabled, tick,
    start() { if (timer) return; const run = () => tick().catch(() => logger.warn('[profile-following] No se pudo revisar el seguimiento automático.')); run(); timer = setInterval(run, 30000); timer.unref?.(); },
    stop() { clearInterval(timer); timer = null; } };
}

export const profileFollowingService = createProfileFollowingService();
