/**
 * @fileoverview 阅读器 /book/read/?id=<书 id>（layouts/book/read.html）：EPUB 用 foliate-js 的 <foliate-view>，PDF 用 pdf.js 逐页画 canvas（只画看得见的前后几页）。
 * 第三方库都是 /book/vendor/ 下的本地副本，按需动态 import（book-meta.js importVendor / loadPdfjs）。设置、进度规则在 reader-core.js。
 * - 书目：取 GET /book/api/books（服务端按身份给：能看私密的含私密书），找这本；找不到 = 「找不到这本书」。文件取 books/<id>/file（私密书服务端只给 book-manage）。
 * - 权限变量（v6.5.5 第 32、34 条 (c)）：book.catalog 或 book.read 关（GET /book/api/me 报的当前调用者能不能用）→ 不去调，直接「找不到这本书」（变量关 = 不存在，第 31 条）。
 * - 配色跟共享外壳的调色板：EPUB 正文的底色 / 字色 / 链接色读 <html> 上的 --sgx-* 当前值，调色板一换（<html> 的 class / data-palette 变）就重设；
 *   PDF 页在深色调色板下反色显示。
 * - 进度：翻页即写 localStorage（sgx-book-progress-<id>）；有 book-manage 时（D4：进度路由档 = book-manage）2 秒合并一次 PUT /book/api/books/<id>/progress {location, percent}，离开页面补发（keepalive）。
 *   打开时本地和接口两份取新的。EPUB 的位置是 CFI，PDF 是页码。
 * 测试钩子：#bo-rd 的 data-state（loading → ready / error）和 data-format（epub / pdf）。
 */
import { i18nTable } from '../../common/js/i18n/i18n.js';
import { api, envelope, probe, loadBooks, fileUrl } from './book-core.js';
import { setVendorBase, importVendor, loadPdfjs } from './book-meta.js';
import {
  LS_SETTINGS, lsProgressKey, CHROME_MARGIN, sanitizeSettings, marginToGap, pickProgress, epubLocation, pdfLocation, detectFormat, epubCss, tapZone,
} from './reader-core.js';

const tx = i18nTable('bookReader');
const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));

const root = $('bo-rd');
const bookId = new URLSearchParams(location.search).get('id') || '';
const slider = $('bo-rd-slider');
const pctEl = $('bo-rd-pct');
const epubHost = $('bo-rd-epub');
const pdfHost = $('bo-rd-pdf');

let settings = sanitizeSettings((() => { try { return JSON.parse(localStorage.getItem(LS_SETTINGS) || '{}'); } catch (e) { return {}; } })());
const saveSettings = () => { try { localStorage.setItem(LS_SETTINGS, JSON.stringify(settings)); } catch (e) { /* 存不了就算了 */ } };

let use = false;
let format = '';
let title = '';
/** @type {any} */ let view = null;
/** @type {any} */ let pdfDoc = null;
/** @type {any} */ let pdf = null;
let dragging = false;

/* ---------- 通用 ---------- */
function showError(/** @type {string} */ msg) {
  $('bo-rd-loading').hidden = true;
  $('bo-rd-err-msg').textContent = msg;
  $('bo-rd-err').hidden = false;
  root.setAttribute('data-state', 'error');
}
function setPct(/** @type {string} */ text, /** @type {number|null} */ v) {
  pctEl.textContent = text;
  if (!dragging && v != null) slider.value = String(v);
}
const toggleChrome = () => root.classList.toggle('is-bare');

