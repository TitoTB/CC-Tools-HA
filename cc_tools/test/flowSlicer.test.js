import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { read3mfArchive, write3mfArchive } from '../src/threeMfArchive.js';
import { prepareFlow3mf } from '../src/flowSlicer3mf.js';
import { normalizeFlowSelection } from '../src/flowSlicerSelection.js';
import { inspectFlowProfile, prepareFlowSlice, startFlowPrint, rateFinishedFlowPrint, verifyFlowGcode, allowedFlowDownload, cancelFlowPreparations, recoverAcceptedFlowPrint } from '../src/flowSlicerApi.js';
import { readPrintIntent, writePrintIntent, settleConfirmedPrintIntent, printIntentRevision, resolvePrintIntent } from '../src/apiPrintIntents.js';
import { parsePrintRecord } from '../src/finishPrintExecution.js';
import { manualVirtualPrintConfig, applyStartedVirtualPrint } from '../src/finishPrintTask.js';
import { activateFinishPrintProfile, normalizeFinishPrintProfiles, syncActiveFinishPrintProfile } from '../src/finishPrintProfiles.js';
import { estimatedFinishPrintDurationMinutes } from '../src/finishPrintSchedule.js';
import { createFlowSliceRetry } from '../src/flowSliceRetry.js';

const profileId = 'a'.repeat(24), modelGroupId = 'b'.repeat(24), gcodeId = 'c'.repeat(24), printId = 'd'.repeat(24), taskId = 'e'.repeat(24), actualGcodeId = 'f'.repeat(24);
const selection = { url: `https://www.crealitycloud.com/es/model-detail/test?profileId=${profileId}`, plateIndex: 2, layerHeight: 0.16, color: '#FFFFFF', rating: 5 };
const deviceName = 'virtual-test-device';
const gcode = Buffer.from('; printer_model = Creality Ender-3 V3\n; nozzle_diameter = 0.4\n; filament_type = PLA\n; layer_height = 0.16\n; TIME_ELAPSED:0\nG28\nT0\nG1 X1 Y2\n; TIME_ELAPSED:1317.249\n');

