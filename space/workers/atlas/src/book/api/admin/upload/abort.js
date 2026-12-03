// space/workers/atlas/src/book/api/admin/upload/abort.js
// POST /api/admin/upload/abort   书库的 manage 档（app.js 守卫）+ 同源（非同源 403 origin）+ 上传会话（_sessions.js）：取消分片上传。
// body {uploadId, key} → {ok:true}。幂等：R2 里这个上传已经没了也算成功（真实错误只进日志）。意外 → 500 abort-failed。
import { json, err, readJson, FILE_KEY_RE, storageEnabled, storageDisabledResponse } from '../../_lib.js';
import { methodNotAllowed, isSameOrigin } from '../../../../curio/api/_lib.js';
import { verifyUploadSession, clearUploadSession } from './_sessions.js';

const TAG = '[book-upload-abort]';

export async function onRequestPost(context) {
  if (!isSameOrigin(context.request)) return err('origin', 403);
  const { request, env } = context;
  if (!env || !env.D1_BOOKS) return err('server', 503);
  const { body, response } = await readJson(request);
  if (response) return response;
  const { uploadId, key } = body || {};
  if (!uploadId) return err('missing-upload-id', 400);
  if (!key || !FILE_KEY_RE.test(key)) return err('invalid-key', 400);

  const { response: sessResp } = await verifyUploadSession(env, uploadId, key);
  if (sessResp) return sessResp;
  if (!storageEnabled(env)) return storageDisabledResponse();
  try {
    try {
      await env.R2_BOOKS.resumeMultipartUpload(key, uploadId).abort();
    } catch (e) {
      console.error(TAG, 'abort', e && e.name, e && e.message);
    }
    await clearUploadSession(env, uploadId);
    return json({ ok: true });
  } catch (e) {
    console.error(TAG, e && e.name, e && e.message);
    return err('abort-failed', 500);
  }
}

export function onRequest() {
  return methodNotAllowed('POST');
}
