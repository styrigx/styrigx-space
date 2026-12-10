// space/workers/atlas/src/daymark/api/_quotes.js
// 句子：校验、行映射、今日一句的挑选（锁定 / 改写见 _today.js）。下划线开头：不是接口。
// 表（quotes、collections、collection_quotes、daily_pick）只由迁移建，现状表见 space/workers/atlas/README.md。
// 校验结果（API 契约 A4 daymark）：body 不是对象 → common.bad_request；字段不对 → common.bad_params + detail.field；改的时候一项都没给 → common.bad_request。
import { isoOf } from '../../common/time.js';

const bad = (/** @type {string} */ field) => ({ error: 'common.bad_params', detail: { field } });
const NOT_OBJECT = Object.freeze({ error: 'common.bad_request' });

/** 上限：正文、译文、随手一笔 500 字；作者 60；出处 120；标签最多 8 个、每个 20 字；总数 20000 条；
 *  百味专题：名字 30、简介 80、最多 200 个、每个最多 2000 句 */
export const LIMITS = {
  text: 500, trans: 500, note: 500, author: 60, source: 120, tags: 8, tag: 20, total: 20000,
  cname: 30, cintro: 80, collections: 200, members: 2000,
};

/** 出处类型：诗词 / 书 / 电影 / 歌 / 访谈 / 自己；空 = 没选 */
export const SOURCE_TYPES = ['poetry', 'book', 'film', 'song', 'interview', 'mine'];

/** 句子的列（use、note 只给 webmaster，见 rowToQuote） */
export const QUOTE_COLS = 'id, text, trans, author, source, source_type, tags, use, note, created_at, updated_at';


/** 去控制字符（保留换行）、去首尾空白、截断 */
export function cleanText(v, max, keepNewlines = false) {
  if (typeof v !== 'string') return '';
  let s = v.replace(/\r\n?/g, '\n');
  s = keepNewlines ? s.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '') : s.replace(/[\u0000-\u001f\u007f]/g, ' ');
  return s.replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
}

/** 标签：数组或逗号/空格分隔的字符串；去重、去 #、截断 */
export function cleanTags(v) {
  const raw = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,，、\s]+/) : [];
  const out = [];
  for (const t of raw) {
    const s = cleanText(String(t == null ? '' : t), LIMITS.tag).replace(/^#+/, '');
    if (s && !out.includes(s)) out.push(s);
    if (out.length >= LIMITS.tags) break;
  }
  return out;
}

/**
 * 校验新增 / 修改的字段。partial=true（修改）时只处理给了的字段。
 * @returns {{error:string, detail?: any} | {fields: Record<string, any>, collections?: string[]}}
 */
export function parseQuote(b, partial = false) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return NOT_OBJECT;
  /** @type {Record<string, any>} */
  const f = {};
  if (!partial || b.text !== undefined) {
    f.text = cleanText(b.text, LIMITS.text, true);
    if (!f.text) return bad('text');
  }
  if (!partial || b.trans !== undefined) f.trans = cleanText(b.trans, LIMITS.trans, true);
  if (!partial || b.author !== undefined) f.author = cleanText(b.author, LIMITS.author);
  if (!partial || b.source !== undefined) f.source = cleanText(b.source, LIMITS.source);
  if (!partial || b.source_type !== undefined) {
    const t = b.source_type == null ? '' : b.source_type;
    if (t !== '' && !SOURCE_TYPES.includes(t)) return bad('source_type');
    f.source_type = t;
  }
  if (!partial || b.note !== undefined) f.note = cleanText(b.note, LIMITS.note, true);
  if (!partial || b.tags !== undefined) f.tags = cleanTags(b.tags);
  /* use 开关（前后台分离 v1.1 §三）：布尔；新建不给 = 关 */
  if (!partial || b.use !== undefined) {
    const v = b.use === undefined ? false : b.use;
    if (typeof v !== 'boolean') return bad('use');
    f.use = v ? 1 : 0;
  }
  /* 归入百味：专题 id 数组（可选；给了就按它重设这句的归属） */
  let collections;
  if (b.collections !== undefined) {
    if (!Array.isArray(b.collections) || b.collections.length > LIMITS.collections) return bad('collections');
    collections = [];
    for (const c of b.collections) {
      if (typeof c !== 'string' || !ID_RE.test(c)) return bad('collections');
      if (!collections.includes(c)) collections.push(c);
    }
  }
  if (partial && Object.keys(f).length === 0 && !collections) return NOT_OBJECT;
  return { fields: f, collections };
}

