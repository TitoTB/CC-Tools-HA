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

test('confirma el catálogo accesible vacío incluso si count incluye diseños filtrados', async () => {
  const identity = { userId: '123', name: 'Maker', profileUrl: 'https://www.crealitycloud.com/es/user/123' };
  const scan = await scanApiFavorite(identity, async () => ({ ok: true, result: { list: [], count: 0 } }));
  assert.equal(scan.emptyConfirmed, true);
  assert.equal(scan.complete, true);
  assert.equal(await scanApiFavorite(identity, async () => ({ ok: false })), null);
  assert.equal((await scanApiFavorite(identity, async () => ({ ok: true, result: { list: [], count: 2 } }))).emptyConfirmed, true);
});

test('rechaza diseños que pertenecen a otro perfil', async () => {
  const scan = await scanApiFavorite({ userId: '123' }, async () => ({ ok: true, result: { list: [{ id: '000000000000000000000001', userId: 456 }], count: 1 } }));
  assert.equal(scan, null);
});

test('el catálogo comunitario termina en la página vacía aunque count incluya diseños ocultos', async () => {
  const calls = [];
  const result = await scanApiFavorite({ userId: '123' }, async (_endpoint, body) => {
    calls.push(body.page);
    return { ok: true, result: { count: 25, list: body.page < 3 ? Array.from({ length: 12 }, (_, i) => ({ id: (body.page * 12 + i).toString(16).padStart(24, '0'), userId: 123 })) : [] } };
  });
  assert.equal(result.complete, true); assert.equal(result.emptyConfirmed, false); assert.equal(result.models.length, 24);
  assert.deepEqual(calls, [1,2,3]);
});

test('rechaza la paginación repetida sin borrar el índice anterior', async () => {
  let calls = 0;
  const result = await scanApiFavorite({ userId: '123' }, async () => { calls++; return { ok: true, result: { count: 25, list: [{ id: 'a'.repeat(24), userId: 123 }] } }; });
  assert.equal(result, null); assert.equal(calls, 2);
});
