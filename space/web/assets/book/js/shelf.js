/**
 * @fileoverview 书架 /book/（layouts/book/section.html）：先探能力（book-core.js probe：book-manage + 权限变量 book.catalog / book.cover / book.read，v6.5.5），再取书目，画 tab / 命令链 / chips / 最近条 / 书架 / 详情弹层。
 * 过滤、排序、最近条的规则在 shelf-core.js（纯函数，有单测）；这里只管 DOM 和接口调用。
 * - 访客：只有公开书；没有「在读」tab、阅读状态 chips、最近阅读排序；公开书 ≥ 8 本时出「最近添加」条。
 * - book-manage（v6.5.5 起私密书与进度只认它，book-use 删除）：全部书 + 进度（角标、在读 tab、状态 chips、最近阅读条、默认按最近阅读排序）；另外多出「上传书籍」「补封面」两条命令；详情里能改公开、放进书单、换封面（上传图片 / 从书里重新提取）、改书名作者、删除（二次确认）。
 *   书目只取 GET /book/api/books（服务端按身份给：能看私密的拿到全部 + 进度）；能力取 GET /book/api/me。
 * - 权限变量（第 32、34 条 (c)）：book.catalog 关 → 不取书目（按空书架画）；book.cover 关 → 只画排版封面；book.read 关 → 没有「开始阅读」、不下载文件。
 */
import { i18nTable } from '../../common/js/i18n/i18n.js';
import {
  api, envelope, esc, probe, loadBooks, coverBoxHTML, fileUrl, pctOf, readState, READ_DONE, fmtSize, fmtDate, installCoverFallback,
} from './book-core.js';
import { setVendorBase, toWebp600, extractCover } from './book-meta.js';
import { grepWords, groupCounts, filtersActive, visibleBooks, stripOf, pickRandom, readHref } from './shelf-core.js';

const tx = i18nTable('book');
const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));

/** @type {{manage: boolean, catalog: boolean, cover: boolean, read: boolean}} */
let can = { manage: false, catalog: false, cover: false, read: false };
/** @type {any[]} */
let books = [];
const st = { group: 'all', statuses: new Set(), formats: new Set(), words: /** @type {string[]} */ ([]), sort: 'added', layout: 'grid' };
let readBase = '';
let lang = 'en';
/** 详情弹层当前的书；editing = 正在改书名作者 */
let cur = /** @type {any} */ (null);
let editing = false;
let toastT = 0;