/* ---------- 进度 ---------- */
let pending = /** @type {any} */ (null);
let saveT = 0;
function saveProgress(/** @type {string} */ loc, /** @type {number} */ percent) {
  const p = { location: loc, percent: Math.round(percent * 10) / 10, updated_at: Date.now() };
  try { localStorage.setItem(lsProgressKey(bookId), JSON.stringify(p)); } catch (e) { /* 忽略 */ }
  if (!use) return;
  pending = p;
  clearTimeout(saveT);
  saveT = window.setTimeout(flushProgress, 2000);
}
/** 这本书的进度接口（books/<id>/progress） */
const progressPath = () => 'books/' + encodeURIComponent(bookId) + '/progress';
function flushProgress() {
  if (!pending || !use) return;
  const body = JSON.stringify({ location: pending.location, percent: pending.percent });
  pending = null;
  clearTimeout(saveT);
  api(progressPath(), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {});
}
async function loadProgress() {
  let local = null;
  try { local = JSON.parse(localStorage.getItem(lsProgressKey(bookId)) || 'null'); } catch (e) { local = null; }
  let remote = null;
  if (use) {
    try { const got = await envelope(await api(progressPath())); if (got.ok) remote = got.data; } catch (e) { remote = null; }
  }
  return pickProgress(local, remote);
}

/* ---------- 目录 ---------- */
/** @param {any[]} items @param {(it: any) => void} go */
function tocList(items, go) {
  const ul = document.createElement('ul');
  ul.className = 'bo-toc';
  for (const it of items || []) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'bo-toc-it';
    b.textContent = it.label || '';
    b.addEventListener('click', () => { go(it); $('bo-sheet').close(); });
    li.appendChild(b);
    if (it.subitems && it.subitems.length) li.appendChild(tocList(it.subitems, go));
    ul.appendChild(li);
  }
  return ul;
}
/** @param {any[]} items @param {(it: any) => void} go */
function setToc(items, go) {
  const box = $('bo-rd-toc');
  box.innerHTML = '';
  if (!items || !items.length) {
    const p = document.createElement('p');
    p.className = 'bo-note';
    p.textContent = tx('noContents');
    box.appendChild(p);
    return;
  }
  box.appendChild(tocList(items, go));
}

/* ---------- EPUB ---------- */
/** 共享外壳调色板的当前色（--sgx-* 角色） */
function palette() {
  const cs = getComputedStyle(document.documentElement);
  const v = (/** @type {string} */ k, /** @type {string} */ d) => (cs.getPropertyValue(k) || '').trim() || d;
  return { bg: v('--sgx-bg-1', '#fff'), fg: v('--sgx-text-primary', '#111'), link: v('--sgx-primary', '#25c'), dark: document.documentElement.classList.contains('dark') };
}
function applyEpub() {
  const r = view && view.renderer;
  if (!r) return;
  if (r.setStyles) r.setStyles(epubCss(settings, palette()));
  r.setAttribute('flow', settings.flow);
  r.setAttribute('margin', CHROME_MARGIN);
  r.setAttribute('gap', marginToGap(settings.margin));
}
/** 页眉 = 当前章节名、页脚 = 页码（只有翻页模式有；每次 render 重建，所以在 relocate 里填） @param {any} d */
function marginals(d) {
  const r = view && view.renderer;
  if (!r || settings.flow !== 'paginated' || !r.heads || !r.feet) return;
  const label = (d && d.tocItem && d.tocItem.label) || title;
  const page = r.pages > 0 && r.page > 0 ? r.page + ' / ' + r.pages : '';
  for (const h of r.heads) h.textContent = label;
  for (const f of r.feet) f.textContent = page;
}
/** iframe 里的点击：换算成正文区的横坐标，左右翻页、中间显隐上下栏（链接走 foliate 自己的跳转） @param {MouseEvent} e */
function onEpubTap(e) {
  const t = /** @type {any} */ (e.target);
  if (t && t.closest && t.closest('a[href]')) return;
  const sel = e.view && e.view.getSelection && e.view.getSelection();
  if (sel && String(sel)) return;
  const fr = e.view && /** @type {any} */ (e.view).frameElement;
  const x = (fr ? fr.getBoundingClientRect().left : 0) + e.clientX;
  const box = epubHost.getBoundingClientRect();
  const z = tapZone(x, box.left, box.width);
  if (z === 'prev') view.goLeft();
  else if (z === 'next') view.goRight();
  else toggleChrome();
}
/** @param {ArrayBuffer} buf @param {any} progress */
async function openEpub(buf, progress) {
  await importVendor('foliate-js/view.js');
  view = document.createElement('foliate-view');
  view.className = 'bo-foliate';
  epubHost.hidden = false;
  epubHost.appendChild(view);
  await view.open(new File([buf], 'book.epub', { type: 'application/epub+zip' }));
  applyEpub();
  view.addEventListener('relocate', (/** @type {any} */ e) => {
    const d = e.detail || {};
    marginals(d);
    if (!d.cfi) return;
    const pct = Math.min(100, Math.max(0, (typeof d.fraction === 'number' ? d.fraction : 0) * 100));
    setPct(Math.round(pct) + '%', Math.round(pct * 10));
    saveProgress(d.cfi, pct);
  });
  view.addEventListener('load', (/** @type {any} */ e) => {
    const doc = e.detail && e.detail.doc;
    if (!doc) return;
    doc.addEventListener('click', onEpubTap);
    doc.addEventListener('keydown', onKey);
  });
  setToc(view.book.toc || [], (it) => view.goTo(it.href));
  const loc = epubLocation(progress);
  try {
    if (loc) await view.init({ lastLocation: loc });
    else await view.init({ showTextStart: true });
  } catch (e) {
    await view.init({ showTextStart: true });
  }
  marginals(null);
  slider.min = '0';
  slider.max = '1000';
  $('bo-rd-findbtn').hidden = false;
  /* 调色板换了（快捷面板 / 别的标签页改了 sgx-ui cookie 后 SgxUI.apply）：正文跟着重设 */
  new MutationObserver(applyEpub).observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-palette'] });
}

