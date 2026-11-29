/**
 * @fileoverview 书架的纯逻辑（没有 DOM，Node 单测直接 import：tests/book/book-core.test.mjs）：分组、筛选、grep、排序、最近条、计数。
 * shelf.js 只管把结果画出来。
 *
 * 状态 state：
 * - group    all | reading（有进度且未读完；只有 book-use 有）| shelf（in_shelf = 1）
 * - statuses 阅读状态多选 unread / reading / read（只有 book-use 有）
 * - formats  格式多选 epub / pdf
 * - words    grep 词（按空白切、转小写），每个词都要出现在书名或作者里
 * - sort     added（添加时间，新的在前）| title | author | recent（最近阅读，没读过的排后面、按添加时间）
 */
import { readState } from './book-core.js';

/** 访客的「最近添加」条至少要有几本公开书才出 */
export const ADDED_STRIP_MIN = 8;
/** 最近条最多几本 */
export const STRIP_MAX = 5;

/** grep 词：按空白切、转小写 @param {string} q */
export function grepWords(q) {
  return String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
}

/** 这本书在不在这一组 @param {any} b @param {string} group */
export function inGroup(b, group) {
  if (group === 'reading') return readState(b) === 'reading';
  if (group === 'shelf') return Number(b.in_shelf) === 1;
  return true;
}

/** 三组各几本（tab 上的计数） @param {any[]} books */
export function groupCounts(books) {
  return {
    all: books.length,
    reading: books.filter((b) => inGroup(b, 'reading')).length,
    shelf: books.filter((b) => inGroup(b, 'shelf')).length,
  };
}

/** 筛选有没有生效（有就不出最近条） @param {{group: string, statuses: Set<string>, formats: Set<string>, words: string[]}} st */
export function filtersActive(st) {
  return st.group !== 'all' || st.statuses.size > 0 || st.formats.size > 0 || st.words.length > 0;
}

/**
 * 当前要显示的书（已过滤、已排序；不改原数组）。
 * @param {any[]} books
 * @param {{group: string, statuses: Set<string>, formats: Set<string>, words: string[], sort: string}} st
 * @param {string} [lang] 书名 / 作者排序用的语言
 */
export function visibleBooks(books, st, lang) {
  let list = books.filter((b) => inGroup(b, st.group));
  if (st.statuses.size) list = list.filter((b) => st.statuses.has(readState(b)));
  if (st.formats.size) list = list.filter((b) => st.formats.has(String(b.format || '').toLowerCase()));
  if (st.words.length) {
    list = list.filter((b) => {
      const hay = (String(b.title || '') + ' ' + String(b.author || '')).toLowerCase();
      return st.words.every((w) => hay.includes(w));
    });
  }
  const added = (a, b) => Number(b.created_at || 0) - Number(a.created_at || 0);
  const by = (k) => (a, b) => String(a[k] || '').localeCompare(String(b[k] || ''), lang || 'en') || added(a, b);
  if (st.sort === 'title') list.sort(by('title'));
  else if (st.sort === 'author') list.sort(by('author'));
  else if (st.sort === 'recent') {
    list.sort((a, b) => {
      const ta = a.progress_updated_at == null ? -1 : Number(a.progress_updated_at);
      const tb = b.progress_updated_at == null ? -1 : Number(b.progress_updated_at);
      return tb - ta || added(a, b);
    });
  } else list.sort(added);
  return list;
}

/**
 * 最近条：book-use = 最近阅读（有进度的，按进度时间新的在前，最多 5 本）；访客 = 最近添加（公开书 ≥ 8 本才有，最多 5 本）。
 * 筛选生效时没有。
 * @param {any[]} books @param {boolean} use @param {boolean} active 筛选是否生效
 * @returns {{kind: 'recent'|'added', books: any[]} | null}
 */
export function stripOf(books, use, active) {
  if (active) return null;
  if (use) {
    const list = books.filter((b) => b.progress_updated_at != null && b.percent != null)
      .sort((a, b) => Number(b.progress_updated_at || 0) - Number(a.progress_updated_at || 0)).slice(0, STRIP_MAX);
    return list.length ? { kind: 'recent', books: list } : null;
  }
  if (books.length < ADDED_STRIP_MIN) return null;
  return { kind: 'added', books: books.slice().sort((a, b) => Number(b.created_at || 0) - Number(a.created_at || 0)).slice(0, STRIP_MAX) };
}

/** 随机挑一本（空列表 null） @param {any[]} list @param {() => number} [rnd] */
export function pickRandom(list, rnd) {
  if (!list.length) return null;
  return list[Math.floor((rnd || Math.random)() * list.length) % list.length];
}

/** 阅读器地址（带 ?id=） @param {string} base 阅读器页地址 @param {string} id */
export function readHref(base, id) {
  return base + '?id=' + encodeURIComponent(id);
}
