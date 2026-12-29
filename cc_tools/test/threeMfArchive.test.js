import test from 'node:test';
import assert from 'node:assert/strict';
import {read3mfArchive,write3mfArchive} from '../src/threeMfArchive.js';
import {diagnoseTaskError} from '../src/crealityDiagnostics.js';

const zip = () => write3mfArchive(new Map([['3D/object.model', Buffer.alloc(1024,65)]]));
const central = bytes => bytes.indexOf(Buffer.from([0x50,0x4b,0x01,0x02]));
test('scheduler diagnostics keep structured archive details instead of stringifying them as an object placeholder', async () => {
  let error;
  try { read3mfArchive(zip(),{maxEntry:512,archiveRole:'model-3mf'}); } catch (caught) { error=caught; }
  error.design={url:'https://www.crealitycloud.com/es/model-detail/test?profileId=aaaaaaaaaaaaaaaaaaaaaaaa'};
  const diagnostic=await diagnoseTaskError(error,null,null);
  assert.equal(diagnostic.technical.reason,'entry-too-large');
  assert.equal(diagnostic.technical.entryName,'3D/object.model');
  assert.equal(diagnostic.technical.limits.maxEntry,512);
  assert.equal(diagnostic.url,error.design.url);
});
test('archive size rejection identifies the role, entry, actual size and configured limits', () => {
  assert.throws(()=>read3mfArchive(zip(),{maxEntry:512,archiveRole:'model-3mf'}),error=>{
    assert.equal(error.code,'FLOWSLICER_ARCHIVE_INVALID');
    assert.equal(error.technical.reason,'entry-too-large');
    assert.equal(error.technical.archiveRole,'model-3mf');
    assert.equal(error.technical.entryName,'3D/object.model');
    assert.equal(error.technical.expandedBytes,1024);
    assert.equal(error.technical.limits.maxEntry,512);return true;
  });
  assert.equal(read3mfArchive(zip(),{maxEntry:2048}).get('3D/object.model').length,1024);
});

test('per-entry allowances cannot bypass total expansion, integrity, path, encryption or compression checks', () => {
  assert.throws(()=>read3mfArchive(zip(),{maxEntry:2048,maxExpanded:512}),e=>e.technical.reason==='expanded-too-large');
  for(const [offset,value,reason] of [[10,93,'unsupported-compression'],[8,1,'encrypted-entry']]){
    const bytes=zip();bytes.writeUInt16LE(value,central(bytes)+offset);
    assert.throws(()=>read3mfArchive(bytes,{maxEntry:2048}),e=>e.technical.reason===reason);
  }
  const corrupt=zip();corrupt[central(corrupt)+16]^=1;
  assert.throws(()=>read3mfArchive(corrupt),e=>e.technical.reason==='entry-integrity');
  assert.throws(()=>read3mfArchive(write3mfArchive(new Map([['../escape',Buffer.from('bad')]]))),e=>e.technical.reason==='invalid-path');
});

test('default parameter-package bound remains 64 MiB with a 256 MiB total cap', () => {
  const bytes=zip();bytes.writeUInt32LE(64*1024*1024+1,central(bytes)+24);
  assert.throws(()=>read3mfArchive(bytes,{archiveRole:'parameter-package'}),error=>{
    assert.equal(error.technical.archiveRole,'parameter-package');
    assert.equal(error.technical.reason,'entry-too-large');
    assert.equal(error.technical.limits.maxEntry,64*1024*1024);
    assert.equal(error.technical.limits.maxExpanded,256*1024*1024);return true;
  });
});

test('malformed short input always produces a structured archive error', () => {
  for(const bytes of [null,Buffer.alloc(10),Buffer.alloc(22)])assert.throws(()=>read3mfArchive(bytes,{archiveRole:'model-3mf'}),error=>error.code==='FLOWSLICER_ARCHIVE_INVALID'&&Boolean(error.technical.reason));
});
