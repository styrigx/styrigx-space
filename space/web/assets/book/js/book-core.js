/**
 * @fileoverview 书库三页（书架 shelf.js、阅读器 reader.js、上传 admin.js）共用：接口地址、能力探测、取书目、封面、格式化。
 * 没有 DOM 副作用（除了 installCoverFallback 挂一个全局 error 监听），Node 单测直接 import（tests/book/book-core.test.mjs）。
 *
 * 接口（styrigx-atlas 的 /book/api/*，space/workers/atlas/src/book/routes.js；API 契约 A4 book，SGX-API-001）：
 * - JSON 一律信封：成功 {ok:true, data[, page:{next_cursor}]}，失败 {ok:false, error:{code[, detail]}}；书文件、封面不套信封
 * - 公开：me（{use, manage}）、books（分页；能看私密的拿到全部 + 进度）、books/<id>/file、books/<id>/cover、status
 * - book-use：books/<id>/progress
 * - book-manage：books/count、PATCH / DELETE books/<id>、POST covers、covers/backfill、uploads*
 * 权限不在路径里：同一个地址，服务端按身份给不同的内容。
 */
import { esc } from '../../common/js/core/util.js';

export { esc };

/** 接口前缀（同源；atlas 的 /book/api/* 路由） */
export const API = '/book/api';

/** 已读判定：percent ≥ 99（EPUB 末页 fraction 很少正好 100；PDF 末页是 100） */
export const READ_DONE = 99;

/** 书目一页取多少（接口上限 200） */
export const PAGE_LIMIT = 200;

/**
 * fetch 包一层：同源带 cookie。
 * @param {string} path 以 /book/api 开头的地址，或 API 下的相对路径（'books' → /book/api/books）
 * @param {RequestInit} [opts]
 */
export function api(path, opts) {
  const url = path.startsWith('/') ? path : API + '/' + path;
  return fetch(url, Object.assign({ credentials: 'same-origin' }, opts || {}));
}

/**
 * 读一个信封：成功 → { data, page }；失败 → { code }（error.code；不是信封时 'HTTP <状态>'）。不抛。
 * @param {Response} r
 * @returns {Promise<{ok: true, data: any, page: any} | {ok: false, code: string, detail: any}>}
 */
export async function envelope(r) {
  let j = null;
  try { j = await r.clone().json(); } catch (e) { j = null; }
  if (r.ok && j && j.ok === true) return { ok: true, data: j.data, page: j.page || null };
  const code = j && j.ok === false && j.error && typeof j.error.code === 'string' ? j.error.code : 'HTTP ' + r.status;
  return { ok: false, code, detail: (j && j.error && j.error.detail) || null };
}

/** GET 一个接口，成功 → data，别的 → null（不抛） @param {string} path */
async function getData(path) {
  try {
    const e = await envelope(await api(path));
    return e.ok ? e.data : null;
  } catch (e) {
    return null;
  }
}

/**
 * 这位访客在书库能做什么（GET me，公开；v6.5.5 第 37 条形状 {manage, book.catalog, book.cover, book.read}，旧形状 {use, manage} 不留）：
 * manage = book-manage 成员：能上传和管理、看私密书、记进度（D4：进度路由档 = book-manage）；
 * catalog / cover / read = 权限变量 book.catalog、book.cover、book.read（当前调用者能不能用；成员恒为 true）。变量关的路由前端不去调（第 34 条 (c)）。
 * 取不到按全都没有算（fail closed）。顺手把 cover 记下（coverUrl 关时一律回 ''，画排版封面，不去取图）。
 * @returns {Promise<{manage: boolean, catalog: boolean, cover: boolean, read: boolean}>}
 */
export async function probe() {
  const d = await getData('me');
  const on = (/** @type {string} */ k) => !!(d && d[k] === true);
  const can = { manage: on('manage'), catalog: on('book.catalog'), cover: on('book.cover'), read: on('book.read') };
  coverOn = can.cover;
  return can;
}

/**
 * 全部书目：GET books 按 next_cursor 一页页取完（服务端按身份过滤：访客只有公开书；能看私密的拿到全部 + 进度）。
 * 失败抛错（页面显示「出了点问题」）。
 * @returns {Promise<any[]>}
 */
