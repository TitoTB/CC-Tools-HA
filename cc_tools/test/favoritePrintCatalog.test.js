import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { defaultFavoriteSelection, readFavoritePrintCatalog, validateFavoritePrint, rotateFavoriteCandidates, personalFavoritePrints, favoritePrinterKey, sortFavoritePrints } from '../src/favoritePrintCatalog.js';
import { normalizeFinishPrintProfiles, activateFinishPrintProfile, syncActiveFinishPrintProfile } from '../src/finishPrintProfiles.js';
import { estimatedFinishPrintDurationMinutes } from '../src/finishPrintSchedule.js';
import { resolveFlowPrinter } from '../src/flowSlicerPrinter.js';

const gid = n => n.toString(16).padStart(24, '0');
const author = { userId: '123', name: 'Author A' }, authorB = { userId: '456', name: 'Author B' };
const config = { crealityProfile: { userId: '999' }, crealityFavorites: [author, authorB] };
const group = { id: gid(1), userId: 123, groupName: 'Design', urlAlias: 'design' };
const detail = { id: gid(2), modelGroupId: group.id, isAuth: true, isCanPrint: true, supportMachineInternalNames: ['F001'], plateList: [{ index: 1, printTime: 1080, x: 10, y: 20, z: 30 }, { index: 2, printTime: 1260, x: 10, y: 20, z: 30 }] };

test('default plate is the quickest compatible plate; automatic mode applies the 20-minute floor', () => {
  const manual = defaultFavoriteSelection(detail, author, group);
  assert.equal(manual.plateIndex, 1); assert.equal(manual.rating, 5); assert.equal(manual.layerHeight, 0.16);
  assert.equal(defaultFavoriteSelection(detail, author, group, 1200).plateIndex, 2);
  assert.equal(defaultFavoriteSelection({ ...detail, supportMachineInternalNames: ['OTHER'] }, author, group), null);
  assert.equal(defaultFavoriteSelection({ ...detail, plateList: [{ index: 1, printTime: 1500, x: 230, y: 20, z: 30 }] }, author, group), null);
});

test('community profiles are printable when isAuth is false, but print permission and compatibility are still enforced', () => {
  const community = { ...detail, isAuth: false, userId: 999 };
  assert.equal(defaultFavoriteSelection(community, author, group, 900, 3600, true).authorUserId, '123');
  assert.equal(defaultFavoriteSelection({ ...community, isCanPrint: false }, author, group), null);
  assert.equal(defaultFavoriteSelection({ ...community, supportMachineInternalNames: ['F004'] }, author, group), null);
  assert.equal(defaultFavoriteSelection({ ...community, modelGroupId: gid(99) }, author, group), null);
});

function fixture() {
  const calls = [];
  const post = async (endpoint, body) => {
    calls.push({ endpoint, body });
    if (endpoint.endsWith('getDevices')) return { ok: true, result: { list: [{ deviceName: 'virtual', deviceType: { internalName: 'F001' } }] } };
    if (endpoint.endsWith('listSharePage')) return { ok: true, result: { count: 1, list: body.page === 1 ? [{ id: gid(body.userId === 123 ? 1 : 3), userId: body.userId }] : [] } };
    if (endpoint.endsWith('modelGroupDetail')) return { ok: true, result: { groupItem: { ...group, id: body.id, userId: body.id === gid(1) ? 123 : 456, model3mfList: [{ id: body.id === gid(1) ? gid(2) : gid(4) }] } } };
    if (endpoint.endsWith('3mfDetail')) return { ok: true, result: { ...detail, id: body.id, modelGroupId: body.id === gid(2) ? gid(1) : gid(3) } };
    throw new Error('Forbidden endpoint: ' + endpoint);
  };
  return { calls, post, config, scope: crypto.randomUUID() };
}

test('catalog only queries saved authors, matches ownership and returns one default plate per design', async () => {
  const f = fixture();
  const catalog = await readFavoritePrintCatalog('virtual', f);
  assert.equal(catalog.rows.length, 2);
  assert.deepEqual(catalog.rows.map(r => r.authorUserId), ['123', '456']);
  assert.ok(catalog.rows.every(r => r.plateIndex === 1 && r.rating === 5));
  assert.equal(f.calls.some(c => /generalSlice|createConvenientPrint|postComment/.test(c.endpoint)), false);
  const automatic = await readFavoritePrintCatalog('virtual', { ...f, all: true, automatic: true });
  assert.ok(automatic.rows.every(r => r.plateIndex === 2 && r.printTime >= 1200));
});

