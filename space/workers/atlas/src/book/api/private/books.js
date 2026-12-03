// space/workers/atlas/src/book/api/private/books.js
// GET /api/private/books   书库的 use 档（app.js 守卫）：全部书（含私密）+ 阅读进度，新的在前 → {books:[…]}。
//   每本多两个字段：percent（0–100，没读过 null）、progress_updated_at（毫秒时间戳，没读过 null）；
//   书架角标、最近阅读、阅读状态筛选都用这一次请求，不逐本查进度。已读：percent >= 99（EPUB 末页很少正好 100）。
import { json, err, rowToBook } from '../_lib.js';
import { methodNotAllowed } from '../../../curio/api/_lib.js';

export async function onRequestGet(context) {
  const { env } = context;
  if (!env || !env.D1_BOOKS) return err('server', 503);
  const { results } = await env.D1_BOOKS.prepare(
    `SELECT b.id,b.title,b.author,b.lang,b.format,b.size,b.sha256,b.cover_key,b.pages,b.tags,
      b.visibility,b.in_shelf,b.created_at,b.updated_at,
      p.percent AS percent, p.updated_at AS progress_updated_at
     FROM book_items b LEFT JOIN book_progress p ON p.book_id = b.id ORDER BY b.created_at DESC`
  ).all();
  return json({ books: (results || []).map(rowToBook) });
}

export function onRequest() {
  return methodNotAllowed('GET');
}