function fixture() {
  let submitted = false, starts = 0, ratings = 0;
  const calls = [];
  const record = () => ({ id: printId, deviceName, gcodeId: actualGcodeId, id3mf: profileId, modelGroupId, printState: 1, printErr: 0, printStartTime: Math.floor(Date.now() / 1000), printEndTime: 0 });
  const responses = {
    getDevices: () => ({ list: [{ deviceName, deviceType: { internalName: 'F001' } }] }),
    '3mfDetail': () => ({ id: profileId, modelGroupId, modelGroupName: 'Cassette test', isAuth: true, isCanPrint: true, printerItem: { internalName: 'F018' }, supportMachineInternalNames: ['F001'], plateList: [{ index: 1, printTime: 4000 }, { index: 2, printTime: 2022 }] }),
    defaultConfig: () => ({ printerInfo: { internalName: 'F001', xSize: 220, ySize: 220, zSize: 250 }, supportBedTypeList: ['Textured PEI Plate'] }),
    '3mfDownload': () => ({ downloadUrl: 'https://internal-creality-usa.oss-accelerate.aliyuncs.com/model/source.3mf' }),
    flowSlicerConfig: () => ({ paramPackageDownloadURL: 'https://file.crealitycloud.cn/presets.zip' }),
    getOssInfo: () => ({ info: { internal: { bucket: 'internal-creality-usa' } } }),
    getAliyunInfo: () => ({ aliyunInfo: { accessKeyId: 'test-key', secretAccessKey: 'test-secret', sessionToken: 'test-token' } }),
    generalSlice: () => ({ id: profileId }),
    generalSliceDetail: () => ({ detail: { parse3mfState: 2, printerInternalName: 'F001', plateIndex: 1, result3mfFileId: gcodeId } }),
    detail: () => ({ downloadLink: 'https://file.creality.com/parse3mf/gcode/test.gz' }),
    createConvenientPrint: () => { submitted = true; starts++; return { taskInfo: { taskId }, errCode: 0 }; },
    queryPrintTask: () => submitted ? { taskInfo: { taskId, gcodeId: actualGcodeId }, printInfo: { id: printId } } : { printInfo: { id: '1'.repeat(24), printState: 0 } },
    postComment: body => { ratings++; return { printId: body.printId, id3mf: profileId, avgScore: body.item.avgScore }; }
  };
  const post = async (endpoint, body) => {
    calls.push({ endpoint, body });
    if (endpoint === '/api/cxy/v3/print/record/detail') return { ok: true, result: record() };
    const handler = responses[endpoint.split('/').at(-1)];
    assert.ok(handler, endpoint); return { ok: true, result: handler(body) };
  };
  const fetcher = async (url, opts = {}) => {
    if (opts.method === 'PUT') return new Response('', { headers: { etag: '"' + crypto.createHash('md5').update(opts.body).digest('hex') + '"' } });
    return new Response(url.includes('/gcode/') ? gcode : Buffer.from('archive'));
  };
  return { post, fetcher, calls, responses, record, starts: () => starts, ratings: () => ratings,
    prepare: () => ({ bytes: Buffer.from('prepared'), bedType: 'Textured PEI Plate', processName: 'official-test', extraSliceParam: { layer_height: '0.16' } }),
    progress: async () => ({ found: true, done: 0, valid: 10 }), sleep: async () => {}, attempts: 2 };
}
async function temporary(t) { const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-flow-test-')); t.after(() => fs.rm(directory, { recursive: true, force: true })); return directory; }

test('an incomplete slice result is queried again without requesting another slice or a print',async()=>{
  const f=fixture(),complete=f.responses.generalSliceDetail;let reads=0;
  f.responses.generalSliceDetail=()=>++reads===1?{detail:{parse3mfState:2}}:complete();
  await prepareFlowSlice(selection,deviceName,{...f,attempts:4});
  assert.equal(reads,2);assert.equal(f.calls.filter(c=>c.endpoint.endsWith('/generalSlice')).length,1);
  assert.equal(f.starts(),0);assert.equal(f.ratings(),0);
});

test('a mismatched slice retains expected and actual identity and never submits a print',async()=>{
  for(const changed of [{printerInternalName:'F018'},{plateIndex:2},{result3mfFileId:'bad'},{id:'f'.repeat(24)},{modelGroupId:'f'.repeat(24)}]){
    const f=fixture(),complete=f.responses.generalSliceDetail;
    f.responses.generalSliceDetail=()=>({detail:{...complete().detail,...changed}});
    await assert.rejects(prepareFlowSlice(selection,deviceName,f),error=>{
      assert.equal(error.code,'FLOWSLICER_SLICE_MISMATCH');assert.equal(error.technical.noPrintSubmitted,true);
      assert.equal(error.technical.expected.sliceId,profileId);assert.equal(error.technical.expected.plateIndex,1);
      assert.equal(error.technical.sourcePlateIndex,2);assert.ok(!JSON.stringify(error.technical).includes('test-secret'));return true;
    });
    assert.equal(f.starts(),0);assert.equal(f.ratings(),0);
    assert.equal(f.calls.filter(c=>c.endpoint.endsWith('/generalSlice')).length,1);
  }
});

test('persistent missing slice identity cannot pass validation after bounded polling',async()=>{
  const f=fixture();let reads=0;
  f.responses.generalSliceDetail=()=>{reads++;return {detail:{parse3mfState:2}};};
  await assert.rejects(prepareFlowSlice(selection,deviceName,{...f,attempts:90}),{code:'FLOWSLICER_SLICE_MISMATCH'});
  assert.equal(reads,3);assert.equal(f.starts(),0);
});

test('an entitlement rejection retains the design and prevents repeated downloads, uploads and slicing', async t => {
  const f = fixture(), transport = f.post;
  f.sliceRetry = createFlowSliceRetry({ directory: await temporary(t), account: () => '42' });
  f.post = async (endpoint, body) => endpoint.endsWith('/generalSlice')
    ? { ok: false, reason: 'API_ERROR', code: 400006, diagnostic: { httpStatus: 200, responseCode: 400006, serverMessage: 'deducir derecho de usuario rong', requestId: 'request-48' } }
    : transport(endpoint, body);
  await assert.rejects(prepareFlowSlice(selection, deviceName, f), error => {
    assert.equal(error.code, 'FLOWSLICER_ENTITLEMENT_REJECTED');
    assert.equal(error.design.title, 'Cassette test');
    assert.equal(error.technical.api.requestId, 'request-48');
    assert.equal(error.diagnostic.url, selection.url);
    return true;
  });
  const count = f.calls.length;
  await assert.rejects(prepareFlowSlice(selection, deviceName, f), { code: 'FLOWSLICER_SLICE_COOLDOWN' });
  assert.equal(f.calls.length, count);
  assert.equal(f.starts(), 0);
});

test('FlowSlicer accepts third-party profiles independently of isAuth and still refuses denied or incompatible printing', async () => {
  const f = fixture(), original = f.responses['3mfDetail'];
  f.responses['3mfDetail'] = () => ({ ...original(), isAuth: false, userId: 999 });
  assert.equal((await inspectFlowProfile(selection, deviceName, f)).compatible, true);
  assert.equal(f.starts(), 0);
  f.responses['3mfDetail'] = () => ({ ...original(), isAuth: false, isCanPrint: false });
  await assert.rejects(inspectFlowProfile(selection, deviceName, f), { code: 'FLOWSLICER_PROFILE_INCOMPATIBLE' });
  f.responses['3mfDetail'] = () => ({ ...original(), isAuth: false, supportMachineInternalNames: ['F004'] });
  await assert.rejects(inspectFlowProfile(selection, deviceName, f), { code: 'FLOWSLICER_PROFILE_INCOMPATIBLE' });
  assert.equal(f.starts(), 0);
});

test('archive preparation diagnostics identify the model without uploading, slicing or submitting', async () => {
  const f=fixture();
  f.prepare=()=>{throw Object.assign(new Error('Too large'),{code:'FLOWSLICER_ARCHIVE_INVALID',technical:{archiveRole:'model-3mf',reason:'entry-too-large',entryName:'3D/object.model'}})};
  await assert.rejects(prepareFlowSlice(selection,deviceName,f),error=>{
    assert.equal(error.execution.channel,'api');assert.equal(error.design.title,'Cassette test');
    assert.equal(error.technical.profileId,profileId);assert.equal(error.technical.plateIndex,2);
    assert.equal(error.technical.noPrintSubmitted,true);assert.equal(error.technical.entryName,'3D/object.model');
    assert.equal(JSON.stringify(error.technical).includes('downloadUrl'),false);return true;
  });
  assert.equal(f.starts(),0);assert.equal(f.ratings(),0);
  assert.equal(f.calls.some(call=>/getOssInfo|getAliyunInfo|generalSlice|createConvenientPrint/.test(call.endpoint)),false);
});

test('FlowSlicer requires a profile ID and strips unrelated URL parameters', () => {
  assert.throws(() => normalizeFlowSelection({ url: 'https://www.crealitycloud.com/es/model-detail/test' }), { code: 'FLOWSLICER_PROFILE_REQUIRED' });
  assert.throws(() => normalizeFlowSelection({ ...selection, url: 'https://example.com/model-detail/a?profileId=' + profileId }), { code: 'FLOWSLICER_URL_INVALID' });
  assert.equal(new URL(normalizeFlowSelection({ ...selection, url: selection.url + '&secret=ignored' }).url).searchParams.has('secret'), false);
});

test('ZIP round trip validates CRC and rejects traversal', () => {
  const bytes = write3mfArchive(new Map([['Metadata/a.txt', Buffer.from('hello')]]));
  assert.equal(read3mfArchive(bytes).get('Metadata/a.txt').toString(), 'hello');
  const broken = Buffer.from(bytes); broken[14] ^= 1;
  // Corrupt a central directory CRC, independently of local header metadata.
  const central = broken.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])); broken[central + 16] ^= 1;
  assert.throws(() => read3mfArchive(broken));
  assert.throws(() => read3mfArchive(write3mfArchive(new Map([['../escape', Buffer.from('x')]]))));
});

