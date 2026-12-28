import test from 'node:test';
import assert from 'node:assert/strict';
import { runMadeToShine, shineProgress } from '../src/madeToShine.js';
import { nextShineRun, shineDay } from '../src/madeToShinePlan.js';
import { updateNextRunAfterExecution } from '../src/scheduler.js';

const id = n => n.toString(16).padStart(24, '0');
const start = Date.parse('2026-12-23T08:00:00Z');
function fixture() {
  let time = start, saved = {}, tickets = 0;
  const votes = {}, awarded = new Set(), calls = [];
  const awards = Array.from({ length: 9 }, (_, i) => ({ id: id(i + 1), name: `Award ${i}`, openVote: true,
    awardType: i < 4 ? 1 : 2, votesPerSubmit: i < 4 ? 2 : 3 }));
  const f = { awards, votes, calls, rejectVote: false, loseVoteResponse: false, loseDrawResponse: false,
    rejectDraw: false, selected: 0, prize: { lotteryStatus: 2, notWin: { awardId: 1142 }, winLottery: null },
    state: () => saved, setState: value => { saved = structuredClone(value); },
    setTime: value => { time = value; }, setTickets: value => { tickets = value; }, profileId: 'owner' };
  const ok = result => ({ ok: true, result });
  const handle = async (method, path, body) => {
    const route = path.split('/').at(-1);
    calls.push({ method, route, body: structuredClone(body) });
    if (route === 'getInfo') return ok({ profileUserInfo: { base: { userId: f.profileId } } });
    if (route === 'info') return ok({ year: 2026, serverTime: time, stages: [], voteOpen: true, currentStageCode: 3,
      currentStageStartAt: Date.parse('2026-12-20T16:00:00Z'), currentStageEndAt: Date.parse('2027-01-07T15:59:59Z') });
    if (route === 'awards') return ok(awards);
    if (route === 'myTodayVotes') return ok({ list: Object.entries(votes).map(([awardId, nominationIds]) => ({ awardId, nominationIds })) });
    if (route === 'nominees') {
      const award = awards.find(a => a.id === body.awardId);
      const list = Array.from({ length: 6 }, (_, i) => ({ id: id(100 + Number.parseInt(award.id, 16) * 10 + i),
        awardId: award.id, modelName: `Model ${i}`, creatorInfo: { nickName: `Creator ${i}` },
        votedByMe: (votes[award.id] || []).includes(id(100 + Number.parseInt(award.id, 16) * 10 + i)) }));
      return ok({ award, creatorList: award.awardType === 1 ? list : [], modelList: award.awardType === 2 ? list : [] });
    }
    if (route === 'submit') {
      assert.equal(method, 'POST'); assert.equal(body.year, 2026); assert.equal(body.nominationIds.length, 1);
      // The durable checkpoint must precede the action.
      assert.equal(saved.round.sent[body.nominationIds[0]], body.awardId);
      if (f.rejectVote) return { ok: false, reason: 'NETWORK_ERROR' };
      votes[body.awardId] ||= []; assert.ok(!votes[body.awardId].includes(body.nominationIds[0]));
      votes[body.awardId].push(...body.nominationIds);
      for (const type of [1, 2]) if (!awarded.has(type) && awards.filter(a => a.awardType === type)
        .every(a => votes[a.id]?.length === a.votesPerSubmit)) { awarded.add(type); tickets++; }
      if (f.loseVoteResponse) throw new Error('response lost after acceptance');
      return ok(1);
    }
    if (route === 'getBoostLottery') return ok({ id: 178, lotteryType: 7, annualGala: 2026,
      lotteryAwards: [{ id: 8, awardName: '1GB Cloud Storage' }] });
    if (route === 'getMyLotteryTimes') return ok({ myLotteryTimes: tickets });
    if (route === 'myPrize') return ok([{ lotteryId: 178, awardName: 'Cloud Storage' }, { lotteryId: 2, awardName: 'Other event' }]);
    if (route === 'checkLottery') return ok(null);
    if (route === 'lottery') {
      assert.equal(method, 'GET'); assert.equal(body.id, 178); assert.equal(saved.round.pendingDraw.before, tickets);
      assert.ok(tickets > 0);
      if (!f.rejectDraw) tickets--;
      if (f.loseDrawResponse) throw new Error('response lost after consumption');
      return ok(f.prize);
    }
    throw new Error('Unexpected API route: ' + path);
  };
  f.deps = { now: () => time, choose: () => { f.selected++; return 0; },
    session: () => ({ available: true, userId: 'owner' }), load: async () => structuredClone(saved),
    save: async (account, value) => { assert.equal(account, 'owner'); saved = structuredClone(value); },
    get: (path, body) => handle('GET', path, body), post: (path, body) => handle('POST', path, body) };
  f.run = (settings = {}, inspect = false) => runMadeToShine(settings, { ownUserId: 'owner', inspect }, f.deps);
  return f;
}

