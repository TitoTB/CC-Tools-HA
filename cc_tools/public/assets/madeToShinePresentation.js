import { t, html, getLocale } from './i18n.js';
const roundDay = time => new Date(Number(time) + 8 * 3600000).toISOString().slice(0, 10);
export function shineDailyDrawCount(state = {}, now = Date.now()) {
  const today = roundDay(now);
  const saved = state.round?.date === today && Array.isArray(state.round.draws) ? state.round.draws.length : 0;
  const last = state.last?.date === today ? state.last : null;
  const earned = (last?.groups || []).filter(group => group.total > 0 && group.used >= group.total).length;
  const observed = Number.isInteger(last?.tickets) && last.tickets >= 0 ? Math.max(0, earned - last.tickets) : 0;
  return Math.min(2, Math.max(saved, observed));
}
export function shineCardHidden(now = Date.now(), timezone = 'Europe/Madrid') {
  const parts = new Intl.DateTimeFormat('en', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(now));
  const value = type => parts.find(part => part.type === type).value;
  return value('year') + '-' + value('month') + '-' + value('day') >= '2027-01-08';
}