test('catalog supports an empty favorite list without querying other models', async () => {
  const f = fixture(); const catalog = await readFavoritePrintCatalog('virtual', { ...f, config: { crealityFavorites: [] } });
  assert.deepEqual(catalog.rows, []); assert.equal(f.calls.length, 0);
});

test('own author is absent from the catalog even if saved as a favorite, including cached catalogs', async () => {
  const f = fixture();
  assert.equal((await readFavoritePrintCatalog('virtual', f)).rows.length, 2);
  const cfg = { ...config, crealityProfile: { userId: '123' } };
  f.calls.length = 0;
  const catalog = await readFavoritePrintCatalog('virtual', { ...f, config: cfg });
  assert.deepEqual(catalog.rows.map(r => r.authorUserId), ['456']);
  assert.equal(f.calls.some(c => c.endpoint.endsWith('listSharePage') && c.body.userId === 123), false);
  assert.equal(f.calls.some(c => c.endpoint.endsWith('modelGroupDetail') && c.body.id === gid(1)), false);
});

test('old saved own selections are hidden and rejected without reaching printing', async () => {
  const own = defaultFavoriteSelection({ ...detail, isAuth: false, userId: 456 }, author, group);
  const cfg = { ...config, crealityProfile: { userId: '123' }, favoritePrintSelections: { [favoritePrinterKey('virtual')]: [own] } };
  assert.deepEqual(personalFavoritePrints(cfg, 'virtual'), []);
  await assert.rejects(validateFavoritePrint(own, 'virtual', { config: cfg, post: async () => assert.fail('Must not query or submit') }), { code: 'FAVORITE_PRINT_OWN_MODEL' });
});

test('real model ownership overrides edited selection metadata, independently of profile authorship', async () => {
  const f = fixture(), transport = f.post;
  f.post = async (endpoint, body) => endpoint.endsWith('modelGroupDetail') ? { ok: true, result: { groupItem: { ...group, userId: 999, model3mfList: [{ id: detail.id }] } } } : transport(endpoint, body);
  const row = defaultFavoriteSelection({ ...detail, isAuth: false }, author, group);
  await assert.rejects(validateFavoritePrint(row, 'virtual', f), { code: 'FAVORITE_PRINT_OWN_MODEL' });
  assert.equal(f.calls.some(c => /3mfDetail|generalSlice|createConvenientPrint/.test(c.endpoint)), false);
});

test('unknown account cannot list or submit favorites without checking own-model exclusion', async () => {
  const cfg = { crealityFavorites: [author] };
  const row = defaultFavoriteSelection(detail, author, group);
  await assert.rejects(readFavoritePrintCatalog('virtual', { config: cfg }), { code: 'FAVORITE_PRINT_ACCOUNT_UNCONFIRMED' });
  await assert.rejects(validateFavoritePrint(row, 'virtual', { config: cfg }), { code: 'FAVORITE_PRINT_ACCOUNT_UNCONFIRMED' });
});

test('a count of 25 with 24 accessible models and an empty final page is a complete catalog', async () => {
  const f = fixture(), transport = f.post;
  f.config = { ...config, crealityFavorites: [author] };
  f.post = async (endpoint, body) => {
    if (endpoint.endsWith('listSharePage')) return { ok: true, result: { count: 25, list: body.page < 3 ? Array.from({ length: 12 }, (_, i) => ({ id: gid(10 + (body.page - 1) * 12 + i), userId: 123 })) : [] } };
    if (endpoint.endsWith('modelGroupDetail')) return { ok: true, result: { groupItem: { id: body.id, userId: 123, model3mfList: [] } } };
    return transport(endpoint, body);
  };
  const result = await readFavoritePrintCatalog('virtual', f);
  assert.equal(result.totalModels, 24); assert.equal(result.totalCompatible, 0); assert.equal(result.totalPages, 1);
});

