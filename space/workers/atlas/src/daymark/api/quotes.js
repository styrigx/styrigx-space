// space/workers/atlas/src/daymark/api/quotes.js
// GET  /api/quotes   public：list（?limit 默认 50、上限 200，?cursor；SGX-API-001 §5）。新的在前（created_at 降序，同一毫秒按 id 降序）。
//                    data [{id, text, trans, author, source, source_type, tags, visibility, created_at, updated_at}]，page {next_cursor}。
//                    daymark-use（action private）看全部，每句另带 note（随手一笔）和 collections（所在百味专题 id）；别人只拿公开句子，响应里没有这两个键。
// POST /api/quotes   daymark-manage + 同源：新增。body {text, trans?, author?, source?, source_type?, tags?, visibility?, note?, collections?}
//                    → 201 data 新的这一句（带 note、collections）。
// 错误：400 common.bad_request（body 不是对象）/ common.bad_params（detail.field）/ common.bad_json；401 common.unauthorized；
//       403 common.origin_denied / common.forbidden；409 daymark.limit_reached（满 20000 句）；413 common.too_large。
import { ok, fail, methodNotAllowed } from '../../common/http.js';
import { encodeCursor } from '../../common/page.js';
import { visibility } from '../../common/visibility.js';
import { readJson, guardWrite, pageParams } from './_rest.js';
import { parseQuote, rowToQuote, newId, LIMITS, QUOTE_COLS } from './_quotes.js';
import { collectionsOfQuotes, setCollections, fullQuote } from './_store.js';

export async function onRequestGet(context) {
  const { env, request } = context;
  const pg = pageParams(request, ['number', 'string']);
  if (pg.response) return pg.response;
  const { showPrivate } = await visibility(context);
  const where = [];
  const args = [];
  if (!showPrivate) where.push("visibility = 'public'");
  if (pg.after) {
    args.push(pg.after[0], pg.after[1]);
    where.push(`(created_at < ?${args.length - 1} OR (created_at = ?${args.length - 1} AND id < ?${args.length}))`);
  }
  args.push(pg.limit + 1);
  const sql = `SELECT ${QUOTE_COLS} FROM quotes${where.length ? ' WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC, id DESC LIMIT ?${args.length}`;
  const { results } = await env.D1_QUOTES.prepare(sql).bind(...args).all();
  const rows = results || [];
  const more = rows.length > pg.limit;
  const page = more ? rows.slice(0, pg.limit) : rows;
  const quotes = page.map((r) => rowToQuote(r, showPrivate));
  if (showPrivate) {
    const by = await collectionsOfQuotes(env.D1_QUOTES, quotes.map((q) => q.id));
    for (const q of quotes) q.collections = by[q.id] || [];
  }
  const last = page[page.length - 1];
  return ok(quotes, { page: { next_cursor: more ? encodeCursor([Number(last.created_at) || 0, last.id]) : null } });
}

export async function onRequestPost(context) {
  const denied = await guardWrite(context);
  if (denied) return denied;
  const { request, env } = context;
  const r = await readJson(request);
  if (r.response) return r.response;
  const p = parseQuote(r.body, false);
  if ('error' in p) return fail(p.error, p.detail);
  const n = await env.D1_QUOTES.prepare('SELECT COUNT(*) AS n FROM quotes').first();
  if (n && n.n >= LIMITS.total) return fail('daymark.limit_reached');
  const f = p.fields;
  const now = Date.now();
  const id = newId();
  await env.D1_QUOTES.prepare(
    'INSERT INTO quotes (id, text, trans, author, source, source_type, tags, visibility, note, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)'
  ).bind(id, f.text, f.trans, f.author, f.source, f.source_type, JSON.stringify(f.tags), f.visibility, f.note, now).run();
  if (p.collections && p.collections.length) await setCollections(env.D1_QUOTES, id, p.collections);
  return ok(await fullQuote(env.D1_QUOTES, id), { status: 201 });
}

export function onRequest() {
  return methodNotAllowed('GET, POST');
}