test('Made to Shine: 8 creator votes + 15 model votes, two draws; repeated run sends no duplicates', async () => {
  const f = fixture();
  const result = await f.run();
  assert.equal(result.success, true);
  assert.equal(result.details.execution.channel, 'api');
  assert.equal(result.details.actionExecuted, true);
  assert.equal(result.details.rewardVerification.status, 'unverified');
  assert.deepEqual(result.details.shine.groups.map(g => [g.used, g.total]), [[8, 8], [15, 15]]);
  assert.equal(f.calls.filter(c => c.route === 'submit').length, 23);
  assert.equal(f.calls.filter(c => c.route === 'lottery').length, 2);
  assert.deepEqual(result.details.prizes.map(p => p.prize), ['Sin premio', 'Sin premio']);
  await f.run();
  assert.equal(f.calls.filter(c => c.route === 'submit').length, 23);
  assert.equal(f.calls.filter(c => c.route === 'lottery').length, 2);
});

test('Keeps external votes and selected groups; draws automatically even with an obsolete disabled toggle', async () => {
  const f = fixture(); f.votes[id(1)] = [id(110)];
  const result = await f.run({ models: false, autoDraw: false });
  assert.equal(result.success, true);
  assert.equal(f.calls.filter(c => c.route === 'submit').length, 7);
  assert.equal(result.details.shine.tickets, 0);
  assert.equal(f.calls.filter(c => c.route === 'lottery').length, 1);
});

test('Inspect reads status and event prizes only, never submits votes or draws', async () => {
  const f = fixture(); const result = await f.run({}, true);
  assert.equal(result.success, true); assert.equal(result.details.inspect, true);
  assert.ok(!f.calls.some(c => ['submit', 'lottery'].includes(c.route)));
  assert.deepEqual(f.state().prizes.map(p => p.name), ['Cloud Storage']);
});

test('Accepted votes with lost responses are reconciled, not replayed', async () => {
  const f = fixture(); f.loseVoteResponse = true;
  assert.equal((await f.run()).success, true);
  await f.run();
  assert.equal(f.calls.filter(c => c.route === 'submit').length, 23);
});

test('Unknown vote is preserved across restart and never automatically repeated', async () => {
  const f = fixture(); f.rejectVote = true;
  const first = await f.run({ models: false, autoDraw: false });
  assert.equal(first.success, false); assert.equal(first.details.blocked, true);
  const count = f.calls.filter(c => c.route === 'submit').length;
  const saved = structuredClone(f.state()); f.setState(saved); f.rejectVote = false;
  const second = await f.run({ models: false, autoDraw: false });
  assert.equal(second.success, false);
  assert.equal(f.calls.filter(c => c.route === 'submit').length, count);
});

test('Consumed draw with lost response is recorded as unknown prize, never credited as points', async () => {
  const f = fixture(); f.loseDrawResponse = true;
  const result = await f.run();
  assert.equal(result.success, true);
  assert.equal(result.details.prizes.length, 2);
  assert.ok(result.details.prizes.every(p => p.unknown));
  assert.equal(result.details.rewardVerification.status, 'unverified');
  await f.run(); assert.equal(f.calls.filter(c => c.route === 'lottery').length, 2);
});

test('Unchanged ticket balance blocks any automatic retry and further votes', async () => {
  const f = fixture(); f.setTickets(1); f.rejectDraw = true;
  const first = await f.run({ creators: false, models: false });
  assert.equal(first.success, false); assert.equal(first.details.blocked, true);
  await f.run();
  assert.equal(f.calls.filter(c => c.route === 'lottery').length, 1);
  assert.equal(f.calls.filter(c => c.route === 'submit').length, 0);
});

test('Prize name is preserved (cloud storage), not converted to points', async () => {
  const f = fixture(); f.setTickets(1); f.prize = { lotteryStatus: 1, winLottery: { awardId: 8 } };
  const result = await f.run({ creators: false, models: false });
  assert.equal(result.details.prizes[0].prize, '1GB Cloud Storage');
});

test('Durable pending draw is reconciled before new votes can add tickets', async () => {
  const f = fixture();
  f.setState({ lotteryId: 178, round: { date: '2026-12-23', choices: {}, sent: {}, draws: [],
    pendingDraw: { before: 1, at: '2026-12-23T07:59:00Z', prize: 'Storage' } } });
  const result = await f.run({ creators: false, models: false });
  assert.equal(result.success, true);
  assert.equal(f.state().round.pendingDraw, null);
  assert.equal(f.state().history[0].prize, 'Storage');
  assert.ok(!f.calls.some(c => c.route === 'lottery'));
});