/* 书内搜索 */
let searchSeq = 0;
function wireSearch() {
  const q = $('bo-rd-q'), out = $('bo-rd-results');
  let deb = 0;
  const status = (/** @type {string} */ m) => { out.innerHTML = ''; const p = document.createElement('p'); p.className = 'bo-note'; p.textContent = m; out.appendChild(p); };
  const run = async (/** @type {string} */ query) => {
    const my = ++searchSeq;
    out.innerHTML = '';
    if (!query || !view) return;
    status(tx('searching'));
    let count = 0;
    for await (const r of view.search({ query })) {
      if (my !== searchSeq) return;
      if (r === 'done') break;
      if (r.subitems) {
        if (!count) out.innerHTML = '';
        const g = document.createElement('p');
        g.className = 'bo-find-g';
        g.textContent = r.label || '';
        out.appendChild(g);
        for (const sub of r.subitems) {
          count++;
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'bo-find-it';
          const ex = sub.excerpt || {};
          const m = document.createElement('mark');
          m.textContent = ex.match || '';
          b.append('…' + (ex.pre || ''), m, (ex.post || '') + '…');
          b.addEventListener('click', () => { searchSeq++; view.goTo(sub.cfi); $('bo-find').close(); });
          out.appendChild(b);
        }
      } else if (r.progress != null && !count) status(tx('searching') + ' ' + Math.round(r.progress * 100) + '%');
    }
    if (my === searchSeq && !count) status(tx('noResult'));
  };
  q.addEventListener('input', () => { clearTimeout(deb); deb = window.setTimeout(() => run(q.value.trim()), 400); });
  q.addEventListener('keydown', (/** @type {KeyboardEvent} */ e) => { if (e.key === 'Enter') { clearTimeout(deb); run(q.value.trim()); } });
  $('bo-find').addEventListener('close', () => { searchSeq++; if (view && view.clearSearch) view.clearSearch(); });
}

