// space/workers/atlas/src/book/api/books/[id]/cover.js
// GET /api/books/<id>/cover   public：这本书的封面（image/webp，不套信封；支持 Range 同书文件）。
//   私密书要能看私密（公用 privateNotFound），看不到 = 404 common.not_found，同不存在；没有封面也 404。
//   私密书的封面带 Cache-Control: private, no-store；公开书不加。同源使用，不带 CORS 头。
import { serveR2File, isPrivateBook, idParam, dbMissing, notFound, methodNotAllowed, NO_STORE } from '../../_lib.js';
import { privateNotFound } from '../../../../common/visibility.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const missing = dbMissing(env);
  if (missing) return missing;
  const row = await env.D1_BOOKS.prepare('SELECT cover_key, visibility FROM book_items WHERE id=?1').bind(idParam(context)).first();
  if (!row) return notFound();
  const hidden = await privateNotFound(context, isPrivateBook(row), notFound);
  if (hidden) return hidden;
  if (!row.cover_key) return notFound();
  return serveR2File(env, row.cover_key, 'image/webp', request.headers.get('Range'), isPrivateBook(row) ? NO_STORE : undefined);
}

export function onRequest() {
  return methodNotAllowed('GET');
}
