import test from 'node:test';
import assert from 'node:assert/strict';
import { printerKey, resolvePrinter, syncPrinterProfile, mergePrinterInventory, rebindPrinterProfile } from '../public/assets/printerIdentity.js';
import { createPrinterMetadataSync, syncConfiguredPrinterMetadata } from '../src/printerMetadata.js';
import { inspectPrinterGcodeLibrary } from '../src/finishPrintDiscovery.js';
import { recordPrinterDiscoveryError } from '../src/printerDiscoveryDiagnostics.js';

const printer = { name: 'Raspberrypi', deviceId: 'device-1', deviceName: 'dn-1', telemetryId: 'tb-1' };
const device = { aliasName: printer.name, deviceId: printer.deviceId, deviceName: printer.deviceName, tbId: printer.telemetryId };
const ok = result => ({ ok: true, code: 0, httpStatus: 200, result });
const saved = () => ({ id: 'schedule', printerName: 'Raspberrypi-P', printerDeviceName: 'dn-1', printerDeviceId: 'device-1',
  windowStart: '08:00', windowEnd: '20:00', dailyLimit: 0, minIntervalMinutes: 10, cloudFiles: ['test.gcode'],
  cloudFileRecords: [{ id: 'file-1', name: 'test.gcode', printTime: 1234 }], fileUsageCounts: { 'file-1': 3 },
  shuffleBag: ['test.gcode'], shuffleBagCursor: 2, flowCursor: 3, printPlan: ['2027-01-02T09:00:00Z'] });

test('explicit relink preserves schedule and zero limit but invalidates old printer selections and plans', () => {
  const old = saved();
  const target = { name: 'Raspberrypi', deviceId: 'new-id', deviceName: 'new-dn' };
  assert.equal(resolvePrinter(old, [target]), null);
  const updated = rebindPrinterProfile(old, target, [target], [old]);
  for (const key of ['id', 'windowStart', 'windowEnd', 'dailyLimit', 'minIntervalMinutes', 'fileUsageCounts']) assert.deepEqual(updated[key], old[key]);
  assert.equal(updated.printerDeviceId, 'new-id');
  assert.equal(updated.printerTelemetryId, '');
  for (const key of ['cloudFiles', 'cloudFileRecords', 'flowProfiles', 'availableFiles', 'printPlan', 'shuffleBag']) assert.deepEqual(updated[key], []);
  assert.equal(old.cloudFileRecords.length, 1);
});

test('relink refuses unknown targets, duplicate schedules and pending prints, including legacy tracking without profile ID', () => {
  const old = saved(), target = { name: 'Current', deviceName: 'new-dn', deviceId: 'new-id' };
  const existing = { id: 'other', printerName: target.name, printerDeviceName: target.deviceName, printerDeviceId: target.deviceId };
  assert.throws(() => rebindPrinterProfile(old, target, [], [old]));
  assert.throws(() => rebindPrinterProfile(old, target, [target], [old, existing]));
  for (const pending of [{ printerProfileId: old.id, printId: 'p' }, { printId: 'legacy' }])
    assert.throws(() => rebindPrinterProfile(old, target, [target], [old], pending), /pendiente/);
  assert.equal(rebindPrinterProfile(old, target, [target], [old, { ...existing, scheduleType: 'make' }], { printerProfileId: 'another' }).id, old.id);
});

test('a renamed Workbench alias updates metadata without changing schedule or selections', () => {
  const profile = saved(), updated = syncPrinterProfile(profile, [printer]);
  assert.equal(updated.printerName, 'Raspberrypi');
  assert.equal(printerKey(profile), printerKey(updated));
  for (const key of ['id','dailyLimit','windowStart','cloudFiles','cloudFileRecords','fileUsageCounts','shuffleBagCursor','flowCursor','printPlan']) assert.deepEqual(updated[key], profile[key]);
  assert.equal(profile.printerName, 'Raspberrypi-P');
});

test('identical aliases stay separate, conflicting IDs never fall back to alias, ambiguous legacy names require reselect', () => {
  const second = { ...printer, deviceId: 'device-2', deviceName: 'dn-2' };
  assert.equal(resolvePrinter({ deviceId: 'device-2', name: printer.name }, [printer, second]).deviceName, 'dn-2');
  assert.equal(resolvePrinter({ name: printer.name }, [printer, second]), null);
  assert.equal(resolvePrinter({ deviceId: 'unknown', deviceName: printer.deviceName, name: printer.name }, [printer]), null);
  assert.equal(resolvePrinter({ name: 'Old alias' }, [printer]), null);
  assert.equal(resolvePrinter({ name: printer.name }, [printer]).deviceId, 'device-1');
  const inventory = mergePrinterInventory([{ ...printer, name: 'Old' }, printer, second]);
  assert.equal(inventory.length, 2);
  assert.equal(inventory[0].name, printer.name);
});

