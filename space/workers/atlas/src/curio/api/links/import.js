// space/workers/atlas/src/curio/api/links/import.js
// POST /api/links/import[?use=1]   body：浏览器导出的书签文件原文（.html，最多 8 MB，按 UTF-8 字节计）
//
// v6 路由档 root（批量写入、原文进 R2；账号 Worker 路由表 sudoTicket）；必须同源（非同源 403 common.origin_denied）。
// 没有 v6 身份 401 common.unauthorized；档不够 403 common.forbidden（app.js 守卫）。步骤：
//   1. 先把原始文件原样存进 R2：imports/<UTC 时间>-<sha256 前 12 位>.html（存不进去就整个不导入：备份优先，书签不能再丢）
//   2. 解析（_netscape.js）：文件夹路径 → 分类名；已有同名分类就并进去，没有就新建
//   3. 网址已经收藏过的跳过（库里按网址去重；同一个文件里重复的也只留一个）
//   4. 一次性写入（json_each 批量插入，D1 免费版每次请求的查询数有上限，不能一条一条插）：
//      新分类、收藏、imports 记录放在同一个 db.batch（一个事务）里，中途失败不会留下空分类
//   5. imports 表记一笔
// 默认导入成未公开（use 关；浏览器书签里什么都有，同「新建默认关」，前后台分离 v1.4 §三、§十二第 10 条）；?use=1 导入成公开（旧参数 ?private=0 不认）。新建的分类也跟着这个设置。
// 前端：/admin/curio/ 收藏标签的「导入」，非 root 先领 GUI 通行密钥单次票（v6.5.5 第 17 条；common/js/frame/account/identity/sudo-pass.js）。
// 只回计数：data {found, added, skipped, invalid, categories_added}（前端再拉列表）。
// 400 curio.not_bookmarks（不是书签文件）/ curio.import_empty（一条网址都没有）；409 curio.limit_reached（超出上限，一条都不写）；
// 413 common.too_large；503 curio.backup_failed（R2 不可用或存不进去）/ common.unavailable（没绑 D1）。
import { ok, fail, methodNotAllowed } from '../../../common/http.js';
import { originDenied } from '../_rest.js';
import { createAuditsOp } from '../_auth.js';
import { LIMITS } from '../_store.js';
import { parseBookmarks, looksLikeBookmarks, UNSORTED } from '../_netscape.js';

export const MAX_IMPORT = 8 * 1024 * 1024;
const CHUNK = 500; /* 每条 INSERT 带的条数（json 参数远小于 D1 单值 2 MB 上限） */