test('catalog sorts all compatible designs before paginating into groups of ten', async () => {
  const f = fixture(), transport = f.post;
  f.config = { ...config, crealityFavorites: [author] };
  f.post = async (endpoint, body) => {
    if (endpoint.endsWith('listSharePage')) return { ok: true, result: { count: 25, list: body.page === 1 ? Array.from({ length: 25 }, (_, i) => ({ id: gid(10 + i), userId: 123 })) : [] } };
    if (endpoint.endsWith('modelGroupDetail')) return { ok: true, result: { groupItem: { id: body.id, userId: 123, groupName: body.id, model3mfList: [{ id: gid(parseInt(body.id, 16) + 100) }] } } };
    if (endpoint.endsWith('3mfDetail')) { const n = parseInt(body.id, 16) - 100; return { ok: true, result: { ...detail, id: body.id, modelGroupId: gid(n), plateList: [{ index: 1, printTime: (40 - n) * 120, x: 10, y: 10, z: 10 }] } }; }
    return transport(endpoint, body);
  };
  const first = await readFavoritePrintCatalog('virtual', f);
  const second = await readFavoritePrintCatalog('virtual', { ...f, page: 2 });
  const third = await readFavoritePrintCatalog('virtual', { ...f, page: 3 });
  assert.deepEqual([first.rows.length, second.rows.length, third.rows.length], [10, 10, 5]);
  assert.equal(first.totalPages, 3); assert.equal(first.totalCompatible, 25);
  const rows = [...first.rows, ...second.rows, ...third.rows];
  assert.equal(new Set(rows.map(r => r.key)).size, 25);
  assert.deepEqual(rows.map(r => r.printTime), rows.map(r => r.printTime).sort((a, b) => a - b));
  const descending = await readFavoritePrintCatalog('virtual', { ...f, sort: 'time', direction: 'desc' });
  assert.equal(descending.rows[0].printTime, rows.at(-1).printTime);
});

test('author sorting keeps Aguacatec first and orders each author by time; time sorting is global', () => {
  const rows = [ ['Zeta', 300], ['Alba', 400], ['Aguacatec', 900], ['Alba', 200], ['Aguacatec', 500] ].map(([author, printTime], i) => ({ author, printTime, title: String(i), key: String(i) }));
  assert.deepEqual(sortFavoritePrints(rows).map(r => [r.author, r.printTime]), [['Aguacatec', 500], ['Aguacatec', 900], ['Alba', 200], ['Alba', 400], ['Zeta', 300]]);
  assert.deepEqual(sortFavoritePrints(rows, 'author', 'desc').map(r => r.author), ['Aguacatec', 'Aguacatec', 'Zeta', 'Alba', 'Alba']);
  assert.deepEqual(sortFavoritePrints(rows, 'time').map(r => r.printTime), [200, 300, 400, 500, 900]);
});

test('repeated non-empty pages are reported instead of looping or claiming completion', async () => {
  const f = fixture(), transport = f.post;
  f.config = { ...config, crealityFavorites: [author] };
  f.post = async (endpoint, body) => endpoint.endsWith('listSharePage') ? { ok: true, result: { count: 99, list: [{ id: gid(1), userId: 123 }] } } : transport(endpoint, body);
  await assert.rejects(readFavoritePrintCatalog('virtual', f), { code: 'FAVORITE_PRINT_PAGINATION_STALLED' });
});

test('cursor inventory resolves the real printer even when a short first page has another model', async () => {
  const calls = [];
  const device = await resolveFlowPrinter('virtual', { post: async (endpoint, body) => {
    calls.push({ endpoint, body });
    return { ok: true, result: body.cursor ? { list: [{ deviceName: 'virtual', deviceType: { internalName: 'F001' } }], nextCursor: '' } : { list: [{ deviceName: 'other', deviceType: { internalName: 'F004' } }], nextCursor: 'next-page' } };
  } });
  assert.equal(device.deviceName, 'virtual'); assert.equal(calls[1].body.cursor, 'next-page');
});

