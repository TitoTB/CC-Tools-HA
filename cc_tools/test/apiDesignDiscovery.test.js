import test from 'node:test';
import assert from 'node:assert/strict';
import { discoverApiDesigns } from '../src/apiDesignDiscovery.js';
import { rememberApiSession, clearApiSession } from '../src/apiSession.js';

test('el descubrimiento consulta API y no muta cuando no hay candidatos verificables', async () => {
  const originalFetch = globalThis.fetch;
  const paths = [];
  try {
    rememberApiSession({ __cxy_token_: 'test-only', __cxy_uid_: 'test-user' });
    globalThis.fetch = async (url) => {
      const path = new URL(url).pathname;
      paths.push(path);
      const result = path.endsWith('taskResponse')
        ? [{ taskName: 'Download Models', taskId: 49, doneTimes: 0, validTimes: 30 }]
        : { list: [{ id: '000000000000000000000001', userId: 'self', urlAlias: 'own-model' }] };
      return { ok: true, json: async () => ({ code: 0, result }) };
    };
    const result = await discoverApiDesigns({ limit: 10, ownUserId: 'self', categories: [], previous: [], excluded: [], saveFiles: () => assert.fail('No debe descargar'), recordDesign: () => assert.fail('No debe guardar'), quarantine: () => assert.fail('No debe excluir') });
    assert.equal(result.fallbackReason, 'API_NO_VERIFIABLE_CANDIDATES');
    assert.deepEqual(paths, ['/api/cxy/v2/task/taskResponse', '/api/cxy/v3/model/recommendv4', '/api/cxy/v3/model/listUsed']);
  } finally { globalThis.fetch = originalFetch; clearApiSession(); }
});

test('registra una descarga anterior y continúa con otro diseño sin repetirla', async () => {
  const originalFetch = globalThis.fetch;
  const old = { id: '000000000000000000000001', urlAlias: 'old', userId: 'other' };
  const fresh = { id: '000000000000000000000002', urlAlias: 'fresh', userId: 'other' };
  let taskReads = 0;
  const submitted = [];
  const stored = [];
  try {
    rememberApiSession({ __cxy_token_: 'test-only', __cxy_uid_: 'self' });
    globalThis.fetch = async (url, options) => {
      const endpoint = new URL(url).pathname;
      const body = JSON.parse(options.body);
      let result = {};
      if (endpoint.endsWith('taskResponse')) result = [{ taskName: 'Download Models', taskId: 49, doneTimes: taskReads++ ? 1 : 0, validTimes: 30 }];
      else if (endpoint.endsWith('recommendv4')) result = { list: [old, fresh] };
      else if (endpoint.endsWith('listUsed')) result = { list: [old], count: 1 };
      else if (endpoint.endsWith('fileListPage')) result = { list: [{ id: '000000000000000000000003' }] };
      else if (endpoint.endsWith('memberDownload')) { submitted.push(body.modelId); result = { downloadUrls: [{ url: 'https://example.test/signed.stl' }] }; }
      return { ok: true, json: async () => ({ code: 0, result }) };
    };
    const response = await discoverApiDesigns({ limit: 1, ownUserId: 'self', categories: [], previous: [], excluded: [], saveFiles: async () => ({ name: 'file.zip', size: 10 }), recordDesign: async (record) => { stored.push(record); return record; }, quarantine: () => assert.fail('No debe excluir') });
    assert.equal(response.result.success, true);
    assert.deepEqual(submitted, [fresh.id]);
    assert.equal(response.result.details.alreadyApplied.length, 1);
    assert.equal(stored[0].downloadMethod, 'cloud-history');
    assert.equal(response.result.details.downloaded.length, 1);
  } finally { globalThis.fetch = originalFetch; clearApiSession(); }
});

test('descubre por API dentro de Impresoras 3D cuando el modelo pertenece a una subcategoría', async () => {
  const originalFetch = globalThis.fetch;
  const paths = [], downloads = [];
  const inside = { id: '000000000000000000000011', userId: 'other', urlAlias: 'printer-accessory', categoryId: '1904', categoryName: 'Accesorios de impresora 3D' };
  const outside = { id: '000000000000000000000012', userId: 'other', urlAlias: 'toy', categoryId: '6007', categoryName: 'Otro' };
  let taskReads = 0;
  try {
    rememberApiSession({ __cxy_token_: 'test-only', __cxy_uid_: 'self' });
    globalThis.fetch = async (url, options) => {
      const endpoint = new URL(url).pathname;
      paths.push(endpoint);
      const body = JSON.parse(options.body);
      let result = {};
      if (endpoint.endsWith('taskResponse')) result = [{ taskName: 'Download Models', taskId: 49, doneTimes: taskReads++ ? 1 : 0, validTimes: 30 }];
      else if (endpoint.endsWith('categoryList')) result = { list: [{ id: 1731, name: 'Impresoras 3D', en_name: '3D Printers', children: [{ id: 1904, name: 'Accesorios de impresora 3D' }] }] };
      else if (endpoint.endsWith('recommendv4')) result = { list: [outside, inside] };
      else if (endpoint.endsWith('listUsed')) result = { list: [], count: 0 };
      else if (endpoint.endsWith('fileListPage')) { assert.equal(body.modelId, inside.id); result = { list: [{ id: '000000000000000000000013' }] }; }
      else if (endpoint.endsWith('memberDownload')) { downloads.push(body.modelId); result = { downloadUrls: [{ url: 'https://example.test/fixture.stl' }] }; }
      return { ok: true, json: async () => ({ code: 0, result }) };
    };
    const response = await discoverApiDesigns({ limit: 1, ownUserId: 'self', categories: ['Impresoras 3D'], previous: [], excluded: [],
      saveFiles: async () => ({ name: 'test.stl', size: 10 }), recordDesign: async (design) => design, quarantine: () => assert.fail('No debe excluir') });
    assert.equal(response.result.success, true);
    assert.equal(response.result.details.execution.channel, 'api');
    assert.equal(response.result.details.downloaded[0].category, 'Impresoras 3D');
    assert.deepEqual(downloads, [inside.id]);
    assert.ok(paths.some((path) => path.endsWith('categoryList')));
  } finally { globalThis.fetch = originalFetch; clearApiSession(); }
});

