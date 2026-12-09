// space/workers/atlas/src/games/api/_store.js
// 游戏的数据层（API 契约 A4 games）：字段校验、读一页、增改删、重排、接口里一条游戏的形状。下划线开头：不是接口（路由表见 ../routes.js）。
//
// 表 games（D1 styrigx-atlas，绑定 D1_GAMES；表只由迁移建，现状表见 space/workers/atlas/README.md）：
//   名字、平台、版本、状态（想玩 / 在玩 / 通关 / 搁置）、评分 0–5、评价、封面（R2 key）、私密、排序 pos。只存一种语言（站点作者自己写的话）。
//   device_id 列不读不写，接口里没有这个字段。
// 接口里的一条：{id（字符串）, title, platform, edition, status, rating, review, cover（有没有封面）, private}；没有时间字段和 pos。
// 写函数回 {row} 或 {error, detail?}（错误码登记在 src/errors.js；handler 用 _rest.js failOf 转成失败信封）。
// 封面：R2 R2_PHOTOS 的 photos/game/<id>-<时间>.<webp|jpg|png>，key 记在 games.cover（读 / 换 / 删在 games/[id]/cover.js，兜底清扫 curio/photo-sweep.js）。

/** 上限：游戏 2000；名字 80 字；平台、版本 120 字；评价 4000 字；封面 3 MB */
export const GAME_LIMITS = Object.freeze({ games: 2000, title: 80, short: 120, review: 4000, coverBytes: 3 * 1024 * 1024 });
export const GAME_STATUS = Object.freeze(['want', 'playing', 'done', 'shelved']);
/** 封面收的三种图（看头几个字节，curio/api/_image.js sniffImage）→ R2 key 的扩展名 */
export const COVER_EXT = Object.freeze({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' });
/** R2 写失败 */
export const STORAGE = Object.freeze({ error: 'common.unavailable', detail: { reason: 'storage' } });

const COLUMNS = 'id, title, platform, edition, status, rating, review, cover, private';

/** 单行：去控制字符（含换行）、去首尾空白、截断 */
function line(v, max) {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}
/** 多行：留换行（统一成 \n），去其它控制字符，截断 */
function text(v, max) {
  if (typeof v !== 'string') return '';
  return v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
}
/** 正整数（< 2^31）；不是 → 0 @param {any} v */
export function posInt(v) {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n < 2 ** 31 ? n : 0;
}
const bool = (v) => (v === true || v === 1 ? 1 : 0);
const bad = (field) => ({ error: 'common.bad_params', detail: { field } });

/** 字段规则：清洗函数返回 null = 不合格（400 common.bad_params，detail.field 是字段名） */
const FIELDS = Object.freeze({
  title: (v) => line(v, GAME_LIMITS.title) || null,
  platform: (v) => line(v, GAME_LIMITS.short),
  edition: (v) => line(v, GAME_LIMITS.short),
  status: (v) => (GAME_STATUS.includes(v) ? v : null),
  rating: (v) => { const n = Number(v); return Number.isInteger(n) && n >= 0 && n <= 5 ? n : null; },
  review: (v) => text(v, GAME_LIMITS.review),
  private: bool,
});
const DEFAULTS = Object.freeze({ platform: '', edition: '', status: 'want', rating: 0, review: '', private: 0 });

/**
 * 游戏 body：建（partial = false）title 必填、其余缺省；改（partial）只改给了的、至少一项。不认识的字段（含 device_id）忽略。
 * → { fields } 或 { error, detail? }
 * @param {any} b @param {boolean} partial
 */
export function parseGame(b, partial) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return { error: 'common.bad_request' };
  if (!partial && b.title === undefined) return bad('title');
  /** @type {Record<string, any>} */
  const fields = {};
  for (const [col, fn] of Object.entries(FIELDS)) {
    if (b[col] === undefined) { if (!partial && col !== 'title') fields[col] = DEFAULTS[col]; continue; }
    const v = fn(b[col]);
    if (v === null) return bad(col);
    fields[col] = v;
  }
  if (partial && !Object.keys(fields).length) return { error: 'common.bad_params' };
  return { fields };
}

/**
 * reorder body {ids}：全部游戏的新顺序，每个 id 是字符串（SGX-API-001 §6.3）、不重复，最多 2000 个 → { ids: number[] } 或 { error, detail }
 * @param {any} b
 */
export function parseReorder(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return { error: 'common.bad_request' };
  const v = b.ids;
  if (!Array.isArray(v) || v.length === 0 || v.length > GAME_LIMITS.games) return bad('ids');
  const ids = v.map((x) => (typeof x === 'string' && /^\d{1,10}$/.test(x) ? posInt(x) : 0));
  if (ids.some((n) => !n) || new Set(ids).size !== ids.length) return bad('ids');
  return { ids };
}

/** 一行 → 接口里的游戏 @param {any} r */
export function gameOut(r) {
  return { id: String(r.id), title: r.title, platform: r.platform, edition: r.edition, status: r.status, rating: r.rating, review: r.review, cover: !!r.cover, private: !!r.private };
}

/** @param {any} db @param {number} id */
export function gameById(db, id) {
  return db.prepare('SELECT ' + COLUMNS + ' FROM games WHERE id = ?1').bind(id).first();
}

/**
 * 游戏一页（pos、id 升序；cursor = [pos, id]）。看不到私密的（没有 games-use）：私密游戏不给（过滤在 SQL 里，页大小才准）。
 * @param {any} db @param {boolean} showPrivate @param {number} limit @param {Array<number>|undefined} after
 * @returns {Promise<{items: any[], next: Array<number>|null}>}
 */
export async function listGames(db, showPrivate, limit, after) {
  const where = [];
  const args = [];
  if (!showPrivate) where.push('private = 0');
  if (after) { where.push('(pos > ? OR (pos = ? AND id > ?))'); args.push(after[0], after[0], after[1]); }
  args.push(limit + 1);
  const sql = 'SELECT ' + COLUMNS + ', pos FROM games' + (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY pos, id LIMIT ?';
  const { results } = await db.prepare(sql).bind(...args).all();
  const rows = results || [];
  const more = rows.length > limit;
  const list = more ? rows.slice(0, limit) : rows;
  const last = list[list.length - 1];
  return { items: list.map(gameOut), next: more && last ? [Number(last.pos), Number(last.id)] : null };
}

/** 新建（排在最后）；满 2000 个 409 games.limit_reached @param {any} db @param {Record<string, any>} fields @param {number} [now] */
export async function createGame(db, fields, now = Date.now()) {
  const n = await db.prepare('SELECT COUNT(*) AS n, COALESCE(MAX(pos), -1) AS p FROM games').first();
  if (n && n.n >= GAME_LIMITS.games) return { error: 'games.limit_reached', detail: { limit: GAME_LIMITS.games } };
  const cols = Object.keys(fields);
  const vals = cols.map((c) => fields[c]);
  cols.push('pos', 'created_at', 'updated_at');
  vals.push((n ? n.p : -1) + 1, now, now);
  const r = await db.prepare(`INSERT INTO games (${cols.join(', ')}) VALUES (${cols.map((_, i) => '?' + (i + 1)).join(', ')})`).bind(...vals).run();
  return { row: await gameById(db, r.meta.last_row_id) };
}

/** 改给了的字段；不存在 404 common.not_found @param {any} db @param {number} id @param {Record<string, any>} fields @param {number} [now] */
export async function updateGame(db, id, fields, now = Date.now()) {
  const cur = await db.prepare('SELECT id FROM games WHERE id = ?1').bind(id).first();
  if (!cur) return { error: 'common.not_found' };
  const cols = Object.keys(fields);
  const args = cols.map((c) => fields[c]);
  args.push(now, id);
  await db.prepare(`UPDATE games SET ${cols.map((c, i) => c + ' = ?' + (i + 1)).join(', ')}, updated_at = ?${cols.length + 1} WHERE id = ?${cols.length + 2}`).bind(...args).run();
  return { row: await gameById(db, id) };
}

/** 删一条 → { removed: [它的封面 key] }（交给调用方在 D1 提交之后从 R2 删）；不存在 404 @param {any} db @param {number} id */
export async function deleteGame(db, id) {
  const cur = await db.prepare('SELECT id, cover FROM games WHERE id = ?1').bind(id).first();
  if (!cur) return { error: 'common.not_found' };
  await db.prepare('DELETE FROM games WHERE id = ?1').bind(id).run();
  return { removed: cur.cover ? [cur.cover] : [] };
}

/** 全部游戏的新顺序；ids 和现有的对不上（多了、少了）409 games.order_mismatch @param {any} db @param {number[]} ids */
export async function reorderGames(db, ids) {
  const all = await db.prepare('SELECT id FROM games').all();
  const have = new Set((all.results || []).map((r) => r.id));
  if (have.size !== ids.length || ids.some((id) => !have.has(id))) return { error: 'games.order_mismatch' };
  await db.batch(ids.map((id, i) => db.prepare('UPDATE games SET pos = ?1 WHERE id = ?2').bind(i, id)));
  return { row: { ids: ids.map(String) } };
}
