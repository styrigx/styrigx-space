// space/workers/atlas/src/book/api/books/[id]/file.js
// GET /api/books/<id>/file   public：书文件（不套信封），支持 Range（206 / 416 book.range_not_satisfiable）。
//   私密书要能看私密（公用 privateNotFound，按 action private 问 = book-manage），看不到 = 404 common.not_found，同不存在。
//   Content-Type：epub application/epub+zip，pdf application/pdf；私密书另带 Cache-Control: private, no-store。
import { contentTypeForFormat, serveR2File, isPrivateBook, idParam, dbMissing, notFound, methodNotAllowed, NO_STORE } from '../../_lib.js';
import { privateNotFound } from '../../../../common/visibility.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const missing = dbMissing(env);
  if (missing) return missing;
  const row = await env.D1_BOOKS.prepare('SELECT id,format,r2_key,visibility FROM book_items WHERE id=?1').bind(idParam(context)).first();
  if (!row) return notFound();
  const hidden = await privateNotFound(context, isPrivateBook(row), notFound);
  if (hidden) return hidden;
  return serveR2File(env, row.r2_key, contentTypeForFormat(row.format), request.headers.get('Range'), isPrivateBook(row) ? NO_STORE : undefined);
}

export function onRequest() {
  return methodNotAllowed('GET');
}