async function sha256hex(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function backupKey(now, hash) {
  const t = new Date(now).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  return 'imports/' + t + '-' + hash.slice(0, 12) + '.html';
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const denied = originDenied(request);
  if (denied) return denied;
  const db = env && env.D1_FINDS;
  const r2 = env && env.R2_PHOTOS;
  if (!db) return fail('common.unavailable');
  if (!r2) return fail('curio.backup_failed');
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > MAX_IMPORT) return fail('common.too_large');
  const raw = await request.text();
  /* 按字节计（raw.length 数的是 UTF-16 码元，中文文件实际能到约 3 倍）；没有 Content-Length 的请求也靠这里挡 */
  const bytes = new TextEncoder().encode(raw).length;
  if (bytes > MAX_IMPORT) return fail('common.too_large');
  if (!looksLikeBookmarks(raw)) return fail('curio.not_bookmarks');
  const parsed = parseBookmarks(raw);
  if (!parsed.items.length) return fail('curio.import_empty');
  const use = new URL(request.url).searchParams.get('use') === '1' ? 1 : 0;
  const now = Date.now();

  /* 1. 备份原文 */
  const key = backupKey(now, await sha256hex(raw));
  try {
    await r2.put(key, raw, { httpMetadata: { contentType: 'text/html; charset=utf-8' }, customMetadata: { found: String(parsed.found) } });
  } catch (e) {
    console.error('[curio-import] r2 put failed');
    return fail('curio.backup_failed');
  }

  /* 2–3. 已有分类、已有网址 */
  const [catRows, urlRows, cnt] = await db.batch([
    db.prepare('SELECT id, name_zh, name_en FROM cats ORDER BY pos, id'),
    db.prepare('SELECT url FROM links'),
    db.prepare('SELECT COUNT(*) AS n, COALESCE(MAX(pos), -1) AS p FROM cats'),
  ]);
  const have = new Set((urlRows.results || []).map((r) => r.url));
  const fresh = parsed.items.filter((it) => !have.has(it.url));
  const skipped = parsed.items.length - fresh.length;
  if ((urlRows.results || []).length + fresh.length > LIMITS.links) return fail('curio.limit_reached', { limit: LIMITS.links });

  /** @type {Map<string, number>} 分类名（中文名或英文名）→ id */
  const catId = new Map();
  for (const r of catRows.results || []) {
    if (r.name_zh && !catId.has(r.name_zh)) catId.set(r.name_zh, r.id);
    if (r.name_en && !catId.has(r.name_en)) catId.set(r.name_en, r.id);
  }
  const nameOf = (it) => it.cat || UNSORTED.zh;
  const newCats = [...new Set(fresh.map(nameOf))].filter((n) => !catId.has(n));
  const catCount = (cnt.results && cnt.results[0]) || { n: 0, p: -1 };
  if (catCount.n + newCats.length > LIMITS.cats) return fail('curio.limit_reached', { limit: LIMITS.cats });

  /* 4. 写（一个 batch = 一个事务）：建新分类 → 插收藏 → 记录。
     新分类的 id 还不知道：收藏行带分类名 k，INSERT 里按「本次新建（created_at = now）且同名」查出 id；已有分类直接带 id c */
  const posBase = new Map(); /* 键：已有分类的 id，或新分类的名字 */
  if (fresh.length) {
    const pos = await db.prepare('SELECT cat_id, MAX(pos) AS p FROM links GROUP BY cat_id').all();
    for (const r of pos.results || []) posBase.set(r.cat_id, r.p);
  }
  const rows = fresh.map((it) => {
    const name = nameOf(it);
    const c = catId.has(name) ? catId.get(name) : null;
    const slot = c != null ? c : name;
    const p = (posBase.has(slot) ? posBase.get(slot) : -1) + 1;
    posBase.set(slot, p);
    return c != null ? { c, u: it.url, n: it.title, p, t: it.added || now } : { k: name, u: it.url, n: it.title, p, t: it.added || now };
  });
  const stmts = [];
  if (newCats.length) {
    const cr = newCats.map((n, i) => ({ zh: n, en: n === UNSORTED.zh ? UNSORTED.en : '', p: catCount.p + 1 + i }));
    stmts.push(
      db
        .prepare("INSERT INTO cats (name_zh, name_en, use, pos, created_at) SELECT json_extract(value, '$.zh'), json_extract(value, '$.en'), ?2, json_extract(value, '$.p'), ?3 FROM json_each(?1)")
        .bind(JSON.stringify(cr), use, now)
    );
  }
  for (let i = 0; i < rows.length; i += CHUNK) {
    stmts.push(
      db
        .prepare("INSERT INTO links (cat_id, url, name_zh, use, pos, created_at, updated_at) SELECT COALESCE(json_extract(value, '$.c'), (SELECT id FROM cats WHERE created_at = ?3 AND name_zh = json_extract(value, '$.k') ORDER BY id LIMIT 1)), json_extract(value, '$.u'), json_extract(value, '$.n'), ?2, json_extract(value, '$.p'), json_extract(value, '$.t'), ?3 FROM json_each(?1)")
        .bind(JSON.stringify(rows.slice(i, i + CHUNK)), use, now)
    );
  }
  /* 5. 记录 */
  stmts.push(
    db.prepare('INSERT INTO imports (r2_key, bytes, found, added, skipped, cats_added, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)')
      .bind(key, bytes, parsed.found, rows.length, skipped + parsed.dupes, newCats.length, now)
  );
  await db.batch(stmts);
  /* 割接：经 v6 放进来的 root 批量导入留痕 */
  await createAuditsOp(context, 'import curio bookmarks');
  return ok({
    found: parsed.found,
    added: rows.length,
    skipped: skipped + parsed.dupes,
    invalid: parsed.invalid,
    categories_added: newCats.length,
  });
}

export function onRequest() {
  return methodNotAllowed('POST');
}