test('3MF adaptation keeps one plate, centres geometry and collapses material to T0', () => {
  const archive = new Map([
    ['3D/3dmodel.model', Buffer.from('<model unit="millimeter"><resources><object id="1"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="10" y="20" z="30"/></vertices><triangles><triangle v1="0" v2="1" v3="0" paint_color="8"/></triangles></mesh></object><object id="2"><mesh><vertices><vertex x="0" y="0" z="0"/></vertices></mesh></object></resources><build><item objectid="1"/><item objectid="2"/></build></model>')],
    ['Metadata/model_settings.config', Buffer.from('<config><object id="1"><metadata key="extruder" value="2"/></object><object id="2"/><plate><metadata key="plater_id" value="2"/><model_instance><metadata key="object_id" value="1"/><metadata key="instance_id" value="0"/></model_instance></plate><plate><metadata key="plater_id" value="1"/></plate></config>')],
    ['Metadata/project_settings.config', Buffer.from(JSON.stringify({ filament_type: ['PLA', 'PLA'], filament_colour: ['#000000', '#FFFFFF'], nozzle_diameter: ['0.4'] }))]
  ]);
  const machine = 'Creality Ender-3 V3 0.4 nozzle', pack = new Map([
    [`Creality/machine/${machine}.json`, Buffer.from('{}')], [`Creality/process/0.08mm Standard @${machine}.json`, Buffer.from('{"wall_loops":"2","sparse_infill_density":"10%","sparse_infill_pattern":"zig-zag","enable_support":"1","brim_type":"auto_brim","brim_width":"5","top_shell_layers":"4"}')], [`Creality/filament/Hyper PLA @${machine}.json`, Buffer.from('{}')]
  ]);
  const config = { printerInfo: { internalName: 'F001', xSize: 220, ySize: 220, zSize: 250 }, supportBedTypeList: ['Textured PEI Plate'] };
  const prepared = prepareFlow3mf(write3mfArchive(archive), write3mfArchive(pack), selection, config);
  assert.deepEqual(prepared.dimensions, [10, 20, 30]);
  const output = read3mfArchive(prepared.bytes), settings = output.get('Metadata/model_settings.config').toString();
  assert.equal((settings.match(/<plate>/g) || []).length, 1);
  assert.match(settings, /key="extruder" value="1"/);
  assert.doesNotMatch(output.get('3D/3dmodel.model').toString(), /paint_color/);
  assert.deepEqual(JSON.parse(output.get('Metadata/project_settings.config')).filament_type, ['PLA']);
  assert.equal(JSON.parse(output.get('Metadata/project_settings.config')).wall_loops, '2'); // Missing values use the target preset.
  const authorSettings = { wall_loops:'3',sparse_infill_density:'15%',sparse_infill_pattern:'gyroid',enable_support:'0',support_type:'tree(auto)',support_style:'organic',support_on_build_plate_only:'1',support_top_z_distance:'0.24',brim_type:'no_brim',brim_width:'0',brim_object_gap:'0.2' };
  archive.set('Metadata/project_settings.config',Buffer.from(JSON.stringify({filament_type:['PETG','PETG'],nozzle_diameter:['0.6'],...authorSettings})));
  const authored = prepareFlow3mf(write3mfArchive(archive),write3mfArchive(pack),selection,config);
  const authoredProject = JSON.parse(read3mfArchive(authored.bytes).get('Metadata/project_settings.config'));
  for (const [key,value] of Object.entries(authorSettings)) { assert.equal(authoredProject[key],value,key);assert.equal(authored.extraSliceParam[key],value,key); }
  assert.equal(authoredProject.top_shell_layers,'4');
  assert.equal(authoredProject.printer_model,'Creality Ender-3 V3');
  assert.deepEqual(authoredProject.nozzle_diameter,['0.4']);assert.deepEqual(authoredProject.filament_type,['PLA']);
  assert.equal(authoredProject.exclude_object,'0');assert.equal(authoredProject.layer_height,'0.16');
  assert.match(authoredProject.print_settings_id,/^CC Tools F001 - [a-f0-9]{12}$/);
  assert.notEqual(authoredProject.print_settings_id,authored.processName);
  assert.throws(() => prepareFlow3mf(write3mfArchive(archive), write3mfArchive(pack), selection, { ...config, printerInfo: { ...config.printerInfo, xSize: 5 } }), { code: 'FLOWSLICER_MODEL_TOO_LARGE' });
  archive.set('3D/3dmodel.model', Buffer.from('<!DOCTYPE model><model/>'));
  assert.throws(() => prepareFlow3mf(write3mfArchive(archive), write3mfArchive(pack), selection, config), { code: 'FLOWSLICER_XML_INVALID' });
});

