// space/workers/atlas/src/book/api/books/[id].js
// 单本书的管理，书库的 manage 档（app.js 守卫）+ 同源（非同源 403 common.origin_denied）：
// PATCH  /api/books/<id>  body {title?, author?, lang?, tags?, visibility?, cover_key?, in_shelf?}（至少一项）→ data 改后的书目；
//        书不存在 404 common.not_found。title 非空；tags 数组；visibility private / public；cover_key null 或 book/covers/<uuid>.webp
//        （POST /api/covers 回的键）；in_shelf 0 / 1。参数不对 400 common.bad_params（detail.field），一项都没给 400 common.bad_request。
//        换了封面：旧封面键没有别的书在用就从 R2 删掉（封面键由服务端生成，每次换都是新键）。
// DELETE /api/books/<id>  删 R2 里的书文件和封面（存储可用时），再在一个 batch 里删 book_items、book_progress 的行 → data {id}；不存在 404。
import { ok, fail, readJson, badParam, idParam, dbMissing, notFound, rowToBook, BOOK_COLUMNS, COVER_KEY_RE, storageEnabled, methodNotAllowed } from '../_lib.js';
import { isSameOrigin } from '../../../curio/api/_lib.js';

export async function onRequestPatch(context) {
  if (!isSameOrigin(context.request)) return fail('common.origin_denied');
  const { request, env } = context;
  const missing = dbMissing(env);
  if (missing) return missing;
  const id = idParam(context);
  const { body, response } = await readJson(request);
  if (response) return response;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail('common.bad_request');
  const { title, author, lang, tags, visibility, cover_key: coverKey, in_shelf } = body;
  const sets = [];
  const vals = [];
  if (title !== undefined) {
    if (typeof title !== 'string' || !title.trim()) return badParam('title');
    sets.push('title=?');
    vals.push(title.trim());
  }
  if (author !== undefined) {
    sets.push('author=?');
    vals.push(String(author ?? ''));
  }
  if (lang !== undefined) {
    sets.push('lang=?');
    vals.push(String(lang ?? ''));
  }
  if (tags !== undefined) {
    if (!Array.isArray(tags)) return badParam('tags');
    sets.push('tags=?');
    vals.push(JSON.stringify(tags));
  }
  if (visibility !== undefined) {
    if (visibility !== 'private' && visibility !== 'public') return badParam('visibility');
    sets.push('visibility=?');
    vals.push(visibility);
  }
  if (coverKey !== undefined) {
    if (coverKey !== null && (typeof coverKey !== 'string' || !COVER_KEY_RE.test(coverKey))) return badParam('cover_key');
    sets.push('cover_key=?');
    vals.push(coverKey);
  }
  if (in_shelf !== undefined) {
    if (Number(in_shelf) !== 0 && Number(in_shelf) !== 1) return badParam('in_shelf');
    sets.push('in_shelf=?');
    vals.push(Number(in_shelf));
  }
  if (!sets.length) return fail('common.bad_request');
  const before = await env.D1_BOOKS.prepare('SELECT cover_key FROM book_items WHERE id=?1').bind(id).first();
  if (!before) return notFound();
  sets.push('updated_at=?');
  vals.push(Date.now());
  vals.push(id);
  /* 列名都是写死的字符串，值走 bind */
  const r = await env.D1_BOOKS.prepare(`UPDATE book_items SET ${sets.join(', ')} WHERE id=?`).bind(...vals).run();
  if (!r.meta || r.meta.changes === 0) return notFound();
  if (coverKey !== undefined && before.cover_key && before.cover_key !== coverKey) await dropCoverIfUnused(env, before.cover_key);
  const row = await env.D1_BOOKS.prepare(`SELECT ${BOOK_COLUMNS} FROM book_items WHERE id=?1`).bind(id).first();
  return ok(rowToBook(row));
}

/** 换下来的旧封面：没有别的书在用就从 R2 删（失败只打日志） @param {Record<string, any>} env @param {string} key */
async function dropCoverIfUnused(env, key) {
  if (!storageEnabled(env)) return;
  try {
    const used = await env.D1_BOOKS.prepare('SELECT 1 AS x FROM book_items WHERE cover_key=?1 LIMIT 1').bind(key).first();
    if (!used) await env.R2_BOOKS.delete(key);
  } catch (e) {
    console.error('[book] drop old cover', e && e.name);
  }
}

export async function onRequestDelete(context) {
  if (!isSameOrigin(context.request)) return fail('common.origin_denied');
  const { env } = context;
  const missing = dbMissing(env);
  if (missing) return missing;
  const id = idParam(context);
  const row = await env.D1_BOOKS.prepare('SELECT r2_key, cover_key FROM book_items WHERE id=?1').bind(id).first();
  if (!row) return notFound();
  if (storageEnabled(env)) {
    const keys = [row.r2_key, row.cover_key].filter(Boolean);
    if (keys.length) await env.R2_BOOKS.delete(keys);
  }
  await env.D1_BOOKS.batch([
    env.D1_BOOKS.prepare('DELETE FROM book_items WHERE id=?1').bind(id),
    env.D1_BOOKS.prepare('DELETE FROM book_progress WHERE book_id=?1').bind(id),
  ]);
  return ok({ id });
}

export function onRequest() {
  return methodNotAllowed('PATCH, DELETE');
}
