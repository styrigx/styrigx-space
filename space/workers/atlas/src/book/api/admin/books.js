// space/workers/atlas/src/book/api/admin/books.js
// GET /api/admin/books   书库的 manage 档：全部书 + 统计 → {books, total, bytes}（bytes = SUM(size)）。
import { json, err, rowToBook, BOOK_COLUMNS } from '../_lib.js';
import { methodNotAllowed } from '../../../curio/api/_lib.js';

export async function onRequestGet(context) {
  const { env } = context;
  if (!env || !env.D1_BOOKS) return err('server', 503);
  const { results } = await env.D1_BOOKS.prepare(`SELECT ${BOOK_COLUMNS} FROM book_items ORDER BY created_at DESC`).all();
  const agg = await env.D1_BOOKS.prepare('SELECT COUNT(*) AS total, COALESCE(SUM(size),0) AS bytes FROM book_items').first();
  return json({ books: (results || []).map(rowToBook), total: agg ? agg.total : 0, bytes: agg ? agg.bytes : 0 });
}

export function onRequest() {
  return methodNotAllowed('GET');
}
