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
