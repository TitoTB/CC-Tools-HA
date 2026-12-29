import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-design-make-'));
process.env.CCTOOLS_DATA_DIR = directory;
const { recordDesignMakeRating, readDesigns, appendDesign, appendRun, reconcileDesignActionHistory, excludeDesign } = await import('../src/storage.js');
after(() => fs.rm(directory, { recursive:true, force:true }));
const group = 'a'.repeat(24), profile = 'b'.repeat(24);
const entry = { printId:'first-print',flowSlicer:{modelGroupId:group,profileId:profile,title:'Cassette',url:`https://www.crealitycloud.com/es/model-detail/cassette?profileId=${profile}`,authorUserId:'123',author:'Designer'},
  flowRating:{status:'published',score:5,attemptedAt:'2026-12-28T15:00:00Z'} };

test('guarda una valoración en Diseños sin inventar una descarga, comentario o recompensa y sin duplicados', async () => {
  for (const status of ['waiting','unconfirmed','unavailable']) {
    assert.equal(await recordDesignMakeRating({...entry,flowRating:{status}}),false);
  }
  assert.equal((await readDesigns()).length,0);
  assert.equal(await recordDesignMakeRating(entry),true);
  const design=(await readDesigns())[0];
  assert.equal(design.title,'Cassette');assert.equal(design.makeScore,5);assert.equal(design.makeCompleted,true);
  assert.equal(design.indexedOnly,true);assert.equal(design.downloadedAt,'');assert.equal(design.downloadVerified,false);
  assert.equal(design.commentCompleted,false);assert.equal(design.rewardStatus,'unverified');
  assert.equal(await recordDesignMakeRating(entry),false);
  assert.equal((await readDesigns())[0].makeRatings.length,1);
});

test('conserva los datos de descarga y une otros perfiles del mismo modelo a su historial de valoraciones', async () => {
  await appendDesign({title:'Cassette descargado',url:entry.flowSlicer.url,downloadVerified:true,downloadedAt:'2026-12-27T09:00:00Z'});
  await recordDesignMakeRating({...entry,printId:'second-print',flowSlicer:{...entry.flowSlicer,profileId:'c'.repeat(24),url:entry.flowSlicer.url.replace(profile,'c'.repeat(24))},flowRating:{status:'already-rated'},finishedAt:'2026-12-28T16:00:00Z'});
  const designs=await readDesigns();assert.equal(designs.length,1);
  assert.equal(designs[0].downloadVerified,true);assert.equal(designs[0].indexedOnly,false);
  assert.equal(designs[0].makeRatings.length,2);assert.equal(designs[0].makeScore,null);
  assert.equal(designs[0].makeRatings.find(r=>r.printId==='first-print').score,5);
});

test('recupera valoraciones confirmadas de logs anteriores, respeta exclusiones y no duplica al reiniciar', async () => {
  const past={...entry,printId:'historic-print',flowSlicer:{...entry.flowSlicer,modelGroupId:'d'.repeat(24),url:'https://www.crealitycloud.com/es/model-detail/another',title:'Another'}};
  await appendRun({taskId:'finishPrint',status:'success',details:past,finishedAt:'2026-12-28T16:00:00Z'});
  await reconcileDesignActionHistory();
  const before=await readDesigns(), restored=before.find(d=>d.modelGroupId==='d'.repeat(24));
  assert.ok(restored);assert.equal(restored.makeCompleted,true);
  await reconcileDesignActionHistory();
  assert.equal((await readDesigns()).find(d=>d.id===restored.id).makeRatings.length,1);
  await excludeDesign(restored.id);await reconcileDesignActionHistory();
  assert.equal((await readDesigns()).some(d=>d.id===restored.id),false);
});