test('a filtered list falls back to the exact device detail, without trusting the UI alias', async () => {
  const device = await resolveFlowPrinter('virtual', { post: async endpoint => ({ ok: true, result: endpoint.endsWith('getDevices') ? { list: [], nextCursor: '' } : { deviceName: 'virtual', model: 'Ender-3 V3', deviceType: { internalName: 'F001' } } }) });
  assert.equal(device.deviceType.internalName, 'F001');
  await assert.rejects(resolveFlowPrinter('missing', { post: async endpoint => ({ ok: true, result: endpoint.endsWith('getDevices') ? { list: [] } : { deviceName: 'another-device', deviceType: { internalName: 'F001' } } }) }), { code: 'FLOWSLICER_PRINTER_NOT_FOUND' });
});

test('unsupported SE is distinguished from a missing device or an expired session', async () => {
  await assert.rejects(resolveFlowPrinter('virtual', { post: async () => ({ ok: true, result: { list: [{ deviceName: 'virtual', model: 'Ender-3 V3 SE', deviceType: { internalName: 'Ender-3 V3 SE' } }] } }) }), error => error.code === 'FLOWSLICER_PRINTER_UNSUPPORTED' && error.message.includes('Ender-3 V3 SE'));
  await assert.rejects(resolveFlowPrinter('', { post: async () => { throw Error('Must not query'); } }), { code: 'FLOWSLICER_PRINTER_REQUIRED' });
  await assert.rejects(resolveFlowPrinter('virtual', { post: async () => ({ ok: false, reason: 'LOGIN_REQUIRED' }) }), { code: 'LOGIN_REQUIRED' });
});

test('catalog never silently substitutes models when author identity is wrong', async () => {
  const f = fixture(), transport = f.post;
  f.post = async (endpoint, body) => endpoint.endsWith('listSharePage') ? { ok: true, result: { list: [{ id: gid(1), userId: 999 }], count: 1 } } : transport(endpoint, body);
  await assert.rejects(readFavoritePrintCatalog('virtual', f), { code: 'FAVORITE_PRINT_AUTHOR_MISMATCH' });
});

test('a removed author is excluded from saved selections and cannot be printed', async () => {
  const row = defaultFavoriteSelection(detail, author, group);
  const cfg = { crealityFavorites: [authorB], favoritePrintSelections: { [favoritePrinterKey('virtual')]: [row] } };
  assert.deepEqual(personalFavoritePrints(cfg, 'virtual'), []);
  await assert.rejects(validateFavoritePrint(row, 'virtual', { config: cfg, post: async () => { throw Error('Must not query'); } }), { code: 'FAVORITE_PRINT_SELECTION_INVALID' });
});

test('automatic rotation starts with the next author and sorts eligible plates by time', () => {
  const rows = [{ authorUserId: '123', printTime: 1800 }, { authorUserId: '456', printTime: 1700 }, { authorUserId: '456', printTime: 1250 }, { authorUserId: '123', printTime: 1199 }];
  const candidates = rotateFavoriteCandidates(rows, [author, authorB], '123');
  assert.deepEqual(candidates.map(r => [r.authorUserId, r.printTime]), [['456', 1250], ['456', 1700], ['123', 1800]]);
  assert.equal(rotateFavoriteCandidates(rows, [author], '456')[0].authorUserId, '123');
});

test('validation re-reads author, profile and defaults instead of trusting edited client fields', async () => {
  const f = fixture(), row = { ...defaultFavoriteSelection(detail, author, group), rating: 1, layerHeight: 0.32 };
  const validated = await validateFavoritePrint(row, 'virtual', f);
  assert.equal(validated.rating, 5); assert.equal(validated.layerHeight, 0.16);
  assert.equal((await validateFavoritePrint(row, 'virtual', { ...f, minimum: 1200 })).plateIndex, 2);
});

test('legacy automatic favorite mode migrates to Make and preserves author rotation', () => {
  const task = { printerProfiles: [{ id: 'one', printerName: 'Ender', printSource: 'gcode', printMode: 'favorites', lastFavoriteAuthorId: '123' }] };
  activateFinishPrintProfile(task, 'one');
  assert.equal(task.printSource, 'favorites'); assert.equal(task.printMode, 'random'); assert.equal(task.scheduleType, 'make');
  task.lastFavoriteAuthorId = '456'; syncActiveFinishPrintProfile(task);
  assert.equal(normalizeFinishPrintProfiles(task)[0].lastFavoriteAuthorId, '456');
  assert.equal(estimatedFinishPrintDurationMinutes({ scheduleType: 'make', printSource: 'favorites' }), 60);
});
