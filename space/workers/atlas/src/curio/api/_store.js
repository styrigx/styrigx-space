// space/workers/atlas/src/curio/api/_store.js
// 奇趣的数据层：表结构、校验、读写。下划线开头：不是接口（路由表见 ../routes.js）。
// 写函数回 { row } 或 { error: '<错误码>', detail? }（码登记在 src/errors.js，接口用 common/http.js 的 fail 回）。
// 对外的 id 是字符串、时间是 ISO（SGX-API-001 §6）；表里的整数主键不动。
//
// 表（D1 styrigx-atlas；表只由迁移建，现状表见 space/workers/atlas/README.md）：
//   cats    分类：id、中英文名、是否私密、排序
//   links   收藏：id、所属分类、网址、中英文名、中英文简介、图标网址、是否私密、排序、时间
//   imports 导入记录：每次导入的原始文件存在 R2（imports/<时间>-<哈希>.html），这里记 key 和结果
//
// 中英文：名字 / 简介各两份；一种留空时前端显示另一种，所以只填一种也行。
// 私密：分类或收藏任一私密，没有 curio-manage 就看不到这条（v6.5.5 第 30 条：私密行只认 manage 成员）。从浏览器导入的默认私密。

import { isoOf } from '../../common/time.js';


/** 上限：分类 200、收藏 5000、名字 80 字、简介 160 字、网址 2048 字符 */
export const LIMITS = { cats: 200, links: 5000, name: 80, desc: 160, url: 2048 };

/** 去控制字符、去首尾空白、截断 */
export function cleanText(v, max) {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
}

/**
 * 只收 http/https、不带账号密码的网址；返回规整后的字符串，不合格返回 ''。
 * @param {unknown} v
 */
export function cleanUrl(v) {
  if (typeof v !== 'string') return '';
  const s = v.trim();
  if (!s || s.length > LIMITS.url) return '';
  let u;
  try {
    u = new URL(s);
  } catch (e) {
    return '';
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
  if (u.username || u.password) return '';
  return u.href;
}

/** 图标网址：只收 https，或空 */
export function cleanIcon(v) {
  const u = cleanUrl(v);
  return u.startsWith('https://') ? u : '';
}

/**
 * {zh,en} 双语字段；required 时至少一种非空。
 * @param {any} v
 * @param {number} max
 * @param {boolean} required
 * @returns {{zh:string,en:string}|null}
 */
export function cleanPair(v, max, required) {
  if (typeof v === 'string') v = { zh: v, en: '' };
  if (!v || typeof v !== 'object') return required ? null : { zh: '', en: '' };
  const zh = cleanText(v.zh, max);
  const en = cleanText(v.en, max);
  if (required && !zh && !en) return null;
  return { zh, en };
}

export function posInt(v) {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n < 2 ** 31 ? n : 0;
}

function idList(v, max) {
  if (!Array.isArray(v) || v.length === 0 || v.length > max) return null;
  const ids = v.map(posInt);
  if (ids.some((n) => !n) || new Set(ids).size !== ids.length) return null;
  return ids;
}

const bool = (v) => (v === true || v === 1 ? 1 : 0);
const bad = (field) => ({ error: 'common.bad_params', detail: { field } });

/* ---------- 对外形状 ---------- */

export const CATEGORY_COLUMNS = 'id, name_zh, name_en, private, created_at';
export const LINK_COLUMNS = 'id, cat_id, url, name_zh, name_en, desc_zh, desc_en, icon, private, created_at, updated_at';

/** cats 行 → 分类 {id, name:{zh,en}, private, created_at} */
export function categoryOut(r) {
  return { id: String(r.id), name: { zh: r.name_zh || '', en: r.name_en || '' }, private: !!r.private, created_at: isoOf(r.created_at) };
}

/** links 行 → 收藏 {id, category_id, url, name, desc, icon, private, created_at, updated_at} */
export function linkOut(r) {
  return {
    id: String(r.id),
    category_id: String(r.cat_id),
    url: r.url,
    name: { zh: r.name_zh || '', en: r.name_en || '' },
    desc: { zh: r.desc_zh || '', en: r.desc_en || '' },
    icon: r.icon || '',
    private: !!r.private,
    created_at: isoOf(r.created_at),
    updated_at: isoOf(r.updated_at),
  };
}

/* ---------- 校验（body 不是对象 → common.bad_request；字段不对 → common.bad_params + detail.field） ---------- */

/**
 * 分类 body：建 {name, private?}；改（partial）{name?, private?}，至少一项。
 * @param {any} b @param {boolean} partial
 */
export function parseCategory(b, partial) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return { error: 'common.bad_request' };
  /** @type {any} */
  const out = {};
  if (!partial || b.name !== undefined) {
    out.name = cleanPair(b.name, LIMITS.name, true);
    if (!out.name) return bad('name');
  }
  if (b.private !== undefined || !partial) out.private = bool(b.private);
  if (partial && !Object.keys(out).length) return { error: 'common.bad_request' };
  return { value: out };
}

