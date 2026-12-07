/**
 * @fileoverview 日刻 · 今日一句（/daymark/api/today，公开只读；合并 PR3 起和主站同源，接口 Worker styrigx-atlas 挂在 styrigx.com/daymark/api/*）。
 *
 * 主页 [03] 日刻（layouts/index.html #w-daymark，设计稿 .qt 强调线引言，整块点进日刻）用：
 * - paintDaymark()：画进模板里的 data-dm 槽位（text / trans / by / day / body / empty）
 * - mountDaymarkCounts()：小字第二行的「 · 拾录 N · 百味 N」（data-dm="counts"，默认隐藏；两个接口都拿到才显示，R-05）
 * - mountDaymarkToday()：先画本地缓存（同一天才用），再静默拉新；拉失败且没缓存 → 保持隐藏
 * （旧的大引号卡片结构 daymarkCardHtml / .dm-w-* 随对齐 PR-B 删除）
 *
 * 接口回信封 {ok, data: {picked_on, quote|null}}（API 契约 A4 daymark）；这里只留公开字段，换成内部形状 {ok, day, quote|null}（缓存、画卡片都用它），quote = {text, trans, author, source}。
 * 不读、不显示任何私密内容（随手一笔 note 等）：即使响应里带了别的字段也不用。
 * 本文件在 lib/ 层：不 import shell/ 或 apps/。
 */
import { getJSON, setJSON } from '../../prefs/storage.js';
import { i18nTable, pageLang } from '../../i18n/i18n.js';
import { daymarkCounts } from './daymark-counts.js';
/** 界面文案：页面字符串表 #sgx-i18n-space（语言包化 2026-11-07；当前语言已叠在英文上） */
const tx = i18nTable('space');

export const DAYMARK_API = '/daymark/api/today';
export const DAYMARK_CACHE = 'sgx-daymark-today';

/** 上海时区的今天（YYYY-MM-DD）；日刻按上海时区换日 */
export function todayShanghai() {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  } catch (e) {
    return '';
  }
}

/**
 * 日期「Oct 21」/「10月21日」：按页面语言交给 Intl（参数 en 保留兼容，不再用来二选一）
 * @param {string} day @param {boolean} [en]
 */
export function fmtDaymarkDay(day, en) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day || '');
  if (!m) return '';
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12));
  try {
    return new Intl.DateTimeFormat(pageLang(), { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(dt);
  } catch (e) {
    return m[2] + '-' + m[3];
  }
}

/**
 * 「— 作者《出处》」/「— Author, Source」：出处外框走字符串表 dmSourceWrap（en「{s}」，zh「《{s}》」），
 * 作者与出处的连接交给 Intl.ListFormat（en「, 」，zh 直接相连）。
 * @param {{author?:string, source?:string}} quote @param {boolean} [en]
 */
export function daymarkByline(quote, en) {
  if (!quote) return '';
  const raw = quote.source ? String(quote.source).replace(/^《|》$/g, '') : '';
  const src = raw ? (tx('dmSourceWrap', { s: raw }) || raw) : '';
  const parts = [quote.author || '', src].filter(Boolean);
  let by = '';
  try { by = new Intl.ListFormat(pageLang(), { type: 'unit', style: 'short' }).format(parts); } catch (e) { by = parts.join(' '); }
  return by ? '— ' + by : '';
}

/**
 * 把 /api/today 的结果画进卡片（只用公开字段）。
 * @param {HTMLElement} root @param {any} d @param {boolean} en
 * @returns {boolean} 是否画上了（d 无效时 false，卡片不动）
 */
export function paintDaymark(root, d, en) {
  if (!root || !d || !d.ok) return false;
  const q = function (k) { return /** @type {HTMLElement|null} */ (root.querySelector('[data-dm="' + k + '"]')); };
  const setT = function (k, v) { const el = q(k); if (el) el.textContent = v || ''; };
  /* 日期按设计稿 tb4.html 主页 [03] 写 YYYY-MM-DD（2026-11-15 R-05，原「11月15日」；fmtDaymarkDay 保留给别处） */
  setT('day', /^\d{4}-\d{2}-\d{2}$/.test(d.day || '') ? d.day : '');
  const quote = d.quote;
  const body = q('body'), empty = q('empty'), trans = q('trans');
  if (quote && quote.text) {
    setT('text', String(quote.text));
    if (trans) {
      trans.textContent = quote.trans ? String(quote.trans) : '';
      trans.classList.toggle('hidden', !quote.trans);
    }
    setT('by', daymarkByline(quote, en));
    if (body) body.classList.remove('hidden');
    if (empty) empty.classList.add('hidden');
  } else {
    if (body) body.classList.add('hidden');
    if (empty) empty.classList.remove('hidden');
  }
  root.classList.remove('hidden');
  root.hidden = false;
  return true;
}

/** 只留公开字段（缓存和渲染都用它） @param {any} d */
function publicPart(d) {
  const q = d && d.quote;
  return {
    ok: true,
    day: d.day,
    quote: q && q.text ? { text: q.text, trans: q.trans || '', author: q.author || '', source: q.source || '' } : null,
  };
}

/**
 * 挂载：先画缓存（同一天），再静默拉新。
 * @param {HTMLElement} root 卡片外层（初始隐藏）
 * @param {object} [o]
 * @param {boolean} [o.en]
 * @param {number} [o.timeoutMs] 默认 8000
 * @param {(painted: boolean) => void} [o.onSettled] 第一次有结论时调一次：缓存画上 / 拉到 / 拉失败
 * @param {() => boolean} [o.canPaintLate] 拉到时是否还允许画（锁屏：舞台已展示且之前没画过就不画，避免版面跳动）
 * @returns {() => void} 取消（之后的结果都丢弃）
 */
export function mountDaymarkToday(root, o) {
  const opts = o || {};
  const en = opts.en !== undefined ? !!opts.en : document.documentElement.lang === 'en';
  let settled = false;
  let cancelled = false;
  let painted = false;
  const settle = function (v) {
    if (settled) return;
    settled = true;
    if (opts.onSettled) {
      try { opts.onSettled(v); } catch (e) {}
    }
  };
  const cached = getJSON(DAYMARK_CACHE, null);
  if (cached && cached.ok && cached.day === todayShanghai()) {
    painted = paintDaymark(root, publicPart(cached), en);
    if (painted) settle(true);
  }
  if (typeof fetch !== 'function') {
    settle(painted);
    return function () { cancelled = true; };
  }
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctl ? setTimeout(function () { ctl.abort(); }, opts.timeoutMs || 8000) : 0;
  fetch(DAYMARK_API, { credentials: 'omit', mode: 'cors', signal: ctl ? ctl.signal : undefined })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (j) {
      if (cancelled) return;
      const d = j && j.ok && j.data ? { ok: true, day: j.data.picked_on, quote: j.data.quote } : null;
      if (!d || !d.ok) {
        settle(painted);
        return;
      }
      const pub = publicPart(d);
      setJSON(DAYMARK_CACHE, pub);
      if (painted || !opts.canPaintLate || opts.canPaintLate()) {
        painted = paintDaymark(root, pub, en) || painted;
      }
      settle(painted);
    })
    .catch(function () { if (!cancelled) settle(painted); })
    .then(function () { clearTimeout(timer); });
  return function () {
    cancelled = true;
    try { if (ctl) ctl.abort(); } catch (e) {}
  };
}

