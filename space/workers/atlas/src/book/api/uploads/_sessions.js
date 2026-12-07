// space/workers/atlas/src/book/api/uploads/_sessions.js
// 分片上传会话（表 book_upload_sessions）：POST /api/uploads 成功后记下 uploadId ↔ R2 键；parts / complete / abort 按路径里的 <id>（= uploadId）
// 查会话取键，客户端不传键。续传（断网、刷新后接着传剩下的分片）就靠同一个 <id>。每个请求本身照常过 app.js 守卫（书库的 manage 档），
// 会话只管这次上传是不是本站开的、还在不在有效期。
// 会话不在 → 404 book.upload_not_found；建了超过 2 小时 → 410 book.upload_expired（删会话）。D1 出错一律 fail closed（当会话不在）。
// 下划线开头：不是接口（路由表见 ../../routes.js）。
import { fail } from '../_lib.js';

/** 会话有效期：2 小时 */
export const SESSION_TTL_MS = 2 * 60 * 60 * 1000;

export async function recordUploadSession(env, uploadId, r2Key) {
  await env.D1_BOOKS.prepare('INSERT OR REPLACE INTO book_upload_sessions (upload_id, r2_key, created_at) VALUES (?1, ?2, ?3)')
    .bind(uploadId, r2Key, Date.now())
    .run();
}

/** 删会话（失败只打日志，不影响主流程） */
export async function clearUploadSession(env, uploadId) {
  try {
    await env.D1_BOOKS.prepare('DELETE FROM book_upload_sessions WHERE upload_id=?1').bind(uploadId).run();
  } catch (e) {
    console.error('[book-upload]', 'clear-session', e && e.name);
  }
}

/**
 * 按 uploadId 找会话。返回 { key }（这次上传的 R2 键）或 { response }（404 / 410）；从不抛错。
 * @param {Record<string, any>} env @param {string} uploadId
 * @returns {Promise<{ key: string, response?: undefined } | { key?: undefined, response: Response }>}
 */
export async function lookupUploadSession(env, uploadId) {
  if (!uploadId) return { response: fail('book.upload_not_found') };
  let row = null;
  try {
    row = await env.D1_BOOKS.prepare('SELECT r2_key, created_at FROM book_upload_sessions WHERE upload_id=?1').bind(uploadId).first();
  } catch (e) {
    console.error('[book-upload]', 'session-db-error', e && e.name);
    return { response: fail('book.upload_not_found') };
  }
  if (!row || typeof row.r2_key !== 'string') return { response: fail('book.upload_not_found') };
  if (Date.now() - row.created_at > SESSION_TTL_MS) {
    await clearUploadSession(env, uploadId);
    return { response: fail('book.upload_expired') };
  }
  return { key: row.r2_key };
}

/**
 * 中止分片上传并删会话（自身不抛错，失败只打日志）。
 * R2 绑定只有 createMultipartUpload / resumeMultipartUpload；uploadPart / abort / complete 是 R2MultipartUpload 对象的方法。
 * @param {Record<string, any>} env @param {string} key @param {string} uploadId @param {string} tag 日志前缀
 */
export async function abortAndClear(env, key, uploadId, tag) {
  try {
    await env.R2_BOOKS.resumeMultipartUpload(key, uploadId).abort();
  } catch (e) {
    console.error(tag, 'abort', e && e.name, e && e.message);
  }
  try {
    await clearUploadSession(env, uploadId);
  } catch (e) {
    console.error(tag, 'clear-session', e && e.name, e && e.message);
  }
}
