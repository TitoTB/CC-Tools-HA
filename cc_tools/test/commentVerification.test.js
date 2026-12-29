import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { t, html } from '../public/assets/i18n.js';
import { beginCommentVerification, commentTextHash, evaluateCommentReward, recoverCommentPublication } from '../src/commentVerification.js';
import { postComment, countTodayComments, commentSubmissionDiagnostic } from '../src/modelCommentTask.js';
import { commentVerificationDiagnostic } from '../src/commentVerification.js';

test('el rechazo de publicación conserva el diagnóstico depurado de la API', () => {
  const diagnostic = commentSubmissionDiagnostic({
    code: 512, httpStatus: 200, reason: 'API_ERROR',
    diagnostic: { endpoint: '/api/cxy/comment/postComment', responseCode: 512,
      httpStatus: 200, reason: 'API_ERROR', serverMessage: 'Rejected', requestId: 'request-512' },
    result: { token: 'private-token', content: 'private-comment' }
  }, { id: 'local-id', modelGroupId: 'model-id', url: 'https://www.crealitycloud.com/es/model-detail/test?token=private-token' }, 'text');
  assert.equal(diagnostic.technical.api.requestId, 'request-512');
  assert.equal(diagnostic.technical.api.serverMessage, 'Rejected');
  assert.equal(diagnostic.technical.api.responseCode, 512);
  assert.equal(diagnostic.technical.automaticReplay, false);
  assert.equal(JSON.stringify(diagnostic.technical).includes('private-token'), false);
  assert.equal(JSON.stringify(diagnostic.technical).includes('private-comment'), false);
});

test('el diagnóstico distingue ausencia de recompensa observable de consultas incompletas', () => {
  const verification = pending();
  const emptyHistory = { status: 'current', date: verification.date, transactions: [],
    updatedAt: new Date(now.getTime() + 31 * 60000).toISOString(), historyComplete: false };
  const later = new Date(now.getTime() + 31 * 60000);
  const reward = evaluateCommentReward(verification, before, emptyHistory, later);
  const diagnostic = commentVerificationDiagnostic(verification, reward);
  assert.equal(reward.status, 'unverified');
  assert.equal(diagnostic.technical.assessment, 'no-incentive-progress-or-new-comment-movement');
  assert.equal(diagnostic.technical.incentive.doneAfter, 1);
  assert.equal(diagnostic.technical.pointsHistory.historyComplete, false);
  const incomplete = evaluateCommentReward(verification, null, null, later);
  assert.equal(commentVerificationDiagnostic(verification, incomplete).technical.assessment, 'verification-data-incomplete');
});
import { assertCommentValidation } from '../src/apiCommentImage.js';

const now = new Date('2026-12-02T10:00:00Z');
const before = { found: true, done: 1, valid: 5, completed: false, taskId: 'image-task', checkedAt: now.toISOString() };
const pending = () => ({
  id: 'attempt-1', published: true, publicationId: 'comment-1', modelId: 'model-1', ownUserId: '42',
  kind: 'image', startedAt: now.toISOString(), date: '2026-12-02', timezone: 'Europe/Madrid',
  textHash: commentTextHash('Es genial!!! Me lo quedo!!'), before,
  ledgerBefore: { available: true, date: '2026-12-02', count: 1, ids: ['old'] }
});
const points = { status: 'current', total: 102, date: '2026-12-02', transactions: [
  { id: 'old', date: '2026-12-02', amount: 2, sourceType: 'Image comments' },
  { id: 'new', date: '2026-12-02', amount: 2, sourceType: 'Image comments' }
] };

test('un comentario publicado con incentivo 1/5 → 1/5 queda pendiente y conserva la evidencia del historial', () => {
  const result = evaluateCommentReward(pending(), before, points, now);
  assert.equal(result.status, 'pending');
  assert.equal(result.ledgerEvidence.newMovementCount, 1);
  assert.equal(result.ledgerEvidence.attribution, 'daily-total-only');
  assert.equal(result.after.pointsSummary.total, 102);
});

test('confirma un avance posterior del incentivo sin confundir el día o la tarea', () => {
  assert.equal(evaluateCommentReward(pending(), { ...before, done: 2 }, points, now).status, 'credited');
  assert.equal(evaluateCommentReward(pending(), { ...before, done: 2, taskId: 'other' }, points, now).status, 'pending');
  assert.equal(evaluateCommentReward({ ...pending(), published: false }, { ...before, done: 2 }, points, now).status, 'pending');
  assert.equal(evaluateCommentReward(pending(), { ...before, done: 2 }, points, new Date('2026-12-03T10:00:00Z')).status, 'unverified');
  assert.equal(evaluateCommentReward(pending(), null, null, new Date(now.getTime() + 31 * 60000)).status, 'unverified');
});

