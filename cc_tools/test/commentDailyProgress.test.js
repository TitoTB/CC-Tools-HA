import test from 'node:test';
import assert from 'node:assert/strict';
import { createCommentDailyProgressSync, mergeDailyCommentCounts, commentBadgeCount, commentProgressDay } from '../src/commentDailyProgress.js';
import { effectiveCommentCounts, buildCommentKindPlan, selectCommentKind } from '../src/modelCommentTask.js';
import { ensureCommentPlan } from '../src/scheduler.js';

const now = new Date('2027-01-03T11:00:00Z');
const snapshot = (extra = {}) => ({ userId:'42', timezone:'Europe/Madrid', date:'2027-01-03', checkedAt:now.toISOString(),
  text:{done:1,valid:1}, image:{done:0,valid:5}, ...extra });
const task = () => ({ timezone:'Europe/Madrid', textDailyLimit:1, imageDailyLimit:0, dailyLimit:1, dailyProgress:snapshot() });
const record = (kind, done, valid) => ({taskId:kind, taskName:kind === 'text' ? 'Comment on models' : 'Image comments', doneTimes:done, validTimes:valid});

test('#50: API-completed comments display 1/1 without local publications or new points', () => {
  const config = task();
  const counts = effectiveCommentCounts([], config, '42', now);
  assert.equal(commentBadgeCount(counts, config), 1);
  assert.deepEqual(buildCommentKindPlan(config, counts), []);
  assert.equal(selectCommentKind(config, [{text:'Example'}], counts), '');
  assert.equal(config.dailyProgress.text.done, 1);
  assert.equal(Object.hasOwn(config, 'points'), false);
});

test('local credit and repeated remote observations are absolute totals, not additional credits', () => {
  const runs = [{taskId:'comments',finishedAt:now.toISOString(),details:{accountId:'42',commentKind:'text',publicationId:'c-1',rewardVerification:{status:'credited'}}}];
  for (let i=0;i<5;i++) {
    const counts = effectiveCommentCounts([...runs,...runs], task(), '42', now);
    assert.equal(commentBadgeCount(counts, task()), 1);
  }
  const already = {taskId:'comments',finishedAt:now.toISOString(),details:{accountId:'42',commentKind:'text',
    rewardVerification:{status:'already_completed',after:{done:1,valid:1}}}};
  assert.equal(effectiveCommentCounts([already,already], {...task(),dailyProgress:null}, '42', now).text, 1);
  assert.equal(already.details.rewardVerification.status, 'already_completed');
});

test('progress expires on a different account, day or timezone and malformed values cannot complete a task', () => {
  assert.equal(effectiveCommentCounts([], task(), '99', now).text, 0);
  assert.equal(effectiveCommentCounts([], task(), '42', new Date('2027-01-04T11:00:00Z')).text, 0);
  assert.equal(effectiveCommentCounts([], {...task(),timezone:'UTC'}, '42', now).text, 0);
  for (const text of [{done:NaN,valid:1},{done:-1,valid:1},{done:1,valid:0},{done:'1',valid:1}])
    assert.equal(mergeDailyCommentCounts({}, {...task(),dailyProgress:snapshot({text})}, '42', now).text, 0);
  assert.equal(commentProgressDay('Europe/Madrid',new Date('2027-01-03T23:01:00Z')), '2027-01-04');
  const legacy = {taskId:'comments',finishedAt:now.toISOString(),details:{commentKind:'text',rewardVerification:{status:'credited'}}};
  const replacement = {...task(),dailyProgress:snapshot({userId:'99',text:{done:0,valid:1}})};
  assert.equal(effectiveCommentCounts([legacy],replacement,'99',now).text,0);
});