/**
 * 收藏 body：建 {category_id, url, name, desc?, icon?, private?}；改（partial）同名字段只改给了的，至少一项。
 * @param {any} b @param {boolean} partial
 */
export function parseLink(b, partial) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return { error: 'common.bad_request' };
  /** @type {any} */
  const out = {};
  if (!partial || b.category_id !== undefined) { out.cat = posInt(b.category_id); if (!out.cat) return bad('category_id'); }
  if (!partial || b.url !== undefined) { out.url = cleanUrl(b.url); if (!out.url) return bad('url'); }
  if (!partial || b.name !== undefined) { out.name = cleanPair(b.name, LIMITS.name, true); if (!out.name) return bad('name'); }
  if (!partial || b.desc !== undefined) out.desc = cleanPair(b.desc, LIMITS.desc, false);
  if (!partial || b.icon !== undefined) out.icon = cleanIcon(b.icon);
  if (!partial || b.private !== undefined) out.private = bool(b.private);
  if (partial && !Object.keys(out).length) return { error: 'common.bad_request' };
  return { value: out };
}

/**
 * reorder body：{ids}（分类：全部分类的新顺序）；收藏另要 {category_id}（这个分类里全部收藏的新顺序）。
 * @param {any} b @param {boolean} withCategory
 */
export function parseReorder(b, withCategory) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return { error: 'common.bad_request' };
  /** @type {any} */
  const out = {};
  if (withCategory) { out.cat = posInt(b.category_id); if (!out.cat) return bad('category_id'); }
  out.ids = idList(b.ids, withCategory ? LIMITS.links : LIMITS.cats);
  if (!out.ids) return bad('ids');
  return { value: out };
}

/* ---------- 读 ---------- */

/**
 * 分类一页（pos、id 升序；cursor = [pos, id]）。看不到私密的：私密分类、没有可见收藏的分类都不给（过滤在 SQL 里，页大小才准）。
 * @param {any} db @param {boolean} showPrivate @param {number} limit @param {Array<number>|undefined} after
 */