test('download allowlist rejects local URLs, credentials and redirect destinations', () => {
  for (const url of ['http://127.0.0.1/a', 'https://localhost/a', 'https://file.creality.com.evil.com/a', 'https://x@file.creality.com/a', 'https://file.creality.com:444/a']) assert.throws(() => allowedFlowDownload(url));
});

test('preflight rejects T1, filament changes and missing timelines', () => {
  assert.equal(verifyFlowGcode(gcode, selection).printTime, 1317.249);
  for (const bad of [Buffer.concat([gcode, Buffer.from('T1\n')]), Buffer.concat([gcode, Buffer.from('M600\n')]), Buffer.from(gcode.toString().replaceAll('TIME_ELAPSED', 'OTHER'))]) assert.throws(() => verifyFlowGcode(bad, selection), { code: 'FLOWSLICER_GCODE_INVALID' });
});

test('preflight rejects changed or missing authored process parameters instead of permitting a print', () => {
  const expected={wall_loops:'3',sparse_infill_density:'15%',sparse_infill_pattern:'gyroid',enable_support:'false',brim_type:'no_brim',brim_width:'0.0'};
  const good=Buffer.concat([gcode,Buffer.from('; wall_loops = 3\n; sparse_infill_density = 15%\n; sparse_infill_pattern = gyroid\n; enable_support = 0\n; brim_type = no_brim\n; brim_width = 0\n')]);
  assert.equal(verifyFlowGcode(good,selection,expected).printTime,1317.249);
  for(const [key,value] of Object.entries({wall_loops:'2',sparse_infill_density:'10%',sparse_infill_pattern:'zig-zag',enable_support:'1',brim_type:'auto_brim',brim_width:'5'})){
    const changed=good.toString().replace(new RegExp(`^; ${key} = .*$`,'m'),`; ${key} = ${value}`);
    assert.throws(()=>verifyFlowGcode(Buffer.from(changed),selection,expected),{code:'FLOWSLICER_PROCESS_MISMATCH'});
  }
  assert.throws(()=>verifyFlowGcode(gcode,selection,expected),{code:'FLOWSLICER_PROCESS_MISMATCH'});
});

