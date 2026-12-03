// space/workers/atlas/src/book/api/admin/book.js
// 单本书的管理，书库的 manage 档（app.js 守卫）+ 同源（非同源 403 origin）：
// PUT    ?id=  body {title?, author?, lang?, tags?, visibility?, coverKey?, in_shelf?}（至少一项）→ {ok:true}；书不存在 404 not-found。
//        title 非空；tags 数组；visibility private / public；coverKey null 或 book/covers/<uuid>.webp；in_shelf 0 / 1。
// DELETE ?id=  删 R2 里的书文件和封面（存储可用时），再在一个 batch 里删 book_items、book_progress 的行 → {ok:true}；不存在 404。
import { json, err, readJson, COVER_KEY_RE, storageEnabled } from '../_lib.js';
import { methodNotAllowed, isSameOrigin } from '../../../curio/api/_lib.js';

export async function onRequestPut(context) {
  if (!isSameOrigin(context.request)) return err('origin', 403);
  const { request, env } = context;
  if (!env || !env.D1_BOOKS) return err('server', 503);
  const id = new URL(request.url).searchParams.get('id');
  if (!id) return err('missing-id', 400);
  const { body, response } = await readJson(request);
  if (response) return response;
  const { title, author, lang, tags, visibility, coverKey, in_shelf } = body || {};
  const sets = [];
  const vals = [];
  if (title !== undefined) {
    if (typeof title !== 'string' || !title.trim()) return err('invalid-title', 400);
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
    if (!Array.isArray(tags)) return err('invalid-tags', 400);
    sets.push('tags=?');
    vals.push(JSON.stringify(tags));
  }
  if (visibility !== undefined) {
    if (visibility !== 'private' && visibility !== 'public') return err('invalid-visibility', 400);
    sets.push('visibility=?');
    vals.push(visibility);
  }
  if (coverKey !== undefined) {
    if (coverKey !== null && !COVER_KEY_RE.test(coverKey)) return err('invalid-cover-key', 400);
    sets.push('cover_key=?');
    vals.push(coverKey);
  }
  if (in_shelf !== undefined) {
    if (Number(in_shelf) !== 0 && Number(in_shelf) !== 1) return err('invalid-in-shelf', 400);
    sets.push('in_shelf=?');
    vals.push(Number(in_shelf));
  }
  if (!sets.length) return err('nothing-to-update', 400);
  sets.push('updated_at=?');
  vals.push(Date.now());
  vals.push(id);
  /* 列名都是写死的字符串，值走 bind */
  const r = await env.D1_BOOKS.prepare(`UPDATE book_items SET ${sets.join(', ')} WHERE id=?`).bind(...vals).run();
  if (!r.meta || r.meta.changes === 0) return err('not-found', 404);
  return json({ ok: true });
}

export async function onRequestDelete(context) {
  if (!isSameOrigin(context.request)) return err('origin', 403);
  const { request, env } = context;
  if (!env || !env.D1_BOOKS) return err('server', 503);
  const id = new URL(request.url).searchParams.get('id');
  if (!id) return err('missing-id', 400);
  const row = await env.D1_BOOKS.prepare('SELECT r2_key, cover_key FROM book_items WHERE id=?1').bind(id).first();
  if (!row) return err('not-found', 404);
  if (storageEnabled(env)) {
    const keys = [row.r2_key, row.cover_key].filter(Boolean);
    if (keys.length) await env.R2_BOOKS.delete(keys);
  }
  await env.D1_BOOKS.batch([
    env.D1_BOOKS.prepare('DELETE FROM book_items WHERE id=?1').bind(id),
    env.D1_BOOKS.prepare('DELETE FROM book_progress WHERE book_id=?1').bind(id),
  ]);
  return json({ ok: true });
}

export function onRequest() {
  return methodNotAllowed('PUT, DELETE');
}
