/**
 * @fileoverview 书库三页（书架 shelf.js、阅读器 reader.js、上传 admin.js）共用：接口地址、能力探测、取书目、封面、格式化。
 * 没有 DOM 副作用（除了 installCoverFallback 挂一个全局 error 监听），Node 单测直接 import（tests/book/book-core.test.mjs）。
 *
 * 接口（styrigx-atlas-core 的 /book/api/*，workers/atlas-core/src/book/routes.js）：
 * - 公开：books（访客只有公开书）、cover?key=、file?id=、status
 * - book-use：private/me、private/books（含进度 percent / progress_updated_at）、private/cover?key=、private/file?id=、private/progress
 * - book-manage：admin/*（上传、改信息、删、补封面）；页面用 GET admin/books 是否 200 判断能不能管理
 */
import { esc } from '../../common/js/core/util.js';

export { esc };

/** 接口前缀（同源；atlas-core 的 /book/api/* 路由） */
export const API = '/book/api';

/** 已读判定：percent ≥ 99（EPUB 末页 fraction 很少正好 100；PDF 末页是 100） */
export const READ_DONE = 99;

/**
 * fetch 包一层：同源带 cookie。
 * @param {string} path 以 /book/api 开头的地址，或 API 下的相对路径（'books' → /book/api/books）
 * @param {RequestInit} [opts]
 */
export function api(path, opts) {
  const url = path.startsWith('/') ? path : API + '/' + path;
  return fetch(url, Object.assign({ credentials: 'same-origin' }, opts || {}));
}

/** GET 一个接口，200 → JSON，别的 → null（不抛） @param {string} path */
async function getJson(path) {
  try {
    const r = await api(path);
    return r.ok ? await r.json() : null;
  } catch (e) {
    return null;
  }
}

/**
 * 这位访客在书库能做什么：use = 能看私密书、记进度（private/me 200）；manage = 能上传和管理（admin/books 200）。
 * 两个请求并行；没有身份的访客两个都是 401。manage 不一定带 use（组各管各的），两样分开看。
 * @returns {Promise<{use: boolean, manage: boolean}>}
 */
export async function probe() {
  const [me, adm] = await Promise.all([
    api('private/me').then((r) => r.ok, () => false),
    api('admin/books').then((r) => r.ok, () => false),
  ]);
  return { use: !!me, manage: !!adm };
}

/**
 * 书目：能读私密的拿 private/books（全部书 + 进度）；只有 book-manage 的拿 admin/books（全部书，没有进度）；否则拿公开的 books。
 * loadBooks 失败抛错（页面显示「出了点问题」）。
 * @param {boolean} use @param {boolean} [manage]
 * @returns {string}
 */
export function booksPath(use, manage) {
  return use ? 'private/books' : manage ? 'admin/books' : 'books';
}

/** @param {boolean} use @param {boolean} [manage] @returns {Promise<any[]>} */
export async function loadBooks(use, manage) {
  const r = await api(booksPath(use, manage));
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json();
  return (j && Array.isArray(j.books)) ? j.books : [];
}

/** 存储状态（R2 有没有接上）；取不到按开着算（真没开时上传 init 会回 503） */
export async function storageEnabled() {
  const j = await getJson('status');
  return !j || j.storage_enabled !== false;
}

/**
 * 封面地址：有 book-use 走 private/cover（不看可见性），访客走 cover（只给公开书）。没封面 ''。
 * @param {any} b @param {boolean} use
 */
export function coverUrl(b, use) {
  if (!b || !b.cover_key) return '';
  /* 换封面后键不变（book/covers/<id>.webp），带上 updated_at 让浏览器取新图 */
  return API + (use ? '/private/cover?key=' : '/cover?key=') + encodeURIComponent(b.cover_key) + (b.updated_at ? '&v=' + encodeURIComponent(String(b.updated_at)) : '');
}

/** 书文件地址（阅读器用；同 coverUrl 的分档） @param {string} id @param {boolean} use */
export function fileUrl(id, use) {
  return API + (use ? '/private/file?id=' : '/file?id=') + encodeURIComponent(id);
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

/** 毫秒时间戳 → 本地日期（按页面语言）；没有 '' @param {any} v @param {string} lang */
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

/** 一本书的封面块（.bo-cover 2:3，里面是真封面或排版封面） @param {any} b @param {boolean} use @param {'md'|'sm'} [size] @param {string} [extra] 角标等 */
export function coverBoxHTML(b, use, size, extra) {
  const url = coverUrl(b, use);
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
