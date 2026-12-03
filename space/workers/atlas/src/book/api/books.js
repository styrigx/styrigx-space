// space/workers/atlas/src/book/api/books.js
// GET /api/books   public：书目列表，新的在前 → {books:[…]}。
//   访客只拿到 public 的书；能看私密（action private = 书库的 use 档，公用 canSeePrivate）的拿到全部。不带阅读进度（进度在 /api/private/books）。
import { json, err, rowToBook, BOOK_COLUMNS, isPrivateBook } from './_lib.js';
import { methodNotAllowed } from '../../curio/api/_lib.js';
import { canSeePrivate, filterPrivate } from '../../common/visibility.js';

export async function onRequestGet(context) {
  const { env } = context;
  if (!env || !env.D1_BOOKS) return err('server', 503);
  const showPrivate = await canSeePrivate(context);
  const { results } = await env.D1_BOOKS.prepare(`SELECT ${BOOK_COLUMNS} FROM book_items ORDER BY created_at DESC`).all();
  return json({ books: filterPrivate(results || [], showPrivate, isPrivateBook).map(rowToBook) });
}

export function onRequest() {
  return methodNotAllowed('GET');
}
