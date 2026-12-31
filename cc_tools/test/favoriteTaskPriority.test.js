import test from 'node:test';
import assert from 'node:assert/strict';
import { orderTaskCandidates, orderBoostRounds, selectionAudit, deferredSelectionAuthors, selectionGroup } from '../src/favoriteTaskPriority.js';
import { selectPriorityDownloadCandidates } from '../src/modelDownloadTask.js';
import { prioritizedCommentCandidates } from '../src/modelCommentTask.js';
import { readMakeFavoriteCatalog } from '../src/makeFavoriteCatalog.js';

const config = () => ({crealityProfile:{userId:'99'},crealityFavorites:[{userId:'10'},{userId:'20'},{userId:'30'},{userId:'40'}],
  community:{enabled:true,profiles:[{userId:'10',priority:true},{userId:'20',priority:true},{userId:'30',priority:false},{userId:'40',priority:false}]}});
const row = (author,id,extra={}) => ({id,ownerUserId:author,favoriteProfileId:author,title:id,url:`https://www.crealitycloud.com/es/model-detail/${id}`,
  favoriteActive:author!=='50',indexedOnly:true,...extra});

test('all ordinary task fields exhaust priority authors, other favorites and public in that order, alternating authors',()=>{
  const rows=[row('30','normal'),row('50','public'),row('10','a1'),row('10','a2'),row('20','b1'),row('40','other')];
  for(const field of ['', 'likeCompleted','collectionCompleted','commentCompleted']) {
    assert.deepEqual(orderTaskCandidates(rows,config(),field).map(p=>p.id),['a1','b1','a2','normal','other','public']);
  }
  assert.deepEqual(orderTaskCandidates(rows,config(),'',rows,{preferFavorites:false}),rows);
  const c=config();c.community.enabled=false;
  assert.notEqual(selectionGroup(c,rows[2]),'priority');
});

test('download and comment selectors preserve eligibility while applying live priority',()=>{
  const rows=[row('30','normal'),row('10','priority'),row('20','done',{indexedOnly:false,commentCompleted:true}),row('99','own')];
  assert.deepEqual(selectPriorityDownloadCandidates(rows,true,'99',config()).map(p=>p.id),['priority','normal']);
  assert.deepEqual(selectPriorityDownloadCandidates(rows,false,'99',config()),[]);
  const pending=rows.filter(p=>!p.commentCompleted&&p.ownerUserId!=='99');
  assert.deepEqual(prioritizedCommentCandidates(pending,rows,true,()=>0,config()).map(p=>p.id),['priority','normal']);
  const changed=config();changed.community.profiles[0].priority=false;changed.community.profiles[2].priority=true;
  assert.equal(orderTaskCandidates(pending,changed)[0].id,'normal');
});

test('boost rounds survive reconstruction and count manual boosts, giving each favorite author one turn before repeating',()=>{
  const designs=[row('30','c'),row('10','a1'),row('10','a2'),row('40','d'),row('20','b'),row('50','public')];
  const sequence=[];
  for(let turn=0;turn<8;turn++) {
    const restored=JSON.parse(JSON.stringify(designs));
    const next=orderBoostRounds(restored,restored,config())[0];
    sequence.push(next.ownerUserId);
    // Both API and browser, manual and scheduled boosts use this persisted count.
    const saved=designs.find(p=>p.id===next.id);saved.boostCount=(saved.boostCount||0)+1;saved.boostLastAt=new Date(1000+turn).toISOString();
  }
  assert.deepEqual(sequence,['10','20','30','40','10','20','30','40']);
  assert.equal(orderBoostRounds(designs,designs,config()).some(p=>p.id==='public'),false);
  assert.equal(designs.find(p=>p.id==='a1').boostCount,1);
  assert.equal(designs.find(p=>p.id==='a2').boostCount,1);
});

test('failed authors retain their score, yield during retry delay and become first again after it expires',()=>{
  const now=Date.parse('2027-01-02T10:00:00Z');
  const rows=[row('10','priority'),row('30','other')];
  const runs=[{taskId:'modelLikes',status:'failed',finishedAt:new Date(now).toISOString(),details:{selectionOrigins:[{userId:'10',outcome:'failed'}]}}];
  assert.deepEqual(orderTaskCandidates(rows,config(),'',rows,{runs,taskId:'modelLikes',now:now+60000}).map(p=>p.id),['other']);
  assert.equal(orderTaskCandidates(rows,config(),'',rows,{runs,taskId:'modelLikes',now:now+600001})[0].id,'priority');
  assert.equal(deferredSelectionAuthors(runs,'comments',now).size,0);
});

test('audit resolves failed URLs, deduplicates boosts, and consumed boosts remain executed if the lottery fails',()=>{
  const design=row('10','priority');
  assert.deepEqual(selectionAudit({failures:[{url:design.url,error:'test'}]},config(),[design]).map(p=>[p.group,p.userId,p.outcome]),[['priority','10','failed']]);
  const origins=selectionAudit({boostConsumed:true,acted:[design],boosted:[design],failures:[{url:design.url}]},config(),[design]);
  assert.equal(origins.filter(p=>p.outcome==='executed'&&p.title===design.title).length>=1,true);
  assert.equal(origins.some(p=>p.outcome==='failed'),false);
  assert.equal(selectionAudit({makeSelection:{authorUserId:'30'},file:{name:'model.gcode'}},config())[0].group,'favorites');
});

test('a single unreadable Make author is deferred without being declared empty or hiding healthy authors',async()=>{
  const calls=[];
  const available=await readMakeFavoriteCatalog('printer',{config:config(),catalog:async(device,options)=>{
    const author=options.config.crealityFavorites[0];calls.push(author.userId);
    if(author.userId==='10')throw Object.assign(new Error('Temporary catalog error'),{code:'FAVORITE_PRINT_CATALOG_INVALID'});
    return {rows:[{authorUserId:author.userId}]};
  }});
  assert.deepEqual(calls,['10','20','30','40']);
  assert.deepEqual(available.rows.map(p=>p.authorUserId),['20','30','40']);
  assert.equal(available.deferredAuthors[0].userId,'10');
  await assert.rejects(readMakeFavoriteCatalog('printer',{config:config(),catalog:async()=>{throw Object.assign(new Error('Session expired'),{code:'LOGIN_REQUIRED'});}}),{code:'LOGIN_REQUIRED'});
});
