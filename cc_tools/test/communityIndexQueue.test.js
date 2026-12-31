import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
const directory=await fs.mkdtemp(path.join(os.tmpdir(),'cc-community-index-'));
process.env.CCTOOLS_DATA_DIR=directory;
const {readConfig,writeConfig}=await import('../src/storage.js');
const {rememberApiSession,clearApiSession}=await import('../src/apiSession.js');
const {queueConfiguredFavoriteSyncs}=await import('../src/favoriteModelIndex.js');
after(async()=>{clearApiSession();await fs.rm(directory,{recursive:true,force:true});});

test('all newly received authors enqueue immediately, deduplicate and scan serially',async t=>{
 const config=await readConfig(),stamp=new Date().toISOString();
 config.setup.assistantCompleted=true;
 config.crealityProfile={userId:'42',name:'Own'};
 config.crealityFavorites=config.crealityFavorites.map(p=>({...p,indexStatus:'empty',indexedAt:stamp,fullIndexedAt:stamp}));
 config.community={enabled:true,status:'active',profileId:'42',profiles:[100,101,102,103,104].map(id=>({userId:String(id),name:'Author '+id,indexStatus:'pending'}))};
 await writeConfig(config);
 rememberApiSession({__cxy_token_:'test-token',__cxy_uid_:'42'});
 let active=0,maximum=0;const scans=[];
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  active++;maximum=Math.max(maximum,active);
  try{
   await pause(5);
   const endpoint=new URL(url).pathname,body=JSON.parse(options.body);let result;
   if(endpoint.endsWith('getOtherInfo'))result={userInfo:{userId:body.userId,nickName:'Author '+body.userId}};
   else if(endpoint.endsWith('listSharePage')){scans.push(body.userId);result={count:0,list:[]};}
   else assert.fail('Unexpected endpoint '+endpoint);
   return Response.json({code:0,result});
  }finally{active--;}
 });
 await queueConfiguredFavoriteSyncs();
 await queueConfiguredFavoriteSyncs();
 // This includes persisted writes for five authors; busy Windows hosts can
 // exceed five seconds without indicating a queue or ordering failure.
 const deadline=Date.now()+30000;
 while(Date.now()<deadline){
  const c=await readConfig();
  if(c.community.profiles.every(p=>p.indexStatus==='empty'&&p.fullIndexedAt))break;
  await pause(10);
 }
 assert.deepEqual(scans.sort((a,b)=>a-b),[100,101,102,103,104]);
 assert.equal(maximum,1);
 assert.ok((await readConfig()).community.profiles.every(p=>p.indexStatus==='empty'&&p.fullIndexedAt));
 await queueConfiguredFavoriteSyncs();
 assert.equal(scans.length,5);
});