/* ---------- PDF ---------- */
const clamp = (/** @type {number} */ v, /** @type {number} */ a, /** @type {number} */ b) => Math.min(b, Math.max(a, v));
/** @param {any} pg */
function pageScale(pg) {
  const cw = pdfHost.clientWidth, ch = pdfHost.clientHeight;
  if (settings.pdfMode === 'page') return Math.min(cw / pg.w, ch / pg.h);
  if (settings.pdfMode === 'custom') return settings.pdfScale;
  return cw / pg.w;
}
function layoutPdf() {
  if (!pdf) return;
  const cw = pdfHost.clientWidth;
  pdf.tops = [];
  let y = 0;
  for (const pg of pdf.pages) {
    pg.scale = pageScale(pg);
    pg.wpx = Math.min(settings.pdfMode === 'custom' ? Infinity : cw, Math.floor(pg.w * pg.scale));
    pg.hpx = Math.floor(pg.h * pg.scale);
    pg.el.style.width = pg.wpx + 'px';
    pg.el.style.height = pg.hpx + 'px';
    pdf.tops.push(y);
    y += pg.hpx + 12;
  }
  /* 尾部留白：最后一页也能滚到顶 */
  pdf.trailer.style.height = Math.max(0, pdfHost.clientHeight - pdf.pages[pdf.pages.length - 1].hpx) + 'px';
  renderVisible();
}
let queue = Promise.resolve();
/** @param {number} i 页码（1 起） */
function renderPage(i) {
  const pg = pdf.pages[i - 1];
  if (!pg) return;
  const key = pg.scale.toFixed(4) + '|' + pdf.dpr;
  if (pg.key === key) return;
  pg.key = key;
  queue = queue.then(async () => {
    try {
      const page = await pdfDoc.getPage(i);
      const vp = page.getViewport({ scale: pg.scale * pdf.dpr });
      pg.canvas.width = Math.floor(vp.width);
      pg.canvas.height = Math.floor(vp.height);
      await page.render({ canvasContext: pg.canvas.getContext('2d'), viewport: vp }).promise;
      page.cleanup();
    } catch (e) { pg.key = ''; }
  });
}
function visibleRange() {
  const top = pdfHost.scrollTop, vh = pdfHost.clientHeight, n = pdf.tops.length;
  let first = 0;
  for (let i = 0; i < n; i++) { first = i; if (pdf.tops[i] + pdf.pages[i].hpx > top + 4) break; }
  let last = first;
  for (let i = first; i < n; i++) { if (pdf.tops[i] < top + vh - 4) last = i; else break; }
  return { a: Math.max(0, first - 2), b: Math.min(n - 1, last + 2), first };
}
function renderVisible() {
  if (!pdf) return;
  const { a, b } = visibleRange();
  for (let i = a; i <= b; i++) renderPage(i + 1);
}
let pdfSaveT = 0;
function onPdfScroll() {
  if (!pdf) return;
  const cur = visibleRange().first + 1, n = pdf.pages.length;
  pdf.cur = cur;
  setPct(cur + ' / ' + n, cur);
  $('bo-rd-page').value = String(cur);
  renderVisible();
  clearTimeout(pdfSaveT);
  pdfSaveT = window.setTimeout(() => saveProgress(String(cur), (cur / n) * 100), 1200);
}
/** @param {number} n @param {boolean} [instant] */
function gotoPage(n, instant) {
  if (!pdf) return;
  n = clamp(Math.round(n) || 1, 1, pdf.pages.length);
  pdfHost.scrollTo({ top: pdf.tops[n - 1] || 0, behavior: instant ? 'auto' : 'smooth' });
  if (instant) onPdfScroll();
}
/** @param {any} item */
async function outlinePage(item) {
  try {
    let dest = item.dest;
    if (typeof dest === 'string') dest = await pdfDoc.getDestination(dest);
    if (!dest || !dest[0]) return null;
    return (await pdfDoc.getPageIndex(dest[0])) + 1;
  } catch (e) { return null; }
}
/** PDF 缩放：width / page / custom（custom 带倍数） @param {string} mode @param {number} [scale] */
function zoomTo(mode, scale) {
  settings.pdfMode = /** @type {any} */ (mode);
  if (scale != null) settings.pdfScale = Math.round(clamp(scale, 0.3, 4) * 100) / 100;
  saveSettings();
  const keep = pdf ? pdf.cur : 1;
  layoutPdf();
  gotoPage(keep, true);
  syncSettingsUI();
}
/** @param {ArrayBuffer} buf @param {any} progress */
async function openPdf(buf, progress) {
  const lib = await loadPdfjs();
  pdfDoc = await lib.getDocument({ data: buf, isEvalSupported: false }).promise;
  const n = pdfDoc.numPages;
  pdf = { pages: [], tops: [], cur: 1, dpr: Math.min(2, window.devicePixelRatio || 1), trailer: null, pinch: null };
  pdfHost.hidden = false;
  for (let i = 1; i <= n; i++) {
    const page = await pdfDoc.getPage(i);
    const v = page.getViewport({ scale: 1 });
    const el = document.createElement('div');
    el.className = 'bo-pg';
    const canvas = document.createElement('canvas');
    const num = document.createElement('span');
    num.className = 'bo-pg-n';
    num.textContent = i + ' / ' + n;
    el.append(canvas, num);
    pdfHost.appendChild(el);
    pdf.pages.push({ w: v.width, h: v.height, el, canvas, key: '', scale: 1, wpx: 0, hpx: 0 });
    page.cleanup();
  }
  pdf.trailer = document.createElement('div');
  pdfHost.appendChild(pdf.trailer);
  layoutPdf();
  try {
    const outline = await pdfDoc.getOutline();
    const map = (/** @type {any[]} */ items) => (items || []).map((o) => ({ label: o.title || '', dest: o.dest, subitems: map(o.items) }));
    setToc(outline && outline.length ? map(outline) : [], async (it) => { const p = await outlinePage(it); if (p) gotoPage(p); });
  } catch (e) { setToc([], () => {}); }
  $('bo-rd-zoom').hidden = false;
  $('bo-rd-jump').hidden = false;
  $('bo-rd-total').textContent = '/ ' + n;
  $('bo-rd-page').max = String(n);
  slider.min = '1';
  slider.max = String(n);
  let raf = 0;
  pdfHost.addEventListener('scroll', () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(onPdfScroll); }, { passive: true });
  pdfHost.addEventListener('click', (/** @type {MouseEvent} */ e) => {
    const r = pdfHost.getBoundingClientRect();
    const z = tapZone(e.clientX, r.left, r.width, 0.25);
    if (z === 'prev') gotoPage(pdf.cur - 1);
    else if (z === 'next') gotoPage(pdf.cur + 1);
    else toggleChrome();
  });
  /* 双指缩放 → 自定义缩放 */
  const dist = (/** @type {TouchEvent} */ e) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
  pdfHost.addEventListener('touchstart', (/** @type {TouchEvent} */ e) => {
    if (e.touches.length === 2) pdf.pinch = { d: dist(e), s: pdf.pages[0] ? pdf.pages[0].scale : 1 };
  }, { passive: true });
  pdfHost.addEventListener('touchmove', (/** @type {TouchEvent} */ e) => {
    if (e.touches.length !== 2 || !pdf.pinch) return;
    e.preventDefault();
    settings.pdfMode = 'custom';
    settings.pdfScale = Math.round(clamp(pdf.pinch.s * dist(e) / pdf.pinch.d, 0.3, 4) * 100) / 100;
    layoutPdf();
  }, { passive: false });
  pdfHost.addEventListener('touchend', () => { if (pdf.pinch) { pdf.pinch = null; saveSettings(); syncSettingsUI(); } }, { passive: true });
  const pi = $('bo-rd-page');
  pi.addEventListener('change', () => gotoPage(parseInt(pi.value, 10) || 1));
  pi.addEventListener('keydown', (/** @type {KeyboardEvent} */ e) => { if (e.key === 'Enter') gotoPage(parseInt(pi.value, 10) || 1); });
  const start = pdfLocation(progress, n);
  requestAnimationFrame(() => gotoPage(start, true));
}

