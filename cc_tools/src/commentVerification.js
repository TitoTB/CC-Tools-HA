import crypto from 'node:crypto';
import { apiPost } from './apiSession.js';
import { localDateKey, readApiPointsSummary } from './pointsCounter.js';

export const COMMENT_REWARD_WAIT_MS = 30 * 60 * 1000;
export const COMMENT_INCENTIVES = { image: 'Image comments', text: 'Comment on models' };

export function commentTextHash(text) {
  return crypto.createHash('sha256').update(String(text || '').replace(/\s+/g, ' ').trim()).digest('hex');
}

export function commentLedgerEvidence(points, kind) {
  if (points?.status !== 'current') return { available: false };
  const expected = COMMENT_INCENTIVES[kind].toLowerCase();
  const transactions = (points.transactions || []).filter(item => item.date === points.date
    && item.amount > 0 && String(item.sourceType || '').trim().toLowerCase() === expected);
  return {
    available: true, date: points.date, count: transactions.length,
    ids: [...new Set(transactions.map(item => item.id || `${item.date}|${item.time}|${item.amount}|${item.sourceType}`))],
    points: transactions.reduce((sum, item) => sum + item.amount, 0), scope: 'daily-comment-kind'
  };
}

export async function beginCommentVerification({ design, entry, kind, before, ownUserId, timezone = 'Europe/Madrid', execution }, {
  readPoints = readApiPointsSummary, now = new Date()
} = {}) {
  let points;
  try { points = await readPoints({ timezone, signal: AbortSignal.timeout(10000) }); } catch { points = null; }
  return {
    id: crypto.randomUUID(), status: 'pending', published: false, publicationId: '',
    modelId: String(design.modelGroupId || ''), ownUserId: String(ownUserId || ''),
    kind, textHash: commentTextHash(entry.text), startedAt: now.toISOString(),
    date: localDateKey(now, timezone), timezone, before, ledgerBefore: commentLedgerEvidence(points, kind), execution
  };
}

export function evaluateCommentReward(verification, after, points, now = new Date()) {
  const ledger = commentLedgerEvidence(points, verification.kind);
  const baseline = verification.ledgerBefore;
  const sameLedgerDay = ledger.available && baseline?.available && baseline.date === ledger.date;
  const previousIds = new Set(sameLedgerDay ? baseline.ids : []);
  const ledgerEvidence = {
    ...ledger,
    newMovementCount: sameLedgerDay ? ledger.ids.filter(id => !previousIds.has(id)).length : null,
    attribution: 'daily-total-only'
  };
  const sameDay = verification.date === localDateKey(now, verification.timezone);
  const before = verification.before;
  const sameTask = !before?.taskId || !after?.taskId || before.taskId === after.taskId;
  const sameBaselineDay = !before?.checkedAt || localDateKey(new Date(before.checkedAt), verification.timezone) === verification.date;
  const progressed = sameDay && verification.published && before?.found && after?.found
    && sameTask && sameBaselineDay && before.completed !== true && after.done > before.done;
  const expired = !sameDay || now.getTime() - Date.parse(verification.startedAt) >= COMMENT_REWARD_WAIT_MS;
  return {
    status: progressed ? 'credited' : expired ? 'unverified' : 'pending',
    before, after: after ? { ...after, pointsSummary: points } : null,
    ledgerEvidence,
    verifiedBy: progressed ? 'daily-incentive-progress' : '',
    reason: progressed ? '' : expired ? 'COMMENT_REWARD_VERIFICATION_EXPIRED' : 'COMMENT_REWARD_PENDING'
  };
}

