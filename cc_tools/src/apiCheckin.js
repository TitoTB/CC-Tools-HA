import { apiPost } from './apiSession.js';
import { summarizeApiResponse } from './apiDiagnostics.js';

const STATUS = '/api/cxy/v2/task/getLastCheckin';
const SUBMIT = '/api/cxy/v2/task/checkinV2';
const HISTORY = '/api/cxy/v2/task/checkinV2History';
const dayKey = (date, timezone) => new Intl.DateTimeFormat('en-CA', {
  timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit'
}).format(date);

function recordToday(record, today, timezone) {
  const seconds = Number(record?.checkinDay);
  return Number.isFinite(seconds) && seconds > 0 && dayKey(new Date(seconds * 1000), timezone) === today;
}

// checkinV2's hasDid can be false in an accepted submission (captured web contract).
// Confirm using subsequent read-only state/history; never replay a submitted action.
export async function runApiCheckin({ post = apiPost, timezone = 'Europe/Madrid', now = new Date(),
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  const trace = {};
  const today = dayKey(now, timezone);
  const snapshot = response => ({ api: summarizeApiResponse(response, STATUS),
    hasDid: typeof response.result?.hasDid === 'boolean' ? response.result.hasDid : null,
    checkinDay: Number(response.result?.lastCheckin?.checkinDay) || null });
  const confirmed = response => response.ok && (response.result?.hasDid === true || recordToday(response.result?.lastCheckin, today, timezone));
  const before = await post(STATUS);
  trace.before = snapshot(before);
  if (!before.ok || typeof before.result?.hasDid !== 'boolean') return { fallback: true, trace };
  if (confirmed(before)) {
    trace.submission = { attempted: false, api: null };
    trace.after = trace.before;
    return { trace, checkin: { success: true, status: 'already_done', confirmationSource: 'status' } };
  }
  const attempt = await post(SUBMIT);
  trace.submission = { attempted: true, api: summarizeApiResponse(attempt, SUBMIT) };
  let after = await post(STATUS);
  trace.after = snapshot(after);
  let confirmationSource = confirmed(after) ? 'status' : '';
  const rejected = !attempt.ok && attempt.reason !== 'NETWORK_ERROR';
  if (!confirmationSource && !rejected) {
    trace.verification = [];
    // Both history and state can lag; bounded reads also recover a lost submission response.
    for (const delay of [0, 1500, 3000]) {
      if (delay) {
        await sleep(delay);
        after = await post(STATUS);
        trace.after = snapshot(after);
        trace.verification.push({ source: 'status', ...trace.after });
        if (confirmed(after)) { confirmationSource = 'status'; break; }
      }
      const seconds = Math.floor(now.getTime() / 1000);
      const history = await post(HISTORY, { begin: seconds - 172800, end: seconds + 86400 });
      const found = history.ok && Array.isArray(history.result?.checkinDays)
        && history.result.checkinDays.some(record => recordToday(record, today, timezone));
      trace.history = { api: summarizeApiResponse(history, HISTORY), foundToday: Boolean(found), date: today, timezone };
      trace.verification.push({ source: 'history', ...trace.history });
      if (found) { confirmationSource = 'history'; break; }
      if (['LOGIN_REQUIRED', 'NO_SESSION'].includes(history.reason)) break;
    }
  }
  if (confirmationSource) return { trace, checkin: { success: true, status: 'completed_now', confirmationSource } };
  const code = rejected ? 'CHECKIN_API_REJECTED' : 'CHECKIN_API_RESULT_UNCONFIRMED';
  const message = rejected ? (attempt.message === 'Invalid Parameter'
    ? 'Creality Cloud rechazó el check-in: parámetros inválidos.'
    : 'Creality Cloud rechazó el envío del check-in. Consulta el diagnóstico técnico.')
    : 'No se pudo confirmar el resultado del check-in por API. Comprueba su estado antes de reintentarlo.';
  return { trace, checkin: { success: false, status: rejected ? 'rejected' : 'unverified', reason: message },
    diagnostic: { code, category: 'action', systemic: false, message, technical: trace } };
}