/* ---------- 设置面板 ---------- */
let lastTab = 'font';
function tab(/** @type {string} */ name) {
  if (name !== 'toc') lastTab = name;
  for (const b of document.querySelectorAll('[data-bo-tab]')) b.setAttribute('aria-selected', String(b.getAttribute('data-bo-tab') === name));
  for (const p of document.querySelectorAll('[data-bo-pane]')) /** @type {any} */ (p).hidden = p.getAttribute('data-bo-pane') !== name;
}
function openSheet(/** @type {string} */ name) {
  syncSettingsUI();
  tab(name);
  const d = $('bo-sheet');
  if (!d.open) d.showModal();
}
function syncSettingsUI() {
  const press = (/** @type {string} */ id, /** @type {string} */ v) => { for (const b of $(id).querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.getAttribute('data-v') === v)); };
  press('bo-rd-flow', settings.flow);
  press('bo-rd-zmode', settings.pdfMode);
  $('bo-rd-fs').value = String(settings.fontSize); $('bo-rd-fs-v').textContent = settings.fontSize + 'px';
  $('bo-rd-lh').value = String(settings.lineHeight); $('bo-rd-lh-v').textContent = settings.lineHeight.toFixed(1);
  $('bo-rd-mg').value = String(settings.margin); $('bo-rd-mg-v').textContent = marginToGap(settings.margin);
  const z = Math.round((pdf && pdf.pages[0] && settings.pdfMode !== 'custom' ? pdf.pages[0].scale : settings.pdfScale) * 100);
  $('bo-rd-zc').value = String(z); $('bo-rd-zc-v').textContent = z + '%';
}
/** 只显示本格式的设置 */
function formatUI() {
  for (const el of document.querySelectorAll('[data-bo-epub]')) /** @type {any} */ (el).hidden = format !== 'epub';
  for (const el of document.querySelectorAll('[data-bo-pdf]')) /** @type {any} */ (el).hidden = format !== 'pdf';
}
function wireSheet() {
  for (const b of document.querySelectorAll('[data-bo-tab]')) b.addEventListener('click', () => tab(b.getAttribute('data-bo-tab') || 'toc'));
  const epubChanged = () => { saveSettings(); syncSettingsUI(); if (format === 'epub') { applyEpub(); marginals(null); } };
  for (const b of $('bo-rd-flow').querySelectorAll('button')) b.addEventListener('click', () => { settings.flow = b.getAttribute('data-v') === 'scrolled' ? 'scrolled' : 'paginated'; epubChanged(); });
  for (const b of $('bo-rd-zmode').querySelectorAll('button')) b.addEventListener('click', () => { if (format === 'pdf') zoomTo(b.getAttribute('data-v') || 'width'); });
  $('bo-rd-fs').addEventListener('input', () => { settings = sanitizeSettings({ ...settings, fontSize: $('bo-rd-fs').value }); epubChanged(); });
  $('bo-rd-lh').addEventListener('input', () => { settings = sanitizeSettings({ ...settings, lineHeight: $('bo-rd-lh').value }); epubChanged(); });
  $('bo-rd-mg').addEventListener('input', () => { settings = sanitizeSettings({ ...settings, margin: $('bo-rd-mg').value }); epubChanged(); });
  $('bo-rd-zc').addEventListener('input', () => { if (format === 'pdf') zoomTo('custom', Number($('bo-rd-zc').value) / 100); });
}