/* ---------- 小工具 ---------- */
function toast(/** @type {string} */ msg) {
  const el = $('bo-toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastT);
  toastT = window.setTimeout(() => { el.hidden = true; }, 2600);
}

/** 阅读状态文字（访客没有） @param {any} b */
function statusLabel(b) {
  const p = pctOf(b);
  if (p == null || p <= 0) return tx('unread');
  if (p >= READ_DONE) return tx('readDone');
  return tx('readingPct', { n: Math.round(p) });
}

/** 封面右下角标：book-manage 才有（进度只给成员，D4），在读显示百分比、读完显示 ✓ @param {any} b */
function badgeHTML(b) {
  if (!can.manage) return '';
  const s = readState(b);
  if (s === 'read') return '<span class="bo-badge bo-badge-done" aria-hidden="true">✓</span>';
  if (s === 'reading') return '<span class="bo-badge" aria-hidden="true">' + Math.round(/** @type {number} */ (pctOf(b))) + '%</span>';
  return '';
}

/** @param {string} k @param {string} label @param {string} attrs @param {string} [cls] 额外的类 */
function cmdBtn(k, label, attrs, cls) {
  return '<button type="button" class="sgx-cmd' + (cls ? ' ' + cls : '') + '" ' + attrs + '><span class="sgx-cmd-k" translate="no">' + esc(k) + '</span><i>' + esc(label) + '</i></button>';
}

/** 开关（同上传队列的 .bo-sw） @param {string} f @param {string} label @param {boolean} on */
function swHTML(f, label, on) {
  return '<label class="bo-sw"><input type="checkbox" role="switch" data-bo-f="' + f + '"' + (on ? ' checked' : '') + '><span class="bo-sw-t" aria-hidden="true"></span><span>' + esc(label) + '</span></label>';
}

/* ---------- 书架 ---------- */
/** @param {any} b */
function itemHTML(b) {
  const meta = [b.author, String(b.format || '').toUpperCase()].filter(Boolean).join(' · ');
  const sub = can.manage ? statusLabel(b) : fmtDate(b.created_at, lang);
  if (st.layout === 'list') {
    return '<button type="button" class="bo-row" data-bo-book="' + esc(b.id) + '">'
      + '<span class="bo-row-cv">' + coverBoxHTML(b, 'sm', badgeHTML(b)) + '</span>'
      + '<span class="bo-row-i"><span class="bo-it-t">' + esc(b.title) + '</span>'
      + '<span class="bo-it-m">' + esc(meta) + '</span><span class="bo-it-m">' + esc(sub) + '</span></span></button>';
  }
  return '<button type="button" class="bo-card" data-bo-book="' + esc(b.id) + '">'
    + coverBoxHTML(b, 'md', badgeHTML(b))
    + '<span class="bo-it-t">' + esc(b.title) + '</span><span class="bo-it-m">' + esc(meta) + '</span></button>';
}

function renderCounts() {
  const n = groupCounts(books);
  for (const el of document.querySelectorAll('[data-bo-n]')) el.textContent = String(/** @type {any} */ (n)[el.getAttribute('data-bo-n') || 'all']);
  for (const a of document.querySelectorAll('[data-bo-group]')) {
    if (a.getAttribute('data-bo-group') === st.group) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
}

function renderControls() {
  for (const b of document.querySelectorAll('[data-bo-layout]')) b.setAttribute('aria-pressed', String(b.getAttribute('data-bo-layout') === st.layout));
  for (const c of document.querySelectorAll('[data-bo-status]')) c.setAttribute('aria-current', String(st.statuses.has(c.getAttribute('data-bo-status'))));
  for (const c of document.querySelectorAll('[data-bo-format]')) c.setAttribute('aria-current', String(st.formats.has(c.getAttribute('data-bo-format'))));
  $('bo-sort').value = st.sort;
}

function renderStrip() {
  const box = $('bo-strip');
  const s = stripOf(books, can.manage, filtersActive(st));
  if (!s) { box.hidden = true; $('bo-strip-list').innerHTML = ''; return; }
  const h = $('bo-strip-h');
  h.textContent = h.getAttribute(s.kind === 'recent' ? 'data-recent' : 'data-added') || '';
  $('bo-strip-list').innerHTML = s.books.map((b) => '<button type="button" class="bo-strip-it" data-bo-book="' + esc(b.id) + '">'
    + coverBoxHTML(b, 'sm', badgeHTML(b)) + '<span class="bo-it-t">' + esc(b.title) + '</span>'
    + (s.kind === 'recent' ? '<span class="bo-it-m">' + esc(statusLabel(b)) + '</span>' : '') + '</button>').join('');
  box.hidden = false;
}

function renderGrid() {
  const grid = $('bo-grid');
  $('bo-loading').hidden = true;
  $('bo-noresult').hidden = true;
  $('bo-empty').hidden = true;
  const chips = document.querySelector('.bo-chips');
  if (!books.length) {
    grid.hidden = true;
    grid.innerHTML = '';
    if (chips) /** @type {HTMLElement} */ (chips).hidden = true;
    $('bo-empty-text').textContent = can.manage ? tx('emptyManage') : tx('empty');
    const cta = $('bo-empty-cta');
    cta.hidden = !can.manage;
    const ci = cta.querySelector('i');
    if (ci) ci.textContent = tx('uploadFirst');
    $('bo-empty').hidden = false;
    return;
  }
  if (chips) /** @type {HTMLElement} */ (chips).hidden = false;
  const list = visibleBooks(books, st, lang);
  if (!list.length) {
    grid.hidden = true;
    grid.innerHTML = '';
    $('bo-noresult').textContent = tx('noResults');
    $('bo-noresult').hidden = false;
    return;
  }
  grid.setAttribute('data-layout', st.layout);
  grid.innerHTML = list.map(itemHTML).join('');
  grid.hidden = false;
}

function renderAll() {
  renderCounts();
  renderControls();
  renderStrip();
  renderGrid();
}

/* ---------- 详情弹层 ---------- */
/** @param {any} b */
function metaLines(b) {
  const a = [];
  if (b.author) a.push(b.author);
  if (b.format) a.push(String(b.format).toUpperCase());
  if (b.pages) a.push(tx('pages', { n: b.pages }));
  if (can.manage) a.push(statusLabel(b));
  const c = [];
  if (b.size) c.push(fmtSize(b.size));
  if (Array.isArray(b.tags) && b.tags.length) c.push(b.tags.join(lang === 'zh' ? '、' : ', '));
  const d = fmtDate(b.created_at, lang);
  if (d) c.push(d);
  return [a.join(' · '), c.join(' · ')];
}

function renderDetail() {
  const b = cur;
  if (!b) return;
  const body = $('bo-detail-body');
  const acts = $('bo-detail-acts');
  const cover = '<div class="bo-detail-cv">' + coverBoxHTML(b, 'md', badgeHTML(b)) + '</div>';
  if (editing) {
    body.innerHTML = '<div class="bo-detail">' + cover + '<div class="bo-detail-i">'
      + '<label class="bo-field"><span>' + esc(tx('title')) + '</span><input class="bo-in" id="bo-edit-title" value="' + esc(b.title) + '" autocomplete="off"></label>'
      + '<label class="bo-field"><span>' + esc(tx('author')) + '</span><input class="bo-in" id="bo-edit-author" value="' + esc(b.author || '') + '" autocomplete="off"></label>'
      + '</div></div>';
    acts.innerHTML = '<div class="sgx-cmds">' + cmdBtn(':w', tx('save'), 'data-bo-act="save"') + cmdBtn(':q', tx('cancel'), 'data-bo-act="noedit"') + '</div>';
    const t = $('bo-edit-title');
    if (t) t.focus();
    return;
  }
  const [m1, m2] = metaLines(b);
  const p = pctOf(b);
  const prog = can.manage && p != null && p > 0
    ? '<div class="bo-prog" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.round(p) + '" aria-label="' + esc(statusLabel(b)) + '"><i style="width:' + Math.round(p) + '%"></i></div>' : '';
  const manage = can.manage
    ? '<div class="bo-detail-mg">' + swHTML('vis', tx('publicToVisitors'), b.visibility === 'public') + swHTML('shelf', tx('inShelf'), Number(b.in_shelf) === 1)
      + '<p class="bo-detail-l">' + esc(tx('changeCover')) + '</p><div class="sgx-cmds">'
      + cmdBtn('cp ~/', tx('uploadImage'), 'data-bo-act="cover-up"') + cmdBtn('cover --extract', tx('reextract'), 'data-bo-act="cover-re"') + '</div></div>'
    : '';
  body.innerHTML = '<div class="bo-detail">' + cover + '<div class="bo-detail-i">'
    + '<h3 class="bo-detail-t">' + esc(b.title) + '</h3>'
    + (m1 ? '<p class="bo-detail-m">' + esc(m1) + '</p>' : '') + (m2 ? '<p class="bo-detail-m">' + esc(m2) + '</p>' : '')
    + prog + '</div></div>' + manage;
  const readLabel = can.manage && p != null && p > 0 ? tx('continueReading') : tx('startReading');
  acts.innerHTML = '<div class="sgx-cmds">'
    + (can.read ? '<a class="sgx-cmd bo-go" href="' + esc(readHref(readBase, b.id)) + '"><span class="sgx-cmd-k" translate="no">less</span><i>' + esc(readLabel) + '</i></a>' : '')
    + (can.manage ? cmdBtn('vi', tx('edit'), 'data-bo-act="edit"') + cmdBtn('rm', tx('deleteBook'), 'data-bo-act="del"', 'bo-danger') : '')
    + '</div>';
}

/** @param {string} id */
function openDetail(id) {
  const b = books.find((x) => String(x.id) === id);
  if (!b) return;
  cur = b;
  editing = false;
  renderDetail();
  const d = $('bo-detail');
  if (!d.open) d.showModal();
}

/** PATCH books/<id>；成功后用回来的书目换掉本地这本（保留进度字段）并重画 @param {any} b @param {Record<string, any>} patch */
async function updateBook(b, patch) {
  const r = await api('books/' + encodeURIComponent(b.id), {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
  });
  const e = await envelope(r);
  if (!e.ok) throw new Error(e.code);
  Object.assign(b, e.data || {});
  renderAll();
  if (cur === b) renderDetail();
}

/** 换封面：POST covers（键由服务端生成）→ PATCH cover_key @param {any} b @param {Blob} webp */
async function saveCover(b, webp) {
  const e = await envelope(await api('covers', { method: 'POST', headers: { 'Content-Type': 'image/webp' }, body: webp }));
  if (!e.ok || !e.data || !e.data.key) throw new Error(e.ok ? 'no-key' : e.code);
  await updateBook(b, { cover_key: e.data.key });
  toast(tx('coverUpdated'));
}

async function reextractCover() {
  const b = cur;
  if (!b) return;
  try {
    const r = await api(fileUrl(b.id));
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const webp = await extractCover(await r.blob(), b.format);
    if (!webp) { toast(tx('coverNotFound')); return; }
    await saveCover(b, webp);
  } catch (e) { toast(tx('failed')); }
}

async function saveEdit() {
  const b = cur;
  if (!b) return;
  const t = $('bo-edit-title'), a = $('bo-edit-author');
  const title = String(t.value || '').trim();
  if (!title) { t.focus(); return; }
  try {
    editing = false;
    await updateBook(b, { title, author: String(a.value || '').trim() });
    toast(tx('saved'));
  } catch (e) { editing = true; toast(tx('failed')); }
}

function askDelete() {
  $('bo-confirm-msg').textContent = tx('deleteConfirm');
  $('bo-confirm').showModal();
}

async function doDelete() {
  const b = cur;
  $('bo-confirm').close();
  if (!b) return;
  try {
    const e = await envelope(await api('books/' + encodeURIComponent(b.id), { method: 'DELETE' }));
    if (!e.ok) throw new Error(e.code);
    books = books.filter((x) => x !== b);
    try { localStorage.removeItem('sgx-book-progress-' + b.id); } catch (e) { /* 忽略 */ }
    cur = null;
    $('bo-detail').close();
    renderAll();
    toast(tx('deleted'));
  } catch (e) { toast(tx('failed')); }
}

async function backfill() {
  const btn = $('bo-backfill');
  btn.disabled = true;
  try {
    const e = await envelope(await api('covers/backfill', { method: 'POST' }));
    if (!e.ok) throw new Error(e.code);
    const j = e.data || {};
    const fixed = Number(j.fixed || 0), checked = Number(j.checked || 0);
    if (fixed > 0) {
      toast(tx('backfillDone', { fixed, checked }));
      books = can.catalog ? await loadBooks() : [];
      renderAll();
    } else toast(tx('backfillNone'));
  } catch (e) { toast(tx('failed')); }
  btn.disabled = false;
}

/* ---------- 事件 ---------- */
function wire() {
  const main = $('bo-main');
  for (const a of document.querySelectorAll('[data-bo-group]')) {
    a.addEventListener('click', (e) => {
      e.preventDefault();
      st.group = a.getAttribute('data-bo-group') || 'all';
      try { history.replaceState(null, '', st.group === 'all' ? location.pathname + location.search : '#' + st.group); } catch (x) { /* 忽略 */ }
      renderAll();
    });
  }
  /* grep：点「grep _」变行内输入；输入即过滤；Esc / 清空后失焦收起（同奇趣列表） */
  const gBtn = $('bo-grep'), gBox = $('bo-grep-box'), gIn = $('bo-q');
  const closeGrep = () => { gIn.value = ''; st.words = []; gBox.hidden = true; gBtn.hidden = false; gBtn.setAttribute('aria-expanded', 'false'); renderAll(); };
  gBtn.setAttribute('aria-expanded', 'false');
  gBtn.addEventListener('click', () => { gBtn.hidden = true; gBtn.setAttribute('aria-expanded', 'true'); gBox.hidden = false; gIn.focus(); });
  gIn.addEventListener('input', () => { st.words = grepWords(gIn.value); renderAll(); });
  gIn.addEventListener('keydown', (/** @type {KeyboardEvent} */ e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeGrep(); gBtn.focus(); } });
  gIn.addEventListener('blur', () => { if (!gIn.value.trim()) setTimeout(() => { if (document.activeElement !== gIn && !gIn.value.trim()) closeGrep(); }, 120); });

  $('bo-sort').addEventListener('change', () => { st.sort = $('bo-sort').value; renderAll(); });
  for (const b of document.querySelectorAll('[data-bo-layout]')) b.addEventListener('click', () => { st.layout = b.getAttribute('data-bo-layout') || 'grid'; renderAll(); });
  for (const c of document.querySelectorAll('[data-bo-status],[data-bo-format]')) {
    c.addEventListener('click', () => {
      const s = c.getAttribute('data-bo-status');
      const set = s ? st.statuses : st.formats;
      const v = s || c.getAttribute('data-bo-format') || '';
      if (set.has(v)) set.delete(v); else set.add(v);
      renderAll();
    });
  }
  $('bo-random').addEventListener('click', () => {
    const b = pickRandom(visibleBooks(books, st, lang));
    if (!b) { toast(tx('noResults')); return; }
    location.href = readHref(readBase, b.id);
  });
  $('bo-backfill').addEventListener('click', backfill);

  /* 书架、最近条：点一本开详情 */
  main.addEventListener('click', (/** @type {MouseEvent} */ e) => {
    const el = /** @type {HTMLElement} */ (e.target).closest('[data-bo-book]');
    if (el) openDetail(el.getAttribute('data-bo-book') || '');
  });

  /* 弹层：× / 取消关自己；点遮罩（dialog 本身）关 */
  for (const d of [$('bo-detail'), $('bo-confirm')]) {
    d.addEventListener('click', (/** @type {MouseEvent} */ e) => {
      const t = /** @type {HTMLElement} */ (e.target);
      if (t === d || t.closest('[data-bo-close]')) d.close();
    });
  }
  $('bo-detail').addEventListener('close', () => { editing = false; });
  $('bo-detail').addEventListener('click', (/** @type {MouseEvent} */ e) => {
    const btn = /** @type {HTMLElement} */ (e.target).closest('[data-bo-act]');
    if (!btn || !cur) return;
    const act = btn.getAttribute('data-bo-act');
    if (act === 'edit') { editing = true; renderDetail(); }
    else if (act === 'noedit') { editing = false; renderDetail(); }
    else if (act === 'save') saveEdit();
    else if (act === 'del') askDelete();
    else if (act === 'cover-up') $('bo-cover-input').click();
    else if (act === 'cover-re') reextractCover();
  });
  $('bo-detail').addEventListener('keydown', (/** @type {KeyboardEvent} */ e) => {
    if (e.key === 'Enter' && editing && /** @type {HTMLElement} */ (e.target).matches('.bo-in')) { e.preventDefault(); saveEdit(); }
  });
  $('bo-detail').addEventListener('change', async (/** @type {Event} */ e) => {
    const t = /** @type {HTMLInputElement} */ (e.target);
    const f = t.getAttribute('data-bo-f');
    if (!f || !cur) return;
    const b = cur;
    const patch = f === 'vis' ? { visibility: t.checked ? 'public' : 'private' } : { in_shelf: t.checked ? 1 : 0 };
    t.disabled = true;
    try { await updateBook(b, patch); } catch (x) { t.checked = !t.checked; t.disabled = false; toast(tx('failed')); }
  });
  $('bo-confirm-ok').addEventListener('click', doDelete);
  $('bo-cover-input').addEventListener('change', async () => {
    const inp = $('bo-cover-input');
    const file = inp.files && inp.files[0];
    inp.value = '';
    if (!file || !cur) return;
    try { await saveCover(cur, await toWebp600(file)); } catch (e) { toast(tx('failed')); }
  });
}

async function boot() {
  const main = $('bo-main');
  if (!main) return;
  /* 阅读器地址只取两个固定值之一，不把页面属性原样拼进链接 */
  readBase = main.getAttribute('data-bo-read') === '/book/zh/read/' ? '/book/zh/read/' : '/book/read/';
  lang = document.documentElement.lang || 'en';
  setVendorBase(main.getAttribute('data-bo-vendor') || '');
  installCoverFallback(document);
  wire();
  can = await probe();
  if (can.manage) {
    for (const el of document.querySelectorAll('[data-bo-group="reading"], [data-bo-status], [data-bo-use]')) {
      /** @type {any} */ (el).hidden = false;
      el.removeAttribute('disabled');
    }
    st.sort = 'recent';
  }
  if (can.manage) { $('bo-upload').hidden = false; $('bo-backfill').hidden = false; }
  /* book.read 关：没有「随便读一本」（阅读器取不到文件，变量关 = 不存在，第 31 条） */
  if (!can.read) $('bo-random').hidden = true;
  const h = location.hash.slice(1);
  if (h === 'shelf' || (h === 'reading' && can.manage)) st.group = h;
  try {
    books = can.catalog ? await loadBooks() : [];
  } catch (e) {
    $('bo-loading').textContent = tx('failed');
    return;
  }
  renderAll();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
