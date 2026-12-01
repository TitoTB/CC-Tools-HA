import test from 'node:test';
import assert from 'node:assert/strict';
import { uploadCommentImage, assertCommentValidation, signImageUpload } from '../src/apiCommentImage.js';

test('sube imagen firmada, valida su URL y conserva la extensión GIF', async () => {
  const calls = [];
  const url = await uploadCommentImage({ filename: 'example.gif' }, '/images', {
    readFile: async () => Buffer.from('GIF89a'),
    post: async (endpoint, body) => {
      calls.push(endpoint);
      if (endpoint.endsWith('getAliyunInfo')) return { ok: true, result: { aliyunInfo: { accessKeyId: 'test-id', secretAccessKey: 'test-secret', sessionToken: 'test-token' } } };
      assert.equal(body.sourceType, 'comment');
      assert.match(body.images[0].imageUrl, /^https:\/\/pic2-cdn\.creality\.com\/crealityCloud\/comment\/[a-f0-9]+\.gif$/);
      return { ok: true, result: { list: null } };
    },
    fetch: async (endpoint, options) => {
      calls.push('PUT');
      assert.equal(options.method, 'PUT');
      assert.equal(options.headers['Content-Type'], 'image/gif');
      assert.equal(options.headers['x-oss-security-token'], 'test-token');
      assert.match(options.headers.Authorization, /^OSS test-id:/);
      assert.equal(options.body.toString(), 'GIF89a');
      return { ok: true };
    }
  });
  assert.match(url, /\.gif$/);
  assert.deepEqual(calls, ['/api/cxy/account/v2/getAliyunInfo', 'PUT', '/api/cxy/v2/green/image']);
});

test('un fallo de subida no valida ni devuelve una imagen publicable', async () => {
  let calls = 0;
  await assert.rejects(uploadCommentImage({ filename: 'image.png' }, '/images', {
    readFile: async () => Buffer.from('fake-image'),
    post: async () => { calls++; return { ok: true, result: { aliyunInfo: { accessKeyId: 'id', secretAccessKey: 'secret', sessionToken: 'token' } } }; },
    fetch: async () => ({ ok: false, status: 403 })
  }), /HTTP 403/);
  assert.equal(calls, 1);
});

test('rechaza contenidos no aprobados y firma la huella del fichero', () => {
  assert.doesNotThrow(() => assertCommentValidation({ ok: true, result: { list: [{ riskLevel: 'none', isPorn: false, error: '' }] } }, 'texto'));
  assert.doesNotThrow(() => assertCommentValidation({ ok: true, result: { list: [{ riskLevel: 'pass', isPorn: false, error: '' }] } }, 'texto'));
  assert.throws(() => assertCommentValidation({ ok: true, result: { list: [{ riskLevel: 'block' }] } }, 'imagen'), /no aprobó/);
  assert.throws(() => assertCommentValidation({ ok: false }, 'texto'), /No se pudo validar/);
  const headers = signImageUpload(Buffer.from('hello'), 'image/png', 'crealityCloud/comment/test.png', { accessKeyId: 'id', secretAccessKey: 'secret', sessionToken: 'token' }, new Date('2026-11-30T10:00:00Z'));
  assert.equal(headers['Content-MD5'], 'XUFAKrxLKna5cZ2REBfFkg==');
  assert.equal(headers.Date, 'Mon, 30 Nov 2026 10:00:00 GMT');
});
