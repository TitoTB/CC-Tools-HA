import fs from 'fs/promises';
import path from 'path';
import { withAutomationBrowser } from './browserManager.js';
import { captureDiagnosticScreenshot, diagnoseTaskError, failureFromDiagnostic, inspectCrealityPageWithChallengeRecovery, observeCrealityPage } from './crealityDiagnostics.js';
import { readIncentiveProgress, waitForIncentiveProgress } from './incentiveTasks.js';
import { commentImagesDir, markDesignCommentUnavailable, markDesignCommented, readDesigns, readRuns, readConfig, updateDesignOwnership } from './storage.js';
import { orderTaskCandidates } from './favoriteTaskPriority.js';
import { isOwnModel, readModelOwnership } from './modelOwnership.js';
import { selectFavoriteCandidates } from './favoriteModelIndex.js';
import { apiPost } from './apiSession.js';
import { apiProgress, apiRewardAfter } from './apiRewards.js';
import { uploadCommentImage, assertCommentValidation } from './apiCommentImage.js';
import { beginCommentVerification, commentVerificationDiagnostic, evaluateCommentReward, pendingCommentVerification, recoverCommentPublication } from './commentVerification.js';
import { readApiPointsSummary } from './pointsCounter.js';
import { summarizeApiResponse, diagnosticDesign } from './apiDiagnostics.js';
import { mergeDailyCommentCounts, currentCommentProgress } from './commentDailyProgress.js';

export function commentSubmissionDiagnostic(response, design, kind) {
  const api = summarizeApiResponse(response, '/api/cxy/comment/postComment');
  const identity = diagnosticDesign(design);
  return {
    code: 'COMMENT_API_REJECTED', category: 'action', systemic: false,
    message: `Creality Cloud rechazó el comentario por API (${api.responseCode}).${api.serverMessage ? ' ' + api.serverMessage : ''}`,
    url: identity?.url || '',
    technical: { stage: 'comment-submission', api, design: identity, kind,
      publicationConfirmed: false, automaticReplay: false }
  };
}

const INCENTIVES = {
  image: { title: 'Image comments', points: 2, label: 'Comentario con imagen' },
  text: { title: 'Comment on models', points: 1, label: 'Comentario sin imagen' }
};

