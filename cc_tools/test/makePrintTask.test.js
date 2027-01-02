import test from 'node:test';
import assert from 'node:assert/strict';
import { makePrintCandidates, hasOwnMakeRating, startMakePrint } from '../src/makePrintTask.js';
import { defaultFavoriteSelection } from '../src/favoritePrintCatalog.js';
import { activateFinishPrintProfile, normalizeFinishPrintProfiles, syncActiveFinishPrintProfile } from '../src/finishPrintProfiles.js';
import { applyStartedVirtualPrint, manualVirtualPrintConfig } from '../src/finishPrintTask.js';
import { estimatedFinishPrintDurationMinutes } from '../src/finishPrintSchedule.js';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createMakeHistory } from '../src/makeHistory.js';

const authors = [{ userId: '10', name: 'Author A' }, { userId: '20', name: 'Author B' }];
const rows = [['10', 1000], ['10', 3000], ['20', 1100], ['20', 3300]].map(([authorUserId, printTime], i) => ({
  authorUserId, author: authorUserId, printTime, profileId: String(i + 1).padStart(24, 'a'), modelGroupId: String(i + 1).padStart(24, 'b'), plateIndex: 1, title: `Design ${i}`
}));
const task = () => ({ scheduleType: 'make', printerName: 'Virtual V3', printerDeviceName: 'virtual', activePrinterProfileId: 'make-1',
  makeAuthorQueue: ['10', '20'], makeNextDuration: 'short' });
function fixture() {
  const starts = [], attempts = [], rated = new Set(), calls = [];
  const accounts = new Map(), generalCalls = [];
  const saved = user => { if (!accounts.has(user)) accounts.set(user, { designs: {}, catalogPage: 1 }); return accounts.get(user); };
  const history = {
    read: async user => structuredClone(saved(user)),
    reserve: async (user, row) => { if (saved(user).designs[row.modelGroupId]) return null; saved(user).designs[row.modelGroupId] = { token: row.modelGroupId }; return row.modelGroupId; },
    releaseRejected: async (user, id) => { delete saved(user).designs[id]; },
    setCatalogPage: async (user, page) => { saved(user).catalogPage = page; }
  };
  const config = { crealityProfile: { userId: '42' }, crealityFavorites: authors };
  const options = { config, ownUserId: '42', random: () => 0, history,
    generalCatalog: async (_, options) => { generalCalls.push(options.page); return { rows: [], authors: [], end: true, nextPage: 1 }; },
    catalog: async (device, options) => { assert.equal(device, 'virtual'); assert.equal(options.make, true); return { rows, authors }; },
    validate: async row => ({ ...row }),
    post: async (endpoint, body) => {
      assert.equal(endpoint, '/api/cxy/comment/modelFeedList'); calls.push(body);
      return { ok: true, result: { list: body.page === 1 && rated.has(body.modelGroupId)
        ? [{ id: 'existing', userId: '42', avgScore: 5 }] : [] } };
    },
    execute: async (selection, device, options) => {
      attempts.push(selection); await options.beforeSubmit(); starts.push(selection);
      return { printId: 'confirmed', taskId: 'accepted', file: { id: 'gcode', name: selection.title, printTime: selection.printTime }, flowSlicer: selection,
        execution: { channel: 'api', label: 'API · FlowSlicer', fallbackUsed: false } };
    }
  };
  return { options, starts, attempts, rated, calls, history, generalCalls };
}

test('Make resumes after four ruled-out slices without reslicing them or reserving them as printed',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'cc-make-resume-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const f=fixture(),execute=f.options.execute;
  const candidates=Array.from({length:6},(_,i)=>({...rows[0],modelGroupId:(i+10).toString(16).padStart(24,'b'),profileId:(i+10).toString(16).padStart(24,'a'),printTime:1000+i*100}));
  f.options.catalog=async()=>({rows:candidates,authors:[authors[0]]});f.options.history=createMakeHistory(directory);
  const ruledOut=[];
  f.options.execute=async selection=>{ruledOut.push(selection.modelGroupId);throw Object.assign(Error('Duration'),{code:'MAKE_DURATION_OUT_OF_RANGE'});};
  await assert.rejects(startMakePrint(task(),f.options),error=>error.code==='MAKE_PREPARATION_LIMIT'&&error.actionExecuted===false&&error.technical.limit===4);
  assert.equal(ruledOut.length,4);
  const saved=await f.options.history.read('42');assert.equal(Object.keys(saved.preparations).length,4);assert.deepEqual(saved.designs,{});
  f.options.history=createMakeHistory(directory);
  f.options.execute=async(selection,device,options)=>{assert.ok(!ruledOut.includes(selection.modelGroupId));return execute(selection,device,options);};
  assert.equal((await startMakePrint(task(),f.options)).success,true);assert.equal(f.starts.length,1);
});

