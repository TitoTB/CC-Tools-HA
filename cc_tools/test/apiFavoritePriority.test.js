import test from 'node:test';
import assert from 'node:assert/strict';
import { orderApiDiscoveryModels } from '../src/apiDesignDiscovery.js';

test('ordena favoritos antes de recomendaciones, resuelve alias y elimina duplicados', () => {
  const first = { id: 'a', urlAlias: 'general' };
  const favorite = { id: 'b', urlAlias: 'favorite' };
  const result = orderApiDiscoveryModels([first, favorite, favorite], [{ url: 'https://www.crealitycloud.com/es/model-detail/favorite' }]);
  assert.deepEqual(result.models.map((item) => item.id), ['b', 'a']);
  assert.equal(result.unresolved.length, 0);
  assert.equal(orderApiDiscoveryModels([first], [{ modelGroupId: 'missing' }]).unresolved.length, 1);
  assert.deepEqual(orderApiDiscoveryModels([first, favorite], []).models, [first, favorite]);
});