export async function runModelComment(taskConfig = {}, options = {}) {
  const selectionConfig = options.config || await readConfig();
  const entries = normalizeComments(taskConfig.comments).filter((entry) => entry.enabled);
  const allDesigns = await readDesigns();
  const designs = eligibleCommentDesigns(allDesigns, options.ownUserId);
  if (!entries.length) return skipped('No hay comentarios activos en la biblioteca.');

  const runs = await readRuns();
  const counts = effectiveCommentCounts(runs, taskConfig, options.ownUserId);
  const kind = selectCommentKind(taskConfig, entries, counts, options.commentKind);
  if (!kind) {
    const remote = currentCommentProgress(taskConfig, options.ownUserId);
    return skipped(remote ? 'El progreso diario de comentarios ya está completado. Sincronizado con Creality Cloud; no se publicó otro comentario.'
      : 'Los comentarios configurados para hoy ya están completados.', null,
      { actionExecuted:false, dailyProgressSynchronized:Boolean(remote), accountId:String(options.ownUserId || ''),
        ...(remote ? { execution:{ channel:'api', label:'API', fallbackUsed:false } } : {}) });
  }
  if (pendingCommentVerification(allDesigns, kind)) return skipped('Hay un comentario de este tipo pendiente de confirmar. Se comprobará por API antes de publicar otro.');
  if (!designs.length) return skipped('No hay diseños descargados pendientes de comentar.');

  const candidates = eligibleCommentsForKind(entries, kind);
  const entry = randomItem(candidates);
  let design = null;
  const incentive = INCENTIVES[kind];
  const apiAlreadyApplied = [];
  let fallbackReason = 'API_USER_ID_UNAVAILABLE';

  if (options.ownUserId) {
    const before = await apiProgress(incentive.title);
    fallbackReason = before ? 'API_NO_VERIFIABLE_COMMENT_CANDIDATE' : 'API_INCENTIVE_PROGRESS_UNAVAILABLE';
    if (before?.completed) return skipped(`La recompensa diaria "${incentive.title}" ya estaba completada. Progreso diario confirmado por Creality Cloud; no se publicó otro comentario.`,
      { status: 'already_completed', before, after: before }, { actionExecuted:false, commentKind:kind,
        accountId:String(options.ownUserId), execution: { channel: 'api', label: 'API', fallbackUsed: false } });
    if (before && !before.completed) {
      const ordered = prioritizedCommentCandidates(designs, allDesigns, taskConfig.prioritizeFavorites !== false, Math.random, selectionConfig, runs);
      for (const candidate of ordered) {
        if (!candidate.ownerUserId || String(candidate.ownerUserId) === String(options.ownUserId)) { fallbackReason = 'API_MODEL_OWNER_UNAVAILABLE'; continue; }
        const modelId = String(candidate.modelGroupId || '');
        if (!/^[a-f0-9]{24}$/i.test(modelId)) { fallbackReason = 'API_MODEL_ID_UNAVAILABLE'; continue; }
        let checked = 0;
        let total = Infinity;
        let existing = null;
        let valid = true;
        for (let page = 1; checked < total && page <= 50; page += 1) {
          const feed = await apiPost('/api/cxy/comment/modelFeedList', { modelGroupId: modelId, page, pageSize: 100, sortBy: 'time' });
          if (!feed.ok || !Array.isArray(feed.result?.list) || !Number.isFinite(Number(feed.result.count))) { valid = false; break; }
          total = Number(feed.result.count);
          existing = findUserCommentInFeed({ result: feed.result }, options.ownUserId);
          if (existing) break;
          if (!feed.result.list.length && checked < total) { valid = false; break; }
          checked += feed.result.list.length;
        }
        if (existing) {
          const updated = await markDesignCommented(candidate.id, { kind: existing.kind, actionState: 'already_applied', completedAt: existing.createdAt });
          apiAlreadyApplied.push({ ...(updated || candidate), previousAction: 'comment' });
          const index = designs.findIndex((item) => item.id === candidate.id);
          if (index >= 0) designs.splice(index, 1);
          continue;
        }
        if (!valid || checked < total) { fallbackReason = 'API_COMMENT_HISTORY_UNAVAILABLE'; continue; }
        const execution = { channel: 'api', label: 'API', fallbackUsed: false };
        let pictures = [];
        try {
          if (kind === 'image') pictures = [await uploadCommentImage(entry.image, commentImagesDir())];
          const validation = await apiPost('/api/cxy/v2/green/content', { sourceType: 'comment', contents: [{ dataId: 'modelCommentDesc', content: entry.text }] });
          assertCommentValidation(validation, 'texto');
        } catch (error) {
          const diagnostic = await diagnoseTaskError(error, null, null, { code: error.code || 'COMMENT_VALIDATION_FAILED', category: error.category || 'validation', message: error.message });
          return { success: false, message: error.message, screenshots: [], details: { execution, commentKind: kind, failures: [failureFromDiagnostic(diagnostic, { title: candidate.title, url: candidate.url })], diagnostics: [diagnostic], rewardVerification: { status: 'unverified', before } } };
        }
        const verification = await beginCommentVerification({ design: candidate, entry, kind, before, ownUserId: options.ownUserId, timezone: taskConfig.timezone, execution });
        await markDesignCommented(candidate.id, { kind, actionState: 'ambiguous', verification });
        const sent = await apiPost('/api/cxy/comment/postComment', { item: { targetId: modelId, content: entry.text, atUserIds: [], type: 1, pictures, parentId: '', replyId: '' } });
        if (!sent.ok) {
          if (sent.reason === 'API_ERROR' && sent.code !== undefined && sent.code !== 0) {
            await markDesignCommented(candidate.id, { kind, actionState: 'rejected', verification: { ...verification, status: 'rejected' } });
            const diagnostic = commentSubmissionDiagnostic(sent, candidate, kind);
            return { success: false, message: diagnostic.message, screenshots: [], details: {
              execution, commentKind: kind, publicationConfirmed: false,
              failures: [failureFromDiagnostic(diagnostic, { title: candidate.title, url: candidate.url })],
              diagnostics: [diagnostic], rewardVerification: { status: 'unverified', before }
            } };
          }
          const recovered = await recoverCommentPublication(verification);
          if (recovered.confirmed) {
            verification.published = true;
            verification.publicationId = recovered.publicationId;
          }
        } else if (sent.result?.id) {
          verification.published = true;
          verification.publicationId = String(sent.result.id);
        }
        return finishCommentAttempt(candidate, entry, kind, verification, apiAlreadyApplied, [], async () => (await apiRewardAfter(incentive.title, before)).after);
      }
    }
  }

  if (!designs.length && apiAlreadyApplied.length) return skipped('Los diseños pendientes ya tenían un comentario del usuario; se registraron y omitieron.', null, { alreadyApplied: apiAlreadyApplied, execution: { channel: 'api', label: 'API', fallbackUsed: false } });
  return withAutomationBrowser({}, async (context) => {
    const execution = { channel: 'browser', label: 'Playwright (respaldo)', fallbackUsed: true, fallbackReason };
    const page = context.pages()[0] || await context.newPage();
    const observer = observeCrealityPage(page, 'comments');
    const screenshots = [];
    const alreadyApplied = [...apiAlreadyApplied];
    let verification = null;
    try {
      const before = await readIncentiveProgress(page, observer, incentive.title, {
        timezone: taskConfig.timezone,
        requireTaskList: true
      });
      if (!before.found) throw taskError('INCENTIVE_TASK_NOT_FOUND', `No se encontró la tarea diaria "${incentive.title}".`);
      if (before.completed) return skipped(`La recompensa diaria "${incentive.title}" ya estaba completada.`, { before, after: before }, { execution });

      const candidates = prioritizedCommentCandidates(
        designs,
        allDesigns,
        taskConfig.prioritizeFavorites !== false, Math.random, selectionConfig, runs
      );
      while (candidates.length) {
        const candidate = candidates.shift();
        observer.responses.length = 0;
        observer.failedRequests.length = 0;
        const commentFeedResponse = waitForCommentFeed(page);
        await page.goto(candidate.url, { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(3500);
        const pageDiagnostic = await inspectCrealityPageWithChallengeRecovery(page, observer, {
          requireBody: true,
          challengeTargetUrl: candidate.url
        });
        if (pageDiagnostic?.code === 'MODEL_NOT_FOUND') {
          await markDesignCommentUnavailable(candidate.id);
          continue;
        }
        if (pageDiagnostic) throw diagnosticError(pageDiagnostic);
        const ownership = await readModelOwnership(page);
        const updated = await updateDesignOwnership(candidate.id, ownership, options.ownUserId);
        if (isOwnModel(ownership, options.ownUserId)) continue;
        const existingComment = await findExistingUserComment(page, commentFeedResponse, options.ownUserId);
        if (existingComment) {
          const updatedComment = await markDesignCommented(candidate.id, {
            kind: existingComment.kind,
            actionState: 'already_applied',
            completedAt: existingComment.createdAt
          });
          alreadyApplied.push(updatedComment || candidate);
          continue;
        }
        let modelId = candidate.modelGroupId || '';
        try { modelId = JSON.parse((await commentFeedResponse).request().postData() || '{}').modelGroupId || modelId; } catch {}
        design = { ...(updated || candidate), modelGroupId: modelId };
        break;
      }
      if (!design) {
        return skipped(
          alreadyApplied.length
            ? `${alreadyApplied.length} diseño(s) ya tenían un comentario del usuario conectado.`
            : 'No hay diseños disponibles para comentar.',
          null,
          { alreadyApplied, execution }
        );
      }

      verification = await beginCommentVerification({ design, entry, kind, before, ownUserId: options.ownUserId, timezone: taskConfig.timezone, execution });
      const action = await postComment(page, entry, kind, {
        verification,
        beforeSubmit: () => markDesignCommented(design.id, { kind, actionState: 'ambiguous', verification })
      });
      verification.published = true;
      verification.publicationId = action.publicationId || String(action.response?.result?.id || '');
      return await finishCommentAttempt(design, entry, kind, verification, alreadyApplied, screenshots, () => waitForIncentiveProgress(
        page,
        observer,
        incentive.title,
        before,
        [0, 5000, 10000, 15000, 20000],
        { timezone: taskConfig.timezone }
      ));
    } catch (error) {
      if (error.code === 'COMMENT_PUBLICATION_UNCERTAIN' && verification && design) {
        return await finishCommentAttempt(design, entry, kind, verification, alreadyApplied, screenshots);
      }
      if (error.code === 'COMMENT_REJECTED' && verification && design) {
        await markDesignCommented(design.id, { kind, actionState: 'rejected', verification: { ...verification, status: 'rejected' } });
      }
      if (error.silentRetry) throw error;
      const diagnostic = await diagnoseTaskError(error, page, observer, {
        code: error.code || 'COMMENT_EXECUTION_FAILED',
        category: error.category || 'action',
        systemic: Boolean(error.systemic),
        message: error.userMessage || error.message,
        url: design?.url
      });
      const screenshot = await captureDiagnosticScreenshot(page, 'comments', diagnostic.code);
      if (screenshot) screenshots.push(screenshot);
      return {
        success: false,
        message: `${incentive.label}: no se pudo publicar.`,
        details: {
          execution,
          acted: [],
          alreadyApplied,
          failures: [failureFromDiagnostic(diagnostic, { title: design?.title, url: design?.url })],
          diagnostics: [diagnostic],
          incident: diagnostic.systemic ? diagnostic : null,
          commentKind: kind
        },
        screenshots
      };
    } finally {
      observer.stop();
    }
  });
}

export function eligibleCommentDesigns(designs = [], ownUserId = '') {
  return designs.filter((design) => design?.url
    && design.downloadVerified === true
    && design.indexedOnly !== true
    && design.commentCompleted !== true
    && design.commentActionState !== 'ambiguous'
    && design.commentUnavailable !== true
    && !isOwnModel(design, ownUserId));
}

export function prioritizedCommentCandidates(designs = [], allDesigns = designs, prioritizeFavorites = true, random = Math.random, config, runs = []) {
  if (!prioritizeFavorites) return shuffle(designs, random);
  const eligibleIds = new Set(designs.map((design) => design.id));
  const favorites = selectFavoriteCandidates(allDesigns, 'commentCompleted')
    .filter((design) => eligibleIds.has(design.id));
  const favoriteIds = new Set(favorites.map((design) => design.id));
  const catalog = shuffle(designs.filter((design) => !favoriteIds.has(design.id)), random);
  return orderTaskCandidates([...favorites, ...catalog], config, 'commentCompleted', allDesigns, { runs, taskId:'comments' });
}

function shuffle(values = [], random = Math.random) {
  const output = [...values];
  for (let index = output.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [output[index], output[swapIndex]] = [output[swapIndex], output[index]];
  }
  return output;
}

export function eligibleCommentsForKind(entries = [], kind = 'text') {
  return kind === 'image'
    ? entries.filter((entry) => entry?.image?.filename)
    : entries;
}

export function findUserCommentInFeed(payload = {}, userId = '') {
  const expected = String(userId || '').trim();
  if (!expected) return null;
  const list = Array.isArray(payload?.result?.list) ? payload.result.list : [];
  for (const entry of list) {
    const comment = entry?.comment || entry;
    const authorId = String(comment?.userId || comment?.userInfo?.userId || '').trim();
    if (authorId !== expected) continue;
    const pictures = Array.isArray(comment?.pictures) ? comment.pictures.filter(Boolean) : [];
    return {
      id: String(comment?.id || entry?.id || '').trim(),
      userId: authorId,
      kind: pictures.length ? 'image' : 'text',
      createdAt: commentDate(comment?.createTime || comment?.lastModifyTime)
    };
  }
  return null;
}

export function normalizeComments(values = []) {
  if (!Array.isArray(values)) return [];
  return values.map((value) => ({
    id: String(value?.id || '').trim(),
    text: String(value?.text || '').trim(),
    enabled: value?.enabled !== false,
    usageCount: Math.max(0, Math.floor(Number(value?.usageCount) || 0)),
    image: value?.image?.filename ? {
      id: String(value.image.id || '').trim(),
      filename: path.basename(String(value.image.filename)),
      name: String(value.image.name || '').slice(0, 180),
      mime: String(value.image.mime || '').slice(0, 80)
    } : null
  })).filter((entry) => entry.id && entry.text);
}

export function countTodayComments(runs = [], timezone = 'Europe/Madrid', now = new Date()) {
  const today = dayKey(timezone, now);
  const seen = new Set();
  return runs.reduce((counts, run) => {
    if (run.taskId !== 'comments' || run.details?.rewardVerification?.status !== 'credited') return counts;
    if (dayKey(timezone, new Date(run.finishedAt || run.createdAt)) !== today) return counts;
    const kind = run.details?.commentKind;
    const publicationId = run.details?.publicationId || run.details?.commentVerificationId;
    if (publicationId && seen.has(publicationId)) return counts;
    if (publicationId) seen.add(publicationId);
    if (kind === 'image' || kind === 'text') counts[kind] += 1;
    return counts;
  }, { image: 0, text: 0 });
}

export function effectiveCommentCounts(runs, taskConfig, userId, now = new Date()) {
  // Once progress is scoped, legacy logs without an account cannot be safely
  // attributed to this account. The API total supplies that historical progress.
  const scopedProgress = Boolean(taskConfig?.dailyProgress?.userId);
  const scopedRuns = userId ? runs.filter(run => run.details?.accountId
    ? String(run.details.accountId) === String(userId) : !scopedProgress) : runs;
  const counts = countTodayComments(scopedRuns, taskConfig?.timezone, now);
  const today = dayKey(taskConfig?.timezone || 'Europe/Madrid', now);
  for (const run of scopedRuns) {
    const details = run.details || {}, progress = details.rewardVerification?.after, kind = details.commentKind;
    if (run.taskId !== 'comments' || !userId || String(details.accountId || '') !== String(userId)
      || details.rewardVerification?.status !== 'already_completed' || !INCENTIVES[kind]
      || dayKey(taskConfig?.timezone || 'Europe/Madrid', new Date(run.finishedAt || run.createdAt)) !== today
      || !Number.isInteger(progress?.done) || !Number.isInteger(progress?.valid) || progress.valid <= 0 || progress.done < 0) continue;
    counts[kind] = Math.max(counts[kind], Math.min(progress.done, progress.valid));
  }
  return mergeDailyCommentCounts(counts, taskConfig, userId, now);
}

export function selectCommentKind(taskConfig = {}, entries = [], counts = { image: 0, text: 0 }, preferredKind = '') {
  const imagePending = Math.max(0, Number(taskConfig.imageDailyLimit) || 0) > (counts.image || 0)
    && entries.some((entry) => entry.image?.filename);
  const textPending = Math.max(0, Number(taskConfig.textDailyLimit) || 0) > (counts.text || 0);
  if (preferredKind === 'image' && imagePending) return 'image';
  if (preferredKind === 'text' && textPending) return 'text';
  if (imagePending && textPending) return Math.random() < 0.5 ? 'image' : 'text';
  if (imagePending) return 'image';
  if (textPending) return 'text';
  return '';
}

export function buildCommentKindPlan(taskConfig = {}, counts = { image: 0, text: 0 }, random = Math.random) {
  const imageRemaining = Math.max(0, Math.min(5, Number(taskConfig.imageDailyLimit) || 0) - (counts.image || 0));
  const textRemaining = Math.max(0, Math.min(1, Number(taskConfig.textDailyLimit) || 0) - (counts.text || 0));
  const kinds = [
    ...Array(imageRemaining).fill('image'),
    ...Array(textRemaining).fill('text')
  ];
  for (let index = kinds.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [kinds[index], kinds[swapIndex]] = [kinds[swapIndex], kinds[index]];
  }
  return kinds;
}

function waitForCommentFeed(page) {
  return page.waitForResponse(
    (response) => /\/api\/cxy\/comment\/modelFeedList(?:\?|$)/.test(response.url())
      && response.request().method() === 'POST',
    { timeout: 15000 }
  ).catch(() => null);
}

async function findExistingUserComment(page, responsePromise, userId) {
  const expected = String(userId || '').trim();
  if (!expected) {
    throw taskError('COMMENT_USER_ID_UNAVAILABLE', 'No se pudo identificar al usuario conectado antes de comprobar sus comentarios.');
  }

  const response = await responsePromise;
  if (!response) {
    throw taskError('COMMENT_HISTORY_UNAVAILABLE', 'Creality Cloud no cargó el historial de comentarios del diseño.');
  }

  const firstPayload = await response.json().catch(() => null);
  if (!response.ok() || Number(firstPayload?.code) !== 0) {
    throw taskError('COMMENT_HISTORY_UNAVAILABLE', firstPayload?.msg || 'Creality Cloud no permitió consultar los comentarios del diseño.');
  }
  const firstMatch = findUserCommentInFeed(firstPayload, expected);
  if (firstMatch) return firstMatch;

  const count = Math.max(0, Number(firstPayload?.result?.count) || 0);
  const firstList = Array.isArray(firstPayload?.result?.list) ? firstPayload.result.list : [];
  if (count <= firstList.length) return null;

  let requestPayload = {};
  try {
    requestPayload = JSON.parse(response.request().postData() || '{}');
  } catch {
    throw taskError('COMMENT_HISTORY_UNAVAILABLE', 'Creality Cloud devolvió una consulta de comentarios no reconocida.');
  }
  const pageSize = 100;
  const totalPages = Math.ceil(count / pageSize);
  if (!requestPayload.modelGroupId || totalPages > 50) {
    throw taskError('COMMENT_HISTORY_TOO_LARGE', 'El historial de comentarios es demasiado extenso para comprobarlo de forma segura.');
  }

  for (let pageNumber = 1; pageNumber <= totalPages; pageNumber += 1) {
    const payload = await fetchCommentFeedPage(page, response.url(), {
      ...requestPayload,
      page: pageNumber,
      pageSize
    });
    const match = findUserCommentInFeed(payload, expected);
    if (match) return match;
  }
  return null;
}

async function fetchCommentFeedPage(page, url, payload) {
  const result = await page.evaluate(async ({ endpoint, body }) => {
    const response = await fetch(endpoint, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
    return {
      ok: response.ok,
      status: response.status,
      payload: await response.json().catch(() => null)
    };
  }, { endpoint: url, body: payload });

  if (!result.ok || Number(result.payload?.code) !== 0) {
    throw taskError(
      'COMMENT_HISTORY_UNAVAILABLE',
      result.payload?.msg || `Creality Cloud no permitió consultar los comentarios (${result.status}).`
    );
  }
  return result.payload;
}

function commentDate(value) {
  if (Number.isFinite(Number(value))) {
    const milliseconds = Number(value) < 10_000_000_000 ? Number(value) * 1000 : Number(value);
    const date = new Date(milliseconds);
    if (!Number.isNaN(date.getTime())) return date.toISOString();
  }
  const date = new Date(value || '');
  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}

export async function postComment(page, entry, kind, { verification, beforeSubmit = async () => {}, recover = recoverCommentPublication } = {}) {
  const editor = await visibleFirst(page, [
    'textarea[placeholder*="Di algo"]',
    'textarea[placeholder*="Say"]',
    'textarea',
    '[contenteditable="true"]'
  ]);
  if (!editor) throw taskError('COMMENT_EDITOR_NOT_FOUND', 'No se encontró el campo para escribir el comentario.');
  await editor.fill(entry.text).catch(async () => {
    await editor.click();
    await page.keyboard.insertText(entry.text);
  });

  if (kind === 'image') {
    const imagePath = path.join(commentImagesDir(), path.basename(entry.image.filename));
    await fs.access(imagePath);
    let input = page.locator('input[type="file"][accept*="image"], input[type="file"]').first();
    if (!(await input.count())) {
      const imageControl = page.locator('button, [role="button"], i, svg').filter({ hasText: /imagen|image|foto|photo/i }).first();
      if (await imageControl.count()) await imageControl.click().catch(() => {});
      input = page.locator('input[type="file"][accept*="image"], input[type="file"]').first();
    }
    if (!(await input.count())) throw taskError('COMMENT_IMAGE_CONTROL_NOT_FOUND', 'No se encontró el control para adjuntar la imagen.');
    await input.setInputFiles(imagePath);
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(5000);
  }

  const submit = await visibleFirst(page, [
    'button:has-text("Comentarios")',
    'button:has-text("Comment")',
    'button:has-text("Publicar")',
    '.comment-btn',
    '[class*="comment"] button'
  ]);
  if (!submit) throw taskError('COMMENT_SUBMIT_NOT_FOUND', 'No se encontró el botón para publicar el comentario.');
  await beforeSubmit();
  const responsePromise = page.waitForResponse(
    (response) => /\/api\/cxy\/comment\/postComment(?:\?|$)/.test(response.url()) && response.request().method() === 'POST',
    { timeout: 15000 }
  ).then(response => ({ response }), error => ({ error }));
  let response;
  try {
    await submit.click({ timeout: 15000 });
    const observed = await responsePromise;
    if (observed.error) throw observed.error;
    response = observed.response;
  } catch {
    const found = verification ? await recover(verification) : { confirmed: false };
    if (found.confirmed) return { ...found, recovered: true };
    throw taskError('COMMENT_PUBLICATION_UNCERTAIN', 'No se pudo confirmar la publicación. Se consultará el historial por API antes de repetirla.');
  }
  const body = await response.json().catch(() => null);
  if (!body || body.code === undefined || response.status() >= 500) {
    throw taskError('COMMENT_PUBLICATION_UNCERTAIN', 'La respuesta de publicación no pudo verificarse. Se comprobará por API antes de repetirla.');
  }
  if (!response.ok() || Number(body?.code) !== 0) {
    throw taskError('COMMENT_REJECTED', body?.msg || `Creality Cloud rechazó el comentario (${response.status()}).`);
  }
  if (!body.result?.id) throw taskError('COMMENT_PUBLICATION_UNCERTAIN', 'Creality respondió sin el identificador del comentario. Se comprobará por API.');
  return { status: response.status(), response: body, publicationId: String(body.result.id), imageAttached: Boolean(body.result.pictures?.some(Boolean)) };
}

async function finishCommentAttempt(design, entry, kind, verification, alreadyApplied, screenshots, readProgress = async () => null) {
  await markDesignCommented(design.id, { kind, actionState: verification.published ? 'published' : 'ambiguous', verification });
  let after = null;
  let checkError = '';
  if (verification.published) {
    try { after = await readProgress(); } catch (error) { checkError = error.code || 'COMMENT_REWARD_CHECK_UNAVAILABLE'; }
  }
  const points = await readApiPointsSummary({ timezone: verification.timezone, signal: AbortSignal.timeout(10000) }).catch(() => null);
  const rewardVerification = evaluateCommentReward(verification, after, points);
  rewardVerification.checkError = checkError;
  rewardVerification.actionEvidence = { publicationId: verification.publicationId, published: verification.published };
  const diagnostic = commentVerificationDiagnostic(verification, rewardVerification);
  const updated = await markDesignCommented(design.id, {
    kind, actionState: verification.published ? 'published' : 'ambiguous',
    verification: { ...verification, status: rewardVerification.status }
  });
  const acted = verification.published ? [{ ...(updated || design), publicationId: verification.publicationId, commentKind: kind, rewardVerification }] : [];
  return {
    success: verification.published,
    message: !verification.published ? 'Publicación sin confirmar; se comprobará por API y no se repetirá automáticamente.'
      : rewardVerification.status === 'credited' ? 'Comentario publicado. Recompensa acreditada.'
        : 'Comentario publicado. Recompensa pendiente de verificación por API.',
    screenshots,
    details: {
      execution: verification.execution, publicationConfirmed: verification.published,
      publicationId: verification.publicationId, commentVerificationId: verification.id,
      acted, commented: acted, alreadyApplied,
      failures: !verification.published && diagnostic ? [failureFromDiagnostic(diagnostic, { title: design.title, url: design.url })] : [],
      diagnostics: diagnostic ? [diagnostic] : [], rewardVerification, commentKind: kind,
      ...(verification.published ? { commentUsage: { id: entry.id, increment: 1 } } : {})
    }
  };
}

async function visibleFirst(page, selectors) {
  for (const selector of selectors) {
    const matches = page.locator(selector);
    const count = await matches.count();
    for (let index = 0; index < count; index += 1) {
      const locator = matches.nth(index);
      if (await locator.isVisible().catch(() => false)) return locator;
    }
  }
  return null;
}

function randomItem(values) {
  return values[Math.floor(Math.random() * values.length)];
}

function skipped(reason, rewardVerification = null, extra = {}) {
  return {
    success: true,
    skipped: true,
    message: reason,
    details: { acted: [], failures: [], skipped: true, reason, rewardVerification, ...extra }
  };
}

function taskError(code, message) {
  const error = new Error(message);
  error.code = code;
  error.userMessage = message;
  error.category = code.includes('INCENTIVE') ? 'reward' : 'page';
  return error;
}

function diagnosticError(diagnostic) {
  const error = taskError(diagnostic.code, diagnostic.message);
  error.category = diagnostic.category;
  error.systemic = diagnostic.systemic;
  return error;
}

function dayKey(timezone, date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone || 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}
