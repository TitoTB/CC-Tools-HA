import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPendingCommentRewards } from '../src/commentRewardMonitor.js';

const now = new Date('2026-12-02T10:00:00Z');
function harness({ published = true, done = 2, elapsed = 0, logged = false } = {}) {
  const design = { id: 'design-1', title: 'Diseño', commentVerification: {
    id: 'attempt-1', status: 'pending', published, publicationId: published ? 'comment-1' : '',
    kind: 'image', timezone: 'Europe/Madrid', date: '2026-12-02', startedAt: now.toISOString(),
    before: { found: true, done: 1, valid: 5, completed: false }
  } };
  let config = { points: {}, automationHealth: { state: 'active' } };
  const runs = logged ? [{ details: { commentVerificationId: 'attempt-1', publicationConfirmed: true, publicationId: 'comment-1', rewardVerification: { status: 'credited' } } }] : [];
  let recovered = 0;
  const dependencies = {
    now: new Date(now.getTime() + elapsed),
    loadDesigns: async () => [design], loadRuns: async () => runs,
    loadConfig: async () => config, saveConfig: async value => { config = value; },
    append: async run => { runs.unshift(run); },
    progress: async () => ({ found: true, done, valid: 5 }),
    readPoints: async () => ({ status: 'current', total: 100, date: '2026-12-02', updatedAt: now.toISOString(), transactions: [] }),
    recover: async () => { recovered++; return { confirmed: true, publicationId: 'comment-1' }; },
    markComment: async (_id, value) => { design.commentVerification = value.verification; design.commentActionState = value.actionState; }
  };
  return { dependencies, design, runs, recovered: () => recovered, config: () => config };
}

test('una recompensa retrasada se verifica por API y se registra una sola vez', async () => {
  const h = harness();
  assert.equal((await checkPendingCommentRewards(h.dependencies)).confirmed, 1);
  assert.equal(h.design.commentVerification.status, 'credited');
  assert.equal(h.runs.length, 1);
  assert.equal(h.runs[0].details.execution.channel, 'api');
  assert.equal(h.config().points.total, 100);
  assert.equal((await checkPendingCommentRewards(h.dependencies)).status, 'idle');
  assert.equal(h.runs.length, 1);
});

test('sin avance del incentivo conserva la comprobación pendiente sin volver a publicar', async () => {
  const h = harness({ done: 1 });
  assert.equal((await checkPendingCommentRewards(h.dependencies)).confirmed, 0);
  assert.equal(h.design.commentVerification.status, 'pending');
  assert.equal(h.runs.length, 0);
  assert.equal(h.recovered(), 0);
});

test('recupera una publicación incierta y confirma después su recompensa', async () => {
  const h = harness({ published: false });
  assert.equal((await checkPendingCommentRewards(h.dependencies)).confirmed, 1);
  assert.equal(h.recovered(), 1);
  assert.equal(h.design.commentVerification.publicationId, 'comment-1');
  assert.equal(h.design.commentActionState, 'published');
});

test('agota la espera de recompensa sin inventar una acreditación', async () => {
  const h = harness({ done: 1, elapsed: 31 * 60000 });
  await checkPendingCommentRewards(h.dependencies);
  assert.equal(h.design.commentVerification.status, 'unverified');
  assert.equal(h.runs[0].details.rewardVerification.status, 'unverified');
  assert.match(h.runs[0].message, /No se pudo verificar/);
});

test('tras un reinicio recupera una confirmación registrada antes de guardar el diseño', async () => {
  const h = harness({ published: false, logged: true });
  await checkPendingCommentRewards(h.dependencies);
  assert.equal(h.runs.length, 1);
  assert.equal(h.design.commentVerification.status, 'credited');
  assert.equal(h.design.commentVerification.published, true);
  assert.equal(h.design.commentActionState, 'published');
});