test('a cloud slice ignoring the authored process cannot reach print submission', async t => {
  const f={...fixture(),directory:await temporary(t)};
  const prepare=f.prepare;
  f.prepare=()=>({...prepare(),extraSliceParam:{wall_loops:'3',sparse_infill_density:'15%',sparse_infill_pattern:'gyroid',enable_support:'0',brim_type:'no_brim'}});
  await assert.rejects(startFlowPrint(selection,deviceName,f),{code:'FLOWSLICER_PROCESS_MISMATCH'});
  const body=f.calls.find(c=>c.endpoint.endsWith('/generalSlice')).body;
  assert.equal(JSON.parse(body.extraSliceParam).sparse_infill_pattern,'gyroid');
  assert.equal(JSON.parse(body.extraSliceParam).brim_type,'no_brim');
  assert.equal(f.starts(),0);assert.equal(await readPrintIntent(deviceName,f.directory),null);
});

test('profile consult is read-only and rejects a spoofed printer model', async () => {
  const f = fixture(); const result = await inspectFlowProfile(selection, deviceName, f);
  assert.equal(result.plates.length, 2); assert.equal(f.calls.length, 2);
  f.responses.getDevices = () => ({ list: [{ deviceName, deviceType: { internalName: 'F999' } }] });
  await assert.rejects(inspectFlowProfile(selection, deviceName, f), { code: 'FLOWSLICER_PRINTER_UNSUPPORTED' });
  assert.equal(f.starts(), 0);
});

test('cloud slice uploads adapted bytes, verifies G-code, and never starts a print', async () => {
  const f = fixture(); const prepared = await prepareFlowSlice(selection, deviceName, f);
  assert.equal(prepared.selection.printTime, 1317.249); assert.equal(prepared.body.userPrintParam.plateIndex, 1);
  assert.equal(prepared.body.originModel3mfId, profileId); assert.equal(f.starts(), 0);
  assert.equal(prepared.body.isSpeedUp, false);
  assert.equal(f.calls.find(call => call.endpoint.endsWith('/generalSlice')).body.isSpeedUp, false);
});

test('failed or timed-out slice cannot send a print', async () => {
  const f = fixture(); f.responses.generalSliceDetail = () => ({ detail: { parse3mfState: 3 } });
  await assert.rejects(prepareFlowSlice(selection, deviceName, f), { code: 'FLOWSLICER_SLICE_FAILED' });
  f.responses.generalSliceDetail = () => ({ detail: { parse3mfState: 1 } });
  await assert.rejects(prepareFlowSlice(selection, deviceName, f), { code: 'FLOWSLICER_SLICE_TIMEOUT' });
  assert.equal(f.starts(), 0);
});

