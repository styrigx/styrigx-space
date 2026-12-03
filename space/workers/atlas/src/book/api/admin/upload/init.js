// space/workers/atlas/src/book/api/admin/upload/init.js
// POST /api/admin/upload/init   书库的 manage 档（app.js 守卫）+ 同源（非同源 403 origin）：开一个 R2 分片上传。
// body {filename, size, sha256, format}：format ∈ epub / pdf；size 正整数且 ≤ 500 MB（超了 413 too-large）；sha256 64 位十六进制。
// sha256 已有 → 409 {ok:false, exists:true, book:{id,title}}；否则 → {uploadId, key}（key = book/files/<uuid>.<format>），并记上传会话。
import { json, err, readJson, FILE_PREFIX, FILE_KEY_RE, MAX_UPLOAD_BYTES, storageEnabled, storageDisabledResponse } from '../../_lib.js';
import { methodNotAllowed, isSameOrigin } from '../../../../curio/api/_lib.js';
import { recordUploadSession } from './_sessions.js';

const SHA256_RE = /^[a-fA-F0-9]{64}$/;

export async function onRequestPost(context) {
  if (!isSameOrigin(context.request)) return err('origin', 403);
  const { request, env } = context;
  if (!env || !env.D1_BOOKS) return err('server', 503);
  if (!storageEnabled(env)) return storageDisabledResponse();
  const { body, response } = await readJson(request);
  if (response) return response;
  const { size, sha256, format } = body || {};
  if (format !== 'epub' && format !== 'pdf') return err('invalid-format', 400);
  if (!Number.isInteger(size) || size <= 0) return err('invalid-size', 400);
  if (size > MAX_UPLOAD_BYTES) return err('too-large', 413);
  if (!sha256 || !SHA256_RE.test(sha256)) return err('invalid-sha256', 400);

  const dup = await env.D1_BOOKS.prepare('SELECT id,title FROM book_items WHERE sha256=?1').bind(sha256.toLowerCase()).first();
  if (dup) return json({ ok: false, exists: true, book: { id: dup.id, title: dup.title } }, 409);

  const key = `${FILE_PREFIX}${crypto.randomUUID()}.${format}`;
  if (!FILE_KEY_RE.test(key)) return err('internal', 500);
  const mpu = await env.R2_BOOKS.createMultipartUpload(key);
  await recordUploadSession(env, mpu.uploadId, mpu.key);
  return json({ uploadId: mpu.uploadId, key: mpu.key });
}

export function onRequest() {
  return methodNotAllowed('POST');
}
