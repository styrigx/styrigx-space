// space/workers/atlas/src/book/api/books/count.js
// GET /api/books/count   书库的 manage 档（app.js 守卫）：全部书的本数与总字节 → data {count, bytes}（bytes = SUM(size)）。
//   上传页「共 N 本 · 已用 X」用；SGX-API-001 §5.4：list 不给 total，要总数走 …/count。
import { ok, dbMissing, methodNotAllowed } from '../_lib.js';

export async function onRequestGet(context) {
  const { env } = context;
  const missing = dbMissing(env);
  if (missing) return missing;
  const agg = await env.D1_BOOKS.prepare('SELECT COUNT(*) AS count, COALESCE(SUM(size),0) AS bytes FROM book_items').first();
  return ok({ count: agg ? Number(agg.count) : 0, bytes: agg ? Number(agg.bytes) : 0 });
}

export function onRequest() {
  return methodNotAllowed('GET');
}
