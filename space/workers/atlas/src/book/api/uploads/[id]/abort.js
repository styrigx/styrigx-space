// space/workers/atlas/src/book/api/uploads/[id]/abort.js
// POST /api/uploads/<id>/abort   书库的 manage 档（app.js 守卫）+ 同源（非同源 403 common.origin_denied）+ 上传会话（../_sessions.js）：取消分片上传。
// 不要 body → data {id}。幂等：R2 里这个上传已经没了也算成功（真实错误只进日志）；会话不在 404 book.upload_not_found。意外 → 500 common.internal。
import { ok, fail, idParam, dbMissing, storageEnabled, storageDisabledResponse, methodNotAllowed } from '../../_lib.js';
import { isSameOrigin } from '../../../../curio/api/_lib.js';
import { lookupUploadSession, clearUploadSession } from '../_sessions.js';

const TAG = '[book-upload-abort]';

export async function onRequestPost(context) {
  if (!isSameOrigin(context.request)) return fail('common.origin_denied');
  const { env } = context;
  const missing = dbMissing(env);
  if (missing) return missing;
  const uploadId = idParam(context);
  const sess = await lookupUploadSession(env, uploadId);
  if (sess.response) return sess.response;
  if (!storageEnabled(env)) return storageDisabledResponse();
  try {
    try {
      await env.R2_BOOKS.resumeMultipartUpload(sess.key, uploadId).abort();
    } catch (e) {
      console.error(TAG, 'abort', e && e.name, e && e.message);
    }
    await clearUploadSession(env, uploadId);
    return ok({ id: uploadId });
  } catch (e) {
    console.error(TAG, e && e.name, e && e.message);
    return fail('common.internal');
  }
}

export function onRequest() {
  return methodNotAllowed('POST');
}