test('Prize history remains readable after the event ends', async () => {
  const f = fixture(); f.setState({ lotteryId: 178 }); f.setTime(Date.parse('2027-01-08T08:00:00Z'));
  const result = await f.run({}, true);
  assert.equal(result.details.eventEnded, true);
  assert.equal(f.state().prizes[0].name, 'Cloud Storage');
  assert.ok(!f.calls.some(c => ['submit', 'lottery'].includes(c.route)));
});

test('Expired API credentials during a vote are reported as session errors', async () => {
  const f = fixture(); let available = true;
  f.deps.session = () => ({ available, userId: available ? 'owner' : '' });
  const post = f.deps.post;
  f.deps.post = async (path, body) => {
    if (path.endsWith('/submit')) { available = false; return { ok: false, reason: 'LOGIN_REQUIRED' }; }
    return post(path, body);
  };
  const result = await f.run();
  assert.equal(result.success, false);
  assert.equal(result.details.incident.code, 'LOGIN_REQUIRED');
  assert.equal(result.details.incident.systemic, true);
});

test('Wrong authenticated profile prevents all votes and draws', async () => {
  const f = fixture(); f.profileId = 'somebody-else';
  const result = await f.run(); assert.equal(result.success, false);
  assert.ok(!f.calls.some(c => ['submit', 'lottery'].includes(c.route)));
});

test('UTC+8 rollover creates fresh daily selections and ignores expired pending draws', async () => {
  const f = fixture(); await f.run({ creators: false, models: false });
  const saved = f.state(); saved.round.pendingDraw = { before: 1, at: 'old' }; saved.round.choices = { old: [] };
  f.setTime(Date.parse('2026-12-23T16:00:10Z'));
  const result = await f.run({ autoDraw: false }); assert.equal(result.success, true);
  assert.equal(f.state().round.date, '2026-12-24'); assert.ok(!f.state().round.choices.old);
});

test('Guard stops near UTC+8 midnight and after event end', async () => {
  for (const value of ['2026-12-23T15:59:40Z', '2027-01-08T08:00:00Z']) {
    const f = fixture(); f.setTime(Date.parse(value)); const result = await f.run();
    assert.ok(!f.calls.some(c => ['submit', 'lottery'].includes(c.route)));
    if (value.startsWith('2027')) assert.equal(result.details.eventEnded, true);
    else assert.equal(result.success, false);
  }
});

test('Rejects malformed award quotas/votes rather than sending speculative actions', () => {
  assert.throws(() => shineProgress([{ id: id(1), openVote: true, awardType: 1, votesPerSubmit: 4 }], { list: [] }));
  assert.throws(() => shineProgress([{ id: id(1), openVote: true, awardType: 1, votesPerSubmit: 2 }], { list: [{ awardId: id(1), nominationIds: ['slug'] }] }));
});

test('Plans local windows using distinct UTC+8 rounds, respecting attempts and end date', () => {
  const settings = { enabled: true, timezone: 'Europe/Madrid', windowStart: '18:00', windowEnd: '22:00' };
  assert.equal(nextShineRun(settings, start), '2026-12-23T17:00:00.000Z');
  const planned = nextShineRun({ ...settings, doneDay: '2026-12-24' }, start);
  assert.equal(planned, '2026-12-24T17:00:00.000Z');
  assert.equal(nextShineRun({ ...settings, attemptDay: '2026-12-24', attempts: 3 }, start), planned);
  assert.equal(nextShineRun(settings, Date.parse('2027-01-08')), '');
  assert.equal(shineDay(Date.parse('2026-12-23T16:00:00Z')), '2026-12-24');
  const overnight = nextShineRun({ ...settings, windowStart: '23:00', windowEnd: '02:00' }, start);
  assert.equal(overnight, '2026-12-23T22:00:00.000Z');
});

test('Scheduler completes one round, limits retries, and inspect preserves attempt count', () => {
  const task = { enabled: true, timezone: 'UTC', windowStart: '00:00', windowEnd: '00:00' };
  updateNextRunAfterExecution(task, 'madeToShine', 'manual', { details: { round: '2026-12-23', complete: true } }, new Date(start));
  assert.equal(task.doneDay, '2026-12-23'); assert.equal(task.attempts, 1);
  assert.equal(shineDay(Date.parse(task.nextRunAt)), '2026-12-24');
  updateNextRunAfterExecution(task, 'madeToShine', 'manual', { details: { inspect: true } }, new Date(start));
  assert.equal(task.attempts, 1);
});
