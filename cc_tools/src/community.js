import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { apiPost, apiSessionState } from './apiSession.js';
import { parseCrealityProfile } from './crealityProfile.js';
import { ensureTaskApiSession } from './taskSession.js';
import { readConfig, writeConfig, deactivateFavoriteProfile } from './storage.js';
import { COMMUNITY_DEFAULT, effectiveFavoriteProfiles, enableCommunityPriority, normalizeCommunity } from './communityProfiles.js';
import { queueConfiguredFavoriteSyncs } from './favoriteModelIndex.js';

const DAY = 86400000;
const SITE = 'https://aguacatec.es/wp-json/cc-tools/v1';
const fail = (code, message) => Object.assign(new Error(message), { code });
export function nextCommunitySync(now, installationId) {
  const offset = crypto.createHash('sha256').update(installationId).digest().readUInt32BE(0) % DAY;
  let next = Math.floor(now / DAY) * DAY + offset;
  if (next <= now) next += (Math.floor((now - next) / DAY) + 1) * DAY;
  return new Date(next).toISOString();
}
export function createCommunityService({ read = readConfig, write = writeConfig, deactivate = deactivateFavoriteProfile,
  post = apiPost, session = apiSessionState, ensureSession = ensureTaskApiSession, fetcher = fetch, now = Date.now,
  scheduleIndex = queueConfiguredFavoriteSyncs,
  directory = process.env.CCTOOLS_DATA_DIR || path.resolve('data') } = {}) {
  const secretPath = path.join(directory, 'community-registration.json');
  let queue = Promise.resolve(), timer;
  function locked(fn) { const result = queue.catch(() => {}).then(fn); queue = result.catch(() => {}); return result; }
  async function secret() {
    try { const s = JSON.parse(await fs.readFile(secretPath, 'utf8'));
      if (!/^[\da-f-]{36}$/i.test(s.installationId) || !/^[\da-f]{64}$/i.test(s.credential)) throw Error('Invalid registration');
      return s;
    } catch (e) {
      if (e.code !== 'ENOENT') throw fail('COMMUNITY_STORAGE_ERROR', 'No se pudo leer la inscripción de comunidad. Se conserva el fichero para recuperar la gestión del perfil.');
      return null;
    }
  }
  async function persist(s) {
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(secretPath + '.tmp', JSON.stringify(s), { mode: 0o600 });
    await fs.rename(secretPath + '.tmp', secretPath);
  }
  async function identity() {
    const config = await read();
    const expected = String(config.crealityProfile?.userId || '');
    let current = session();
    // The browser may still be signed in after the in-memory API headers were lost.
    // Reuse the task preflight before claiming the user is logged out.
    if (!current.available || !/^\d+$/.test(current.userId) || (expected && current.userId !== expected)) {
      await ensureSession(config);
      current = session();
    }
    if (!current.available || !/^\d+$/.test(current.userId)) throw fail('COMMUNITY_LOGIN_REQUIRED', 'Inicia sesión en Creality Cloud desde CC Tools antes de compartir tu perfil.');
    if (expected && current.userId !== expected) throw fail('COMMUNITY_IDENTITY_UNCONFIRMED', 'No se pudo confirmar el perfil de la sesión actual.');
    const r = await post('/api/cxy/v3/user/getInfo', {});
    if (!r.ok) throw fail('COMMUNITY_LOGIN_REQUIRED', 'No se pudo confirmar la sesión de Creality Cloud. Inicia sesión antes de compartir tu perfil.');
    const p = parseCrealityProfile({ result: r.result });
    if (!/^\d{1,20}$/.test(p.userId) || p.userId !== current.userId) throw fail('COMMUNITY_IDENTITY_UNCONFIRMED', 'No se pudo confirmar el perfil de la sesión actual.');
    return publicProfile(p);
  }
  function publicProfile(p) {
    const name = Array.from(String(p.name || p.userId).replace(/[\x00-\x1f\x7f]/g, ' ')).slice(0, 120).join('').trim() || p.userId;
    return { userId: p.userId, name, avatarUrl: String(p.avatarUrl || '').length <= 2048 ? p.avatarUrl || '' : '', profileUrl: `https://www.crealitycloud.com/es/user/${p.userId}` };
  }
  async function request(action, s, profile) {
    let response, body;
    try {
      response = await fetcher(`${SITE}/${action}`, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.credential}`, 'User-Agent': 'CC-Tools-Community/0.1.0' },
        body: JSON.stringify({ installationId: s.installationId, ...(profile ? { profile } : {}) }) });
      const length = Number(response.headers.get('content-length') || 0);
      if (length > 2_000_000) throw Error('Oversized response');
      const reader = response.body.getReader(); let total = 0, chunks = [];
      for (;;) { const { done, value } = await reader.read(); if (done) break; total += value.length; if (total > 2_000_000) { await reader.cancel(); throw Error('Oversized response'); } chunks.push(value); }
      body = JSON.parse(Buffer.concat(chunks).toString());
    } catch { throw fail('COMMUNITY_UNAVAILABLE', 'No se pudo contactar con la comunidad de aguacatec.es. La solicitud se reintentará automáticamente.'); }
    if (!response.ok || body?.ok !== true) {
      const code = String(body?.code || body?.error || 'COMMUNITY_UNAVAILABLE').toLowerCase();
      if (code.includes('blocked')) throw fail('COMMUNITY_BLOCKED', 'Este perfil está bloqueado en la comunidad.');
      if (code.includes('inactive') || code.includes('revoked')) throw fail('COMMUNITY_INACTIVE', 'El perfil ha sido dado de baja desde la administración de la comunidad.');
      throw fail('COMMUNITY_UNAVAILABLE', response.status === 404 ? 'El plugin CC Tools todavía no está disponible en aguacatec.es. La solicitud queda pendiente.' : 'No se pudo completar la solicitud de comunidad. Se reintentará automáticamente.');
    }
    if (action !== 'leave' && (!Array.isArray(body.profiles) || body.profiles.length > 5000 || body.profiles.some(p => !/^\d{1,20}$/.test(String(p?.userId || ''))))) {
      throw fail('COMMUNITY_UNAVAILABLE', 'El directorio de comunidad no se pudo verificar. Se conserva el listado anterior.');
    }
    return body;
  }
  async function saveCommunity(patch, before) {
    const c = await read(); const old = before || effectiveFavoriteProfiles(c);
    c.community = normalizeCommunity({ ...c.community, ...patch });
    await write(c);
    const keep = new Set(effectiveFavoriteProfiles(c).map(p => p.userId));
    for (const p of old) if (!keep.has(p.userId)) await deactivate(p.userId);
    return c.community;
  }
  async function attempt(s, c, profile) {
    const action = c.community.pending === 'leave' || !c.community.enabled ? 'leave' : c.community.pending === 'join' ? 'join' : 'sync';
    try {
      const result = await request(action, s, action === 'join' ? profile || s.profile : action === 'sync' ? s.profile : undefined);
      if (action === 'leave') return await saveCommunity({ ...COMMUNITY_DEFAULT, profileId: '', profiles: [], status: 'inactive' });
      const latest = await read(), oldMetadata = new Map((latest.community?.profiles || []).map(p => [p.userId, p]));
      const profiles = result.profiles.map(p => ({ ...oldMetadata.get(String(p.userId)), userId: String(p.userId), name: p.name, avatarUrl: p.avatarUrl, profileUrl: p.profileUrl, priority: p.priority === true }));
      const community = await saveCommunity({ enabled: true, profileId: s.profile.userId, profiles, pending: '', status: 'active', lastSyncAt: new Date(now()).toISOString(), priorityCheckedAt:new Date(now()).toISOString(), nextSyncAt: nextCommunitySync(now(), s.installationId), nextAttemptAt: '', lastError: '' });
      // Directory availability is independent of model-index API failures.
      Promise.resolve().then(() => scheduleIndex()).catch(e => console.error('[community] index:', e.message));
      return community;
    } catch (e) {
      if (['COMMUNITY_BLOCKED','COMMUNITY_INACTIVE'].includes(e.code)) return await saveCommunity({ enabled: false, profiles: [], pending: '', status: e.code === 'COMMUNITY_BLOCKED' ? 'blocked' : 'inactive', lastError: e.message, nextAttemptAt: '', nextSyncAt: '' });
      return await saveCommunity({ status: action === 'leave' ? 'leaving' : action === 'join' ? 'joining' : 'error', lastError: e.message,
        nextAttemptAt: new Date(now() + 3600000 + crypto.randomInt(0, 900000)).toISOString() });
    }
  }
  async function toggle(enabled) {
    return locked(async () => {
      let c = await read(), s;
      if (!enabled) {
        // Local opt-out must succeed even when registration storage is damaged.
        await saveCommunity({ enabled: false, pending: 'leave', status: 'leaving', nextSyncAt: '', nextAttemptAt: '', lastError: '' });
        try { s = await secret(); } catch (e) { return saveCommunity({ lastError: e.message }); }
        if (s) return attempt(s, await read());
        return c.community?.profileId ? saveCommunity({ lastError: 'Falta la inscripción local para confirmar la baja remota. Puedes retirarla desde WordPress; también caducará sin renovación.' })
          : saveCommunity({ ...COMMUNITY_DEFAULT, profiles: [] });
      }
      try { s = await secret(); } catch (e) {
        await saveCommunity({ enabled: false, pending: 'leave', status: 'leaving', nextSyncAt: '', lastError: e.message });
        throw e;
      }
      if (!s && c.community?.profileId) {
        await saveCommunity({ enabled: false, pending: 'leave', status: 'leaving', nextSyncAt: '', lastError: 'Se ha perdido la inscripción local. Recupera la credencial o retira el perfil anterior desde WordPress antes de volver a participar.' });
        throw fail('COMMUNITY_STORAGE_ERROR', 'La baja anterior no se pudo confirmar. Recupera la inscripción local o retira el perfil desde WordPress antes de volver a participar.');
      }
      const p = await identity();
      if (s?.profile && s.profile.userId !== p.userId && (c.community?.enabled || c.community?.pending)) {
        await saveCommunity({ enabled: false, pending: 'leave', status: 'leaving' });
        await attempt(s, await read());
        c = await read(); if (c.community.pending) throw fail('COMMUNITY_LEAVE_PENDING', 'La baja del perfil anterior está pendiente. Espera a que se confirme antes de compartir la nueva cuenta.');
      }
      if (c.community?.enabled && !c.community.pending && s?.profile?.userId === p.userId) return c.community;
      s ||= { installationId: crypto.randomUUID(), credential: crypto.randomBytes(32).toString('hex') };
      s.profile = p; await persist(s);
      c = await read(); c.crealityProfile = { ...c.crealityProfile, ...p };
      enableCommunityPriority(c); c.community = normalizeCommunity({ ...c.community, enabled: true, pending: 'join', status: 'joining', profileId: p.userId, nextAttemptAt: '', lastError: '' });
      await write(c); return attempt(s, c, p);
    });
  }
  async function tick({ force = false } = {}) {
    return locked(async () => {
      let c = await read();
      if (force && !c.community?.enabled) throw fail('COMMUNITY_NOT_ACTIVE', 'Activa la comunidad y espera a que se confirme el alta antes de actualizarla.');
      if (!c.community?.enabled && !c.community?.pending) return;
      let s;
      try { s = await secret(); } catch (e) { return saveCommunity({ enabled: false, pending: 'leave', status: 'leaving', nextSyncAt: '', lastError: e.message }); }
      if (!s) return saveCommunity({ enabled: false, pending: 'leave', profiles: [], status: 'leaving', lastError: 'Falta la inscripción local. La baja remota necesita recuperar la credencial o retirar el perfil desde WordPress.' });
      const current = String(c.crealityProfile?.userId || '');
      const sessionId = session().userId;
      if (c.community.enabled && ((current && current !== s.profile?.userId) || (sessionId && sessionId !== s.profile?.userId))) {
        await saveCommunity({ enabled: false, pending: 'leave', status: 'leaving', nextAttemptAt: '', lastError: '' }); c = await read();
      }
      if (force && (!c.community.enabled || c.community.pending)) throw fail('COMMUNITY_NOT_ACTIVE', 'Activa la comunidad y espera a que se confirme el alta antes de actualizarla.');
      if (force && now() - Date.parse(c.community.lastSyncAt || '') < 60000) throw fail('COMMUNITY_REFRESH_COOLDOWN', 'La comunidad acaba de actualizarse. Espera un minuto antes de volver a intentarlo.');
      // Repair first deadlines written by 1.0.65/66, which could exceed 24 h.
      const last = Date.parse(c.community.lastSyncAt || '');
      if (!c.community.pending && Number.isFinite(last) && Date.parse(c.community.nextSyncAt || '') > last + DAY) {
        await saveCommunity({ nextSyncAt: nextCommunitySync(last, s.installationId) });
        c = await read();
      }
      if (force && c.community.nextAttemptAt && Date.parse(c.community.nextAttemptAt) > now()) throw fail('COMMUNITY_REFRESH_COOLDOWN', 'La comunidad no está disponible temporalmente. Espera al próximo reintento automático.');
      if (c.community.nextAttemptAt && Date.parse(c.community.nextAttemptAt) > now()) return;
      // One metadata refresh after upgrading an existing registration. Even an
      // older WordPress response is marked checked, avoiding polling loops.
      if (!force && !c.community.pending && c.community.priorityCheckedAt && Date.parse(c.community.nextSyncAt || '') > now()) return;
      if (c.community.enabled && current === s.profile?.userId && c.crealityProfile?.name) {
        s.profile = publicProfile(c.crealityProfile); await persist(s);
      }
      return attempt(s, c);
    });
  }
  return { toggle, tick, refresh: () => tick({ force: true }), start() { if (timer) return; tick().catch(e => console.error('[community]', e.message)); timer = setInterval(() => tick().catch(e => console.error('[community]', e.message)), 60000); timer.unref?.(); }, stop() { clearInterval(timer); timer = null; } };
}
export const communityService = createCommunityService();
