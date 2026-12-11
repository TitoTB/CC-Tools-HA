import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

test('persiste el ID API resuelto sin alterar el UUID local ni las acciones realizadas', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cctools-identity-'));
  const previous = process.env.CCTOOLS_DATA_DIR;
  process.env.CCTOOLS_DATA_DIR = dataDir;
  try {
    const storage = await import('../src/storage.js');
    const { record: design } = await storage.appendDesign({ title: 'Identidad antigua', url: 'https://www.crealitycloud.com/es/model-detail/legacy-identity',
      likeCompleted: true, collectionActionState: 'ambiguous', boostCount: 2 });
    const modelGroupId = 'a'.repeat(24);
    await storage.updateDesignMetadata(design.id, { modelGroupId, ownerUserId: '456' }, '123');
    const saved = (await storage.readDesigns()).find(item => item.id === design.id);
    assert.equal(saved.modelGroupId, modelGroupId);
    assert.equal(saved.ownerUserId, '456');
    assert.equal(saved.likeCompleted, true);
    assert.equal(saved.collectionActionState, 'ambiguous');
    assert.equal(saved.boostCount, 2);
    await storage.updateDesignMetadata(design.id, { modelGroupId: 'legacy-identity' }, '123');
    assert.equal((await storage.readDesigns()).find(item => item.id === design.id).modelGroupId, modelGroupId);
  } finally {
    if (previous === undefined) delete process.env.CCTOOLS_DATA_DIR;
    else process.env.CCTOOLS_DATA_DIR = previous;
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});
