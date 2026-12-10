// space/workers/core/src/api/_today.js
// 今日一句的锁定与改写（表 daily_pick，迁移 0004）。下划线开头：不是接口。
//
// - 读（resolveDay）：当天已有记录且那句还在、还对外可见 → 就是它；
//   否则（没记录 / 那句被删了 / 被关掉了）按 pickForDay 在对外可见的句子里重挑。
//   只有 persist=true（北京时间的今天）才把重挑的结果写回去锁住；看别的日期（?d=）只读不写。
// - 写（setPick）：账号已登录 + daymark.write 时「设为今日」，覆盖当天那一行（set_by 列的值 'grant' = 账号授权手动设的，迁移 0006 由 'admin' 改来；自动挑的是 'auto'）。
// - 只出对外可见的句子（前后台分离 v1.1 §四例外、§十一第 1 条：不分登录状态，webmaster 也一样）：关掉的句子不会被读出来，也不让设为今日（today.js 回 409 daymark.quote_hidden）。
import { pickForDay, rowToQuote } from './_quotes.js';
import { visibleSql } from './_store.js';

const COLS = 'id, text, trans, author, source, source_type, tags, created_at, updated_at';

/** 对外字段（/api/today 的 quote）：不带 note、use、百味归属 */
export function publicQuote(row) {
  if (!row) return null;
  const q = rowToQuote(row);
  return { id: q.id, text: q.text, trans: q.trans, author: q.author, source: q.source, source_type: q.source_type, tags: q.tags };
}

/** 一句对外可见的句子（不存在或对外不可见 → null） */
export async function publicRow(db, id) {
  return db.prepare(`SELECT ${COLS} FROM quotes WHERE id = ?1 AND ${visibleSql('quotes')}`).bind(id).first();
}

/** 这一天记下的句子 id（没有 → null） */
export async function storedPickId(db, day) {
  const r = await db.prepare('SELECT quote_id FROM daily_pick WHERE day = ?1').bind(day).first();
  return r ? r.quote_id : null;
}

/**
 * 某天的今日一句（D1 行或 null）。
 * @param {any} db
 * @param {string} day YYYY-MM-DD（北京时间）
 * @param {{persist?: boolean, now?: number}} [o] persist：没记录 / 记录失效时把重挑的结果写回
 */
export async function resolveDay(db, day, o = {}) {
  const stored = await storedPickId(db, day);
  if (stored) {
    const row = await publicRow(db, stored);
    if (row) return row;
  }
  const { results } = await db.prepare(`SELECT ${COLS} FROM quotes WHERE ${visibleSql('quotes')} ORDER BY id`).all();
  const hit = pickForDay(results || [], day);
  if (!o.persist) return hit;
  /* 失效的记录先删掉（只删还是那一句的那行，别把同时写进来的新记录删了） */
  if (stored) await db.prepare('DELETE FROM daily_pick WHERE day = ?1 AND quote_id = ?2').bind(day, stored).run();
  if (!hit) return null;
  await db.prepare("INSERT OR IGNORE INTO daily_pick (day, quote_id, set_by, set_at) VALUES (?1, ?2, 'auto', ?3)")
    .bind(day, hit.id, o.now || Date.now()).run();
  /* 两个请求同时首挑：以先写进去的那行为准 */
  const won = await storedPickId(db, day);
  if (won && won !== hit.id) {
    const row = await publicRow(db, won);
    if (row) return row;
  }
  return hit;
}

/** 手动设为今日（账号已登录 + daymark.write）：覆盖这一天的记录 */
export async function setPick(db, day, quoteId, now = Date.now()) {
  await db.prepare(
    "INSERT INTO daily_pick (day, quote_id, set_by, set_at) VALUES (?1, ?2, 'grant', ?3) " +
    "ON CONFLICT(day) DO UPDATE SET quote_id = excluded.quote_id, set_by = 'grant', set_at = excluded.set_at"
  ).bind(day, quoteId, now).run();
}
