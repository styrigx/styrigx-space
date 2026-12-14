/* assets/curio/js/curio.js —— 奇趣「发现」页逻辑（浏览器 IIFE；只看）。共用小工具在 cu-lib.js（window.SgxCurioLib，模板拼在本文件前面；node 测试时本文件导出 cu-lib 的纯函数）。
 *
 * - 「发现」= 奇趣首页 /curio/（中文 /curio/zh/）：分类 chips（全部 + 每个分类，hash #c/<分类 id>，只用 replaceState）。
 *   grep / 排序 / 分页在 curio-list.js（只动画好的卡片）；filterCats 的搜索词留给以后。
 * - 封面卡（设计稿 .cc）：封面位放站点图标（/api/links/<id>/icon，R2 缓存；取不到显示首字母方块）、「finds · 域名」、名字、#分类。点卡片在新标签页打开网址。
 * - 浏览页只看（前后台分离 v1.4 §五、§十二，U2）：收藏、编辑、管理分类、排序、删除、导入 / 导出全部搬到 /admin/curio/；本页没有写请求、没有编辑入口。
 * - 「未公开」标记（v1.4 §五；§十二第 5 条）：curio-manage 成员（GET /api/me 的 manage）看到的对外不可见的收藏（自己 use 关，或所属分类 use 关 = 被分组隐藏），
 *   卡片标题后面跟锁 +「未公开」；分类 chip 上只放锁图标（aria-label「未公开」）。访客永远看不到（访客的列表里本来就没有这些行，也没有 use 字段）。
 * - 中英文：名字、简介各两份，当前语言那份为空时显示另一份。
 *
 * 数据（API 契约 A4 curio，信封 {ok, data, page?}）：GET /api/me、/api/categories、/api/links（跟着 cursor 拉完，拼成分类树）。id 都是字符串。
 */
