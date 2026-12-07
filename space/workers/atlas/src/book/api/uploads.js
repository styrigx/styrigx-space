// space/workers/atlas/src/book/api/uploads.js
// POST /api/uploads   书库的 manage 档（app.js 守卫）+ 同源（非同源 403 common.origin_denied）：开一个 R2 分片上传（init）。
// body {filename, size, sha256, format}：format ∈ epub / pdf；size 正整数且 ≤ 500 MB（超了 413 common.too_large，detail.max）；sha256 64 位十六进制。
//   参数不对 400 common.bad_params（detail.field）。
// sha256 已有 → 409 book.exists（detail {id, title}）；否则 → data {id, key}（id = uploadId，之后 parts / complete / abort 都用它；
//   key = book/files/<uuid>.<format>，uuid 就是传完以后书的 id），并记上传会话。
import { ok, fail, readJson, badParam, dbMissing, FILE_PREFIX, FILE_KEY_RE, MAX_UPLOAD_BYTES, storageEnabled, storageDisabledResponse, methodNotAllowed } from './_lib.js';
import { isSameOrigin } from '../../curio/api/_lib.js';
import { recordUploadSession } from './uploads/_sessions.js';

const SHA256_RE = /^[a-fA-F0-9]{64}$/;

export async function onRequestPost(context) {
  if (!isSameOrigin(context.request)) return fail('common.origin_denied');
  const { request, env } = context;
  const missing = dbMissing(env);
  if (missing) return missing;
  if (!storageEnabled(env)) return storageDisabledResponse();
  const { body, response } = await readJson(request);
  if (response) return response;
  const { size, sha256, format } = body || {};
  if (format !== 'epub' && format !== 'pdf') return badParam('format');
  if (!Number.isInteger(size) || size <= 0) return badParam('size');
  if (size > MAX_UPLOAD_BYTES) return fail('common.too_large', { max: MAX_UPLOAD_BYTES });
  if (!sha256 || !SHA256_RE.test(sha256)) return badParam('sha256');

  const dup = await env.D1_BOOKS.prepare('SELECT id,title FROM book_items WHERE sha256=?1').bind(sha256.toLowerCase()).first();
  if (dup) return fail('book.exists', { id: String(dup.id), title: dup.title });

  const key = `${FILE_PREFIX}${crypto.randomUUID()}.${format}`;
  if (!FILE_KEY_RE.test(key)) return fail('common.internal');
  const mpu = await env.R2_BOOKS.createMultipartUpload(key);
  await recordUploadSession(env, mpu.uploadId, mpu.key);
  return ok({ id: mpu.uploadId, key: mpu.key });
}

export function onRequest() {
  return methodNotAllowed('POST');
}
