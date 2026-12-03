// space/workers/atlas/src/book/api/admin/upload/part.js
// POST /api/admin/upload/part?uploadId=&key=&partNumber=   书库的 manage 档（app.js 守卫）+ 同源（非同源 403 origin）+ 上传会话（_sessions.js）：传一个分片。
// body 是分片二进制。partNumber 1–10000；partNumber=1 时校验文件魔数（PDF 须 %PDF，EPUB 须 PK\x03\x04），
//   不符 → 400 {error:'invalid-file-magic', detail:{bytes}}，并中止整个上传。
// 空 body → 400 part-body-empty（会话保留，可重传，不中止）。
// R2 uploadPart 抛错 → 500 part-r2-error（真实错误只进日志），中止上传、删会话；其他意外 → 500 part-failed，同样中止。
// 成功 → {etag}。
import { json, err, FILE_KEY_RE, storageEnabled, storageDisabledResponse } from '../../_lib.js';
import { methodNotAllowed, isSameOrigin } from '../../../../curio/api/_lib.js';
import { verifyUploadSession, abortAndClear } from './_sessions.js';

const TAG = '[book-upload-part]';

function checkMagic(buf, format) {
  if (buf.byteLength < 4) return false;
  const b = new Uint8Array(buf.slice(0, 4));
  if (format === 'pdf') return b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46; // %PDF
  return b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04; // PK\x03\x04
}

export async function onRequestPost(context) {
  if (!isSameOrigin(context.request)) return err('origin', 403);
  const { request, env } = context;
  if (!env || !env.D1_BOOKS) return err('server', 503);
  const q = new URL(request.url).searchParams;
  const uploadId = q.get('uploadId');
  const key = q.get('key');
  const partNumber = parseInt(q.get('partNumber') || '', 10);
  if (!uploadId) return err('missing-upload-id', 400);
  if (!key || !FILE_KEY_RE.test(key)) return err('invalid-key', 400);
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000) return err('invalid-part-number', 400);

  const { response: sessResp } = await verifyUploadSession(env, uploadId, key);
  if (sessResp) return sessResp;

  try {
    if (!storageEnabled(env)) return storageDisabledResponse();
    const format = key.endsWith('.pdf') ? 'pdf' : 'epub';
    const buf = await request.arrayBuffer();
    if (buf.byteLength === 0) {
      console.error(TAG, 'part-body-empty', 'partNumber=' + partNumber);
      return err('part-body-empty', 400);
    }
    if (partNumber === 1 && !checkMagic(buf, format)) {
      await abortAndClear(env, key, uploadId, TAG);
      console.error(TAG, 'invalid-file-magic', 'bytes=' + buf.byteLength, 'format=' + format);
      return json({ ok: false, error: 'invalid-file-magic', detail: { bytes: buf.byteLength } }, 400);
    }
    let part;
    try {
      part = await env.R2_BOOKS.resumeMultipartUpload(key, uploadId).uploadPart(partNumber, buf);
    } catch (e) {
      console.error(TAG, 'part-r2-error', e && e.name, e && e.message);
      await abortAndClear(env, key, uploadId, TAG);
      return err('part-r2-error', 500);
    }
    return json({ etag: part.etag });
  } catch (e) {
    console.error(TAG, e && e.name, e && e.message);
    await abortAndClear(env, key, uploadId, TAG);
    return err('part-failed', 500);
  }
}

export function onRequest() {
  return methodNotAllowed('POST');
}
