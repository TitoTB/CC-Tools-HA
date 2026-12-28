import test from 'node:test';
import assert from 'node:assert/strict';
import { shineDailyDrawCount, shineCardHidden } from '../public/assets/madeToShinePresentation.js';

const now = Date.parse('2026-12-28T09:00:00Z');
const groups = [{ type: 1, used: 8, total: 8 }, { type: 2, used: 15, total: 15 }];

test('daily counter counts draws, not votes or available tickets, and never exceeds two', () => {
  assert.equal(shineDailyDrawCount({}, now), 0);
  assert.equal(shineDailyDrawCount({ last: { date: '2026-12-28', groups, tickets: 2 } }, now), 0);
  assert.equal(shineDailyDrawCount({ last: { date: '2026-12-28', groups, tickets: 1 } }, now), 1);
  assert.equal(shineDailyDrawCount({ last: { date: '2026-12-28', groups, tickets: 0 } }, now), 2);
  assert.equal(shineDailyDrawCount({ round: { date: '2026-12-28', draws: [{}, {}] } }, now), 2);
  assert.equal(shineDailyDrawCount({ round: { date: '2026-12-28', draws: [{}, {}, {}] } }, now), 2);
});

test('one completed group grants at most one observed draw; unknown balance grants none', () => {
  const one = [groups[0], { type: 2, used: 3, total: 15 }];
  assert.equal(shineDailyDrawCount({ last: { date: '2026-12-28', groups: one, tickets: 0 } }, now), 1);
  assert.equal(shineDailyDrawCount({ last: { date: '2026-12-28', groups, tickets: null } }, now), 0);
});

test('daily counter resets at UTC+8 midnight instead of showing the previous round', () => {
  const state = { round: { date: '2026-12-28', draws: [{}, {}] }, last: { date: '2026-12-28', groups, tickets: 0 } };
  assert.equal(shineDailyDrawCount(state, Date.parse('2026-12-28T15:59:59Z')), 2);
  assert.equal(shineDailyDrawCount(state, Date.parse('2026-12-28T16:00:00Z')), 0);
});

test('card stays visible on January 7 and hides at local midnight on January 8', () => {
  assert.equal(shineCardHidden(Date.parse('2027-01-07T22:59:59Z'), 'Europe/Madrid'), false);
  assert.equal(shineCardHidden(Date.parse('2027-01-07T23:00:00Z'), 'Europe/Madrid'), true);
  assert.equal(shineCardHidden(Date.parse('2027-01-07T23:00:00Z'), 'America/New_York'), false);
  assert.equal(shineCardHidden(Date.parse('2027-01-08T05:00:00Z'), 'America/New_York'), true);
});
