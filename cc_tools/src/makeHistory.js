import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { flowError } from './flowSlicerSelection.js';

let queue = Promise.resolve();
export function makePreparationKey(row, deviceName) {
  return JSON.stringify([String(deviceName), row.modelGroupId, row.profileId, Number(row.plateIndex), Number(row.layerHeight || 0.16), row.color || '#FFFFFF', Number(row.printTime), row.updatedAt || '']);
}
export function createMakeHistory(directory = process.env.CCTOOLS_DATA_DIR || path.resolve('data')) {
  const file = path.join(directory, 'make-history.json');
  const account = value => {
    if (!/^\d+$/.test(String(value))) throw Error('Invalid Make account');
    return String(value);
  };
  async function load() {
    try {
      const state = JSON.parse(await fs.readFile(file, 'utf8'));
      if (state?.version !== 1 || !state.accounts || typeof state.accounts !== 'object' || Array.isArray(state.accounts)) throw Error('Invalid Make history');
      for (const saved of Object.values(state.accounts)) {
        if (!saved?.designs || typeof saved.designs !== 'object' || Array.isArray(saved.designs)) throw Error('Invalid Make design history');
        for (const [id, entry] of Object.entries(saved.designs)) {
          if (!/^[a-f0-9]{24}$/i.test(id) || !entry?.token || !Number.isFinite(Date.parse(entry.reservedAt))) throw Error('Invalid protected Make design');
        }
      }
      return state;
    } catch (error) { if (error.code === 'ENOENT') return { version: 1, accounts: {} }; throw flowError('MAKE_HISTORY_UNAVAILABLE', 'No se pudo leer el historial protegido de Make. No se imprimirá para evitar repetir diseños.'); }
  }
  async function mutate(userId, callback) {
    const operation = queue.then(async () => {
      const state = await load(), id = account(userId);
      const saved = state.accounts[id] ||= { designs: {}, catalogPage: 1 };
      const result = callback(saved);
      await fs.mkdir(directory, { recursive: true });
      const temporary = `${file}.${crypto.randomUUID()}.tmp`;
      try {
        await fs.writeFile(temporary, JSON.stringify(state), { mode: 0o600 });
        await fs.rename(temporary, file);
      } finally { await fs.rm(temporary, { force: true }); }
      return result;
    });
    const guarded = operation.catch(error => { if (error.code === 'MAKE_HISTORY_UNAVAILABLE') throw error; throw flowError('MAKE_HISTORY_UNAVAILABLE', 'No se pudo guardar el historial protegido de Make. No se enviará el diseño sin protegerlo.'); });
    queue = guarded.catch(() => {});
    return guarded;
  }
  return {
    async read(userId) {
      await queue;
      const saved = (await load()).accounts[account(userId)] || { designs: {}, catalogPage: 1 };
      return structuredClone(saved);
    },
    reserve(userId, row) {
      if (!/^[a-f0-9]{24}$/i.test(String(row.modelGroupId))) throw Error('Invalid Make design');
      return mutate(userId, saved => {
        if (saved.designs[row.modelGroupId]) return null;
        const token = crypto.randomUUID();
        saved.designs[row.modelGroupId] = { token, profileId: row.profileId, reservedAt: new Date().toISOString() };
        return token;
      });
    },
    releaseRejected(userId, modelId, token) {
      return mutate(userId, saved => { if (saved.designs[modelId]?.token === token) delete saved.designs[modelId]; });
    },
    setCatalogPage(userId, page) {
      return mutate(userId, saved => { saved.catalogPage = Math.max(1, Math.floor(Number(page) || 1)); });
    },
    rememberPreparation(userId, row, deviceName, code) {
      return mutate(userId, saved => {
        const now = Date.now();
        saved.preparations = Object.fromEntries(Object.entries(saved.preparations || {})
          .filter(([, value]) => Number(value?.expiresAt) > now).slice(-499));
        saved.preparations[makePreparationKey(row, deviceName)] = { code, expiresAt: now + 6 * 60 * 60 * 1000 };
      });
    }
  };
}
