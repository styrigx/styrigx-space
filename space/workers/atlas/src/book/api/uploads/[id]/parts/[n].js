// space/workers/atlas/src/book/api/uploads/[id]/parts/[n].js
// PUT /api/uploads/<id>/parts/<n>   书库的 manage 档（app.js 守卫）+ 同源（非同源 403 common.origin_denied）+ 上传会话（../../_sessions.js）：传第 n 片。
// body 是分片二进制。n 为 1–10000（不对 400 common.bad_params，detail.field 'n'）；n=1 时校验文件魔数（PDF 须 %PDF，EPUB 须 PK\x03\x04），
//   不符 → 400 book.bad_file_magic（detail.bytes），并中止整个上传。
// 空 body → 400 book.empty_part（会话保留，可重传，不中止）。
// R2 uploadPart 抛错 → 500 book.storage_error（真实错误只进日志），中止上传、删会话；其他意外 → 500 common.internal，同样中止。
// 成功 → data {etag}。
import { ok, fail, badParam, idParam, dbMissing, storageEnabled, storageDisabledResponse, methodNotAllowed } from '../../../_lib.js';
import { isSameOrigin } from '../../../../../curio/api/_lib.js';
import { lookupUploadSession, abortAndClear } from '../../_sessions.js';

const TAG = '[book-upload-part]';

function checkMagic(buf, format) {
  if (buf.byteLength < 4) return false;
  const b = new Uint8Array(buf.slice(0, 4));
  if (format === 'pdf') return b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46; // %PDF
  return b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04; // PK\x03\x04
}

export async function onRequestPut(context) {
  if (!isSameOrigin(context.request)) return fail('common.origin_denied');
  const { request, env } = context;
  const missing = dbMissing(env);
  if (missing) return missing;
  const uploadId = idParam(context);
  const rawN = context.params && context.params.n;
  const partNumber = /^\d{1,5}$/.test(String(rawN)) ? Number(rawN) : NaN;
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000) return badParam('n');

  const sess = await lookupUploadSession(env, uploadId);
  if (sess.response) return sess.response;
  const key = sess.key;

  try {
    if (!storageEnabled(env)) return storageDisabledResponse();
    const format = key.endsWith('.pdf') ? 'pdf' : 'epub';
    const buf = await request.arrayBuffer();
    if (buf.byteLength === 0) {
      console.error(TAG, 'part-body-empty', 'partNumber=' + partNumber);
      return fail('book.empty_part');
    }
    if (partNumber === 1 && !checkMagic(buf, format)) {
      await abortAndClear(env, key, uploadId, TAG);
      console.error(TAG, 'invalid-file-magic', 'bytes=' + buf.byteLength, 'format=' + format);
      return fail('book.bad_file_magic', { bytes: buf.byteLength });
    }
    let part;
    try {
      part = await env.R2_BOOKS.resumeMultipartUpload(key, uploadId).uploadPart(partNumber, buf);
    } catch (e) {
      console.error(TAG, 'part-r2-error', e && e.name, e && e.message);
      await abortAndClear(env, key, uploadId, TAG);
      return fail('book.storage_error');
    }
    return ok({ etag: part.etag });
  } catch (e) {
    console.error(TAG, e && e.name, e && e.message);
    await abortAndClear(env, key, uploadId, TAG);
    return fail('common.internal');
  }
}

export function onRequest() {
  return methodNotAllowed('PUT');
}
