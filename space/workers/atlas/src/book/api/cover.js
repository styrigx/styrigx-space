// space/workers/atlas/src/book/api/cover.js
// GET /api/cover?key=   public：封面（image/webp）。key 须是 book/covers/<uuid>.webp 且是某本书的封面，否则 404 not-found；
//   私密书的封面要能看私密（公用 privateNotFound），看不到 = 404，同不存在。
import { err, serveR2File, COVER_KEY_RE, isPrivateBook } from './_lib.js';
import { methodNotAllowed, NO_STORE } from '../../curio/api/_lib.js';
import { privateNotFound } from '../../common/visibility.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!env || !env.D1_BOOKS) return err('server', 503);
  const key = new URL(request.url).searchParams.get('key');
  if (!key || !COVER_KEY_RE.test(key)) return err('not-found', 404);
  /* 同一张封面挂在多本书上时，有一本公开就算公开 */
  const row = await env.D1_BOOKS.prepare(
    "SELECT visibility FROM book_items WHERE cover_key=?1 ORDER BY CASE visibility WHEN 'public' THEN 0 ELSE 1 END LIMIT 1"
  ).bind(key).first();
  if (!row) return err('not-found', 404);
  const hidden = await privateNotFound(context, isPrivateBook(row));
  if (hidden) return hidden;
  return serveR2File(env, key, 'image/webp', request.headers.get('Range'), isPrivateBook(row) ? NO_STORE : undefined);
}

export function onRequest() {
  return methodNotAllowed('GET');
}
