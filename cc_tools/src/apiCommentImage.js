import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { apiPost } from './apiSession.js';
import { summarizeApiResponse } from './apiDiagnostics.js';

export function signImageUpload(bytes, mime, key, credentials, now = new Date()) {
  const date = now.toUTCString();
  const md5 = crypto.createHash('md5').update(bytes).digest('base64');
  const token = credentials.sessionToken;
  const canonical = `PUT\n${md5}\n${mime}\n${date}\nx-oss-security-token:${token}\n/pic2-creality/${key}`;
  const signature = crypto.createHmac('sha1', credentials.secretAccessKey).update(canonical).digest('base64');
  return { Date: date, 'Content-Type': mime, 'Content-MD5': md5, 'x-oss-security-token': token, Authorization: `OSS ${credentials.accessKeyId}:${signature}` };
}

export async function uploadCommentImage(image, directory, dependencies = {}) {
  const post = dependencies.post || apiPost;
  const readFile = dependencies.readFile || fs.readFile;
  const request = dependencies.fetch || globalThis.fetch;
  const extension = path.extname(String(image?.filename || '')).toLowerCase();
  const mime = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp' }[extension];
  if (!mime) throw new Error('Formato de imagen no compatible con la subida API.');
  const bytes = await readFile(path.join(directory, path.basename(image.filename)));
  if (!bytes.length || bytes.length > 20 * 1024 * 1024) throw new Error('La imagen debe ocupar entre 1 byte y 20 MB para la subida API.');
  const authorization = await post('/api/cxy/account/v2/getAliyunInfo', {});
  const credentials = authorization.result?.aliyunInfo;
  if (!authorization.ok || !credentials?.accessKeyId || !credentials?.secretAccessKey || !credentials?.sessionToken) throw new Error('No se pudo obtener la autorización temporal de subida.');
  const key = `crealityCloud/comment/${crypto.randomUUID().replaceAll('-', '')}${extension}`;
  let response;
  try {
    response = await request(`https://pic2-creality.oss-us-east-1.aliyuncs.com/${key}`, {
      method: 'PUT', headers: signImageUpload(bytes, mime, key, credentials), body: bytes,
      signal: AbortSignal.timeout(60000), redirect: 'error'
    });
  } catch { throw new Error('No se pudo confirmar la subida de la imagen. El comentario no se publicó.'); }
  if (!response.ok) throw new Error(`La subida de imagen devolvió HTTP ${response.status}. El comentario no se publicó.`);
  const url = `https://pic2-cdn.creality.com/${key}`;
  const validation = await post('/api/cxy/v2/green/image', { sourceType: 'comment', images: [{ dataId: `uploadModelImages${Date.now()}`, imageUrl: url }] });
  assertCommentValidation(validation, 'imagen');
  return url;
}

export function assertCommentValidation(response, kind) {
  if (!response.ok) throw validationError('COMMENT_VALIDATION_UNAVAILABLE', `No se pudo validar el contenido del comentario (${kind}).`, response, kind);
  const list = response.result?.list;
  if (list !== null && list !== undefined && !Array.isArray(list)) throw validationError('COMMENT_VALIDATION_FORMAT_UNKNOWN', `Validación de ${kind} no reconocida.`, response, kind);
  if ((list || []).some((item) => item.error || item.isPorn === true || (item.riskLevel && !['pass', 'none'].includes(String(item.riskLevel).toLowerCase())))) throw validationError('COMMENT_CONTENT_REJECTED', `Creality Cloud no aprobó el contenido del comentario (${kind}).`, response, kind);
}

function validationError(code, message, response, kind) {
  const checks = Array.isArray(response.result?.list) ? response.result.list.slice(0, 10).map(item => ({
    riskLevel: String(item.riskLevel || '').slice(0, 80), isPorn: item.isPorn === true,
    error: typeof item.error === 'number' || typeof item.error === 'boolean' ? item.error : Boolean(item.error)
  })) : [];
  const api = summarizeApiResponse(response, kind === 'texto' ? '/api/cxy/v2/green/content' : '/api/cxy/v2/green/image');
  const technical = JSON.stringify({ kind, responseCode: api.responseCode, reason: api.reason, httpStatus: api.httpStatus, checks, api });
  return Object.assign(new Error(message), { code, category: 'validation', technical });
}
