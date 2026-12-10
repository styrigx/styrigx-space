// space/workers/atlas/src/daymark/api/collections.js
// 百味里的自建专题（主人建的句子合集）。
// GET  /api/collections   public：list（?limit 默认 50、上限 200，?cursor；SGX-API-001 §5）。按专题顺序（sort、created_at、id 升序）。
//                         data [{id, name, intro, created_at, quote_ids:[…按专题内顺序]}]，page {next_cursor}。
//                         webmaster（action manage）：全部专题，每个另带 use，响应 private、不进共享缓存；
//                         访客：只回 use 开、且至少有一句对外可见的专题，quote_ids 只含对外可见的句子（前后台分离 v1.1 §三、§五）。
// POST /api/collections   daymark-manage + 同源：新建。body {name, intro?, use?（布尔，不给 = 关）}；排到最后 → 201 data 新专题。
// 错误：400 common.bad_request / common.bad_params（detail.field）/ common.bad_json；401；403 common.origin_denied / common.forbidden；
//       409 daymark.limit_reached（满 200 个）；413 common.too_large。
import { ok, fail, methodNotAllowed } from '../../common/http.js';
import { encodeCursor } from '../../common/page.js';
import { canManage } from '../../common/visibility.js';
import { readJson, guardWrite, pageParams } from './_rest.js';
import { parseCollection, newId, LIMITS } from './_quotes.js';
import { COLLECTION_COLS, rowToCollection, membersOf, oneCollection, visibleSql, FULL_HEADERS, VISITOR_HEADERS } from './_store.js';

export async function onRequestGet(context) {
  const { env, request } = context;
  const pg = pageParams(request, ['number', 'number', 'string']);
  if (pg.response) return pg.response;
  const full = await canManage(context);
  const where = [];
  const args = [];
  if (!full) {
    where.push('c.use = 1');
    where.push('EXISTS (SELECT 1 FROM collection_quotes cq JOIN quotes q ON q.id = cq.quote_id WHERE cq.collection_id = c.id AND ' + visibleSql('q') + ')');
  }
  if (pg.after) {
    args.push(pg.after[0], pg.after[1], pg.after[2]);
    const [s, t, i] = [args.length - 2, args.length - 1, args.length];
    where.push(`(c.sort > ?${s} OR (c.sort = ?${s} AND (c.created_at > ?${t} OR (c.created_at = ?${t} AND c.id > ?${i}))))`);
  }
  args.push(pg.limit + 1);
  const cols = COLLECTION_COLS.split(', ').map((x) => 'c.' + x).join(', ');
  const { results } = await env.D1_QUOTES.prepare(
    `SELECT ${cols} FROM collections c${where.length ? ' WHERE ' + where.join(' AND ') : ''} ORDER BY c.sort, c.created_at, c.id LIMIT ?${args.length}`
  ).bind(...args).all();
  const rows = results || [];
  const more = rows.length > pg.limit;
  const page = more ? rows.slice(0, pg.limit) : rows;
  const by = await membersOf(env.D1_QUOTES, page.map((r) => r.id), !full);
  const last = page[page.length - 1];
  return ok(page.map((r) => rowToCollection(r, by[r.id] || [], full)), {
    page: { next_cursor: more ? encodeCursor([Number(last.sort) || 0, Number(last.created_at) || 0, last.id]) : null },
    headers: full ? FULL_HEADERS : VISITOR_HEADERS,
  });
}

export async function onRequestPost(context) {
  const denied = await guardWrite(context);
  if (denied) return denied;
  const { request, env } = context;
  const r = await readJson(request);
  if (r.response) return r.response;
  const p = parseCollection(r.body, false);
  if ('error' in p) return fail(p.error, p.detail);
  const n = await env.D1_QUOTES.prepare('SELECT COUNT(*) AS n, COALESCE(MAX(sort), -1) AS s FROM collections').first();
  if (n && n.n >= LIMITS.collections) return fail('daymark.limit_reached');
  const id = newId();
  await env.D1_QUOTES.prepare('INSERT INTO collections (id, name, intro, use, created_at, sort) VALUES (?1, ?2, ?3, ?4, ?5, ?6)')
    .bind(id, p.fields.name, p.fields.intro, p.fields.use, Date.now(), (n ? Number(n.s) : -1) + 1).run();
  return ok(await oneCollection(env.D1_QUOTES, id), { status: 201 });
}

export function onRequest() {
  return methodNotAllowed('GET, POST');
}