test('a same-day plan stops completed kinds, preserves pending image slots and is stable on later ticks', () => {
  const config = {...task(),commentPlanDate:'2027-01-03',commentPlan:['2027-01-03T12:00:00Z'],commentKindPlan:['text'],commentPlanCursor:0,nextRunAt:'2027-01-03T12:00:00Z'};
  assert.equal(ensureCommentPlan(config, [], now, '42'), true);
  assert.equal(config.nextRunAt, '');
  assert.equal(ensureCommentPlan(config, [], now, '42'), false);
  const mixed = {...task(),imageDailyLimit:2,dailyLimit:3,commentPlanDate:'2027-01-03',
    commentPlan:['2027-01-03T12:00:00Z','2027-01-03T13:00:00Z','2027-01-03T14:00:00Z'],commentKindPlan:['image','text','image'],commentPlanCursor:0};
  ensureCommentPlan(mixed, [], now, '42');
  assert.deepEqual(mixed.commentKindPlan.slice(mixed.commentPlanCursor), ['image','image']);
  assert.equal(mixed.nextRunAt, '2027-01-03T13:00:00Z');
});

test('a newly generated plan does not consume already-subtracted remote progress again', () => {
  const config = {...task(),imageDailyLimit:2,dailyLimit:3,windowStart:'08:00',windowEnd:'20:00',minIntervalMinutes:10};
  ensureCommentPlan(config, [], now, '42');
  assert.equal(config.commentPlan.length,2);
  const next = config.nextRunAt;
  assert.equal(config.commentPlanBaselineCount,1);
  assert.equal(ensureCommentPlan(config, [], now, '42'),false);
  assert.equal(config.commentPlanCursor,0);
  assert.equal(config.nextRunAt,next);
  assert.deepEqual(config.commentKindPlan,['image','image']);
});

function harness({response, initial, clock=now, switchAccount=false} = {}) {
  let config = structuredClone(initial || {crealityProfile:{userId:'42'},tasks:{comments:{...task(),dailyProgress:null}}});
  let userId='42', calls=0, writes=0, time=clock;
  const service = createCommentDailyProgressSync({ now:()=>time, session:()=>({available:true,userId}),
    read:async()=>structuredClone(config), write:async value=>{ writes++;config=value; },
    post:async(path,body)=>{ calls++;assert.match(path,/taskResponse$/);assert.equal(body.rewardType,1);
      if(switchAccount) {userId='99';config.crealityProfile.userId='99';}
      return response || {ok:true,result:{list:[record('text',1,1)]}}; } });
  return {service,get config(){return config;},get calls(){return calls;},get writes(){return writes;},set time(value){time=value;}};
}
test('synchronization only queries task progress, persists scoped totals, shares concurrent calls and caches five minutes', async () => {
  const h=harness();
  await Promise.all([h.service.refresh(),h.service.refresh()]);
  assert.equal(h.calls,1);assert.equal(h.writes,1);
  assert.equal(h.config.tasks.comments.dailyProgress.userId,'42');
  assert.equal(h.config.tasks.comments.dailyProgress.text.done,1);
  assert.equal(h.config.tasks.comments.dailyProgress.image,null);
  await h.service.refresh();assert.equal(h.calls,1);
  h.time=new Date(now.getTime()+300000);await h.service.refresh();assert.equal(h.calls,2);
  await h.service.refresh({force:true});assert.equal(h.calls,3);
});
test('query errors and missing task records preserve previous valid progress without claiming completion', async () => {
  for(const response of [{ok:false},{ok:true,result:{list:[]}}, {ok:true,result:{list:[record('text',-1,1)]}}]) {
    const h=harness({response});assert.equal(await h.service.refresh(),null);assert.equal(h.writes,0);
    assert.equal(effectiveCommentCounts([],h.config.tasks.comments,'42',now).text,0);
  }
  const initial={crealityProfile:{userId:'42'},tasks:{comments:task()}};
  const h=harness({initial,response:{ok:false}});await h.service.refresh({force:true});
  assert.equal(h.writes,0);assert.equal(h.config.tasks.comments.dailyProgress.text.done,1);
});
test('switching account mid-query cannot store the previous account progress', async () => {
  const h=harness({switchAccount:true});assert.equal(await h.service.refresh(),null);assert.equal(h.writes,0);
});