function parseTags(raw) {
  try {
    const v = JSON.parse(raw || '[]');
    return Array.isArray(v) ? v.filter((t) => typeof t === 'string') : [];
  } catch (e) {
    return [];
  }
}

/**
 * D1 行 → 对外对象。use 与随手一笔（note）只有 full=true（webmaster 已登录）才带上；访客的响应里连这两个键都没有（前后台分离 v1.1 §四）。
 * @param {Record<string, any>} r
 * @param {boolean} [full]
 */
export function rowToQuote(r, full = false) {
  /** @type {Record<string, any>} */
  const q = {
    id: r.id,
    text: r.text,
    trans: r.trans || '',
    author: r.author || '',
    source: r.source || '',
    source_type: SOURCE_TYPES.includes(r.source_type) ? r.source_type : '',
    tags: parseTags(r.tags),
    created_at: isoOf(r.created_at),
    updated_at: isoOf(r.updated_at),
  };
  if (full) {
    q.use = Number(r.use) === 1;
    q.note = r.note || '';
  }
  return q;
}

/**
 * 百味专题：建 {name, intro?, use?}；改（partial）{name?, intro?, use?, quote_ids?}（quote_ids 按它重设专题里的句子和顺序），至少一项。
 * 专题之间的顺序走 POST /api/collections/reorder，不在这里。
 * @returns {{error:string, detail?: any} | {fields: Record<string, any>, quote_ids?: string[]}}
 */
export function parseCollection(b, partial = false) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return NOT_OBJECT;
  /** @type {Record<string, any>} */
  const f = {};
  if (!partial || b.name !== undefined) {
    f.name = cleanText(b.name, LIMITS.cname);
    if (!f.name) return bad('name');
  }
  if (!partial || b.intro !== undefined) f.intro = cleanText(b.intro, LIMITS.cintro);
  if (!partial || b.use !== undefined) {
    const v = b.use === undefined ? false : b.use;
    if (typeof v !== 'boolean') return bad('use');
    f.use = v ? 1 : 0;
  }
  let quote_ids;
  if (partial && b.quote_ids !== undefined) {
    if (!Array.isArray(b.quote_ids) || b.quote_ids.length > LIMITS.members) return bad('quote_ids');
    quote_ids = [];
    for (const id of b.quote_ids) {
      if (typeof id !== 'string' || !ID_RE.test(id)) return bad('quote_ids');
      if (!quote_ids.includes(id)) quote_ids.push(id);
    }
  }
  if (partial && Object.keys(f).length === 0 && !quote_ids) return NOT_OBJECT;
  return { fields: f, quote_ids };
}

/** 新句子 id：12 位十六进制 */
export function newId() {
  const b = new Uint8Array(6);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export const ID_RE = /^[0-9a-f]{12}$/;

/** 北京时间的日期 YYYY-MM-DD（东八区没有夏令时） */
export function dayInShanghai(now = Date.now()) {
  return new Date(now + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

/** FNV-1a 32 位 */
export function hash32(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * 今日一句的初选：在对外可见的句子里按日期挑一条。
 * 句子按 id 排好序传进来；空列表返回 null。挑中的结果由 _today.js 写进 daily_pick 锁住当天。
 * @param {{id:string}[]} sorted
 * @param {string} day
 */
export function pickForDay(sorted, day) {
  if (!sorted.length) return null;
  return sorted[hash32('daymark:' + day) % sorted.length];
}
