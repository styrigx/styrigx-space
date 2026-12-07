// space/workers/atlas/src/book/api/uploads/[id]/complete.js
// POST /api/uploads/<id>/complete   书库的 manage 档（app.js 守卫）+ 同源（非同源 403 common.origin_denied）+ 上传会话（../_sessions.js）：合并分片、写书目。
// body {parts:[{part_number, etag}], sha256, meta:{title, author, lang, pages, tags, visibility, in_shelf}, cover_key}
//   sha256 必填（book_items.sha256 NOT NULL + UNIQUE）；title 必填；visibility 只认 public，其余按 private；in_shelf 0 / 1，默认 0；
//   cover_key 是 POST /api/covers 回的键，格式不对 400 common.bad_params（detail.field 'cover_key'），R2 里没有这张封面就置空、不拦入库。
//   参数不对 400 common.bad_params（detail.field）。
// 成功 → data 新书的书目（id = 键里的 uuid），删会话。sha256 已有 → 409 book.exists（detail {id}），中止上传。
// 失败都中止上传、删会话：合并失败 400 book.complete_failed；合并后对象不在 / 写库失败 / 其他意外 500 common.internal（真实错误只进日志）。
import { ok, fail, readJson, badParam, idParam, dbMissing, rowToBook, BOOK_COLUMNS, COVER_KEY_RE, idOfFileKey, storageEnabled, storageDisabledResponse, methodNotAllowed } from '../../_lib.js';
import { isSameOrigin } from '../../../../curio/api/_lib.js';
import { lookupUploadSession, clearUploadSession, abortAndClear } from '../_sessions.js';

const SHA256_RE = /^[a-fA-F0-9]{64}$/;
const TAG = '[book-upload-complete]';

export async function onRequestPost(context) {
  if (!isSameOrigin(context.request)) return fail('common.origin_denied');
  const { request, env } = context;
  const missing = dbMissing(env);
  if (missing) return missing;
  const uploadId = idParam(context);
  const { body, response } = await readJson(request);
  if (response) return response;
  const { parts, sha256, meta: rawMeta, cover_key: coverKey = null } = body || {};
  const meta = rawMeta && typeof rawMeta === 'object' ? rawMeta : {};

  const sess = await lookupUploadSession(env, uploadId);
  if (sess.response) return sess.response;
  const key = sess.key;

  try {
    return await handleComplete(env, { uploadId, key, parts, sha256, meta, coverKey });
  } catch (e) {
    console.error(TAG, e && e.name, e && e.message);
    await abortAndClear(env, key, uploadId, TAG);
    return fail('common.internal');
  }
}

async function handleComplete(env, { uploadId, key, parts, sha256, meta, coverKey }) {
  if (!storageEnabled(env)) return storageDisabledResponse();
  if (!Array.isArray(parts) || parts.length === 0) return badParam('parts');
  for (const p of parts) {
    if (!p || !Number.isInteger(p.part_number) || p.part_number < 1 || typeof p.etag !== 'string' || !p.etag) return badParam('parts');
  }
  if (!sha256 || typeof sha256 !== 'string' || !SHA256_RE.test(sha256)) return badParam('sha256');

  const format = key.endsWith('.pdf') ? 'pdf' : 'epub';
  const title = String(meta.title || '').trim();
  if (!title) return badParam('title');
  if (coverKey && (typeof coverKey !== 'string' || !COVER_KEY_RE.test(coverKey))) return badParam('cover_key');
  const visibility = meta.visibility === 'public' ? 'public' : 'private';
  const tags = Array.isArray(meta.tags) ? meta.tags : [];
  const pages = Number.isInteger(meta.pages) && meta.pages >= 0 ? meta.pages : 0;
  const inShelf = Number(meta.in_shelf) === 1 ? 1 : 0;

  /* 并发重复：sha256 唯一约束兜底，这里先查一次 */
  const dup = await env.D1_BOOKS.prepare('SELECT id FROM book_items WHERE sha256=?1').bind(sha256.toLowerCase()).first();
  if (dup) {
    await abortAndClear(env, key, uploadId, TAG);
    return fail('book.exists', { id: String(dup.id) });
  }

  try {
    await env.R2_BOOKS.resumeMultipartUpload(key, uploadId).complete(parts.map((p) => ({ partNumber: p.part_number, etag: p.etag })));
  } catch (e) {
    console.error(TAG, 'complete', e && e.name, e && e.message);
    await abortAndClear(env, key, uploadId, TAG);
    return fail('book.complete_failed');
  }
  const head = await env.R2_BOOKS.head(key);
  if (!head) {
    console.error(TAG, 'upload-not-found');
    await abortAndClear(env, key, uploadId, TAG);
    return fail('common.internal');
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
    return fail('common.internal');
  }
  await clearUploadSession(env, uploadId);
  const row = await env.D1_BOOKS.prepare(`SELECT ${BOOK_COLUMNS} FROM book_items WHERE id=?1`).bind(id).first();
  return ok(rowToBook(row));
}

export function onRequest() {
  return methodNotAllowed('POST');
}