test('accepted FlowSlicer print tracks the actual generated G-code and avoids duplicates', async t => {
  const f = { ...fixture(), directory: await temporary(t) };
  const result = await startFlowPrint(selection, deviceName, f);
  assert.equal(result.printId, printId); assert.equal(result.file.id, actualGcodeId); assert.equal(result.execution.label, 'API · FlowSlicer');
  const second = await startFlowPrint(selection, deviceName, f);
  assert.equal(second.recoveredSubmission, true); assert.equal(f.starts(), 1);
  assert.equal(f.calls.find(call => call.endpoint.endsWith('/generalSlice')).body.isSpeedUp, false);
  assert.equal(f.calls.find(call => call.endpoint.endsWith('/createConvenientPrint')).body.isSpeedUp, false);
  const task = {}; applyStartedVirtualPrint(task, { details: { ...result, deviceName } });
  assert.equal(task.pendingVerification.flowSlicer.profileId, profileId);
  assert.equal(task.pendingVerification.file.id, actualGcodeId);
});

test('lost submission response stays protected and cannot be submitted a second time', async t => {
  const f = { ...fixture(), directory: await temporary(t) }, transport = f.post;
  let attempts = 0;
  f.post = async (endpoint, body) => { if (endpoint.endsWith('createConvenientPrint')) { attempts++; return { ok: false, reason: 'NETWORK_ERROR' }; } return transport(endpoint, body); };
  await assert.rejects(startFlowPrint(selection, deviceName, f), { code: 'FINISH_PRINT_SUBMISSION_UNCERTAIN' });
  await assert.rejects(startFlowPrint(selection, deviceName, f), { code: 'FINISH_PRINT_SUBMISSION_UNCERTAIN' });
  assert.equal(attempts, 1); assert.ok(await readPrintIntent(deviceName, f.directory));
});

test('timeout after acceptance persists pending tracking and recovers the exact print without a second send', async t => {
  const f = { ...fixture(), directory: await temporary(t), tracking: { source: 'manual', printerName: 'Ender V3', manualSelection: true } };
  const transport = f.post;
  let queries = 0, timeout = true;
  f.post = async (endpoint, body) => {
    if (endpoint.endsWith('queryPrintTask') && ++queries > 1 && timeout) return { ok: false, reason: 'NETWORK_ERROR', diagnostic: { errorType: 'timeout' } };
    return transport(endpoint, body);
  };
  const result = await startFlowPrint(selection, deviceName, f);
  assert.equal(result.submissionPending, true);
  assert.equal(result.taskId, taskId);
  assert.equal(result.printId, undefined);
  assert.equal(result.diagnostics[0].technical.taskId, taskId);
  assert.equal(f.starts(), 1);
  const task = {};
  applyStartedVirtualPrint(task, { details: { ...result, deviceName } });
  assert.equal(task.pendingVerification.submissionPending, true);
  assert.equal(task.pendingVerification.rewardBefore.done, 0);
  timeout = false;
  const recovered = await recoverAcceptedFlowPrint(deviceName, f);
  assert.equal(recovered.printId, printId);
  assert.equal(recovered.file.id, actualGcodeId);
  assert.equal(recovered.flowSlicer.profileId, profileId);
  assert.equal(recovered.tracking.printerName, 'Ender V3');
  assert.equal(f.starts(), 1);
  assert.equal(f.calls.filter(c => c.endpoint.endsWith('generalSlice')).length, 1);
});

test('read-only recovery refuses another task and cannot create any new print', async t => {
  const f = { ...fixture(), directory: await temporary(t) };
  await writePrintIntent({ payload: { deviceName, gcodeId, taskName: 'flow.gcode' }, startedAt: new Date().toISOString(), accepted: { taskId },
    flowSlicer: { ...normalizeFlowSelection(selection), modelGroupId } }, f.directory);
  f.responses.queryPrintTask = () => ({ taskInfo: { taskId: '0'.repeat(24) }, printInfo: { id: printId } });
  await assert.rejects(recoverAcceptedFlowPrint(deviceName, f), { code: 'FINISH_PRINT_SUBMISSION_UNCERTAIN' });
  assert.equal(f.starts(), 0);
  assert.ok(await readPrintIntent(deviceName, f.directory));
  assert.equal(f.calls.length, 1);
});

