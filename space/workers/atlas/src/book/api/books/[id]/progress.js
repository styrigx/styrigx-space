// space/workers/atlas/src/book/api/books/[id]/progress.js
// 阅读进度（books/<id> 的子资源），书库的 use 档（app.js 守卫；PUT 另要同源，非同源 403 common.origin_denied）：
// GET /api/books/<id>/progress → data {location, percent, updated_at（ISO）}；没有记录 → data null
// PUT /api/books/<id>/progress body {location, percent} → upsert；percent 钳到 0–100；书不存在 → 404 common.not_found
//   → data {book_id, location, percent, updated_at}
import { ok, fail, readJson, idParam, dbMissing, notFound, methodNotAllowed } from '../../_lib.js';
import { isSameOrigin } from '../../../../curio/api/_lib.js';
import { isoOf } from '../../../../common/time.js';

export async function onRequestGet(context) {
  const { env } = context;
  const missing = dbMissing(env);
  if (missing) return missing;
  const row = await env.D1_BOOKS.prepare('SELECT location,percent,updated_at FROM book_progress WHERE book_id=?1').bind(idParam(context)).first();
  if (!row) return ok(null);
  return ok({ location: row.location ?? '', percent: row.percent ?? 0, updated_at: isoOf(row.updated_at) });
}

export async function onRequestPut(context) {
  if (!isSameOrigin(context.request)) return fail('common.origin_denied');
  const { request, env } = context;
  const missing = dbMissing(env);
  if (missing) return missing;
  const bookId = idParam(context);
  const { body, response } = await readJson(request);
  if (response) return response;
  const { location = '', percent = 0 } = body && typeof body === 'object' ? body : {};

  const book = await env.D1_BOOKS.prepare('SELECT id FROM book_items WHERE id=?1').bind(bookId).first();
  if (!book) return notFound();

  const p = Math.min(100, Math.max(0, Number(percent) || 0));
  const loc = String(location ?? '');
  const now = Date.now();
  await env.D1_BOOKS.prepare(
    `INSERT INTO book_progress (book_id, location, percent, updated_at) VALUES (?1,?2,?3,?4)
     ON CONFLICT(book_id) DO UPDATE SET location=excluded.location, percent=excluded.percent, updated_at=excluded.updated_at`
  ).bind(bookId, loc, p, now).run();
  return ok({ book_id: bookId, location: loc, percent: p, updated_at: isoOf(now) });
}

export function onRequest() {
  return methodNotAllowed('GET, PUT');
}
