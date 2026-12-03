import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveApiDiscoveryFavorites } from '../src/apiFavoriteResolution.js';

const id = index => index.toString(16).padStart(24, '0');
const model = (index, extra = {}) => ({ id: id(index), urlAlias: `model-${index}`, userId: 123, categoryId: 1904, isPay: false, isCommercial: false, ...extra });
const favorite = index => ({ modelGroupId: id(index), favoriteProfileId: '123', url: `https://www.crealitycloud.com/es/model-detail/model-${index}` });

test('resuelve un favorito nuevo desde su autor aunque no esté en recomendaciones ni descargados', async () => {
  const calls = [];
  const result = await resolveApiDiscoveryFavorites([], [favorite(13)], { requireCategory: true, post: async (endpoint, body) => {
    calls.push(body);
    assert.equal(endpoint, '/api/cxy/v3/model/listSharePage');
    assert.equal(body.userId, 123);
    assert.deepEqual(body.displayVersions, ['cxy-gen2']);
    return { ok: true, result: { count: 13, list: body.page === 1 ? Array.from({ length: 12 }, (_, index) => model(index + 1)) : [model(13)] } };
  } });
  assert.deepEqual(calls.map(body => body.page), [1, 2]);
  assert.equal(result.unresolved.length, 0);
  assert.equal(result.models.length, 1);
  assert.equal(result.models[0].categoryId, 1904);
});

test('resuelve varios favoritos de un autor con una única consulta y completa los metadatos', async () => {
  let queries = 0;
  const result = await resolveApiDiscoveryFavorites([{ id: id(1), userId: 123 }], [favorite(1), favorite(2)], {
    requireCategory: true, post: async () => {
      queries++;
      return { ok: true, result: { count: 2, list: [model(1), model(2)] } };
    }
  });
  assert.equal(queries, 1);
  assert.equal(result.unresolved.length, 0);
  assert.equal(result.models[0].categoryId, 1904);
});

test('no consulta autores cuando el modelo ya está resuelto con categoría y propietario', async () => {
  const result = await resolveApiDiscoveryFavorites([model(1)], [favorite(1)], {
    requireCategory: true, post: async () => assert.fail('No necesita otra consulta')
  });
  assert.equal(result.unresolved.length, 0);
});

test('rechaza respuestas de otro autor, IDs distintos y listados incompletos sin inventar candidatos', async () => {
  for (const response of [
    { ok: true, result: { count: 1, list: [model(1, { userId: 456 })] } },
    { ok: true, result: { count: 1, list: [model(2, { urlAlias: 'model-1' })] } },
    { ok: true, result: { count: 1, list: [null] } },
    { ok: true, result: { count: 1, list: [] } },
    { ok: false, reason: 'NETWORK_ERROR' }
  ]) {
    const result = await resolveApiDiscoveryFavorites([], [favorite(1)], { post: async () => response });
    assert.equal(result.unresolved.length, 1);
    assert.equal(result.models.length, 0);
    assert.ok(result.reason);
  }
});

test('resuelve favoritos antiguos por alias, conservando el filtro y el propietario de la respuesta API', async () => {
  const result = await resolveApiDiscoveryFavorites([], [{ url: favorite(1).url, favoriteProfileId: '123' }], {
    requireCategory: true, post: async () => ({ ok: true, result: { count: 1, list: [model(1)] } })
  });
  assert.equal(result.unresolved.length, 0);
  assert.equal(result.models[0].id, id(1));
});

test('respeta la cancelación y no consulta un autor desconocido', async () => {
  const controller = new AbortController();
  controller.abort();
  for (const favorites of [[favorite(1)], [{ url: favorite(1).url }]]) {
    const result = await resolveApiDiscoveryFavorites([], favorites, {
      signal: controller.signal, post: async () => assert.fail('No debe consultar')
    });
    assert.equal(result.unresolved.length, 1);
  }
});
