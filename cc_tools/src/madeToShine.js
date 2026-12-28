import { randomInt } from 'node:crypto';
import { apiGet, apiPost, apiSessionState } from './apiSession.js';
import { readShineState, writeShineState } from './storage.js';
import { parseApiLotteryPrize } from './apiLottery.js';
import { SHINE_YEAR, SHINE_END, shineDay } from './madeToShinePlan.js';

const gala = '/api/rest/lottery/annualGala/';
const lottery = 'https://share.crealitycloud.com/api/rest/lottery/tLottery/';
const execution = { channel: 'api', label: 'API', fallbackUsed: false };
const validId = id => typeof id === 'string' && /^[a-f0-9]{24}$/i.test(id);
function requireData(ok, message = 'Respuesta incompleta de Made to Shine.', technical) {
  if (!ok) throw Object.assign(new Error(message), {
    code: 'MADE_TO_SHINE_UNCONFIRMED', category: 'action', systemic: false, execution, technical
  });
}

export function shineProgress(awards, votes) {
  requireData(Array.isArray(awards) && Array.isArray(votes?.list));
  const open = awards.filter(a => a.openVote === true);
  requireData(open.length > 0 && new Set(open.map(a => a.id)).size === open.length);
  return open.map(a => {
    requireData(validId(a.id) && ((a.awardType === 1 && a.votesPerSubmit === 2) || (a.awardType === 2 && a.votesPerSubmit === 3)));
    const records = votes.list.filter(v => v.awardId === a.id);
    const ids = records[0]?.nominationIds || [];
    requireData(records.length <= 1 && Array.isArray(ids) && ids.every(validId) && new Set(ids).size === ids.length && ids.length <= a.votesPerSubmit);
    return { id: a.id, type: a.awardType, name: String(a.name || ''), limit: a.votesPerSubmit, ids };
  });
}