export async function loadBooks() {
  const out = [];
  let cursor = null;
  for (let n = 0; n < 1000; n++) {
    const r = await api('books?limit=' + PAGE_LIMIT + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
    const e = await envelope(r);
    if (!e.ok) throw new Error(e.code);
    if (Array.isArray(e.data)) out.push(...e.data);
    cursor = e.page && e.page.next_cursor ? e.page.next_cursor : null;
    if (!cursor) break;
  }
  return out;
}

/** 存储状态（R2 有没有接上）；取不到按开着算（真没开时上传会回 503 book.storage_unavailable） */
export async function storageEnabled() {
  const d = await getData('status');
  return !d || d.storage_enabled !== false;
}

/** 时间（ISO 字符串或毫秒数）→ 毫秒；没有 / 读不出 0 @param {any} v */
export function msOf(v) {
  if (v == null || v === '') return 0;
  const n = typeof v === 'number' ? v : Date.parse(String(v));
  return Number.isFinite(n) ? n : 0;
}

/** 能不能取封面图（权限变量 book.cover，probe 记下；没探过当能，老调用方与单测不变） */
let coverOn = true;

/**
 * 封面地址：books/<id>/cover（私密书服务端只给能看私密的）。没封面 ''。
 * @param {any} b
 */
export function coverUrl(b) {
  if (!coverOn || !b || !b.cover_key || b.id == null) return '';
  /* 带上 updated_at 让浏览器在换封面后取新图 */
  return API + '/books/' + encodeURIComponent(String(b.id)) + '/cover' + (b.updated_at ? '?v=' + encodeURIComponent(String(b.updated_at)) : '');
}

/** 书文件地址（阅读器用） @param {string} id */
export function fileUrl(id) {
  return API + '/books/' + encodeURIComponent(String(id)) + '/file';
}

/** 进度百分比 0–100；没读过 null @param {any} b */
export function pctOf(b) {
  const p = b && b.percent;
  if (p == null || isNaN(Number(p))) return null;
  return Math.max(0, Math.min(100, Number(p)));
}

/** unread | reading | read @param {any} b */
export function readState(b) {
  const p = pctOf(b);
  if (p == null || p <= 0) return 'unread';
  if (p >= READ_DONE) return 'read';
  return 'reading';
}

/** 字节数 → 1.2 MB 这类 @param {number} b */
export function fmtSize(b) {
  b = Number(b) || 0;
  if (b < 1024) return Math.round(b) + ' B';
  if (b < 1048576) return (b / 1024).toFixed(1) + ' KB';
  if (b < 1073741824) return (b / 1048576).toFixed(1) + ' MB';
  return (b / 1073741824).toFixed(2) + ' GB';
}

/** 时间（ISO 字符串或毫秒数）→ 本地日期（按页面语言）；没有 '' @param {any} v @param {string} lang */
export function fmtDate(v, lang) {
  if (!v) return '';
  const d = new Date(typeof v === 'number' ? v : String(v));
  return isNaN(d.getTime()) ? '' : d.toLocaleDateString(lang || 'en', { year: 'numeric', month: 'numeric', day: 'numeric' });
}

/**
 * 书名断行：转义 + 在可断行标点 / 空格后插 <wbr>，配合 CSS word-break: keep-all，浏览器只在这些地方断行，不把一个词拆开。
 * 括号里的标点 / 空格不给断行机会（空格换 &nbsp;），右括号不会被孤立到下一行；一长串没有断行机会的字按 maxRun 均分插 <wbr>，末段不留单字。
 * @param {string} title @param {number} [maxRun] 一段最多几个字（默认 5）
 */
export function coverTitleHTML(title, maxRun) {
  const s = String(title == null ? '' : title);
  const K = maxRun || 5;
  const BREAK = '：、，,。；！？·/／';
  const isSpace = (c) => c === ' ' || c === '\t' || c === '\n';
  let out = '';
  let depth = 0;
  let run = '';
  const splitRun = (r) => {
    if (r.length <= K) return esc(r);
    const n = Math.ceil(r.length / K);
    const size = Math.ceil(r.length / n);
    const parts = [];
    for (let i = 0; i < r.length; i += size) parts.push(r.slice(i, i + size));
    if (parts.length > 1 && parts[parts.length - 1].length === 1) parts[parts.length - 2] += parts.pop();
    return parts.map(esc).join('<wbr>');
  };
  const flush = () => { if (run) { out += splitRun(run); run = ''; } };
  for (const c of s) {
    if (c === '（' || c === '(') {
      if (depth === 0) { flush(); if (out && !out.endsWith('<wbr>')) out += '<wbr>'; }
      depth++;
      out += esc(c);
    } else if (c === '）' || c === ')') {
      if (depth > 0) depth--;
      out += esc(c);
    } else if (depth > 0) {
      out += isSpace(c) ? '&nbsp;' : esc(c);
    } else if (isSpace(c) || BREAK.includes(c)) {
      flush();
      out += esc(c) + '<wbr>';
    } else {
      run += c;
    }
  }
  flush();
  return out;
}

/** 生成封面的配色：书名哈希取调色板前景 1–6 中的一个（CSS 类 bo-gen-c<N>） @param {string} title */
export function genTone(title) {
  let h = 0;
  const str = String(title || '');
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
  return (h % 6) + 1;
}

/**
 * 没有封面的书：排版封面（调色板色 + 居中书名 + 作者），和真封面同尺寸（铺满 .bo-cover）。
 * size：md（书名 + 作者）| sm（只书名、一行省略，最近阅读条 / 小图）
 * @param {string} title @param {string} author @param {'md'|'sm'} [size]
 */
export function genCoverHTML(title, author, size) {
  const sm = size === 'sm';
  let t = coverTitleHTML(title, sm ? 3 : 5);
  /* 一行省略时 <wbr> 在 Chromium 里照样会断行，sm 去掉 */
  if (sm) t = t.replace(/<wbr>/g, '');
  return '<span class="bo-gen bo-gen-c' + genTone(title) + (sm ? ' bo-gen-sm' : '') + '" aria-hidden="true">'
    + '<span class="bo-gen-t">' + t + '</span>'
    + (!sm && author ? '<span class="bo-gen-a">' + esc(author) + '</span>' : '') + '</span>';
}

/**
 * 封面 <img>：加载失败（404 / 网络）由 installCoverFallback 换成排版封面，不出裂图图标。
 * 不写内联 onerror（页面没有内联事件处理器），书名 / 作者 / 尺寸放 data-*。
 * @param {string} url @param {string} title @param {string} author @param {'md'|'sm'} [size]
 */
export function coverImgHTML(url, title, author, size) {
  return '<img class="bo-cover-img" src="' + esc(url) + '" alt="" loading="lazy" draggable="false"'
    + ' data-bo-cover-t="' + esc(title) + '" data-bo-cover-a="' + esc(author || '') + '" data-bo-cover-s="' + esc(size || 'md') + '">';
}

/** 一本书的封面块（.bo-cover 2:3，里面是真封面或排版封面） @param {any} b @param {'md'|'sm'} [size] @param {string} [extra] 角标等 */
export function coverBoxHTML(b, size, extra) {
  const url = coverUrl(b);
  return '<span class="bo-cover">' + (url ? coverImgHTML(url, b.title, b.author, size) : genCoverHTML(b.title, b.author, size)) + (extra || '') + '</span>';
}

/** 全页一次：封面图加载失败 → 换成排版封面（error 不冒泡，用捕获阶段） @param {Document} doc */
export function installCoverFallback(doc) {
  doc.addEventListener('error', (e) => {
    const img = /** @type {any} */ (e.target);
    if (!img || img.tagName !== 'IMG' || !img.hasAttribute('data-bo-cover-t')) return;
    const tmp = doc.createElement('span');
    tmp.innerHTML = genCoverHTML(img.getAttribute('data-bo-cover-t') || '', img.getAttribute('data-bo-cover-a') || '', /** @type {any} */ (img.getAttribute('data-bo-cover-s') || 'md'));
    if (tmp.firstChild) img.replaceWith(tmp.firstChild);
  }, true);
}