/* ---------- 上下栏、键盘 ---------- */
function step(/** @type {number} */ dir) {
  if (format === 'epub' && view) { if (dir < 0) view.goLeft(); else view.goRight(); }
  else if (format === 'pdf' && pdf) gotoPage(pdf.cur + dir);
}
/** @param {KeyboardEvent} e */
function onKey(e) {
  const t = /** @type {any} */ (e.target);
  if (t && t.matches && t.matches('input, textarea, select')) return;
  if ($('bo-sheet').open || $('bo-find').open) return;
  if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); step(-1); }
  else if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); step(1); }
}
function wireChrome() {
  $('bo-rd-back').addEventListener('click', flushProgress);
  $('bo-rd-tocbtn').addEventListener('click', () => openSheet('toc'));
  $('bo-rd-setbtn').addEventListener('click', () => openSheet(lastTab));
  $('bo-rd-findbtn').addEventListener('click', () => { const d = $('bo-find'); if (!d.open) d.showModal(); $('bo-rd-q').focus(); });
  $('bo-rd-zin').addEventListener('click', () => zoomTo('custom', (pdf && pdf.pages[0] ? pdf.pages[0].scale : settings.pdfScale) + 0.25));
  $('bo-rd-zout').addEventListener('click', () => zoomTo('custom', (pdf && pdf.pages[0] ? pdf.pages[0].scale : settings.pdfScale) - 0.25));
  $('bo-rd-zfit').addEventListener('click', () => zoomTo('width'));
  $('bo-rd-prev').addEventListener('click', () => step(-1));
  $('bo-rd-next').addEventListener('click', () => step(1));
  slider.addEventListener('pointerdown', () => { dragging = true; });
  window.addEventListener('pointerup', () => { dragging = false; });
  slider.addEventListener('input', () => {
    const v = Number(slider.value);
    if (format === 'epub' && view) { setPct(Math.round(v / 10) + '%', null); view.goToFraction(v / 1000); }
    else if (format === 'pdf') gotoPage(v);
  });
  /* 弹层：× 关自己，点遮罩（dialog 本身）关 */
  for (const d of [$('bo-sheet'), $('bo-find')]) {
    d.addEventListener('click', (/** @type {MouseEvent} */ e) => {
      const t = /** @type {HTMLElement} */ (e.target);
      if (t === d || t.closest('[data-bo-close]')) d.close();
    });
  }
  document.addEventListener('keydown', onKey);
  window.addEventListener('resize', () => { if (format === 'pdf' && pdf) { const keep = pdf.cur; layoutPdf(); gotoPage(keep, true); } });
  window.addEventListener('pagehide', flushProgress);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushProgress(); });
}