test('partial public catalogs are retained on their current page rather than treated as exhausted',async()=>{
  const f=fixture();f.options.catalog=async()=>({rows:[],authors:[]});
  f.options.generalCatalog=async()=>({rows:[],authors:[],nextPage:2,deferredDesigns:[{modelGroupId:'a'.repeat(24),api:{reason:'NETWORK_ERROR'}}]});
  await assert.rejects(startMakePrint(task(),f.options),error=>error.code==='MAKE_CATALOG_UNAVAILABLE'&&error.technical.page===1);
  assert.equal((await f.history.read('42')).catalogPage,1);assert.equal(f.starts.length,0);
});

test('Make exhausts priority authors before other favorites even when the persisted queue starts with an ordinary author',async()=>{
  const f=fixture();
  f.options.config.community={enabled:true,profiles:[{userId:'20',priority:true}]};
  const result=await startMakePrint(task(),f.options);
  assert.equal(f.starts[0].authorUserId,'20');
  assert.equal(result.details.makeSelection.authorUserId,'20');
  const second=await startMakePrint({...task(),makeAuthorQueue:result.details.makeAuthorQueue,lastFavoriteAuthorId:'20'},f.options);
  assert.equal(f.starts[1].authorUserId,'20');
  const third=await startMakePrint({...task(),makeAuthorQueue:second.details.makeAuthorQueue,lastFavoriteAuthorId:'20'},f.options);
  assert.equal(f.starts[2].authorUserId,'10');
  assert.equal(third.success,true);
});

test('Make records an invalid model archive and moves on without marking it as printed', async () => {
  const f=fixture(),execute=f.options.execute;
  f.options.execute=async(selection,device,options)=>{
    if(selection.modelGroupId===rows[0].modelGroupId)throw Object.assign(new Error('Unsupported model archive'),{code:'FLOWSLICER_ARCHIVE_INVALID',technical:{archiveRole:'model-3mf',preparationStage:'prepare-3mf',noPrintSubmitted:true,reason:'entry-too-large'}});
    return execute(selection,device,options);
  };
  const result=await startMakePrint(task(),f.options);
  assert.equal(result.success,true);assert.equal(f.starts.length,1);
  assert.notEqual(f.starts[0].modelGroupId,rows[0].modelGroupId);
  assert.equal((await f.history.read('42')).designs[rows[0].modelGroupId],undefined);
  assert.equal(result.details.skippedCandidates[0].profileId,rows[0].profileId);
  assert.equal(result.details.diagnostics[0].technical.reason,'entry-too-large');
});

test('shared parameter-package failures and unclassified archive failures never skip to another design', async () => {
  for(const technical of [{archiveRole:'parameter-package',preparationStage:'prepare-3mf',noPrintSubmitted:true},{}]){
    const f=fixture();let calls=0;
    f.options.execute=async()=>{calls++;throw Object.assign(new Error('Shared or unknown archive failure'),{code:'FLOWSLICER_ARCHIVE_INVALID',technical})};
    await assert.rejects(startMakePrint(task(),f.options),{code:'FLOWSLICER_ARCHIVE_INVALID'});
    assert.equal(calls,1);assert.equal(f.starts.length,0);
  }
});

test('a reserved submission is not silently discarded even if an archive-shaped error follows', async () => {
  const f=fixture();let calls=0;
  f.options.execute=async(selection,device,options)=>{calls++;await options.beforeSubmit();throw Object.assign(new Error('Submission may exist'),{code:'FLOWSLICER_ARCHIVE_INVALID',technical:{archiveRole:'model-3mf',preparationStage:'prepare-3mf',noPrintSubmitted:true}})};
  await assert.rejects(startMakePrint(task(),f.options),{code:'FLOWSLICER_ARCHIVE_INVALID'});
  assert.equal(calls,1);assert.equal(Object.keys((await f.history.read('42')).designs).length,1);
});

