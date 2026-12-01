import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFavoriteProfileUrl, normalizeFavoriteProfiles } from '../src/favoriteProfiles.js';

test('admite alias con y sin model y conserva los identificadores numéricos', () => {
  for (const suffix of ['/', '/model', '']) {
    const parsed = parseFavoriteProfileUrl(`https://www.crealitycloud.com/es/user/@la_r3d${suffix}`);
    assert.equal(parsed.handle, '@la_r3d');
    assert.equal(parsed.userId, '');
    assert.equal(parsed.profileUrl, 'https://www.crealitycloud.com/es/user/@la_r3d');
  }
  assert.equal(parseFavoriteProfileUrl('https://www.crealitycloud.com/es/user/123/model').userId, '123');
  assert.equal(parseFavoriteProfileUrl('https://evil.example/es/user/@la_r3d'), null);
  assert.equal(parseFavoriteProfileUrl('https://www.crealitycloud.com/es/user/@/model'), null);
  assert.equal(normalizeFavoriteProfiles([{ profileUrl: 'https://www.crealitycloud.com/es/user/@la_r3d' }]).length, 1);
});
