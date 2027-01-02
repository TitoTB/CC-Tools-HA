import test from 'node:test';
import assert from 'node:assert/strict';
import { readApiWithRetry } from '../src/apiReadRetry.js';

const options = { code:'CATALOG_UNAVAILABLE', message:'Unavailable', sleep:async()=>{} };
test('read-only network and server failures retry, preserving the original request', async () => {
  for (const failure of [{ok:false,reason:'NETWORK_ERROR'}, {ok:false,httpStatus:429}, {ok:false,httpStatus:503}]) {
    let calls=0;
    const result=await readApiWithRetry(async (endpoint,body)=>{
      assert.equal(endpoint,'/catalog'); assert.deepEqual(body,{page:7});
      return ++calls<3 ? failure : {ok:true,result:{list:[1]}};
    },'/catalog',{page:7},options);
    assert.equal(calls,3); assert.deepEqual(result.list,[1]);
  }
});
test('authentication and functional rejection are not retried; diagnostics exclude response bodies and credentials', async () => {
  for (const reason of ['LOGIN_REQUIRED','NO_SESSION','API_ERROR']) {
    let calls=0;
    await assert.rejects(readApiWithRetry(async()=>{
      calls++; return {ok:false,reason,code:1,diagnostic:{httpStatus:200,serverMessage:'Bearer private-token',requestId:'request'},result:{token:'private-token'}};
    },'/catalog',{},options), error=>{
      assert.equal(error.technical.attempts,1); assert.equal(error.technical.api.requestId,'request');
      assert.ok(!JSON.stringify(error.technical).includes('private-token')); return true;
    });
    assert.equal(calls,1);
  }
});
test('exhausted read retries retain structured network diagnostics and honor cancellation', async()=>{
  let calls=0;
  await assert.rejects(readApiWithRetry(async()=>{calls++;return {ok:false,reason:'NETWORK_ERROR'};},'/catalog',{},options),error=>{
    assert.equal(error.code,'CATALOG_UNAVAILABLE');assert.equal(error.technical.attempts,3);assert.equal(error.technical.api.endpoint,'/catalog');return true;
  });
  assert.equal(calls,3);
  await assert.rejects(readApiWithRetry(async()=>{throw Error('must not run');},'/catalog',{}, {...options,assertActive:()=>{throw Error('cancelled');}}),/cancelled/);
});
