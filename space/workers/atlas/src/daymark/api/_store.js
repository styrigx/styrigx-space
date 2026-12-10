// space/workers/atlas/src/daymark/api/_store.js
// 句子与百味专题的读写小件（quotes*.js、collections*.js 共用）。下划线开头：不是接口。
import { isoOf } from '../../common/time.js';
import { QUOTE_COLS, rowToQuote } from './_quotes.js';

export const COLLECTION_COLS = 'id, name, intro, use, created_at, sort';

/**
 * 句子对外可见（前后台分离 v1.1 §三，多专题按 OR）：自己 use 开，且（不属于任何专题，或任一所属专题 use 开）。
 * a = quotes 表在 SQL 里的别名。今日、历史、搜索索引、访客读接口都用这一条。
 * @param {string} a
 */
export function visibleSql(a) {
  return `(${a}.use = 1 AND (NOT EXISTS (SELECT 1 FROM collection_quotes vq WHERE vq.quote_id = ${a}.id) OR ` +
    `EXISTS (SELECT 1 FROM collection_quotes vq JOIN collections vc ON vc.id = vq.collection_id WHERE vq.quote_id = ${a}.id AND vc.use = 1)))`;
}

/** webmaster 已登录的读响应：不进共享缓存（同一路径按 Cookie 分两种状态，v1.1 §四） */
export const FULL_HEADERS = Object.freeze({ 'Cache-Control': 'private, no-store', Vary: 'Cookie' });
/** 访客的读响应：同一路径，也标 Vary: Cookie */
export const VISITOR_HEADERS = Object.freeze({ Vary: 'Cookie' });

/** 专题行 → 对外对象（顺序由列表本身给出，不带 sort；use 只给 webmaster） @param {any} r @param {string[]} quoteIds @param {boolean} [full] */
export function rowToCollection(r, quoteIds, full = false) {
  /** @type {Record<string, any>} */
  const c = { id: r.id, name: r.name, intro: r.intro || '', created_at: isoOf(r.created_at), quote_ids: quoteIds };
  if (full) c.use = Number(r.use) === 1;
  return c;
}

/**
 * 一组专题里的句子 id（按位置）；visibleOnly=true 时只要对外可见的句子。
 * @param {any} db @param {string[]} ids @param {boolean} visibleOnly @returns {Promise<Record<string, string[]>>}
 */
export async function membersOf(db, ids, visibleOnly) {
  /** @type {Record<string, string[]>} */
  const by = {};
  if (!ids.length) return by;
  const { results } = await db.prepare(
    'SELECT cq.collection_id AS c, cq.quote_id AS q FROM collection_quotes cq JOIN quotes q ON q.id = cq.quote_id ' +
    'WHERE cq.collection_id IN (SELECT value FROM json_each(?1))' + (visibleOnly ? ' AND ' + visibleSql('q') : '') +
    ' ORDER BY cq.collection_id, cq.position, cq.quote_id'
  ).bind(JSON.stringify(ids)).all();
  for (const r of results || []) (by[r.c] = by[r.c] || []).push(r.q);
  return by;
}

/** 一个专题（全部句子 id；不存在 → null） @param {any} db @param {string} id */
export async function oneCollection(db, id) {
  const row = await db.prepare(`SELECT ${COLLECTION_COLS} FROM collections WHERE id = ?1`).bind(id).first();
  if (!row) return null;
  const by = await membersOf(db, [id], false);
  return rowToCollection(row, by[id] || [], true);
}

/**
 * 一组句子所在的专题 id（按专题自己的顺序）。
 * @param {any} db @param {string[]} ids @returns {Promise<Record<string, string[]>>}
 */
export async function collectionsOfQuotes(db, ids) {
  /** @type {Record<string, string[]>} */
  const by = {};
  if (!ids.length) return by;
  const { results } = await db.prepare(
    'SELECT cq.quote_id AS q, cq.collection_id AS c FROM collection_quotes cq JOIN collections c ON c.id = cq.collection_id ' +
    'WHERE cq.quote_id IN (SELECT value FROM json_each(?1)) ORDER BY c.sort, c.created_at, c.id'
  ).bind(JSON.stringify(ids)).all();
  for (const r of results || []) (by[r.q] = by[r.q] || []).push(r.c);
  return by;
}

/** 按给的专题 id 重设一句的归属：不存在的专题忽略；新加入的排到该专题末尾，原来就在的位置不变 */
export async function setCollections(db, quoteId, ids) {
  const { results } = await db.prepare('SELECT id FROM collections').all();
  const exist = new Set((results || []).map((r) => r.id));
  const want = ids.filter((c) => exist.has(c));
  const have = (await collectionsOfQuotes(db, [quoteId]))[quoteId] || [];
  const stmts = [];
  for (const c of have) {
    if (!want.includes(c)) stmts.push(db.prepare('DELETE FROM collection_quotes WHERE collection_id = ?1 AND quote_id = ?2').bind(c, quoteId));
  }
  for (const c of want) {
    if (have.includes(c)) continue;
    stmts.push(db.prepare(
      'INSERT OR IGNORE INTO collection_quotes (collection_id, quote_id, position) VALUES (?1, ?2, (SELECT COALESCE(MAX(position), -1) + 1 FROM collection_quotes WHERE collection_id = ?1))'
    ).bind(c, quoteId));
  }
  if (stmts.length) await db.batch(stmts);
}

/** 一句的完整对象（webmaster 看到的：带 use、note 与所在专题；不存在 → null） @param {any} db @param {string} id */
export async function fullQuote(db, id) {
  const row = await db.prepare(`SELECT ${QUOTE_COLS} FROM quotes WHERE id = ?1`).bind(id).first();
  if (!row) return null;
  const q = rowToQuote(row, true);
  q.collections = (await collectionsOfQuotes(db, [id]))[id] || [];
  return q;
}
