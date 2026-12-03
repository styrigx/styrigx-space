// space/workers/atlas/src/book/api/shelf.js
// GET /api/shelf   public：书单（in_shelf=1 的书）→ {books:[{id,title,author,format,cover_url,added_at,read_url?}]}，新的在前。
//   私密书只给能看私密的（公用 canSeePrivate）；public 的书带 read_url（阅读页 /book/read/?id=），私密书不带 read_url。
//   cover_url 指 /book/api/shelf/cover?id=<id>。
//   缓存：只含公开书的回答 public, max-age=300；含私密书的回答 private, no-store；都带 Vary: Cookie。
// OPTIONS /api/shelf   CORS 预检 → 204（只允许 https://styrigx.com）。
import { json, err } from './_lib.js';
import { methodNotAllowed, NO_STORE } from '../../curio/api/_lib.js';
import { canSeePrivate } from '../../common/visibility.js';

export const CORS_ORIGIN = 'https://styrigx.com';
export const SHELF_PUBLIC_CACHE = 'public, max-age=300';

/** 书单两个接口共用的 CORS 头 */
export function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': CORS_ORIGIN,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Max-Age': '86400',
    Vary: 'Cookie',
  };
}

export async function onRequestGet(context) {
  const { env } = context;
  if (!env || !env.D1_BOOKS) return err('server', 503);
  const showPrivate = await canSeePrivate(context);
  const sql = showPrivate
    ? 'SELECT id,title,author,format,visibility,created_at FROM book_items WHERE in_shelf=1 ORDER BY created_at DESC'
    : "SELECT id,title,author,format,visibility,created_at FROM book_items WHERE in_shelf=1 AND visibility='public' ORDER BY created_at DESC";
  const { results } = await env.D1_BOOKS.prepare(sql).all();
  const rows = results || [];
  const books = rows.map((row) => {
    const book = {
      id: row.id,
      title: row.title,
      author: row.author ?? '',
      format: row.format,
      cover_url: `/book/api/shelf/cover?id=${encodeURIComponent(row.id)}`,
      added_at: row.created_at,
    };
    if (row.visibility === 'public') book.read_url = `/book/read/?id=${encodeURIComponent(row.id)}`;
    return book;
  });
  const anyPrivate = rows.some((r) => r.visibility !== 'public');
  return json({ books }, 200, { ...corsHeaders(), 'Cache-Control': anyPrivate ? NO_STORE : SHELF_PUBLIC_CACHE });
}

export function onRequestOptions() {
  return new Response(null, { status: 204, headers: corsHeaders() });
}

export function onRequest() {
  return methodNotAllowed('GET, OPTIONS');
}