for (const favoriteCategory of [1904, 6007]) {
  test(`resuelve el favorito consultando al autor y respeta el filtro de categorías (${favoriteCategory})`, async () => {
    const originalFetch = globalThis.fetch;
    const favoriteId = '000000000000000000000021';
    const randomId = '000000000000000000000022';
    const downloads = [];
    let taskReads = 0;
    let authorReads = 0;
    let historyReads = 0;
    const expected = favoriteCategory === 1904 ? favoriteId : randomId;
    try {
      rememberApiSession({ __cxy_token_: 'fixture', __cxy_uid_: '999' });
      globalThis.fetch = async (url, options) => {
        const endpoint = new URL(url).pathname;
        const body = JSON.parse(options.body);
        let result = {};
        if (endpoint.endsWith('taskResponse')) result = [{ taskName: 'Download Models', taskId: 49, doneTimes: taskReads++ ? 1 : 0, validTimes: 30 }];
        else if (endpoint.endsWith('categoryList')) result = { list: [{ id: 1731, name: '3D Printers', children: [{ id: 1904, name: 'Accessories' }] }] };
        else if (endpoint.endsWith('recommendv4')) result = { list: [{ id: randomId, urlAlias: 'general-model', userId: 777, categoryId: 1904 }] };
        else if (endpoint.endsWith('listUsed')) { historyReads++; result = { count: 0, list: [] }; }
        else if (endpoint.endsWith('listSharePage')) {
          authorReads++;
          assert.equal(body.userId, 123);
          result = { count: 1, list: [{ id: favoriteId, urlAlias: 'new-favorite', userId: 123, categoryId: favoriteCategory, isPay: false, isCommercial: false }] };
        }
        else if (endpoint.endsWith('fileListPage')) { assert.equal(body.modelId, expected); result = { list: [{ id: '000000000000000000000023' }] }; }
        else if (endpoint.endsWith('memberDownload')) { downloads.push(body.modelId); result = { downloadUrls: [{ url: 'https://example.test/fixture.stl' }] }; }
        return { ok: true, json: async () => ({ code: 0, result }) };
      };
      const response = await discoverApiDesigns({
        limit: 1, ownUserId: '999', categories: ['Impresoras 3D'], previous: [], excluded: [],
        favorites: [{ modelGroupId: favoriteId, favoriteProfileId: '123', url: 'https://www.crealitycloud.com/es/model-detail/new-favorite' }],
        saveFiles: async () => ({ name: 'fixture.stl', size: 10 }), recordDesign: async design => design,
        quarantine: () => assert.fail('No debe excluir')
      });
      assert.equal(response.result.success, true);
      assert.equal(response.result.details.execution.channel, 'api');
      assert.equal(response.result.details.downloaded[0].category, 'Impresoras 3D');
      assert.equal(response.result.details.downloaded[0].source, favoriteCategory === 1904 ? 'favorite' : 'random');
      assert.equal(authorReads, 1);
      assert.equal(historyReads, 1);
      assert.deepEqual(downloads, [expected]);
    } finally { globalThis.fetch = originalFetch; clearApiSession(); }
  });
}

test('mantiene el respaldo cuando el listado del autor no permite identificar al favorito con seguridad', async () => {
  const originalFetch = globalThis.fetch;
  try {
    rememberApiSession({ __cxy_token_: 'fixture', __cxy_uid_: '999' });
    globalThis.fetch = async (url) => {
      const endpoint = new URL(url).pathname;
      let result;
      if (endpoint.endsWith('taskResponse')) result = [{ taskName: 'Download Models', taskId: 49, doneTimes: 0, validTimes: 30 }];
      else if (endpoint.endsWith('recommendv4') || endpoint.endsWith('listUsed')) result = { count: 0, list: [] };
      else if (endpoint.endsWith('listSharePage')) result = { count: 1, list: [{ id: '000000000000000000000021', userId: 456 }] };
      else assert.fail(`No debe ejecutar acciones: ${endpoint}`);
      return { ok: true, json: async () => ({ code: 0, result }) };
    };
    const result = await discoverApiDesigns({
      limit: 1, ownUserId: '999', categories: [], previous: [], excluded: [],
      favorites: [{ modelGroupId: '000000000000000000000021', favoriteProfileId: '123' }],
      saveFiles: () => assert.fail('No debe descargar'), recordDesign: () => assert.fail('No debe guardar'), quarantine: () => assert.fail('No debe excluir')
    });
    assert.equal(result.fallbackReason, 'API_FAVORITES_REQUIRE_RESOLUTION');
    assert.equal(result.fallbackContext.reason, 'FAVORITE_AUTHOR_IDENTITY_MISMATCH');
  } finally { globalThis.fetch = originalFetch; clearApiSession(); }
});
