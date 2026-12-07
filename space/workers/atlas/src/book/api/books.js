// space/workers/atlas/src/book/api/books.js
// GET /api/books?limit=&cursor=   public：书目列表，新的在前（created_at 降序，同一毫秒按 id 降序）→ data [书目…]，page {next_cursor}。
//   访客只拿到 public 的书；能看私密（action private = 书库的 use 档，公用 canSeePrivate）的拿到全部，每本另带阅读进度
//   percent（0–100，没读过 null）、progress_updated_at（ISO，没读过 null）。已读：percent >= 99（EPUB 末页很少正好 100）。
//   过滤在 SQL 里做（先过滤再分页，页大小才准）。limit 默认 50、上限 200；cursor 是上一页给的 next_cursor（「created_at + id」，不透明）。
import { ok, fail, rowToBook, BOOK_COLUMNS, dbMissing, methodNotAllowed } from './_lib.js';
import { canSeePrivate } from '../../common/visibility.js';
import { limitOf, decodeCursor, encodeCursor } from '../../common/page.js';

const COLS = BOOK_COLUMNS.split(',').map((c) => 'b.' + c).join(',');

export async function onRequestGet(context) {
  const { env, request } = context;
  const missing = dbMissing(env);
  if (missing) return missing;
  const sp = new URL(request.url).searchParams;
  const limit = limitOf(sp);
  if (limit === null) return fail('common.bad_params', { field: 'limit' });
  const after = decodeCursor(sp.get('cursor'), ['number', 'string']);
  if (after === null) return fail('common.bad_params', { field: 'cursor' });
  const showPrivate = await canSeePrivate(context);

  const where = [];
  const args = [];
  if (!showPrivate) where.push("b.visibility = 'public'");
  if (after) {
    where.push('(b.created_at < ? OR (b.created_at = ? AND b.id < ?))');
    args.push(after[0], after[0], after[1]);
  }
  const sql = (showPrivate
    ? `SELECT ${COLS}, p.percent AS percent, p.updated_at AS progress_updated_at FROM book_items b LEFT JOIN book_progress p ON p.book_id = b.id`
    : `SELECT ${COLS} FROM book_items b`)
    + (where.length ? ' WHERE ' + where.join(' AND ') : '')
    + ' ORDER BY b.created_at DESC, b.id DESC LIMIT ?';
  args.push(limit + 1);
  const { results } = await env.D1_BOOKS.prepare(sql).bind(...args).all();
  const rows = results || [];
  const more = rows.length > limit;
  const page = more ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  return ok(page.map(rowToBook), { page: { next_cursor: more && last ? encodeCursor([Number(last.created_at), String(last.id)]) : null } });
}

export function onRequest() {
  return methodNotAllowed('GET');
}