test('Make retains all archive diagnostics when every candidate is rejected', async () => {
  const f=fixture();
  f.options.execute=async()=>{throw Object.assign(new Error('Bad model'),{code:'FLOWSLICER_ARCHIVE_INVALID',technical:{archiveRole:'model-3mf',preparationStage:'prepare-3mf',noPrintSubmitted:true}})};
  await assert.rejects(startMakePrint(task(),f.options),error=>error.code==='MAKE_NO_DESIGNS'&&error.technical.skippedCandidates.length===4);
  assert.equal(f.starts.length,0);assert.equal(Object.keys((await f.history.read('42')).designs).length,0);
});

test('Make rotates authors, alternates short and long bands, and commits state only after acceptance', async () => {
  const f = fixture(), current = task();
  const first = await startMakePrint(current, f.options);
  assert.equal(first.details.makeSelection.author, '10'); assert.equal(first.details.makeSelection.durationBand, 'short');
  assert.equal(first.details.flowSlicer.make, true); assert.equal(first.details.flowSlicer.rating, 5);
  assert.equal(current.makeNextDuration, 'short'); // Running does not mutate persisted scheduling state.
  applyStartedVirtualPrint(current, first);
  assert.deepEqual(current.makeAuthorQueue, ['20']); assert.equal(current.makeNextDuration, 'long');
  current.pendingVerification = null;
  const second = await startMakePrint(current, f.options);
  assert.equal(second.details.makeSelection.author, '20'); assert.equal(second.details.makeSelection.durationBand, 'long');
  assert.ok(second.details.file.printTime > first.details.file.printTime);
  applyStartedVirtualPrint(current, second); current.pendingVerification = null;
  const third = await startMakePrint(current, f.options);
  assert.equal(third.details.makeSelection.author, '10');
  assert.notEqual(third.details.makeSelection.modelGroupId, first.details.makeSelection.modelGroupId);
  assert.ok(third.details.file.printTime < second.details.file.printTime);
});

test('strict bounds exclude exactly 15 and 90 minutes while accepting durations above 60 minutes', () => {
  const filtered = makePrintCandidates([900, 901, 5399, 5400].map((printTime, i) => ({ ...rows[i], printTime })), authors, task(), () => 0);
  assert.deepEqual(filtered.map(c => c.row.printTime).sort((a, b) => a - b), [901, 5399]);
  const group = { id: 'b'.repeat(24), groupName: 'Model' };
  const detail = { id: 'a'.repeat(24), modelGroupId: group.id, supportMachineInternalNames: ['F001'],
    plateList: [900, 3601, 5400].map((printTime, i) => ({ index: i + 1, printTime, x: 10, y: 10, z: 10 })) };
  assert.equal(defaultFavoriteSelection(detail, authors[0], group, 900, 5400, true).printTime, 3601);
});

test('randomizes designs within a duration band', () => {
  const sample = [rows[0], { ...rows[0], profileId: 'other', printTime: 1050 }, rows[1], rows[3]];
  assert.notEqual(makePrintCandidates(sample, authors, task(), () => 0)[0].row.profileId,
    makePrintCandidates(sample, authors, task(), () => .99)[0].row.profileId);
});

test('Make excludes the model owner even when a different user prepared its profile', async () => {
  const f = fixture();
  const own = { ...rows[0], modelGroupId: '9'.repeat(24), authorUserId: '42', profileAuthorUserId: '99', isAuth: false };
  f.options.catalog = async () => ({ rows: [own, rows[1]], authors: [{ userId: '42' }, authors[0]] });
  const result = await startMakePrint(task(), f.options);
  assert.equal(result.details.makeSelection.modelGroupId, rows[1].modelGroupId);
  assert.equal(f.calls.some(c => c.modelGroupId === own.modelGroupId), false);
  assert.ok(f.starts.every(r => r.authorUserId !== '42'));
});

test('Make checks model ownership again after resolving the canonical candidate', async () => {
  const f = fixture();
  f.options.validate = async row => ({ ...row, authorUserId: row.modelGroupId === rows[0].modelGroupId ? '42' : row.authorUserId });
  await startMakePrint(task(), f.options);
  assert.equal(f.starts.some(r => r.modelGroupId === rows[0].modelGroupId), false);
  assert.ok(f.starts.every(r => r.authorUserId !== '42'));
});