(function(){
"use strict";
var G = typeof globalThis !== 'undefined' ? globalThis : this;
var node = typeof module !== 'undefined' && module.exports;
/* node 测试：直接导出 cu-lib 的纯函数（浏览器里 cu-lib.js 已拼在前面，挂在 window.SgxCurioLib） */
var L = node ? require('./cu-lib.js') : G.SgxCurioLib;
if (node) { module.exports = L; return; }
if (!L) return;
var pick = L.pick, hostOf = L.hostOf, initial = L.initial, parseHash = L.parseHash, catHash = L.catHash, filterCats = L.filterCats, countLinks = L.countLinks, esc = L.esc;

/* ================= 页面 ================= */
var doc = G.document;
if (!doc.getElementById('cu-list')) return;
/* 界面文案（语言包化第二部分 2026-11-07）：页面里的 #sgx-i18n-curio，模板从字符串表 data/curio/i18n/<语言>.yaml 的 js.curio 输出，
   已经是「英文表 ← 页面语言表」的合并（缺键回退英文）；本文件不再认识任何语言。带数字的文案走 tr（复数按 Intl.PluralRules）。 */
var lang = doc.documentElement.lang || 'en';
var T = L.readDict(doc, 'curio');
var tr = L.makeTr(T, lang);
T.count = function(n){ return tr('count', { n: n }); };
var W = L.web(G);

var $ = function(s){ return doc.querySelector(s); };
var cats = [];
var canManage = false;   /* GET /api/me 的 manage：curio-manage（v6.5.5 第 30 条）——成员拿到全部、带 use，标「未公开」 */
var canIcon = false;     /* GET /api/me 的 curio.icon（v6.5.5 第 32、37 条：当前调用者能不能取站点图标；关 → 不请求，只画首字母方块） */
var loaded = false;
var cat = '';
var query = '';

/* ---------- 画 ---------- */
var LOCK = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
/** 封面卡（设计稿 .cc）：封面位 = 站点图标（取不到是首字母），「finds · 域名」/ 名字（+ 未公开标记）/ #分类；data-q 给 grep，data-s-* 给排序 */
function cardHTML(l, c, i){
  var name = pick(l.name, lang) || hostOf(l.url);
  var desc = pick(l.desc, lang);
  var cname = pick(c.name, lang);
  var hidden = canManage && L.hiddenMark(l, c);
  var q = [l.name && l.name.zh, l.name && l.name.en, l.desc && l.desc.zh, l.desc && l.desc.en, hostOf(l.url), cname].join(' ');
  return '<a class="sgx-cc cu-cc" href="' + esc(l.url) + '" target="_blank" rel="noopener noreferrer" data-id="' + esc(l.id) + '" title="' + esc((desc ? desc + ' · ' : '') + l.url) + '"'
    + ' data-q="' + esc(q) + '" data-ord="' + i + '" data-s-recent="' + esc(l.id) + '" data-s-order="' + i + '" data-s-name="' + esc(name) + '">'
    + '<span class="sgx-cc-im"><span class="cu-ic"><span class="cu-ic-letter" aria-hidden="true">' + esc(initial(name, l.url)) + '</span>'
    + (canIcon ? '<img src="/curio/api/links/' + esc(l.id) + '/icon" alt="" width="48" height="48" loading="lazy" decoding="async" onerror="this.remove()">' : '') + '</span></span>'
    + '<span class="sgx-cc-ci"><span class="sgx-cc-m" translate="no">finds · ' + esc(hostOf(l.url)) + '</span>'
    + '<span class="sgx-cc-t"><span class="cu-name">' + esc(name) + '</span>'
    + (hidden ? '<em class="cu-hidden-mark">' + LOCK + esc(T.hidden) + '</em>' : '') + '</span>'
    + '<span class="sgx-cc-k">#' + esc(cname) + '</span></span>'
    + '</a>';
}
function renderChips(){
  var html = '<button type="button" role="tab" class="sgx-chip" aria-selected="' + (cat === '') + '" data-cat="">' + esc(T.all) + ' <i>' + countLinks(cats) + '</i></button>';
  cats.forEach(function(c){
    if (!canManage && !c.links.length) return;
    html += '<button type="button" role="tab" class="sgx-chip" aria-selected="' + (cat === c.id) + '" data-cat="' + esc(c.id) + '">'
      + (canManage && L.categoryStatus(c) !== 'public' ? '<span class="cu-chip-lock" role="img" aria-label="' + esc(T.hidden) + '" title="' + esc(T.hidden) + '">' + LOCK + '</span>' : '')
      + esc(pick(c.name, lang)) + ' <i>' + c.links.length + '</i></button>';
  });
  $('#cu-chips').innerHTML = html;
}
function render(){
  if (cat && !cats.some(function(c){ return c.id === cat; })) cat = '';
  renderChips();
  var shown = filterCats(cats, query, cat);
  var list = $('#cu-list'), i = 0, html = '';
  shown.forEach(function(c){ c.links.forEach(function(l){ html += cardHTML(l, c, i++); }); });
  list.innerHTML = html;
  var empty = $('#cu-empty');
  var none = loaded && !countLinks(shown);
  empty.textContent = query ? T.noMatch : T.emptyVisitor;
  empty.classList.toggle('hidden', !none);
}

/* ---------- 筛选 ---------- */
$('#cu-chips').addEventListener('click', function(e){
  var b = e.target.closest('[data-cat]');
  if (!b) return;
  cat = b.dataset.cat || '';
  try { G.history.replaceState(null, '', G.location.pathname + G.location.search + catHash(cat)); } catch (err) {}
  render();
});
/* 同页改 hash（手输 #c/<分类>、从不认识的 hash 跳过来）：就地换分类 */
G.addEventListener('hashchange', function(){
  var next = parseHash(G.location.hash);
  if (next === cat) return;
  cat = next;
  if (loaded) render();
});

/* ---------- 启动 ---------- */
/* v6.5.5 第 34 条 (c)、第 37 条：先读 /me（{manage, curio.links, curio.icon}），变量关的路由不去调（不靠撞 404 发现）；
   curio.links 关（访客）→ 不取分类与收藏，页面按空的画（入口本来就藏起来了，第 35 条）。 */
function boot(){
  cat = parseHash(G.location.hash);
  W.getJSON('/me').then(function(m){
    var me = (m && m.data) || {};
    canManage = !!me.manage;
    canIcon = me['curio.icon'] === true;
    if (me['curio.links'] !== true) return [me, [], []];
    return Promise.all([me, W.getAll('/categories'), W.getAll('/links')]);
  }).then(function(r){
    cats = L.buildTree(r[1], r[2]);
    loaded = true;
    $('#cu-loading').classList.add('hidden');
    render();
  }).catch(function(){
    $('#cu-loading').textContent = (T.loadFail || T.failed);
  });
}
boot();
})();