export async function recoverCommentPublication(verification, { post = apiPost } = {}) {
  if (!verification.modelId || !verification.ownUserId) return { confirmed: false, reason: 'COMMENT_IDENTITY_UNAVAILABLE' };
  const earliest = Date.parse(verification.startedAt) - 5000;
  const latest = Date.parse(verification.startedAt) + 2 * 60 * 1000;
  for (let page = 1; page <= 5; page++) {
    let response;
    try { response = await post('/api/cxy/comment/modelFeedList', { modelGroupId: verification.modelId, page, pageSize: 100, sortBy: 'time' }); }
    catch { return { confirmed: false, reason: 'COMMENT_HISTORY_UNAVAILABLE' }; }
    if (!response.ok || !Array.isArray(response.result?.list)) return { confirmed: false, reason: 'COMMENT_HISTORY_UNAVAILABLE' };
    const list = response.result.list;
    for (const item of list) {
      const comment = item.comment || item;
      const author = String(comment.userId || comment.userInfo?.userId || '');
      const timestamp = Number(comment.createTime);
      const createdAt = timestamp < 1e12 ? timestamp * 1000 : timestamp;
      if (!comment.id || author !== verification.ownUserId || !Number.isFinite(createdAt)
        || createdAt < earliest || createdAt > latest || commentTextHash(comment.content) !== verification.textHash) continue;
      if (verification.kind === 'image' && !comment.pictures?.some(Boolean)) continue;
      return { confirmed: true, publicationId: String(comment.id), imageAttached: Boolean(comment.pictures?.some(Boolean)) };
    }
    if (list.length < 100 || page * 100 >= Number(response.result.count)) break;
  }
  return { confirmed: false, reason: 'COMMENT_PUBLICATION_UNCONFIRMED' };
}

export function pendingCommentVerification(designs, kind) {
  return designs.find(design => design.commentVerification?.status === 'pending' && design.commentVerification.kind === kind);
}

export function commentVerificationDiagnostic(verification, reward) {
  if (reward.status === 'credited') return null;
  const noRewardObserved = reward.after?.found && reward.ledgerEvidence?.available
    && reward.ledgerEvidence.newMovementCount === 0 && reward.after.done === reward.before?.done;
  return {
    code: verification.published ? reward.reason : 'COMMENT_PUBLICATION_UNCERTAIN',
    category: verification.published ? 'reward' : 'action', systemic: false,
    message: !verification.published ? 'La publicación no está confirmada. Se consultará el historial por API antes de repetirla.'
      : reward.status === 'pending' ? 'El comentario está publicado. La recompensa se comprobará de nuevo por API.'
        : noRewardObserved
          ? 'El comentario está publicado. Durante la comprobación el incentivo no avanzó y no aparecieron nuevos movimientos de recompensa de comentarios.'
          : 'El comentario está publicado, pero no se pudo confirmar su recompensa dentro del plazo de comprobación.',
    before: reward.before, after: reward.after,
    technical: {
      publicationId: verification.publicationId, published: verification.published,
      ledgerEvidence: reward.ledgerEvidence, rewardCheckError: reward.checkError || '',
      incentive: {
        foundBefore: reward.before?.found === true, foundAfter: reward.after?.found === true,
        taskIdBefore: reward.before?.taskId || '', taskIdAfter: reward.after?.taskId || '',
        doneBefore: reward.before?.done ?? null, doneAfter: reward.after?.done ?? null,
        checkedBefore: reward.before?.checkedAt || '', checkedAfter: reward.after?.checkedAt || ''
      },
      pointsHistory: {
        status: reward.after?.pointsSummary?.status || 'unavailable',
        date: reward.after?.pointsSummary?.date || '',
        checkedAt: reward.after?.pointsSummary?.updatedAt || '',
        historyComplete: reward.after?.pointsSummary?.historyComplete === true
      },
      assessment: reward.status === 'pending' ? 'awaiting-reward'
        : !reward.after?.found || !reward.ledgerEvidence?.available ? 'verification-data-incomplete'
          : reward.ledgerEvidence.newMovementCount === 0 && reward.after.done === reward.before?.done
            ? 'no-incentive-progress-or-new-comment-movement' : 'reward-attribution-unconfirmed',
      verificationWindowMinutes: COMMENT_REWARD_WAIT_MS / 60000
    }
  };
}