/* ---------- 启动 ---------- */
async function boot() {
  if (!root) return;
  setVendorBase(root.getAttribute('data-bo-vendor') || '');
  wireChrome();
  wireSheet();
  wireSearch();
  if (!bookId) { showError(tx('errNoId')); return; }
  const can = await probe();
  use = can.manage;
  if (!can.catalog || !can.read) { showError(tx('errNotFound')); return; }
  let book = null;
  try {
    book = (await loadBooks()).find((/** @type {any} */ b) => String(b.id) === bookId) || null;
  } catch (e) { book = null; }
  if (!book) { showError(tx('errNotFound')); return; }
  title = book.title || '';
  $('bo-rd-title').textContent = title;
  if (title) document.title = title + ' | ' + (document.title.split(' | ').pop() || '');
  const progress = await loadProgress();
  let buf;
  try {
    const r = await api(fileUrl(bookId));
    if (!r.ok) throw new Error('HTTP ' + r.status);
    buf = await r.arrayBuffer();
  } catch (e) { showError(tx('errFile')); return; }
  format = detectFormat(book.format, buf);
  if (!format) { showError(tx('errFormat')); return; }
  root.setAttribute('data-format', format);
  formatUI();
  try {
    if (format === 'epub') await openEpub(buf, progress);
    else await openPdf(buf, progress);
  } catch (e) { showError(tx('errFile')); return; }
  $('bo-rd-loading').hidden = true;
  root.setAttribute('data-state', 'ready');
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
