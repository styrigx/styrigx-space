// space/workers/atlas/src/daymark/api/days.js
// /api/days —— 往前几天的「今日一句」（日刻日期条 / 前后日卡 / 余响窗，设计稿 tb4.html pg=day）。「一天」按北京时间（Asia/Shanghai，UTC+8）切。
//
// GET /api/days?from=YYYY-MM-DD&to=YYYY-MM-DD   public（只出对外可见的句子，不分登录状态，前后台分离 v1.1 §十一第 1 条）。list：?limit 默认 50、上限 200，?cursor（SGX-API-001 §5）；
//   from..to 最多 31 天，所以一般一页就完，next_cursor 为 null。
//   只读 daily_pick 里已经记下的那几天（to 最多到今天），不替没记录的日子现挑（不写库、不全表扫）；
//   那句被删了或被关掉了 → 那天不出。今天这句照旧走 /api/today（会锁定）。
//   不给 from / to：默认今天往前 13 天到今天。
//   data [{picked_on, quote}]（新→旧；quote 同 /api/today 的公开字段：id/text/trans/author/source/source_type/tags），page {next_cursor}。
// 错误：400 common.bad_params（detail.field：from / to / limit / cursor；格式不对、from 晚于 to、超过 31 天）；405 common.method_not_allowed。
import { ok, fail, methodNotAllowed } from '../../common/http.js';
import { encodeCursor } from '../../common/page.js';
import { pageParams } from './_rest.js';
import { dayInShanghai } from './_quotes.js';
import { publicQuote } from './_today.js';
import { visibleSql } from './_store.js';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86400000;
export const MAX_SPAN = 31;
export const DEFAULT_BACK = 13;

/** 'YYYY-MM-DD' 加 n 天（UTC 算，不受时区影响） @param {string} day @param {number} n */
export function addDays(day, n) {
  const t = Date.parse(day + 'T00:00:00Z') + n * DAY_MS;
  return new Date(t).toISOString().slice(0, 10);
}
/** 合法的日历日期（2026-02-30 这种不算） */
export function validDay(s) {
  return typeof s === 'string' && DAY_RE.test(s) && new Date(Date.parse(s + 'T00:00:00Z')).toISOString().slice(0, 10) === s;
}
/**
 * 查询参数 → 要查的区间 {from, to}；不合法返回 {field}（哪个参数不对）。to 截到今天；默认今天往前 13 天。
 * @param {URLSearchParams} sp @param {string} today
 * @returns {{from: string, to: string} | {field: 'from'|'to'}}
 */
export function rangeOf(sp, today) {
  const f = sp.get('from'), t = sp.get('to');
  let to = t === null ? today : t;
  if (!validDay(to)) return { field: 'to' };
  if (to > today) to = today;
  const from = f === null ? addDays(to, -DEFAULT_BACK) : f;
  if (!validDay(from) || from > to) return { field: 'from' };
  if ((Date.parse(to) - Date.parse(from)) / DAY_MS + 1 > MAX_SPAN) return { field: 'from' };
  return { from, to };
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const today = dayInShanghai(Date.now());
  const pg = pageParams(request, ['string']);
  if (pg.response) return pg.response;
  const r = rangeOf(new URL(request.url).searchParams, today);
  if ('field' in r) return fail('common.bad_params', { field: r.field });
  /* 游标是上一页最后那天：这一页从它的前一天往前 */
  if (pg.after && !validDay(String(pg.after[0]))) return fail('common.bad_params', { field: 'cursor' });
  const before = pg.after ? addDays(String(pg.after[0]), -1) : r.to;
  const to = before < r.to ? before : r.to;
  const db = env.D1_QUOTES;
  const { results } = await db.prepare(
    "SELECT p.day AS day, q.id, q.text, q.trans, q.author, q.source, q.source_type, q.tags, q.created_at, q.updated_at " +
    "FROM daily_pick p JOIN quotes q ON q.id = p.quote_id WHERE p.day >= ?1 AND p.day <= ?2 AND " + visibleSql('q') + " ORDER BY p.day DESC LIMIT ?3"
  ).bind(r.from, to, pg.limit + 1).all();
  const rows = results || [];
  const more = rows.length > pg.limit;
  const page = more ? rows.slice(0, pg.limit) : rows;
  return ok(page.map((row) => ({ picked_on: row.day, quote: publicQuote(row) })), {
    page: { next_cursor: more ? encodeCursor([page[page.length - 1].day]) : null },
  });
}

export function onRequest() {
  return methodNotAllowed('GET');
}
