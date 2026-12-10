/**
 * @fileoverview 全站搜索索引：日刻自己把句子写进 KV styrigx-search的 site:daymark。
 *
 * 值的格式（与 styrigx-space 仓库 space/workers/ai/src/recall/rank.js 一致）：
 *   { site: 'daymark', generated: ISO 时间, items: Item[] }
 *   Item = { id, type: 'quote', lang: 'zh'|'en', title, subtitle?, text?, url, private?: true }
 *
 * 每句出两条：中文条目（lang zh，链到 /daymark/zh/）和英文条目（lang en，链到 /daymark/；有译文用译文当标题）。
 *   - title：句子（约 80 字截断）；subtitle：署名，和页面上一样（「作者 · 《出处》」/ "Author · Source"）
 *   - text：全文 + 译文 + 标签（≤2000 字，只参与匹配，搜索 Worker 不回给前端）
 *   - url：本站没有单句的深链；有作者 → 百味里这位作者的分组 #flavors/a/<作者>，没作者 → 拾录 #trove
 *   - private：对外不可见的句子（前后台分离 v1.1 §三：自己 use 关，或所属专题全关）标 private:true；/find 固定不给，AI 召回给 webmaster（v1.1 §四）
 *   - 随手一笔（note）只在 private:true 的条目 text 里带上；对外可见的句子不带，免得访客靠搜索试出内容
 *
 * 什么时候写：
 *   - 每次写接口成功（增 / 改 / 删 / 以后的导入）后由 index.js 用 ctx.waitUntil 重建
 *   - Cron 每小时兜底重建一次（wrangler.toml [triggers]），首次部署后也靠它填上。
 *     兜底时先读 KV 里那份的 metadata.sha（内容指纹，不含 generated 时间），一样就不写：一次读换一次写，
 *     省下账号共享的 KV 写额度（免费版每天 1000 次）。写接口触发的重建照常写。
 * 出错只打日志，不抛给调用方，绝不影响接口本身。
 */
import { QUOTE_COLS, rowToQuote } from './api/_quotes.js';
import { visibleSql } from './api/_store.js';

export const SITE = 'daymark';
export const KEY = 'site:' + SITE;
/** 本站在图志下的地址（不带结尾斜杠）：条目链接 = SITE_URL + /（英文）或 /zh/（中文）+ hash */
export const SITE_URL = 'https://styrigx.com/daymark';
const TITLE_MAX = 80;
const TEXT_MAX = 2000;
/* KV 单值上限 25 MiB；留余量，超了就去掉 text（标题、署名还能搜） */
const VALUE_MAX = 24 * 1024 * 1024;

/** 截断到 n 个字（按码点，不切坏表情），超了加省略号；换行压成空格 */
export function clip(s, n) {
  const flat = String(s || '').replace(/\s+/g, ' ').trim();
  const chars = [...flat];
  return chars.length > n ? chars.slice(0, n - 1).join('') + '…' : flat;
}

/** 署名，同 space/web/assets/daymark/js/daymark.js 的 attribution()：中文给诗词 / 书 / 电影 / 歌的出处加书名号 */
export function attribution(q, isEn) {
  const a = String((q && q.author) || '').trim();
  let s = String((q && q.source) || '').trim();
  if (s && !isEn) {
    const bare = s.replace(/^《/, '').replace(/》$/, '');
    const t = q.source_type || '';
    if (!/[《》]/.test(s) && (t === 'poetry' || t === 'book' || t === 'film' || t === 'song')) s = '《' + bare + '》';
  }
  return [a, s].filter(Boolean).join(' · ');
}

/** 能打开这句的页面：有作者 → 百味里的作者分组；没有 → 拾录 */
export function quoteUrl(q, isEn) {
  /* P4-3 PR-4c：英文 /daymark/，中文 /daymark/zh/（同主站 lib/lang-path.js 的规则，Worker 不能 import 前端文件） */
  const base = SITE_URL + (isEn ? '/' : '/zh/');
  const a = String((q && q.author) || '').trim();
  return a ? base + '#flavors/a/' + encodeURIComponent(a) : base + '#trove';
}

