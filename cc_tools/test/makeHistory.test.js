import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createMakeHistory, makePreparationKey } from '../src/makeHistory.js';

const row = { modelGroupId: 'a'.repeat(24), profileId: 'b'.repeat(24) };

test('preparation cache survives restart and separates reservations, accounts and printer settings', async t => {
  const {directory,history}=await setup(t),prepared={...row,plateIndex:1,printTime:1000,layerHeight:0.16};
  await history.rememberPreparation('42',prepared,'printer-a','MAKE_DURATION_OUT_OF_RANGE');
  const saved=await createMakeHistory(directory).read('42'),key=makePreparationKey(prepared,'printer-a');
  assert.equal(saved.preparations[key].code,'MAKE_DURATION_OUT_OF_RANGE');
  assert.ok(saved.preparations[key].expiresAt>Date.now()); assert.deepEqual(saved.designs,{});
  assert.equal(saved.preparations[makePreparationKey(prepared,'printer-b')],undefined);
  assert.equal(saved.preparations[makePreparationKey({...prepared,printTime:2000},'printer-a')],undefined);
  assert.equal((await history.read('99')).preparations,undefined);
  const file=path.join(directory,'make-history.json'),state=JSON.parse(await fs.readFile(file,'utf8'));
  state.accounts['42'].preparations[key].expiresAt=0;await fs.writeFile(file,JSON.stringify(state));
  await history.rememberPreparation('42',{...prepared,profileId:'c'.repeat(24)},'printer-a','FLOWSLICER_PROFILE_INCOMPATIBLE');
  assert.equal((await history.read('42')).preparations[key],undefined);
});
async function setup(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-make-history-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return { directory, history: createMakeHistory(directory) };
}
test('history survives restarts, shares exclusions across printers, and separates user accounts', async t => {
  const { directory, history } = await setup(t);
  const token = await history.reserve('42', row); assert.ok(token);
  await history.setCatalogPage('42', 9);
  const restarted = createMakeHistory(directory);
  assert.ok((await restarted.read('42')).designs[row.modelGroupId]);
  assert.equal((await restarted.read('42')).catalogPage, 9);
  assert.equal(await restarted.reserve('42', { ...row, profileId: 'c'.repeat(24) }), null);
  assert.ok(await restarted.reserve('99', row));
  await restarted.releaseRejected('42', row.modelGroupId, 'wrong-token');
  assert.ok((await restarted.read('42')).designs[row.modelGroupId]);
  await restarted.releaseRejected('42', row.modelGroupId, token);
  assert.equal((await restarted.read('42')).designs[row.modelGroupId], undefined);
});
test('concurrent reservations cannot admit a duplicate design', async t => {
  const { history } = await setup(t);
  const results = await Promise.all([history.reserve('42', row), history.reserve('42', row)]);
  assert.equal(results.filter(Boolean).length, 1);
});
test('corrupted history must not silently become empty', async t => {
  const { directory, history } = await setup(t);
  await fs.writeFile(path.join(directory, 'make-history.json'), '{ broken');
  await assert.rejects(history.read('42'), { code: 'MAKE_HISTORY_UNAVAILABLE' });
  await assert.rejects(history.reserve('42', row), { code: 'MAKE_HISTORY_UNAVAILABLE' });
  await fs.writeFile(path.join(directory, 'make-history.json'), JSON.stringify({ version: 1, accounts: { 42: { designs: { [row.modelGroupId]: null } } } }));
  await assert.rejects(history.read('42'), { code: 'MAKE_HISTORY_UNAVAILABLE' });
});
