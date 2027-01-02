import test from 'node:test';
import assert from 'node:assert/strict';
import { readGeneralMakeCatalog, validateGeneralMakePrint } from '../src/generalMakeCatalog.js';
const groupId = 'a'.repeat(24), profileId = 'b'.repeat(24);
function fixture() {
  const calls = [];
  const post = async (endpoint, body) => {
    calls.push({ endpoint, body });
    if (endpoint.endsWith('getDevices')) return { ok: true, result: { list: [{ deviceName: 'virtual', deviceType: { internalName: 'F001' } }] } };
    if (endpoint.endsWith('listTrend')) return { ok: true, result: { list: [{ model: { id: groupId, userId: 99, userInfo: { nickName: 'New author' } } }] } };
    if (endpoint.endsWith('modelGroupDetail')) return { ok: true, result: { groupItem: { id: groupId, userId: 99, groupName: 'General design', model3mfList: [{ id: profileId }] } } };
    if (endpoint.endsWith('3mfDetail')) return { ok: true, result: { id: profileId, modelGroupId: groupId, isAuth: false, isCanPrint: true, userId: 42, supportMachineInternalNames: ['F001'], plateList: [{ index: 1, printTime: 1800, x: 10, y: 10, z: 10 }] } };
    assert.fail(`Forbidden endpoint: ${endpoint}`);
  };
  return { post, calls };
}
test('general Make catalog uses read-only paginated discovery and verifies compatibility and authorship', async () => {
  const f = fixture();
  const result = await readGeneralMakeCatalog('virtual', { ...f, page: 7, ownUserId: '42' });
  assert.equal(result.rows.length, 1); assert.equal(result.rows[0].makeSource, 'catalog'); assert.equal(result.rows[0].authorUserId, '99');
  assert.equal(result.nextPage, 8);
  assert.equal(f.calls.find(c => c.endpoint.endsWith('listTrend')).body.page, 7);
  assert.equal((await validateGeneralMakePrint(result.rows[0], 'virtual', { ...f, ownUserId: '42' })).modelGroupId, groupId);
  assert.ok(f.calls.every(c => !/generalSlice|createConvenientPrint|postComment/.test(c.endpoint)));
});
test('one rejected model preserves other valid candidates and the exact API diagnostic',async()=>{
  const f=fixture(),other='c'.repeat(24);
  const post=async(endpoint,body)=>{
    if(endpoint.endsWith('listTrend'))return {ok:true,result:{list:[{model:{id:other,userId:99}},{model:{id:groupId,userId:99}}]}};
    if(endpoint.endsWith('modelGroupDetail')&&body.id===other)return {ok:false,reason:'API_ERROR',code:1,diagnostic:{httpStatus:200,serverMessage:'Invalid Parameter',requestId:'request-1'}};
    return f.post(endpoint,body);
  };
  const result=await readGeneralMakeCatalog('virtual',{post,ownUserId:'42',page:4});
  assert.equal(result.rows.length,1);assert.equal(result.rows[0].modelGroupId,groupId);
  assert.equal(result.deferredDesigns[0].api.endpoint,'/api/cxy/v3/model/modelGroupDetail');
  assert.equal(result.deferredDesigns[0].api.requestId,'request-1');assert.equal(result.deferredDesigns[0].api.responseCode,1);
});

test('one unavailable 3MF profile does not discard another compatible profile of the same model',async()=>{
  const f=fixture(),bad='c'.repeat(24);
  const post=async(endpoint,body)=>{
    if(endpoint.endsWith('modelGroupDetail')){const result=await f.post(endpoint,body);result.result.groupItem.model3mfList.unshift({id:bad});return result;}
    if(endpoint.endsWith('3mfDetail')&&body.id===bad)return {ok:false,reason:'API_ERROR',code:1};
    return f.post(endpoint,body);
  };
  const result=await readGeneralMakeCatalog('virtual',{post,ownUserId:'42'});
  assert.equal(result.rows.length,1);assert.equal(result.deferredDesigns[0].profileId,bad);
});

test('already-used designs and own designs never reach preparation', async () => {
  for (const options of [{ excluded: new Set([groupId]), ownUserId: '42' }, { ownUserId: '99' }]) {
    const f = fixture(); const result = await readGeneralMakeCatalog('virtual', { ...f, ...options });
    assert.deepEqual(result.rows, []);
    assert.equal(f.calls.some(c => c.endpoint.endsWith('modelGroupDetail')), false);
  }
});
test('changed ownership and missing catalog data fail without allowing a print', async () => {
  const f = fixture();
  await assert.rejects(validateGeneralMakePrint({ modelGroupId: groupId, profileId, authorUserId: '100' }, 'virtual', { ...f, ownUserId: '42' }), { code: 'MAKE_CATALOG_DESIGN_CHANGED' });
  const post = (endpoint, body) => endpoint.endsWith('listTrend') ? Promise.resolve({ ok: false, reason: 'NETWORK_ERROR' }) : f.post(endpoint, body);
  await assert.rejects(readGeneralMakeCatalog('virtual', { post, ownUserId: '42' }), { code: 'MAKE_CATALOG_UNAVAILABLE' });
});