test('automatic favorites never submits when the adapted slice is shorter than 20 minutes', async t => {
  const f = { ...fixture(), directory: await temporary(t) }, transport = f.fetcher;
  f.fetcher = async (url, opts) => url.includes('/gcode/') ? new Response(gcode.toString().replace('1317.249', '1199')) : transport(url, opts);
  await assert.rejects(startFlowPrint({ ...selection, minimumPrintTime: 1200 }, deviceName, f), { code: 'FAVORITE_PRINT_TOO_SHORT' });
  assert.equal(f.starts(), 0); assert.equal(await readPrintIntent(deviceName, f.directory), null);
});

for (const seconds of [900, 5400, 5401]) test(`Make cannot submit when adapted duration is ${seconds} seconds`, async t => {
  const f = { ...fixture(), directory: await temporary(t) }, transport = f.fetcher;
  f.fetcher = async (url, opts) => url.includes('/gcode/') ? new Response(gcode.toString().replace('1317.249', String(seconds))) : transport(url, opts);
  await assert.rejects(startFlowPrint({ ...selection, make: true }, deviceName, f), { code: 'MAKE_DURATION_OUT_OF_RANGE' });
  assert.equal(f.starts(), 0); assert.equal(await readPrintIntent(deviceName, f.directory), null);
});

for (const seconds of [3600, 3601, 5399]) test(`Make accepts adapted duration of ${seconds} seconds below 90 minutes`, async t => {
  const f = { ...fixture(), directory: await temporary(t) }, transport = f.fetcher;
  f.fetcher = async (url, opts) => url.includes('/gcode/') ? new Response(gcode.toString().replace('1317.249', String(seconds))) : transport(url, opts);
  const result = await startFlowPrint({ ...selection, make: true }, deviceName, f);
  assert.equal(result.printId, printId); assert.equal(f.starts(), 1);
});

test('a Make rating detected in the final preflight cannot create a print intent or send the job', async t => {
  const f = { ...fixture(), directory: await temporary(t), beforeSubmit: async () => { throw Object.assign(Error('Already rated'), { code: 'MAKE_ALREADY_RATED' }); } };
  await assert.rejects(startFlowPrint({ ...selection, make: true }, deviceName, f), { code: 'MAKE_ALREADY_RATED' });
  assert.equal(f.starts(), 0); assert.equal(await readPrintIntent(deviceName, f.directory), null);
});

test('a scheduler cancellation guard prevents any late print submission', async t => {
  const f = { ...fixture(), directory: await temporary(t) };
  f.assertActive = () => { throw Object.assign(new Error('Cancelled'), { code: 'TASK_CANCELLED' }); };
  await assert.rejects(startFlowPrint(selection, deviceName, f), { code: 'TASK_CANCELLED' });
  assert.equal(f.starts(), 0);
});

test('known task survives a restart and recovers without repeating slicing or sending', async t => {
  const f = { ...fixture(), directory: await temporary(t) };
  f.responses.queryPrintTask = () => ({ taskInfo: { taskId, gcodeId: actualGcodeId }, printInfo: { id: printId } });
  await writePrintIntent({ payload: { deviceName, gcodeId, taskName: 'flow.gcode' }, startedAt: new Date().toISOString(), accepted: { taskId }, flowSlicer: { ...normalizeFlowSelection(selection), modelGroupId }, rewardBefore: { found: true } }, f.directory);
  const result = await startFlowPrint(selection, deviceName, f);
  assert.equal(result.printId, printId); assert.equal(f.starts(), 0);
  assert.equal(f.calls.some(c => c.endpoint.endsWith('generalSlice')), false);
});

test('wrong task ID cannot be associated with an accepted print', async t => {
  const f = { ...fixture(), directory: await temporary(t) };
  f.responses.queryPrintTask = () => ({ taskInfo: { taskId: '0'.repeat(24) }, printInfo: { printState: 0 } });
  await assert.rejects(startFlowPrint(selection, deviceName, f), { code: 'FINISH_PRINT_SUBMISSION_UNCERTAIN' });
  assert.equal(f.starts(), 1); assert.ok(await readPrintIntent(deviceName, f.directory));
});