/**
 * 一句 → 两条索引（zh + en）。q 是 rowToQuote(row, true) 的结果（带 note）加 visible（对外可见，visibleSql）。
 * @param {Record<string, any>} q
 */
export function quoteItems(q) {
  const priv = q.visible === false;
  const tags = (q.tags || []).map((t) => '#' + t).join(' ');
  const note = priv ? q.note || '' : '';
  const out = [];
  for (const isEn of [false, true]) {
    const head = isEn && q.trans ? q.trans : q.text;
    const other = isEn && q.trans ? q.text : q.trans;
    /** @type {Record<string, any>} */
    const it = {
      id: 'quote:' + q.id + (isEn ? ':en' : ''),
      type: 'quote',
      lang: isEn ? 'en' : 'zh',
      title: clip(head, TITLE_MAX),
    };
    const sub = attribution(q, isEn);
    if (sub) it.subtitle = sub;
    const text = [head, other, tags, note].filter(Boolean).join('\n').slice(0, TEXT_MAX);
    if (text) it.text = text;
    it.url = quoteUrl(q, isEn);
    if (priv) it.private = true;
    out.push(it);
  }
  return out;
}

/** 从 D1 读全部句子（新的在前），拼成索引值 */
export async function buildIndex(db, now = Date.now()) {
  const { results } = await db.prepare(`SELECT ${QUOTE_COLS}, ${visibleSql('quotes')} AS vis FROM quotes ORDER BY created_at DESC, id`).all();
  const items = [];
  for (const r of results || []) items.push(...quoteItems({ ...rowToQuote(r, true), visible: Number(r.vis) === 1 }));
  return { site: SITE, generated: new Date(now).toISOString(), items };
}

/** 索引内容指纹：sha256(JSON {site, items})，不含 generated（时间每次都变） */
export async function contentSha(value) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify({ site: value.site, items: value.items })));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * 重建并写入 KV（metadata 带内容指纹 sha）。永不抛错：
 * 成功 {ok:true, count}，内容没变跳过写 {ok:true, count, unchanged:true}，失败 {ok:false, error}（只打日志，不带句子内容）。
 * @param {Record<string, any>} env
 * @param {number} [now]
 * @param {{skipUnchanged?: boolean}} [opts] skipUnchanged：KV 里那份的 metadata.sha 和这次一样就不写（Cron 兜底用）；
 *   读不到 / 读出错 / 没有 metadata 都照常写
 */
export async function rebuildSearchIndex(env, now = Date.now(), opts = {}) {
  try {
    const kv = env && env.KV_SEARCH_INDEX;
    if (!kv || typeof kv.put !== 'function') {
      console.error('[daymark-search] KV_SEARCH_INDEX binding missing');
      return { ok: false, reason: 'kv-binding-missing' };
    }
    if (!env.D1_QUOTES) {
      console.error('[daymark-search] D1_QUOTES binding missing');
      return { ok: false, reason: 'db-binding-missing' };
    }
    const value = await buildIndex(env.D1_QUOTES, now);
    let body = JSON.stringify(value);
    if (body.length > VALUE_MAX) {
      for (const it of value.items) delete it.text;
      body = JSON.stringify(value);
    }
    const sha = await contentSha(value);
    if (opts && opts.skipUnchanged && typeof kv.getWithMetadata === 'function') {
      let prev = null;
      try {
        prev = await kv.getWithMetadata(KEY);
      } catch (e) {
        prev = null; /* 读失败就照常写 */
      }
      if (prev && prev.value != null && prev.metadata && prev.metadata.sha === sha) {
        return { ok: true, count: value.items.length, unchanged: true };
      }
    }
    await kv.put(KEY, body, { metadata: { sha } });
    return { ok: true, count: value.items.length };
  } catch (e) {
    console.error('[daymark-search] rebuild failed: ' + (e && e.message ? e.message : 'error'));
    return { ok: false, reason: 'rebuild-failed' };
  }
}

const MUTATING = ['POST', 'PUT', 'DELETE', 'PATCH'];

/** 这次请求成功改了数据吗（写方法 + 2xx） */
export function isMutation(method, status) {
  return MUTATING.includes(String(method || '').toUpperCase()) && status >= 200 && status < 300;
}