test('metadata synchronization covers normal and Make schedules and pending tracking without changing print identity', () => {
  const task = { printerProfiles: [saved(), { ...saved(), id: 'make', scheduleType: 'make' }], activePrinterProfileId: 'schedule',
    pendingVerification: { deviceName: 'dn-1', printerName: 'Old', printId: 'print-exact', gcodeId: 'file-1' } };
  assert.equal(syncConfiguredPrinterMetadata(task, [printer]), true);
  assert.deepEqual(task.printerProfiles.map(p => p.printerName), [printer.name, printer.name]);
  assert.equal(task.printerName, printer.name);
  assert.equal(task.pendingVerification.printerName, printer.name);
  assert.equal(task.pendingVerification.printId, 'print-exact');
  assert.equal(task.pendingVerification.gcodeId, 'file-1');
  assert.equal(task.printerProfiles[0].dailyLimit, 0);
  assert.equal(syncConfiguredPrinterMetadata(task, [printer]), false);
});

test('automatic metadata refresh is read-only on Creality, cached for five minutes and rejects account switches', async () => {
  let time = 0, calls = 0, writes = 0, userId = '123';
  let config = { crealityProfile: { userId }, tasks: { finishPrint: { printerProfiles: [saved()] } } };
  const service = createPrinterMetadataSync({ now: () => time, session: () => ({ available: true, userId }),
    read: async () => structuredClone(config), write: async value => { writes++; config = value; },
    post: async path => { calls++; assert.match(path, /getLimitDeviceList$/); return ok({ limitList: [{ ...device, aliasName: time ? 'New alias' : printer.name }] }); } });
  await Promise.all([service.refresh(), service.refresh()]);
  assert.equal(calls, 1); assert.equal(writes, 1);
  time = 299999; await service.refresh(); assert.equal(calls, 1);
  time = 300000; await service.refresh(); assert.equal(calls, 2);
  assert.equal(config.tasks.finishPrint.printerProfiles[0].printerName, 'New alias');
  service.observe([{ ...printer, name:'Latest alias' }]);
  await service.refresh();
  assert.equal(config.tasks.finishPrint.printerProfiles[0].printerName, 'Latest alias');
  assert.equal(calls, 2);
  userId = '456'; assert.deepEqual(await service.refresh(), []); assert.equal(calls, 2);
});

test('a session changed during an inventory query cannot rewrite another account configuration', async () => {
  let userId = '123', writes = 0;
  const service = createPrinterMetadataSync({ session:()=>({available:true,userId}),
    read:async()=>({crealityProfile:{userId},tasks:{finishPrint:{printerProfiles:[saved()]}}}),
    write:async()=>writes++, post:async()=>{ userId='456'; return ok({limitList:[device]}); } });
  assert.deepEqual(await service.refresh(), []);
  assert.equal(writes, 0);
});

function libraryPost(files, printable = 1, failure = '') {
  return async (path, body) => {
    if (path.endsWith('getLimitDeviceList')) return ok({ limitList: [device] });
    if (path.endsWith('ownerList')) return failure === 'library' ? { ok: false, code: 1, httpStatus: 200 } : ok({ list: files, count: files.length });
    assert.match(path, /checkGcodePrintDevice$/);
    assert.equal(body.dn, 'dn-1');
    return failure === 'compatibility' ? { ok: false, code: 1 } : ok({ printable });
  };
}
test('library queries use stable identity despite stale alias and distinguish empty, incompatible and compatible', async () => {
  const empty = await inspectPrinterGcodeLibrary(saved(), { post: libraryPost([]) });
  assert.equal(empty.state, 'empty-library'); assert.equal(empty.libraryCount, 0);
  const files = [{ id: 'file-1', name: 'test.gcode', printTime: 1234 }];
  const incompatible = await inspectPrinterGcodeLibrary(saved(), { post: libraryPost(files, 0) });
  assert.equal(incompatible.state, 'no-compatible-files'); assert.equal(incompatible.libraryCount, 1);
  const compatible = await inspectPrinterGcodeLibrary(saved(), { post: libraryPost(files) });
  assert.equal(compatible.state, 'ready'); assert.equal(compatible.printer.name, printer.name);
  assert.deepEqual(compatible.files, files);
});

test('API failures produce actionable diagnostics instead of an empty-library result, without submitting prints', async () => {
  for (const [failure, code, stage] of [['library','FINISH_PRINT_LIBRARY_QUERY_UNAVAILABLE','gcode-library'], ['compatibility','FINISH_PRINT_COMPATIBILITY_UNAVAILABLE','gcode-compatibility']]) {
    let caught;
    try { await inspectPrinterGcodeLibrary(saved(), { post: libraryPost([{ id:'file-1', name:'test.gcode' }], 1, failure) }); } catch (error) { caught = error; }
    assert.equal(caught.code, code);
    let log;
    await recordPrinterDiscoveryError(caught, { append: async value => { log = value; } });
    assert.equal(log.taskId, 'finishPrintDiscovery');
    assert.equal(log.details.actionExecuted, false);
    assert.equal(log.details.execution.channel, 'api');
    assert.equal(log.details.diagnostics[0].technical.stage, stage);
  }
  await assert.rejects(inspectPrinterGcodeLibrary(saved(), { post: async () => ({ ok:false, code:1 }) }), { code:'FINISH_PRINT_PRINTER_QUERY_UNAVAILABLE' });
  await assert.rejects(inspectPrinterGcodeLibrary({ name:'Old ambiguous alias' }, { post: libraryPost([]) }), { code:'FINISH_PRINT_PRINTER_NOT_FOUND' });
});
