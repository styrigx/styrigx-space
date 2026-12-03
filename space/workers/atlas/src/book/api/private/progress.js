// space/workers/atlas/src/book/api/private/progress.js
// 阅读进度，书库的 use 档（app.js 守卫；PUT 另要同源，非同源 403 origin）：
// GET ?book_id=（或 ?id=）→ {location, percent, updated_at}；没有记录 → {}
// PUT body {book_id（或 id）, location, percent} → upsert；percent 钳到 0–100；书不存在 → 404 not-found
//   → {ok:true, book_id, location, percent, updated_at}
import { json, err, readJson } from '../_lib.js';
import { methodNotAllowed, isSameOrigin } from '../../../curio/api/_lib.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!env || !env.D1_BOOKS) return err('server', 503);
  const sp = new URL(request.url).searchParams;
  const bookId = sp.get('book_id') || sp.get('id');
  if (!bookId) return err('missing-book-id', 400);
  const row = await env.D1_BOOKS.prepare('SELECT location,percent,updated_at FROM book_progress WHERE book_id=?1').bind(bookId).first();
  if (!row) return json({});
  return json({ location: row.location ?? '', percent: row.percent ?? 0, updated_at: row.updated_at });
}

export async function onRequestPut(context) {
  if (!isSameOrigin(context.request)) return err('origin', 403);
  const { request, env } = context;
  if (!env || !env.D1_BOOKS) return err('server', 503);
  const { body, response } = await readJson(request);
  if (response) return response;
  const { book_id, id: idAlias, location = '', percent = 0 } = body || {};
  const bookId = book_id || idAlias;
  if (!bookId) return err('missing-book-id', 400);

  const book = await env.D1_BOOKS.prepare('SELECT id FROM book_items WHERE id=?1').bind(bookId).first();
  if (!book) return err('not-found', 404);

  const p = Math.min(100, Math.max(0, Number(percent) || 0));
  const loc = String(location ?? '');
  const now = Date.now();
  await env.D1_BOOKS.prepare(
    `INSERT INTO book_progress (book_id, location, percent, updated_at) VALUES (?1,?2,?3,?4)
     ON CONFLICT(book_id) DO UPDATE SET location=excluded.location, percent=excluded.percent, updated_at=excluded.updated_at`
  ).bind(bookId, loc, p, now).run();
  return json({ ok: true, book_id: bookId, location: loc, percent: p, updated_at: now });
}

export function onRequest() {
  return methodNotAllowed('GET, PUT');
}
