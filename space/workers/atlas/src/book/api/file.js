// space/workers/atlas/src/book/api/file.js
// GET /api/file?id=   public：书文件，支持 Range（206 / 416）。
//   私密书要能看私密（公用 privateNotFound，按 action private 问），看不到 = 404 not-found，同不存在。
//   Content-Type：epub application/epub+zip，pdf application/pdf；私密书另带 Cache-Control: private, no-store。
import { err, contentTypeForFormat, serveR2File, isPrivateBook } from './_lib.js';
import { methodNotAllowed, NO_STORE } from '../../curio/api/_lib.js';
import { privateNotFound } from '../../common/visibility.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!env || !env.D1_BOOKS) return err('server', 503);
  const id = new URL(request.url).searchParams.get('id');
  if (!id) return err('missing-id', 400);
  const row = await env.D1_BOOKS.prepare('SELECT id,format,r2_key,visibility FROM book_items WHERE id=?1').bind(id).first();
  if (!row) return err('not-found', 404);
  const hidden = await privateNotFound(context, isPrivateBook(row));
  if (hidden) return hidden;
  return serveR2File(env, row.r2_key, contentTypeForFormat(row.format), request.headers.get('Range'), isPrivateBook(row) ? NO_STORE : undefined);
}

export function onRequest() {
  return methodNotAllowed('GET');
}
