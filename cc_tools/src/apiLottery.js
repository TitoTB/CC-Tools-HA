import { apiPost, apiGet } from './apiSession.js';

export function parseApiLotteryPrize(result, awards = []) {
  if (Number(result?.lotteryStatus) === 2) return 'Sin premio';
  if (Number(result?.lotteryStatus) !== 1) return null;
  const win = result.winLottery || {};
  const award = awards.find((item) => String(item.id) === String(win.awardId));
  return String(win.awardName || award?.awardName || '').trim() || 'Premio no identificado';
}

export async function runApiLottery(activeChannel = 5, get = apiGet, post = apiPost, trace = {}) {
  const region = await post('/api/rest/lottery/eshop/dtc/getIntegratedUserSite', {});
  const site = region.result?.otherSite?.site || region.result?.dtcSite?.site;
  if (!region.ok || !site) { trace.fallbackReason = `LOTTERY_REGION_${region.reason || 'NOT_CONFIGURED'}`; return null; }
  const activity = await get('/api/rest/lottery/tLottery/getBoostLottery', { lotteryType: activeChannel, site });
  const id = activity.result?.id;
  if (!activity.ok || !id) { trace.fallbackReason = `LOTTERY_ACTIVITY_${activity.reason || 'INVALID_RESPONSE'}`; return null; }
  const count = await get('/api/rest/lottery/tLottery/getMyLotteryTimes', { lotteryId: id });
  const tickets = Number(count.result?.myLotteryTimes);
  if (!count.ok || !Number.isInteger(tickets) || tickets < 0) { trace.fallbackReason = `LOTTERY_TICKETS_${count.reason || 'INVALID_RESPONSE'}`; return null; }
  const prizes = [];
  const prizeResults = [];
  if (!tickets) return { success: true, status: 'no_tickets', tickets: 0, prizes, channel: 'api' };
  for (let attempt = 0; attempt < Math.min(tickets, 10); attempt++) {
    const response = await get('/api/rest/lottery/tLottery/lottery', { id });
    const prize = response.ok ? parseApiLotteryPrize(response.result, activity.result.lotteryAwards || []) : null;
    if (!prize) return { success: false, status: 'draw_failed', tickets, remainingTickets: null, prizes, channel: 'api', reason: 'Resultado API del sorteo no confirmado. No se repetirá mediante el navegador.' };
    prizes.push(prize);
    prizeResults.push({ status: response.result.lotteryStatus, awardId: response.result.winLottery?.awardId, prizeType: response.result.winLottery?.prizeType, awardName: response.result.winLottery?.awardName });
    if (prize === 'Premio no identificado') return { success: false, status: 'partial', tickets, prizes, prizeResults, channel: 'api', reason: 'Premio ganado sin nombre reconocible.' };
  }
  return { success: true, status: tickets > 10 ? 'partial' : 'completed', tickets, remainingTickets: Math.max(0, tickets - 10), prizes, prizeResults, channel: 'api' };
}
