import test from 'node:test';
import assert from 'node:assert/strict';
import { readApiFavorite, scanApiFavorite } from '../src/apiFavorites.js';

test('resuelve alias con identidad comprobada y rechaza otro usuario', async () => {
  const post = async (_path, body) => {
    assert.equal(body.userAlias, 'maker');
    return { ok: true, result: { userInfo: { userId: 123, userAlias: 'maker', nickName: 'Maker', userAvatar: 'https://pic2-cdn.creality.com/avatar/example' } } };
  };
  assert.equal((await readApiFavorite({ handle: '@maker' }, post)).userId, '123');
  assert.equal(await readApiFavorite({ userId: '456' }, async () => ({ ok: true, result: { userInfo: { userId: 123, nickName: 'Other' } } })), null);
});

test('solo confirma vacío ante una lista vacía con count cero', async () => {
  const identity = { userId: '123', name: 'Maker', profileUrl: 'https://www.crealitycloud.com/es/user/123' };
  const scan = await scanApiFavorite(identity, async () => ({ ok: true, result: { list: [], count: 0 } }));
  assert.equal(scan.emptyConfirmed, true);
  assert.equal(scan.complete, true);
  assert.equal(await scanApiFavorite(identity, async () => ({ ok: false })), null);
  assert.equal(await scanApiFavorite(identity, async () => ({ ok: true, result: { list: [], count: 2 } })), null);
});

test('rechaza diseños que pertenecen a otro perfil', async () => {
  const scan = await scanApiFavorite({ userId: '123' }, async () => ({ ok: true, result: { list: [{ id: '000000000000000000000001', userId: 456 }], count: 1 } }));
  assert.equal(scan, null);
});
