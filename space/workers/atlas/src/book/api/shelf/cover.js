// space/workers/atlas/src/book/api/shelf/cover.js
// GET /api/shelf/cover?id=  public：书单上那本书的封面（image/webp）。只认 in_shelf=1 的书；
//   私密书要能看私密（公用 privateNotFound），看不到 = 404 not-found，同不存在；没封面 / 不在书单 404。
//   缓存：公开书 public, max-age=300；私密书 private, no-store；带 CORS 头（同 ../shelf.js）。
// OPTIONS   CORS 预检 → 204。
import { err, storageEnabled, isPrivateBook } from '../_lib.js';
import { methodNotAllowed, NO_STORE } from '../../../curio/api/_lib.js';
import { privateNotFound } from '../../../common/visibility.js';
import { corsHeaders, SHELF_PUBLIC_CACHE } from '../shelf.js';

export async function onRequestGet(context) {
  const { env } = context;
  if (!env || !env.D1_BOOKS) return err('server', 503);
  const id = new URL(context.request.url).searchParams.get('id');
  if (!id) return err('not-found', 404);
  const row = await env.D1_BOOKS.prepare('SELECT cover_key, visibility FROM book_items WHERE id=?1 AND in_shelf=1 LIMIT 1').bind(id).first();
  if (!row) return err('not-found', 404);
  const hidden = await privateNotFound(context, isPrivateBook(row));
  if (hidden) return hidden;
  if (!row.cover_key || !storageEnabled(env)) return err('not-found', 404);
  const obj = await env.R2_BOOKS.get(row.cover_key);
  if (!obj) return err('not-found', 404);
  return new Response(obj.body, {
    status: 200,
    headers: {
      'Content-Type': 'image/webp',
      'Content-Length': String(obj.size),
      ...corsHeaders(),
      'Cache-Control': isPrivateBook(row) ? NO_STORE : SHELF_PUBLIC_CACHE,
    },
  });
}

export function onRequestOptions() {
  return new Response(null, { status: 204, headers: corsHeaders() });
}

export function onRequest() {
  return methodNotAllowed('GET, OPTIONS');
}
