// space/workers/atlas/src/book/api/private/file.js
// GET /api/private/file?id=   书库的 use 档：按 id 取书文件（不看可见性），支持 Range；Cache-Control: private, no-store。
import { err, contentTypeForFormat, serveR2File } from '../_lib.js';
import { methodNotAllowed, NO_STORE } from '../../../curio/api/_lib.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!env || !env.D1_BOOKS) return err('server', 503);
  const id = new URL(request.url).searchParams.get('id');
  if (!id) return err('missing-id', 400);
  const row = await env.D1_BOOKS.prepare('SELECT id,format,r2_key FROM book_items WHERE id=?1').bind(id).first();
  if (!row) return err('not-found', 404);
  return serveR2File(env, row.r2_key, contentTypeForFormat(row.format), request.headers.get('Range'), NO_STORE);
}

export function onRequest() {
  return methodNotAllowed('GET');
}