/**
 * 主页日刻小字的计数（2026-11-15 R-05）：GET /daymark/api/quotes + /daymark/api/collections（公开只读，分页拉完，带同源 cookie：
 * 登录了数到的和日刻页同一个人看到的一样），算法 = daymark-counts.js（与日刻页同一套）。
 * 槽位 [data-dm="counts"] 默认 hidden；两个都成功才填「 · 拾录 N · 百味 N」并显示，任何一个失败 / 超时都保持隐藏（只留「余响 · 日期」）。
 * 测试构建（<html data-sgx-test-no-api>）不问，除非 window.__sgxDaymarkApi = true（同 daymark.js）。
 * @param {HTMLElement} root @param {{timeoutMs?: number}} [o]
 * @returns {Promise<boolean>} 是否显示了
 */
export function mountDaymarkCounts(root, o) {
  const slot = root ? /** @type {HTMLElement|null} */ (root.querySelector('[data-dm="counts"]')) : null;
  if (!slot || typeof fetch !== 'function') return Promise.resolve(false);
  const de = document.documentElement;
  if (de && de.hasAttribute('data-sgx-test-no-api') && !(/** @type {any} */ (globalThis).__sgxDaymarkApi)) return Promise.resolve(false);
  const ms = (o && o.timeoutMs) || 8000;
  const get = function (/** @type {string} */ url) {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(function () { ctl.abort(); }, ms) : 0;
    return fetch(url, { credentials: 'same-origin', signal: ctl ? ctl.signal : undefined })
      .then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.json(); })
      .then(function (j) { clearTimeout(timer); if (!j || j.ok === false) throw new Error('bad'); return j; },
        function (e) { clearTimeout(timer); throw e; });
  };
  /* list 接口跟着 cursor 拉完（API 契约 A4 daymark：信封 {ok, data:[…], page:{next_cursor}}，limit 上限 200） */
  const all = function (/** @type {string} */ path) {
    /** @type {any[]} */
    let out = [];
    const next = function (/** @type {string} */ cursor) {
      return get(path + '?limit=200' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : '')).then(function (j) {
        if (!Array.isArray(j.data)) throw new Error('bad');
        out = out.concat(j.data);
        return j.page && j.page.next_cursor ? next(j.page.next_cursor) : out;
      });
    };
    return next('');
  };
  return Promise.all([all('/daymark/api/quotes'), all('/daymark/api/collections')]).then(function (res) {
    const c = daymarkCounts(res[0], res[1]);
    slot.textContent = tx('dmCounts', { q: c.trove, f: c.flavors }) || (' · ' + c.trove + ' · ' + c.flavors);
    slot.hidden = false;
    return true;
  }).catch(function () { slot.hidden = true; return false; });
}