test('ratings made outside CC Tools are excluded by API, including any profile of that design', async () => {
  const f = fixture(); f.rated.add(rows[0].modelGroupId);
  const result = await startMakePrint(task(), f.options);
  assert.notEqual(result.details.makeSelection.modelGroupId, rows[0].modelGroupId);
  assert.equal(f.attempts.some(r => r.modelGroupId === rows[0].modelGroupId), false);
});

test('a rating added during slicing prevents submission and moves on to another design', async () => {
  const f = fixture(), original = f.options.post;
  let firstReads = 0;
  f.options.post = (endpoint, body) => {
    if (body.modelGroupId === rows[0].modelGroupId && ++firstReads > 1) f.rated.add(body.modelGroupId);
    return original(endpoint, body);
  };
  await startMakePrint(task(), f.options);
  assert.equal(f.starts.length, 1);
  assert.notEqual(f.starts[0].modelGroupId, rows[0].modelGroupId);
});

test('all rated designs, unavailable history, and expired sessions cannot start a print', async () => {
  const f = fixture(); rows.forEach(r => f.rated.add(r.modelGroupId));
  await assert.rejects(startMakePrint(task(), f.options), { code: 'MAKE_NO_DESIGNS' }); assert.equal(f.starts.length, 0);
  for (const reason of ['NETWORK_ERROR', 'LOGIN_REQUIRED']) {
    await assert.rejects(startMakePrint(task(), { ...f.options, post: async () => ({ ok: false, reason }) }),
      { code: reason === 'LOGIN_REQUIRED' ? 'LOGIN_REQUIRED' : 'MAKE_RATING_HISTORY_UNAVAILABLE' });
  }
  assert.equal(f.starts.length, 0);
});

test('ratings by other users do not exclude a design; pagination finds a prior own rating', async () => {
  const post = async (_, { page }) => ({ ok: true, result: { list: page === 1 ? [{ comment: { id: 'other', userId: '99', avgScore: 5 } }]
    : page === 2 ? [{ comment: { id: 'own', userInfo: { userId: '42' }, avgScore: 3 } }] : [] } });
  assert.equal(await hasOwnMakeRating('model', '42', { post }), true);
  assert.equal(await hasOwnMakeRating('model', '100', { post }), false);
  await assert.rejects(hasOwnMakeRating('model', '42', { post: async () => ({ ok: true, result: { list: [{ id: 'repeated', userId: '99', avgScore: 5 }] } }) }), { code: 'MAKE_RATING_HISTORY_UNAVAILABLE' });
});

test('pending prints and preparation errors preserve rotation and cannot submit duplicates', async () => {
  const f = fixture(), current = task(), before = structuredClone(current);
  await assert.rejects(startMakePrint({ ...current, pendingVerification: { printId: 'active' } }, f.options), { code: 'FINISH_PRINT_VERIFICATION_PENDING' });
  await assert.rejects(startMakePrint(current, { ...f.options, execute: async () => { throw Object.assign(Error('unknown submission'), { code: 'FINISH_PRINT_SUBMISSION_UNCERTAIN' }); } }), { code: 'FINISH_PRINT_SUBMISSION_UNCERTAIN' });
  assert.deepEqual(current, before);
  assert.equal(f.starts.length, 0);
});

test('Make scheduling and rotation persist independently from the normal schedule for the same printer', () => {
  const config = { printerProfiles: [{ id: 'normal', printerName: 'V3', printMode: 'ordered' }, { id: 'make', printerName: 'V3', scheduleType: 'make', dailyLimit: 3, windowStart: '09:00', windowEnd: '19:00', minIntervalMinutes: 20 }] };
  assert.equal(normalizeFinishPrintProfiles(config).length, 2);
  activateFinishPrintProfile(config, 'make');
  config.makeAuthorQueue = ['20']; config.makeNextDuration = 'long'; config.lastFavoriteAuthorId = '10';
  syncActiveFinishPrintProfile(config);
  const stored = JSON.parse(JSON.stringify(config));
  activateFinishPrintProfile(stored, 'normal');
  assert.equal(stored.scheduleType, 'print'); assert.deepEqual(stored.makeAuthorQueue, []);
  activateFinishPrintProfile(stored, 'make');
  assert.deepEqual(stored.makeAuthorQueue, ['20']); assert.equal(stored.makeNextDuration, 'long');
  assert.equal(stored.dailyLimit, 3); assert.equal(stored.minIntervalMinutes, 20); assert.equal(stored.windowStart, '09:00');
  assert.equal(estimatedFinishPrintDurationMinutes(stored), 60);
});