// Dependency injection keeps tests offline. A mutation is durably reserved BEFORE sending.
export async function runMadeToShine(settings, { ownUserId, inspect = false } = {}, deps = {}) {
  const get = deps.get || apiGet, post = deps.post || apiPost;
  const now = deps.now || Date.now, choose = deps.choose || randomInt;
  const session = deps.session || apiSessionState;
  const load = deps.load || readShineState, persist = deps.save || writeShineState;
  const userId = String(ownUserId || '');
  requireData(userId && session().available && session().userId === userId, 'Verifica la sesión y la cuenta de Creality Cloud.');
  const state = await load(userId);
  const signal = AbortSignal.timeout(4 * 60000);
  let mutated = false, confirmed = false, rows = [], tickets = null, info, started, date, activity;
  const newDraws = [], notices = [];
  const save = () => persist(userId, state);
  const checkAccount = () => {
    const active = session();
    if (!active.available) throw Object.assign(new Error('La sesión de Creality Cloud ha caducado o no está iniciada.'), { code: 'LOGIN_REQUIRED', execution });
    requireData(active.userId === userId, 'La cuenta ha cambiado durante la ejecución.');
  };
  const checkTime = () => {
    signal.throwIfAborted();
    checkAccount();
    if (!info) return;
    const time = info.serverTime + now() - started;
    requireData(shineDay(time + 30000) === date && time + 30000 < Number(info.currentStageEndAt),
      'La ronda está a punto de terminar; no se enviarán más acciones.');
  };
  const request = async (method, path, body) => {
    signal.throwIfAborted();
    checkAccount();
    const response = await (method === 'GET' ? get(path, body, { signal }) : post(path, body, { signal }));
    if (!response.ok) throw Object.assign(new Error(response.reason === 'LOGIN_REQUIRED'
      ? 'La sesión de Creality Cloud ha caducado o no está iniciada.' : 'No se pudo completar la consulta de Made to Shine.'), {
      code: response.reason === 'LOGIN_REQUIRED' ? 'LOGIN_REQUIRED' : 'MADE_TO_SHINE_UNCONFIRMED',
      execution, technical: { api: response.diagnostic }
    });
    return response.result;
  };
  const readVotes = async () => shineProgress(await request('GET', `https://www.crealitycloud.com${gala}awards`, { year: SHINE_YEAR }),
    await request('POST', gala + 'vote/myTodayVotes', {}));
  const readTickets = async () => {
    const result = await request('GET', lottery + 'getMyLotteryTimes', { lotteryId: activity.id });
    requireData(Number.isInteger(result?.myLotteryTimes) && result.myLotteryTimes >= 0 && result.myLotteryTimes <= 2,
      'No se pudo verificar el saldo de boletos del evento.');
    return result.myLotteryTimes;
  };
  const readPrizes = async () => {
    const prizes = await request('GET', lottery + 'myPrize', { id: state.lotteryId });
    requireData(Array.isArray(prizes), 'No se pudo consultar el historial de premios.');
    state.prizes = prizes.filter(p => p.lotteryId == null || String(p.lotteryId) === String(state.lotteryId))
      .map(p => ({ name: String(p.awardName || 'Premio no identificado'), time: p.createTime || null })).slice(0, 100);
  };
  const snapshot = () => ({ date, open: info?.voteOpen === true && !state.ended, tickets,
    groups: [1, 2].map(type => ({ type, used: rows.filter(r => r.type === type).reduce((n, r) => n + r.ids.length, 0),
      total: rows.filter(r => r.type === type).reduce((n, r) => n + r.limit, 0) })),
    selections: state.round?.choices || {}, notices, checkedAt: new Date(now()).toISOString() });
  try {
    const profile = await request('POST', '/api/cxy/v3/user/getInfo', {});
    requireData(String(profile?.profileUserInfo?.base?.userId || '') === userId, 'La sesión pertenece a otra cuenta.');
    started = now();
    info = await request('GET', `https://www.crealitycloud.com${gala}info`, { year: SHINE_YEAR });
    requireData(info?.year === SHINE_YEAR && Number.isFinite(info.serverTime) && info.serverTime > 1e12);
    date = shineDay(info.serverTime);
    const end = info.stages?.find(s => s.stageCode === 3)?.endAt || info.currentStageEndAt;
    state.eventEnd = Number.isFinite(end) && end > 1e12 ? Math.min(end, SHINE_END) : SHINE_END;
    state.ended = info.currentStageCode > 3 || info.serverTime >= state.eventEnd || info.stages?.some(s => s.stageCode === 3 && s.finished === true);
    if (state.ended || info.voteOpen !== true || info.currentStageCode !== 3 || info.serverTime < info.currentStageStartAt) {
      if (inspect && state.lotteryId) await readPrizes();
      state.last = { open: false, date, checkedAt: new Date(now()).toISOString() };
      await save();
      return result(true, state.ended ? 'El evento Made to Shine ha finalizado.' : 'La votación de Made to Shine aún no está abierta.', true);
    }
    checkTime();
    if (state.round?.date !== date) state.round = { date, choices: {}, sent: {}, draws: [], pendingDraw: null };
    rows = await readVotes();
    activity = await request('GET', lottery + 'getBoostLottery', { lotteryType: 7 });
    requireData(activity?.id && Number(activity.lotteryType) === 7 && Number(activity.annualGala) === SHINE_YEAR,
      'No se pudo identificar el sorteo del evento de 2026.');
    state.lotteryId = activity.id;
    tickets = await readTickets();
    if (inspect) {
      await readPrizes();
    } else {
      // Reconcile before voting: new tickets must not mask a previous consumed ticket.
      if (state.round.pendingDraw) {
        const pending = state.round.pendingDraw;
        if (tickets < pending.before) {
          const recovered = { at: pending.at, prize: pending.prize || 'Boleto consumido; premio no identificado', unknown: !pending.prize };
          state.round.draws.push(recovered);
          state.history = [...(state.history || []), { ...recovered, date }].slice(-100);
          state.round.pendingDraw = null; await save();
        } else {
          notices.push('Sorteo pendiente de confirmar; no se repetirá automáticamente.');
          state.last = snapshot(); await save();
          return result(false, notices.join(' '));
        }
      }
      for (const original of rows) {
        let row = rows.find(r => r.id === original.id);
        if (!(row.type === 1 ? settings.creators !== false : settings.models !== false) || row.ids.length >= row.limit) continue;
        const nominees = await request('POST', gala + 'vote/nominees', { year: SHINE_YEAR, awardId: row.id });
        const list = row.type === 1 ? nominees?.creatorList : nominees?.modelList;
        requireData(nominees?.award?.id === row.id && Array.isArray(list));
        const unresolved = Object.entries(state.round.sent).some(([id, award]) => award === row.id && !row.ids.includes(id));
        if (unresolved || list.some(n => n.votedByMe === true && !row.ids.includes(n.id))) {
          notices.push(`${row.name}: voto pendiente de confirmar; no se repetirá.`); continue;
        }
        const pool = [...new Map(list.filter(n => n.awardId === row.id && validId(n.id) && n.votedByMe === false && !row.ids.includes(n.id)).map(n => [n.id, n])).values()];
        let choices = state.round.choices[row.id] || [];
        choices = choices.filter(n => !row.ids.includes(n.id) && pool.some(p => p.id === n.id));
        while (choices.length + row.ids.length < row.limit && pool.length) {
          const index = choose(pool.length), [item] = pool.splice(index, 1);
          if (!choices.some(n => n.id === item.id)) choices.push({ id: item.id,
            name: String((row.type === 1 ? item.creatorInfo?.nickName || item.nickName : item.modelName) || item.id).slice(0, 160) });
        }
        requireData(choices.length + row.ids.length >= row.limit, `No hay suficientes candidatos verificables en ${row.name}.`);
        state.round.choices[row.id] = choices;
        await save();
        for (const nominee of choices) {
          if (row.ids.includes(nominee.id)) continue;
          checkTime();
          state.round.sent[nominee.id] = row.id;
          await save();
          checkTime();
          mutated = true;
          // Even a transport error can follow an accepted vote. Always reconcile the read side.
          await post(gala + 'vote/submit', { year: SHINE_YEAR, awardId: row.id, nominationIds: [nominee.id] }, { signal }).catch(() => null);
          rows = await readVotes(); row = rows.find(r => r.id === original.id);
          if (!row?.ids.includes(nominee.id)) { notices.push(`${original.name}: voto pendiente de confirmar; no se repetirá.`); break; }
          confirmed = true;
          await save();
        }
      }
      tickets = await readTickets();
      while (tickets > 0 && !state.round.pendingDraw && state.round.draws.length < 2) {
        checkTime();
        await request('GET', lottery + 'checkLottery', { id: activity.id });
        checkTime();
        state.round.pendingDraw = { before: tickets, at: new Date(now()).toISOString() };
        await save(); checkTime(); mutated = true;
        const response = await get(lottery + 'lottery', { id: activity.id }, { signal }).catch(() => null);
        const prize = response?.ok ? parseApiLotteryPrize(response.result, activity.lotteryAwards || []) : null;
        state.round.pendingDraw.prize = prize;
        await save();
        const after = await readTickets();
        if (after !== tickets - 1) {
          notices.push('No se confirmó el consumo del boleto; no se repetirá el sorteo.'); break;
        }
        const draw = { at: state.round.pendingDraw.at, prize: prize || 'Boleto consumido; premio no identificado', unknown: !prize };
        state.round.draws.push(draw); newDraws.push(draw);
        confirmed = true;
        state.history = [...(state.history || []), { ...draw, date }].slice(-100);
        state.round.pendingDraw = null; tickets = after; await save();
      }
    }
    state.last = snapshot(); state.error = ''; await save();
    return result(notices.length === 0, `Made to Shine: ${state.last.groups.map(g => `${g.type === 1 ? 'creadores' : 'modelos'} ${g.used}/${g.total}`).join(' · ')}. Boletos: ${tickets}.${notices.length ? ' ' + notices.join(' ') : ''}`);
  } catch (error) {
    state.error = error.message; state.last = snapshot(); await save();
    const output = result(false, error.message);
    output.details.incident = { code: error.code || 'MADE_TO_SHINE_UNCONFIRMED', category: error.code === 'LOGIN_REQUIRED' ? 'session' : 'action',
      systemic: error.code === 'LOGIN_REQUIRED', message: error.message, technical: error.technical };
    return output;
  }
  function result(success, message, skipped = false) {
    return { success, skipped, message, screenshots: [], details: { execution, actionAttempted: mutated,
      actionExecuted: confirmed ? true : mutated ? undefined : false,
      rewardVerification: { status: 'unverified' }, shine: state.last, prizes: newDraws,
      eventEnd: state.eventEnd, eventEnded: Boolean(state.ended), round: date, accountId: userId,
      complete: success && !inspect && !skipped, inspect, blocked: Boolean(state.round?.pendingDraw) || notices.some(n => n.includes('pendiente de confirmar')) } };
  }
}
