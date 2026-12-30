import { apiProgress } from './apiRewards.js';
import { readApiPointsSummary, mergePointsState } from './pointsCounter.js';
import { appendRun, readConfig, readDesigns, readRuns, writeConfig, markDesignCommented } from './storage.js';
import { COMMENT_INCENTIVES, commentVerificationDiagnostic, evaluateCommentReward, recoverCommentPublication } from './commentVerification.js';

let timer;
let checking = false;

export function startCommentRewardMonitor() {
  stopCommentRewardMonitor();
  timer = setInterval(() => checkPendingCommentRewards().catch(error => console.error('[comment-rewards]', error.message)), 2 * 60 * 1000);
  timer.unref?.();
  checkPendingCommentRewards().catch(error => console.error('[comment-rewards]', error.message));
}

export function stopCommentRewardMonitor() {
  clearInterval(timer);
  timer = null;
}

export async function checkPendingCommentRewards({
  loadDesigns = readDesigns, loadRuns = readRuns, loadConfig = readConfig, saveConfig = writeConfig,
  markComment = markDesignCommented, append = appendRun, progress = apiProgress,
  readPoints = readApiPointsSummary, recover = recoverCommentPublication, now = new Date()
} = {}) {
  if (checking) return { status: 'busy' };
  checking = true;
  try {
    const config = await loadConfig();
    if (config.automationHealth?.state === 'paused') return { status: 'paused' };
    const pending = (await loadDesigns()).filter(design => design.commentVerification?.status === 'pending');
    if (!pending.length) return { status: 'idle' };
    const runs = await loadRuns();
    const progressByKind = new Map();
    let confirmed = 0;
    for (const design of pending) {
      let verification = { ...design.commentVerification };
      if (verification.ownUserId && String(config.crealityProfile?.userId || '') !== verification.ownUserId) continue;
      const logged = runs.find(run => run.details?.commentVerificationId === verification.id
        && ['credited', 'unverified'].includes(run.details?.rewardVerification?.status));
      if (logged) {
        const published = logged.details.publicationConfirmed === true || verification.published;
        await markComment(design.id, {
          kind: verification.kind, actionState: published ? 'published' : 'ambiguous',
          verification: { ...verification, published, publicationId: logged.details.publicationId || verification.publicationId, status: logged.details.rewardVerification.status }
        });
        continue;
      }
      const wasPublished = verification.published;
      if (!wasPublished) {
        const recovery = await recover(verification);
        if (recovery.confirmed) verification = { ...verification, published: true, publicationId: recovery.publicationId };
      }
      if (!progressByKind.has(verification.kind)) {
        progressByKind.set(verification.kind, await progress(COMMENT_INCENTIVES[verification.kind]).catch(() => null));
      }
      const points = await readPoints({ timezone: verification.timezone, signal: AbortSignal.timeout(10000) }).catch(() => null);
      const reward = evaluateCommentReward(verification, progressByKind.get(verification.kind), points, now);
      const current = (await loadDesigns()).find(item => item.id === design.id);
      if (current?.commentVerification?.id !== verification.id || current.commentVerification.status !== 'pending') continue;
      const terminal = reward.status !== 'pending';
      if (terminal || verification.published !== wasPublished) {
        const diagnostic = commentVerificationDiagnostic(verification, reward);
        const record = { ...design, commentKind: verification.kind, publicationId: verification.publicationId, rewardVerification: reward };
        await append({
          taskId: 'comments', source: 'verification', status: verification.published ? 'success' : 'failed',
          message: reward.status === 'credited' ? 'Comentario publicado. Recompensa verificada posteriormente por API.'
            : verification.published ? terminal
              ? diagnostic.technical.assessment === 'no-incentive-progress-or-new-comment-movement'
                ? diagnostic.message : 'Comentario publicado. No se pudo verificar la recompensa tras el período de comprobación.'
              : 'Comentario publicado. Recompensa pendiente de verificación.'
              : 'No se pudo confirmar la publicación del comentario; no se repetirá automáticamente en este diseño.',
          finishedAt: now.toISOString(),
          details: {
            accountId:verification.ownUserId || '',
            execution: { channel: 'api', label: 'API (verificación)', fallbackUsed: false },
            commentVerificationId: verification.id, publicationId: verification.publicationId,
            publicationConfirmed: verification.published,
            commented: verification.published ? [record] : [], acted: verification.published ? [record] : [],
            commentKind: verification.kind, rewardVerification: reward, rewardRecheck: true,
            diagnostics: diagnostic ? [diagnostic] : []
          }
        });
      }
      await markComment(design.id, {
        kind: verification.kind, actionState: verification.published ? 'published' : 'ambiguous',
        verification: { ...verification, status: reward.status, lastCheckedAt: now.toISOString() }
      });
      if (reward.status === 'credited') confirmed++;
      if (points) {
        const fresh = await loadConfig();
        if (!(Date.parse(fresh.points?.updatedAt || '') > Date.parse(points.updatedAt || ''))) {
          fresh.points = mergePointsState(fresh.points, points);
          await saveConfig(fresh);
        }
      }
    }
    return { status: 'checked', confirmed };
  } finally { checking = false; }
}