test('a manual library print does not inherit the active Make schedule', () => {
  const manual = manualVirtualPrintConfig(task(), { printer: { name: 'Virtual V3', deviceName: 'virtual' }, file: { id: 'gcode', name: 'manual.gcode' } });
  assert.equal(manual.scheduleType, 'print'); assert.equal(manual.printSource, 'gcode'); assert.equal(manual.printMode, 'ordered');
});

test('exhausts favorites without repeats even without successful ratings, then uses new general designs', async () => {
  const f = fixture(), current = task();
  const general = { ...rows[0], modelGroupId: 'e'.repeat(24), profileId: 'f'.repeat(24), authorUserId: '30', makeSource: 'catalog' };
  f.options.generalCatalog = async (_, options) => { f.generalCalls.push(options.page); return { rows: [general], authors: [{ userId: '30' }], nextPage: options.page + 1, end: false }; };
  for (let i = 0; i < rows.length; i++) {
    current.pendingVerification = null;
    const result = await startMakePrint(current, f.options);
    assert.equal(result.details.makeSelection.source, 'favorites');
    applyStartedVirtualPrint(current, result);
    assert.equal(f.generalCalls.length, 0);
  }
  assert.equal(new Set(f.starts.map(r => r.modelGroupId)).size, rows.length);
  current.pendingVerification = null;
  const result = await startMakePrint(current, f.options);
  assert.equal(result.details.makeSelection.source, 'catalog');
  assert.equal(f.starts.at(-1).modelGroupId, general.modelGroupId);
  assert.deepEqual(f.generalCalls, [1]);
  const added = { ...rows[0], modelGroupId: '1'.repeat(24), profileId: '2'.repeat(24), printTime: 1500 };
  f.options.catalog = async () => ({ rows: [...rows, added], authors });
  current.pendingVerification = null;
  const fresh = await startMakePrint(current, f.options);
  assert.equal(fresh.details.makeSelection.source, 'favorites');
  assert.equal(f.starts.at(-1).modelGroupId, added.modelGroupId);
  assert.deepEqual(f.generalCalls, [1]);
});

test('no alternative profile or plate can repeat a previously attempted design on another schedule', async () => {
  const f = fixture();
  const first = await startMakePrint(task(), f.options);
  const used = first.details.makeSelection.modelGroupId;
  f.options.catalog = async () => ({ rows: [{ ...rows.find(r => r.modelGroupId === used), profileId: 'f'.repeat(24), plateIndex: 2 }], authors });
  await assert.rejects(startMakePrint({ ...task(), activePrinterProfileId: 'another-schedule' }, f.options), { code: 'MAKE_NO_DESIGNS' });
  assert.equal(f.starts.length, 1);
});

test('a favorite catalog error cannot activate random fallback', async () => {
  const f = fixture();
  f.options.catalog = async () => { throw Object.assign(Error('Incomplete favorite catalog'), { code: 'FAVORITE_PRINT_CATALOG_UNAVAILABLE' }); };
  await assert.rejects(startMakePrint(task(), f.options), { code: 'FAVORITE_PRINT_CATALOG_UNAVAILABLE' });
  assert.equal(f.generalCalls.length, 0); assert.equal(f.starts.length, 0);
});

test('general catalog search continues from its persisted page instead of repeatedly scanning the same first page', async () => {
  const f = fixture();
  rows.forEach(r => f.rated.add(r.modelGroupId));
  f.options.generalCatalog = async (_, options) => { f.generalCalls.push(options.page); return { rows: [], authors: [], nextPage: options.page + 1, end: false, modelIds: [String(options.page)] }; };
  await assert.rejects(startMakePrint(task(), f.options), { code: 'MAKE_CATALOG_SEARCH_PENDING' });
  assert.deepEqual(f.generalCalls, [1, 2, 3, 4, 5]);
  assert.equal((await f.history.read('42')).catalogPage, 6);
  const extra = { ...rows[0], modelGroupId: 'e'.repeat(24), profileId: 'f'.repeat(24), authorUserId: '30', makeSource: 'catalog' };
  f.options.generalCatalog = async (_, options) => { f.generalCalls.push(options.page); return { rows: [extra], authors: [{ userId: '30' }], nextPage: 7, end: false }; };
  const result = await startMakePrint(task(), f.options);
  assert.equal(result.details.makeSelection.source, 'catalog');
  assert.equal(f.generalCalls.at(-1), 6);
});
