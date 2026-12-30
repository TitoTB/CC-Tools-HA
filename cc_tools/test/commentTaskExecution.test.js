import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-comment-execution-'));
process.env.CCTOOLS_DATA_DIR = directory;
const { appendDesign, readDesigns, markDesignCommented } = await import('../src/storage.js');
const { rememberApiSession, clearApiSession } = await import('../src/apiSession.js');
const { runModelComment } = await import('../src/modelCommentTask.js');
after(async () => { await fs.rm(directory, { recursive: true, force: true }); });

async function setup(t, respond, index) {
  for (const design of await readDesigns()) await markDesignCommented(design.id, { kind: 'text', verification: { status: 'unverified' } });
  const { record } = await appendDesign({
    title: `Fixture ${index}`, url: `https://www.crealitycloud.com/es/model-detail/fixture-comment-${index}`,
    modelGroupId: `aaaaaaaaaaaaaaaaaaaaaaa${index}`, ownerUserId: 'other', downloadVerified: true, indexedOnly: false
  });
  rememberApiSession({ __cxy_token_: 'fixture-token', __cxy_uid_: '42' });
  t.after(clearApiSession);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const endpoint = new URL(url).pathname;
    calls.push(endpoint);
    let response;
    if (endpoint.endsWith('getInfo')) response = { code: 0, result: { walletUserInfo: { kwbeans: 100 } } };
    else if (endpoint.endsWith('recordListPage')) response = { code: 0, result: { list: [], count: 0 } };
    else if (endpoint.endsWith('modelFeedList')) response = { code: 0, result: { list: [], count: 0 } };
    else response = respond(endpoint, JSON.parse(options.body));
    return new Response(JSON.stringify(response), { headers: { 'content-type': 'application/json' } });
  });
  return { record, calls };
}
const config = { timezone: 'Europe/Madrid', textDailyLimit: 1, imageDailyLimit: 0, comments: [{ id: 'template', text: 'Comentario de prueba', enabled: true }] };

test('#50: a remotely completed reward synchronizes progress without publishing or claiming new points', async t => {
  const h = await setup(t, endpoint => {
    if(endpoint.endsWith('taskResponse')) return {code:0,result:{list:[{taskId:'text',taskName:'Comment on models',doneTimes:1,validTimes:1}]}};
    assert.fail(endpoint);
  }, 5);
  const result = await runModelComment(config, {ownUserId:'42',commentKind:'text'});
  assert.equal(result.skipped,true);
  assert.equal(result.details.actionExecuted,false);
  assert.equal(result.details.rewardVerification.status,'already_completed');
  assert.equal(result.details.commentKind,'text');
  assert.equal(result.details.accountId,'42');
  assert.match(result.message,/no se publicó otro comentario/);
  assert.equal(h.calls.some(endpoint=>endpoint.endsWith('postComment')),false);
  assert.equal(result.details.acted.length,0);
});

test('el flujo API confirma publicación y recompensa, conservando el identificador para reinicios', async t => {
  let published = false;
  const h = await setup(t, endpoint => {
    if (endpoint.endsWith('taskResponse')) return { code: 0, result: { list: [{ taskId: 'text', taskName: 'Comment on models', doneTimes: published ? 1 : 0, validTimes: 1 }] } };
    if (endpoint.endsWith('/green/content')) return { code: 0, result: { list: [] } };
    if (endpoint.endsWith('postComment')) { published = true; return { code: 0, result: { id: 'comment-confirmed', pictures: [] } }; }
    assert.fail(endpoint);
  }, 1);
  const result = await runModelComment(config, { ownUserId: '42', commentKind: 'text' });
  assert.equal(result.success, true);
  assert.equal(result.details.publicationConfirmed, true);
  assert.equal(result.details.rewardVerification.status, 'credited');
  assert.equal(h.calls.filter(endpoint => endpoint.endsWith('postComment')).length, 1);
  const saved = (await readDesigns()).find(item => item.id === h.record.id);
  assert.equal(saved.commentVerification.publicationId, 'comment-confirmed');
  assert.equal(saved.commentVerification.status, 'credited');
});

test('un rechazo de moderación no publica y aporta un diagnóstico del motivo', async t => {
  const h = await setup(t, endpoint => {
    if (endpoint.endsWith('taskResponse')) return { code: 0, result: { list: [{ taskId: 'text', taskName: 'Comment on models', doneTimes: 0, validTimes: 1 }] } };
    if (endpoint.endsWith('/green/content')) return { code: 0, result: { list: [{ riskLevel: 'block' }] } };
    assert.fail(endpoint);
  }, 2);
  const result = await runModelComment(config, { ownUserId: '42', commentKind: 'text' });
  assert.equal(result.success, false);
  assert.equal(result.details.diagnostics[0].code, 'COMMENT_CONTENT_REJECTED');
  assert.match(result.details.diagnostics[0].technical, /block/);
  assert.equal(h.calls.some(endpoint => endpoint.endsWith('postComment')), false);
});

test('un rechazo explícito de publicación no queda como un envío pendiente', async t => {
  const h = await setup(t, endpoint => {
    if (endpoint.endsWith('taskResponse')) return { code: 0, result: { list: [{ taskId: 'text', taskName: 'Comment on models', doneTimes: 0, validTimes: 1 }] } };
    if (endpoint.endsWith('/green/content')) return { code: 0, result: { list: [] } };
    if (endpoint.endsWith('postComment')) return { code: 7, msg: 'Rejected' };
    assert.fail(endpoint);
  }, 3);
  const result = await runModelComment(config, { ownUserId: '42', commentKind: 'text' });
  assert.equal(result.success, false);
  const saved = (await readDesigns()).find(item => item.id === h.record.id);
  assert.equal(saved.commentVerification.status, 'rejected');
  assert.equal(saved.commentCompleted, false);
  assert.equal(saved.commentActionState, 'rejected');
});

test('un envío sin respuesta no se repite por navegador y bloquea otra publicación del mismo tipo', async t => {
  const h = await setup(t, endpoint => {
    if (endpoint.endsWith('taskResponse')) return { code: 0, result: { list: [{ taskId: 'text', taskName: 'Comment on models', doneTimes: 0, validTimes: 1 }] } };
    if (endpoint.endsWith('/green/content')) return { code: 0, result: { list: [] } };
    if (endpoint.endsWith('postComment')) throw new Error('Respuesta perdida');
    assert.fail(endpoint);
  }, 4);
  const result = await runModelComment(config, { ownUserId: '42', commentKind: 'text' });
  assert.equal(result.success, false);
  assert.equal(result.details.rewardVerification.status, 'pending');
  assert.equal(result.details.execution.channel, 'api');
  const saved = (await readDesigns()).find(item => item.id === h.record.id);
  assert.equal(saved.commentActionState, 'ambiguous');
  assert.equal(saved.commentVerification.status, 'pending');
  const again = await runModelComment(config, { ownUserId: '42', commentKind: 'text' });
  assert.equal(again.skipped, true);
  assert.equal(h.calls.filter(endpoint => endpoint.endsWith('postComment')).length, 1);
});