test('guarda una línea base de movimientos sin guardar el texto del comentario', async () => {
  const result = await beginCommentVerification({
    design: { modelGroupId: 'model-1' }, entry: { text: 'Comentario privado' }, kind: 'image', before, ownUserId: '42'
  }, { now, readPoints: async () => points });
  assert.equal(result.ledgerBefore.count, 2);
  assert.equal(result.date, '2026-12-02');
  assert.equal(JSON.stringify(result).includes('Comentario privado'), false);
});

test('recupera un comentario tras un timeout usando autor, texto, imagen y hora del intento', async () => {
  const make = fields => ({ id: 'match', userId: '42', content: 'Es genial!!! Me lo quedo!!', createTime: now.getTime() / 1000, pictures: ['image.jpg'], ...fields });
  let queries = 0;
  const result = await recoverCommentPublication(pending(), { post: async (endpoint, body) => {
    queries++;
    assert.match(endpoint, /modelFeedList$/);
    assert.equal(body.modelGroupId, 'model-1');
    return { ok: true, result: { count: 5, list: [
      make({ id: 'old', createTime: now.getTime() / 1000 - 3600 }),
      make({ userId: 'other' }), make({ pictures: [] }), make({ content: 'Otro texto' }), make({})
    ] } };
  } });
  assert.equal(result.confirmed, true);
  assert.equal(result.publicationId, 'match');
  assert.equal(queries, 1);
});

test('un historial no disponible conserva la publicación sin confirmar', async () => {
  const result = await recoverCommentPublication(pending(), { post: async () => { throw new Error('red'); } });
  assert.equal(result.confirmed, false);
  assert.equal(result.reason, 'COMMENT_HISTORY_UNAVAILABLE');
});

function pageWithTimeout() {
  let clicks = 0;
  const locator = { fill: async () => {}, click: async () => { clicks++; }, isVisible: async () => true };
  return {
    page: { locator: () => ({ count: async () => 1, nth: () => locator }), waitForResponse: async () => { throw new Error('Timeout'); } },
    clicks: () => clicks
  };
}

test('el respaldo de navegador recupera el resultado sin volver a pulsar publicar', async () => {
  const fixture = pageWithTimeout();
  let saved = false;
  const result = await postComment(fixture.page, { text: 'Comentario' }, 'text', {
    verification: { ...pending(), kind: 'text' }, beforeSubmit: async () => { saved = true; },
    recover: async () => ({ confirmed: true, publicationId: 'recovered' })
  });
  assert.equal(saved, true);
  assert.equal(fixture.clicks(), 1);
  assert.equal(result.publicationId, 'recovered');
  assert.equal(result.recovered, true);
});

test('si la publicación sigue siendo incierta, no se reenvía', async () => {
  const fixture = pageWithTimeout();
  await assert.rejects(postComment(fixture.page, { text: 'Comentario' }, 'text', {
    verification: pending(), recover: async () => ({ confirmed: false })
  }), { code: 'COMMENT_PUBLICATION_UNCERTAIN' });
  assert.equal(fixture.clicks(), 1);
});

test('el rechazo de validación conserva el motivo sin volcar contenido ni credenciales', () => {
  assert.throws(() => assertCommentValidation({ ok: true, result: { list: [{ riskLevel: 'block', isPorn: false, error: 'MODERATION_BLOCK', content: 'private-text', token: 'secret' }] } }, 'texto'), error => {
    assert.equal(error.code, 'COMMENT_CONTENT_REJECTED');
    const technical = JSON.parse(error.technical);
    assert.equal(technical.checks[0].riskLevel, 'block');
    assert.equal(error.technical.includes('private-text'), false);
    assert.equal(error.technical.includes('secret'), false);
    return true;
  });
});

test('el indicador reconoce publicaciones confirmadas antiguas y recompensas pendientes', () => {
  const source = fs.readFileSync(new URL('../public/assets/app.js', import.meta.url), 'utf8');
  const start = source.indexOf('function renderRunIndicators(');
  const end = source.indexOf('\nfunction downloadVisibleLogs(', start);
  const context = vm.createContext({ escapeHtml: value => String(value), t, html });
  vm.runInContext(source.slice(start, end), context);
  const legacy = context.renderRunIndicators({ status: 'failed', details: { acted: [], commented: [{ id: 'posted' }], rewardVerification: { status: 'not_credited' } } });
  assert.match(legacy, /Ejecutada: Sí/);
  assert.match(legacy, /Puntos: No/);
  const current = context.renderRunIndicators({ status: 'success', details: { publicationConfirmed: true, rewardVerification: { status: 'pending' } } });
  assert.match(current, /Ejecutada: Sí/);
  assert.match(current, /Puntos: Pendiente/);
});

test('la recuperación posterior no cuenta dos veces el mismo comentario acreditado', () => {
  const run = { taskId: 'comments', finishedAt: now.toISOString(), details: { commentKind: 'image', publicationId: 'comment-1', rewardVerification: { status: 'credited' } } };
  assert.deepEqual(countTodayComments([run, run], 'Europe/Madrid', now), { image: 1, text: 0 });
});
