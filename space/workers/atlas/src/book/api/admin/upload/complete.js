// space/workers/atlas/src/book/api/admin/upload/complete.js
// POST /api/admin/upload/complete   书库的 manage 档（app.js 守卫）+ 同源（非同源 403 origin）+ 上传会话（_sessions.js）：合并分片、写书目。
// body {uploadId, key, parts:[{partNumber, etag}], sha256, meta:{title, author, lang, pages, tags, visibility, in_shelf}, coverKey}
//   sha256 必填（book_items.sha256 NOT NULL + UNIQUE）；title 必填；visibility 只认 public，其余按 private；in_shelf 0 / 1，默认 0；
//   coverKey 可放顶层或 meta 里（顶层优先），格式不对 400 invalid-cover-key，R2 里没有这张封面就置空、不拦入库。
// 成功 → {id}（id = 键里的 uuid），删会话。sha256 已有 → 409 {ok:false, exists:true, book:{id}}，中止上传。
// 失败都中止上传、删会话：合并失败 400 complete-failed；合并后对象不在 500 upload-not-found；写库失败 500 db-insert-failed；
// 其他意外 500 complete-failed（真实错误只进日志）。
import { json, err, readJson, FILE_KEY_RE, COVER_KEY_RE, idOfFileKey, storageEnabled, storageDisabledResponse } from '../../_lib.js';
import { methodNotAllowed, isSameOrigin } from '../../../../curio/api/_lib.js';
import { verifyUploadSession, clearUploadSession, abortAndClear } from './_sessions.js';

const SHA256_RE = /^[a-fA-F0-9]{64}$/;
const TAG = '[book-upload-complete]';

export async function onRequestPost(context) {
  if (!isSameOrigin(context.request)) return err('origin', 403);
  const { request, env } = context;
  if (!env || !env.D1_BOOKS) return err('server', 503);
  const { body, response } = await readJson(request);
  if (response) return response;
  const { uploadId, key, parts, sha256, meta: rawMeta, coverKey: topCoverKey = null } = body || {};
  const meta = rawMeta && typeof rawMeta === 'object' ? rawMeta : {};
  const coverKey = topCoverKey ?? meta.coverKey ?? null;
  if (!uploadId) return err('missing-upload-id', 400);
  if (!key || !FILE_KEY_RE.test(key)) return err('invalid-key', 400);

  const { response: sessResp } = await verifyUploadSession(env, uploadId, key);
  if (sessResp) return sessResp;

  try {
    return await handleComplete(env, { uploadId, key, parts, sha256, meta, coverKey });
  } catch (e) {
    console.error(TAG, e && e.name, e && e.message);
    await abortAndClear(env, key, uploadId, TAG);
    return err('complete-failed', 500);
  }
}

async function handleComplete(env, { uploadId, key, parts, sha256, meta, coverKey }) {
  if (!storageEnabled(env)) return storageDisabledResponse();
  if (!Array.isArray(parts) || parts.length === 0) return err('invalid-parts', 400);
  for (const p of parts) {
    if (!p || !Number.isInteger(p.partNumber) || p.partNumber < 1 || typeof p.etag !== 'string' || !p.etag) return err('invalid-parts', 400);
  }
  if (!sha256 || !SHA256_RE.test(sha256)) return err('invalid-sha256', 400);

  const format = key.endsWith('.pdf') ? 'pdf' : 'epub';
  const title = String(meta.title || '').trim();
  if (!title) return err('missing-title', 400);
  if (coverKey && !COVER_KEY_RE.test(coverKey)) return err('invalid-cover-key', 400);
  const visibility = meta.visibility === 'public' ? 'public' : 'private';
  const tags = Array.isArray(meta.tags) ? meta.tags : [];
  const pages = Number.isInteger(meta.pages) && meta.pages >= 0 ? meta.pages : 0;
  const inShelf = Number(meta.in_shelf) === 1 ? 1 : 0;

  /* 并发重复：sha256 唯一约束兜底，这里先查一次 */
  const dup = await env.D1_BOOKS.prepare('SELECT id FROM book_items WHERE sha256=?1').bind(sha256.toLowerCase()).first();
  if (dup) {
    await abortAndClear(env, key, uploadId, TAG);
    return json({ ok: false, exists: true, book: { id: dup.id } }, 409);
  }

  try {
    await env.R2_BOOKS.resumeMultipartUpload(key, uploadId).complete(parts.map((p) => ({ partNumber: p.partNumber, etag: p.etag })));
  } catch (e) {
    console.error(TAG, 'complete', e && e.name, e && e.message);
    await abortAndClear(env, key, uploadId, TAG);
    return err('complete-failed', 400);
  }
  const head = await env.R2_BOOKS.head(key);
  if (!head) {
    await abortAndClear(env, key, uploadId, TAG);
    return err('upload-not-found', 500);
  }

  let cover_key = null;
  if (coverKey && (await env.R2_BOOKS.head(coverKey))) cover_key = coverKey;

  const id = idOfFileKey(key);
  const now = Date.now();
  try {
    await env.D1_BOOKS.prepare(
      `INSERT INTO book_items (id,title,author,lang,format,size,sha256,r2_key,cover_key,pages,tags,visibility,in_shelf,created_at,updated_at)
       VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15)`
    ).bind(id, title, String(meta.author || ''), String(meta.lang || ''), format, head.size, sha256.toLowerCase(), key, cover_key, pages, JSON.stringify(tags), visibility, inShelf, now, now).run();
  } catch (e) {
    console.error(TAG, 'db-insert', e && e.name, e && e.message);
    await abortAndClear(env, key, uploadId, TAG);
    return err('db-insert-failed', 500);
  }
  await clearUploadSession(env, uploadId);
  return json({ id });
}

export function onRequest() {
  return methodNotAllowed('POST');
}
