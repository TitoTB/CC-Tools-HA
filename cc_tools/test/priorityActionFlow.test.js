import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const directory=await fs.mkdtemp(path.join(os.tmpdir(),'cc-priority-actions-'));
process.env.CCTOOLS_DATA_DIR=directory;
const {appendDesign,readConfig,writeConfig}=await import('../src/storage.js');
const {rememberApiSession,clearApiSession}=await import('../src/apiSession.js');
const {runModelAction}=await import('../src/modelActionTask.js');
after(async()=>{clearApiSession();await fs.rm(directory,{recursive:true,force:true});});
const priorityId='a'.repeat(24), normalId='b'.repeat(24);

test('API likes resolve a missing priority design instead of selecting the ordinary recommendation',async t=>{
  const config=await readConfig();config.crealityProfile={userId:'99'};
  config.crealityFavorites=[{userId:'10',name:'Priority'},{userId:'30',name:'Ordinary'}];
  config.community={enabled:true,profiles:[{userId:'10',priority:true}]};await writeConfig(config);
  for(const [id,owner] of [[normalId,'30'],[priorityId,'10']]) await appendDesign({modelGroupId:id,title:id,ownerUserId:owner,
    url:`https://www.crealitycloud.com/es/model-detail/${id}`,favoriteActive:true,indexedOnly:false});
  rememberApiSession({__cxy_token_:'test-token',__cxy_uid_:'99'});
  let liked=false;const mutations=[];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    const endpoint=new URL(url).pathname,body=JSON.parse(options.body);let result;
    if(endpoint.endsWith('taskResponse')) result=[{taskName:'Like 3D Model',taskId:1,doneTimes:liked?1:0,vaildTimes:1}];
    else if(endpoint.endsWith('recommendv4')) result={list:[{id:normalId,userId:'30',isLike:false}]};
    else if(endpoint.endsWith('modelGroupDetail')) result={groupItem:{id:body.id,userId:'10',isLike:false}};
    else if(endpoint.endsWith('modelGroupLike')) {mutations.push(body.id);liked=true;result={};}
    else assert.fail('Unexpected endpoint '+endpoint);
    return Response.json({code:0,result});
  });
  const result=await runModelAction('like_model',{prioritizeFavorites:true},{ownUserId:'99',config});
  assert.equal(result.success,true);assert.equal(result.details.execution.channel,'api');
  assert.deepEqual(mutations,[priorityId]);
});

test('collection continues with a downloaded public design after favorite candidates are already collected',async t=>{
  const config=await readConfig();let collected=false;const mutations=[];
  rememberApiSession({__cxy_token_:'test-token',__cxy_uid_:'99'});
  const fresh='c'.repeat(24);
  await appendDesign({modelGroupId:fresh,title:'Public candidate',ownerUserId:'50',indexedOnly:false,
    url:`https://www.crealitycloud.com/es/model-detail/${fresh}`});
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    const endpoint=new URL(url).pathname,body=JSON.parse(options.body);let result;
    if(endpoint.endsWith('getInfo'))result={profileUserInfo:{base:{userId:'99'}}};
    else if(endpoint.endsWith('taskResponse')) result=[{taskName:'Collection Models',taskId:2,doneTimes:collected?1:0,vaildTimes:1}];
    else if(endpoint.endsWith('recommendv4')) result={list:[{id:fresh,userId:'50',groupName:'Public candidate',isCollection:false}]};
    else if(endpoint.endsWith('modelGroupDetail')) result={groupItem:{id:body.id,userId:body.id===priorityId?'10':body.id===normalId?'30':'50',isCollection:body.id!==fresh}};
    else if(endpoint.endsWith('modelGroupCollection')){mutations.push(body.id);collected=true;result={};}
    else assert.fail('Unexpected endpoint '+endpoint);
    return Response.json({code:0,result});
  });
  const result=await runModelAction('add_to_collection',{prioritizeFavorites:true},{ownUserId:'99',config});
  assert.equal(result.success,true);assert.equal(result.details.execution.channel,'api');
  assert.deepEqual(mutations,[fresh]);
  assert.equal(result.details.alreadyApplied.length,2);
});