export async function listCategories(db, showPrivate, limit, after) {
  const where = [];
  const args = [];
  if (!showPrivate) where.push('c.private = 0 AND EXISTS (SELECT 1 FROM links l WHERE l.cat_id = c.id AND l.private = 0)');
  if (after) { where.push('(c.pos > ? OR (c.pos = ? AND c.id > ?))'); args.push(after[0], after[0], after[1]); }
  args.push(limit + 1);
  const sql = 'SELECT c.id, c.name_zh, c.name_en, c.private, c.created_at, c.pos FROM cats c'
    + (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY c.pos, c.id LIMIT ?';
  const { results } = await db.prepare(sql).bind(...args).all();
  return page(results || [], limit, (r) => [Number(r.pos), Number(r.id)], categoryOut);
}

/**
 * 收藏一页（按分类 id、pos、id 升序；cursor = [分类 id, pos, id]）。看不到私密的：私密收藏、私密分类里的收藏都不给。
 * @param {any} db @param {boolean} showPrivate @param {number} limit @param {Array<number>|undefined} after
 */
export async function listLinks(db, showPrivate, limit, after) {
  const where = [];
  const args = [];
  if (!showPrivate) where.push('l.private = 0 AND c.private = 0');
  if (after) {
    where.push('(l.cat_id > ? OR (l.cat_id = ? AND (l.pos > ? OR (l.pos = ? AND l.id > ?))))');
    args.push(after[0], after[0], after[1], after[1], after[2]);
  }
  args.push(limit + 1);
  const sql = 'SELECT l.id, l.cat_id, l.url, l.name_zh, l.name_en, l.desc_zh, l.desc_en, l.icon, l.private, l.created_at, l.updated_at, l.pos'
    + ' FROM links l JOIN cats c ON c.id = l.cat_id' + (where.length ? ' WHERE ' + where.join(' AND ') : '')
    + ' ORDER BY l.cat_id, l.pos, l.id LIMIT ?';
  const { results } = await db.prepare(sql).bind(...args).all();
  return page(results || [], limit, (r) => [Number(r.cat_id), Number(r.pos), Number(r.id)], linkOut);
}

/** 多取一行判断还有没有下一页 → { items, next }（next = 最后一行的排序键，没有下一页 null） */
function page(rows, limit, keyOf, out) {
  const more = rows.length > limit;
  const list = more ? rows.slice(0, limit) : rows;
  return { items: list.map(out), next: more && list.length ? keyOf(list[list.length - 1]) : null };
}

export async function one(db, sql, ...args) {
  return db.prepare(sql).bind(...args).first();
}

const getCategory = (db, id) => one(db, 'SELECT ' + CATEGORY_COLUMNS + ' FROM cats WHERE id = ?1', id);
const getLink = (db, id) => one(db, 'SELECT ' + LINK_COLUMNS + ' FROM links WHERE id = ?1', id);

/* ---------- 写 ---------- */

/** @param {any} db @param {{name:{zh:string,en:string}, private:number}} v @param {number} [now] */
export async function createCategory(db, v, now = Date.now()) {
  const n = await one(db, 'SELECT COUNT(*) AS n, COALESCE(MAX(pos), -1) AS p FROM cats');
  if (n && n.n >= LIMITS.cats) return { error: 'curio.limit_reached', detail: { limit: LIMITS.cats } };
  const r = await db.prepare('INSERT INTO cats (name_zh, name_en, private, pos, created_at) VALUES (?1, ?2, ?3, ?4, ?5)')
    .bind(v.name.zh, v.name.en, v.private, (n ? n.p : -1) + 1, now).run();
  return { row: await getCategory(db, r.meta.last_row_id) };
}

/** @param {any} db @param {number} id @param {any} v */
export async function updateCategory(db, id, v) {
  const sets = [];
  const args = [];
  const add = (col, x) => { args.push(x); sets.push(col + ' = ?' + args.length); };
  if (v.name) { add('name_zh', v.name.zh); add('name_en', v.name.en); }
  if (v.private !== undefined) add('private', v.private);
  args.push(id);
  const r = await db.prepare('UPDATE cats SET ' + sets.join(', ') + ' WHERE id = ?' + args.length).bind(...args).run();
  if (!(r.meta && r.meta.changes)) return { error: 'common.not_found' };
  return { row: await getCategory(db, id) };
}

/** 只删空分类 @param {any} db @param {number} id */
export async function deleteCategory(db, id) {
  const used = await one(db, 'SELECT COUNT(*) AS n FROM links WHERE cat_id = ?1', id);
  if (used && used.n > 0) return { error: 'curio.category_not_empty', detail: { links: used.n } };
  const r = await db.prepare('DELETE FROM cats WHERE id = ?1').bind(id).run();
  return r.meta && r.meta.changes ? { row: { id } } : { error: 'common.not_found' };
}

/** @param {any} db @param {number[]} ids */
export async function reorderCategories(db, ids) {
  const all = await db.prepare('SELECT id FROM cats').all();
  const have = new Set((all.results || []).map((r) => r.id));
  if (have.size !== ids.length || ids.some((id) => !have.has(id))) return { error: 'curio.order_mismatch' };
  await db.batch(ids.map((id, i) => db.prepare('UPDATE cats SET pos = ?1 WHERE id = ?2').bind(i, id)));
  return { row: { ids } };
}

/** @param {any} db @param {any} v parseLink 的结果 @param {number} [now] */
export async function createLink(db, v, now = Date.now()) {
  const cat = await one(db, 'SELECT id FROM cats WHERE id = ?1', v.cat);
  if (!cat) return { error: 'common.not_found', detail: { field: 'category_id' } };
  const n = await one(db, 'SELECT COUNT(*) AS n FROM links');
  if (n && n.n >= LIMITS.links) return { error: 'curio.limit_reached', detail: { limit: LIMITS.links } };
  const dup = await one(db, 'SELECT id FROM links WHERE url = ?1', v.url);
  if (dup) return { error: 'curio.duplicate_url', detail: { id: String(dup.id) } };
  const p = await one(db, 'SELECT COALESCE(MAX(pos), -1) AS p FROM links WHERE cat_id = ?1', v.cat);
  const r = await db
    .prepare('INSERT INTO links (cat_id, url, name_zh, name_en, desc_zh, desc_en, icon, private, pos, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)')
    .bind(v.cat, v.url, v.name.zh, v.name.en, v.desc.zh, v.desc.en, v.icon, v.private, (p ? p.p : -1) + 1, now)
    .run();
  return { row: await getLink(db, r.meta.last_row_id) };
}

/** 只改给了的字段；换分类 → 排到新分类最后 @param {any} db @param {number} id @param {any} v @param {number} [now] */
export async function updateLink(db, id, v, now = Date.now()) {
  const cur = await one(db, 'SELECT id, cat_id FROM links WHERE id = ?1', id);
  if (!cur) return { error: 'common.not_found' };
  const sets = [];
  const args = [];
  const add = (col, x) => { args.push(x); sets.push(col + ' = ?' + args.length); };
  if (v.cat && v.cat !== cur.cat_id) {
    const cat = await one(db, 'SELECT id FROM cats WHERE id = ?1', v.cat);
    if (!cat) return { error: 'common.not_found', detail: { field: 'category_id' } };
    const p = await one(db, 'SELECT COALESCE(MAX(pos), -1) AS p FROM links WHERE cat_id = ?1', v.cat);
    add('cat_id', v.cat);
    add('pos', (p ? p.p : -1) + 1);
  }
  if (v.url) {
    const dup = await one(db, 'SELECT id FROM links WHERE url = ?1 AND id != ?2', v.url, id);
    if (dup) return { error: 'curio.duplicate_url', detail: { id: String(dup.id) } };
    add('url', v.url);
  }
  if (v.name) { add('name_zh', v.name.zh); add('name_en', v.name.en); }
  if (v.desc) { add('desc_zh', v.desc.zh); add('desc_en', v.desc.en); }
  if (v.icon !== undefined) add('icon', v.icon);
  if (v.private !== undefined) add('private', v.private);
  add('updated_at', now);
  args.push(id);
  await db.prepare('UPDATE links SET ' + sets.join(', ') + ' WHERE id = ?' + args.length).bind(...args).run();
  return { row: await getLink(db, id) };
}

/** @param {any} db @param {number} id */
export async function deleteLink(db, id) {
  const r = await db.prepare('DELETE FROM links WHERE id = ?1').bind(id).run();
  return r.meta && r.meta.changes ? { row: { id } } : { error: 'common.not_found' };
}

/** @param {any} db @param {number} cat @param {number[]} ids */
export async function reorderLinks(db, cat, ids) {
  const all = await db.prepare('SELECT id FROM links WHERE cat_id = ?1').bind(cat).all();
  const have = new Set((all.results || []).map((r) => r.id));
  if (have.size !== ids.length || ids.some((id) => !have.has(id))) return { error: 'curio.order_mismatch' };
  await db.batch(ids.map((id, i) => db.prepare('UPDATE links SET pos = ?1 WHERE id = ?2').bind(i, id)));
  return { row: { ids } };
}
