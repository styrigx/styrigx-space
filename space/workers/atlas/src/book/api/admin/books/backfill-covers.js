// space/workers/atlas/src/book/api/admin/books/backfill-covers.js
// POST /api/admin/books/backfill-covers   书库的 manage 档（app.js 守卫）+ 同源（非同源 403 origin）：补封面。
// 对 cover_key 为空的书 head R2 的 book/covers/<id>.webp，在就写回 cover_key；只改这一列，不动别的字段。
// → {checked, fixed}（checked = 扫到的空封面书数，fixed = 补上的本数）。
import { json, err, COVER_PREFIX, storageEnabled, storageDisabledResponse } from '../../_lib.js';
import { methodNotAllowed, isSameOrigin } from '../../../../curio/api/_lib.js';

export async function onRequestPost(context) {
  if (!isSameOrigin(context.request)) return err('origin', 403);
  const { env } = context;
  if (!env || !env.D1_BOOKS) return err('server', 503);
  if (!storageEnabled(env)) return storageDisabledResponse();
  const { results } = await env.D1_BOOKS.prepare(
    'SELECT id, cover_key FROM book_items WHERE cover_key IS NULL OR cover_key = ?1 ORDER BY created_at ASC'
  ).bind('').all();
  const rows = results || [];
  let fixed = 0;
  for (const row of rows) {
    const coverKey = `${COVER_PREFIX}${row.id}.webp`;
    if (!(await env.R2_BOOKS.head(coverKey))) continue;
    const r = await env.D1_BOOKS.prepare('UPDATE book_items SET cover_key=?1 WHERE id=?2 AND (cover_key IS NULL OR cover_key=?3)')
      .bind(coverKey, row.id, '')
      .run();
    if (r.meta && r.meta.changes > 0) fixed++;
  }
  return json({ checked: rows.length, fixed });
}

export function onRequest() {
  return methodNotAllowed('POST');
}