test('Mis impresoras recovers an accepted FlowSlicer task despite stale device telemetry', async t => {
  const f = { ...fixture(), directory: await temporary(t) };
  const startedAt = new Date(Date.now() - 150000).toISOString();
  const intent = { payload: { deviceName, gcodeId, taskName: 'flow.gcode' }, startedAt, accepted: { taskId }, flowSlicer: { ...normalizeFlowSelection(selection), modelGroupId }, rewardBefore: { found: true } };
  await writePrintIntent(intent, f.directory);
  const transport = f.post;
  f.responses.queryPrintTask = () => ({ taskInfo: { taskId, gcodeId: actualGcodeId }, printInfo: { id: printId } });
  f.post = async (endpoint, body) => endpoint.endsWith('getDeviceDetail') ? { ok: true, result: { deviceName, idleState: 0, connect: 1, iotAttr: [{ key: 'state', value: 0 }, { key: 'active', value: true }] } } : transport(endpoint, body);
  const result = await resolvePrintIntent(deviceName, printIntentRevision(intent), { ...f, parseRecord: parsePrintRecord });
  assert.equal(result.recovered, true); assert.equal(result.result.file.id, actualGcodeId);
  assert.equal(result.result.flowSlicer.profileId, profileId); assert.equal(f.starts(), 0);
});

test('cancellation during preparation cannot reach the printing endpoint', async t => {
  const f = { ...fixture(), directory: await temporary(t) }, transport = f.post;
  f.post = async (endpoint, body) => { const result = await transport(endpoint, body); if (endpoint.endsWith('3mfDetail')) cancelFlowPreparations(); return result; };
  await assert.rejects(startFlowPrint(selection, deviceName, f), { name: 'AbortError' });
  assert.equal(f.starts(), 0);
});

test('rating is explicit, exact-print only, and persistent before posting', async t => {
  const f = { ...fixture(), directory: await temporary(t) };
  const result = await startFlowPrint(selection, deviceName, f), transport = f.post;
  let complete = false;
  f.post = async (endpoint, body) => {
    if (endpoint === '/api/cxy/v3/print/record/detail' && complete) return { ok: true, result: { ...f.record(), printState: 2, printEndTime: Math.floor(Date.now() / 1000) + 2 } };
    if (endpoint.endsWith('postComment')) assert.equal((await readPrintIntent(deviceName, f.directory)).flowRating.status, 'unconfirmed');
    return transport(endpoint, body);
  };
  const pending = { printId, deviceName, file: result.file, flowSlicer: result.flowSlicer };
  assert.equal((await rateFinishedFlowPrint(pending, f)).status, 'waiting'); assert.equal(f.ratings(), 0);
  complete = true;
  assert.equal((await rateFinishedFlowPrint(pending, f)).status, 'published');
  assert.equal((await rateFinishedFlowPrint(pending, f)).status, 'published'); assert.equal(f.ratings(), 1);
  assert.equal(await settleConfirmedPrintIntent(pending, { printId, completed: true }, f), true);
});

test('manual and scheduled sources survive normalization and preserve the G-code source', () => {
  const task = { printerProfiles: [{ id: 'p1', printerName: 'Ender', printerDeviceName: deviceName, printSource: 'flowslicer', flowProfiles: [selection], cloudFiles: ['existing.gcode'], cloudFileRecords: [{ id: 'old', name: 'existing.gcode', printTime: 120 }] }] };
  activateFinishPrintProfile(task, 'p1'); assert.equal(task.printSource, 'flowslicer');
  task.flowCursor = 3; syncActiveFinishPrintProfile(task);
  const profiles = normalizeFinishPrintProfiles(task);
  assert.equal(profiles[0].flowProfiles[0].plateIndex, 2); assert.equal(profiles[0].flowCursor, 3); assert.equal(profiles[0].cloudFiles[0], 'existing.gcode');
  const manual = manualVirtualPrintConfig({}, { printer: { name: 'Ender', deviceName }, flowSlicer: selection });
  assert.equal(manual.printSource, 'flowslicer'); assert.equal(manual.flowProfiles[0].profileId, profileId);
  assert.equal(estimatedFinishPrintDurationMinutes({ printSource: 'flowslicer', flowProfiles: [{ printTime: 1320 }] }), 22);
});
