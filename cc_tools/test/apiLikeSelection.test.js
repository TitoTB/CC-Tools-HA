import test from 'node:test';
import assert from 'node:assert/strict';
import { selectApiLikeCandidate } from '../src/apiLikeSelection.js';

test('encuentra un candidato posterior y reconoce diseños antiguos por alias exacto', () => {
  const candidates = [{ id: 'first', modelGroupId: '000000000000000000000001' }, { id: 'legacy', url: 'https://www.crealitycloud.com/es/model-detail/grideo-pen-holder' }];
  const model = { id: '000000000000000000000002', urlAlias: 'grideo-pen-holder', isLike: false, userId: 'other' };
  assert.equal(selectApiLikeCandidate(candidates, [model], 'self').candidate.id, 'legacy');
  assert.equal(selectApiLikeCandidate(candidates, [{ ...model, isLike: true }], 'self'), null);
  assert.equal(selectApiLikeCandidate(candidates, [{ ...model, userId: 'self' }], 'self'), null);
  assert.equal(selectApiLikeCandidate(candidates, [{ ...model, urlAlias: 'different-model' }], 'self'), null);
});
