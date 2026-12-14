/* assets/curio/js/admin.js —— /admin 奇趣（前后台分离 v1.4 §六、§十二 U2 定案，Gray 2026-12-14 04:56；浏览器 IIFE）。共用小工具在 cu-lib.js（window.SgxCurioLib，模板拼在本文件前面）。
 *
 * 三张页（<main data-cu-admin>）：
 * - list：/admin/curio/。「分类 / 收藏」两个标签（第 1 条；#links = 收藏）。
 *   分类：每行 名称 · 条数 · 状态（公开 / 未公开）· use 开关 · 上移 / 下移（POST /api/categories/reorder，全量 ids；失败回弹 + toast）。
 *   收藏：按分类分组（分组标题 = 分类名 + 它的状态），顶部 chips 筛选（同浏览页的 chips；未公开的分类只放锁图标），一次拉全（第 6 条）；
 *   每行 标题（cu-lib linkTitle：名字 · 域名）· 状态（公开 / 未公开 / 被分组隐藏，打开分组后生效——被分组隐藏时只显示这一整句，第 3 条）· use 开关。
 *   开关点了立刻 PATCH {"use": …}，失败回弹 + toast（不二次确认）；被分组隐藏时开关照常可点。
 *   命令条：新建（categories/new/、links/new/）；导入、导出（第 10 条：root 档，非 root 领 GUI 通行密钥单次票，第 8、9 条；导入默认未公开，勾「导入为公开」才发 ?use=1）。
 * - category：/admin/curio/categories/<id>/（new = 新建）。中英文名、use（新建默认关，第 2 条）；这个分类里的收藏上移 / 下移（第 7 条，POST /api/links/reorder {category_id, ids: 全量}）；
 *   保存后回列表（分类标签）；删除（第 4 条：manage、只能删空分类）用确认框，还有收藏时删除键不可点。
 * - link：/admin/curio/links/<id>/（new = 新建）。表单原样搬自浏览页原来的编辑浮层（网址 + 自动填写、名字、英文名和简介、简介、分类 + 当场新建、自定义图标），
 *   「仅自己可见」换成 use 开关（新建默认关）；保存后回列表（收藏标签）；删除（manage）用确认框。
 * 带 id 的编辑页地址由 static/_redirects 200 改写到同一张静态页（new/），id 从 location.pathname 取（cu-lib adminRoute）。
 * 单次票（导入 / 导出）：cu-lib web().sudoTicket → window.SgxSudoPass（common/js/frame/account/identity/sudo-pass.js，管理页顶栏 topbar/admin.js 挂）；取消什么都不发，只提示「已取消」。
 * 没登录：网关回骨架、页面标记 <html data-sgx-lock-session="locked">——不取任何数据；骨架就是登录页，GUI 登录成功页面标记变成 valid 后重载当前 URL（深链保留）。
 * 测试构建（<html data-sgx-test-no-api>）不取数据，e2e 要测时先设 window.__sgxCurioApi = true。
 */
(function(){
"use strict";
var G = window, doc = document, L = G.SgxCurioLib;
var main = doc.getElementById('cu-admin');
if (!main || !L) return;
var PAGE = main.getAttribute('data-cu-admin');
/* 只认本站的 /admin/curio/ 与 /zh/admin/curio/（属性来自模板；别的值一律回默认，不跳外站） */
var BASE = main.getAttribute('data-cu-base') === '/zh/admin/curio/' ? '/zh/admin/curio/' : '/admin/curio/';
var lang = doc.documentElement.lang || 'en';
var T = L.readDict(doc, 'curio');
var tr = L.makeTr(T, lang);
var FRAME = L.readDict(doc, 'frame');
var W = L.web(G, { admin: true });
var esc = L.esc, pick = L.pick, toast = W.toast;
var $ = function(s){ return doc.querySelector(s); };
/* 保存 / 删除后回列表，toast 在列表页出（跨页一次性提示，键只在本页用） */
var FLASH = 'sgx-cu-admin-flash';

/**
 * 失败的提示：单次票取消 / 没有通行密钥 = 外壳表 login.passkeyCancelled / passkeyUnavailable；
 * 本站常见码用本站文案（网址重复、分类非空、名字 / 网址不对、上限）；其余错误码在共享外壳表 errors.<产品>.<码> 就用它；403 common.forbidden = 无权限句；兜底通用。
 */
function failText(e){
  var LG = FRAME.login || {};
  if (e && e.sgxCancelled) return LG.passkeyCancelled || T.failed;
  if (e && e.sgxUnavailable) return LG.passkeyUnavailable || T.failed;
  var c = (e && e.code) || '';
  var field = e && e.detail && e.detail.field;
  if (c === 'curio.duplicate_url') return T.dup;
  if (c === 'curio.category_not_empty') return T.notEmpty;
  if (c === 'curio.limit_reached') return T.limit;
  if (c === 'common.bad_params' && field === 'url') return T.needUrl;
  if (c === 'common.bad_params' && field === 'name') return T.needName;
  var dot = c.indexOf('.');
  var errs = FRAME.errors || {};
  var m = dot > 0 && errs[c.slice(0, dot)] ? errs[c.slice(0, dot)][c.slice(dot + 1)] : '';
  if (m) return m;
  return c === 'common.forbidden' && T.noPermission ? T.noPermission : T.failed;
}
function haptic(){ W.haptic(); }

/* ---------- 锁：没登录不取数据（登录卡在骨架上），登录后重载 ---------- */
function locked(){ return doc.documentElement.getAttribute('data-sgx-lock-session') === 'locked'; }
function waitUnlock(){
  var mo = new MutationObserver(function(){ if (doc.documentElement.getAttribute('data-sgx-lock-session') === 'valid') { mo.disconnect(); G.location.reload(); } });
  mo.observe(doc.documentElement, { attributes: true, attributeFilter: ['data-sgx-lock-session'] });
}
function noApi(){ return doc.documentElement.hasAttribute('data-sgx-test-no-api') && !G.__sgxCurioApi; }

/* ---------- 弹层（确认框；同浏览页原来的 ask） ---------- */
function openOverlay(id){ var el = doc.getElementById(id); if (!el) return; el.classList.add('open'); doc.body.style.overflow = 'hidden'; }
function closeOverlay(id){
  var el = doc.getElementById(id); if (!el) return;
  el.classList.remove('open');
  if (!doc.querySelector('.bk-overlay.open')) doc.body.style.overflow = '';
}
var confirmFn = null;
function ask(msg, okLabel, fn){
  $('#confirm-msg').textContent = msg;
  $('#confirm-ok').textContent = okLabel;
  confirmFn = fn;
  openOverlay('confirm-wrap');
}
if ($('#confirm-wrap')) {
  doc.querySelectorAll('[data-close]').forEach(function(b){ b.addEventListener('click', function(){ confirmFn = null; closeOverlay(b.dataset.close + '-wrap'); }); });
  doc.addEventListener('keydown', function(e){ if (e.key === 'Escape' && doc.querySelector('.bk-overlay.open')) { confirmFn = null; closeOverlay('confirm-wrap'); } });
  $('#confirm-cancel').addEventListener('click', function(){ confirmFn = null; closeOverlay('confirm-wrap'); });
  $('#confirm-ok').addEventListener('click', function(){ var f = confirmFn; confirmFn = null; closeOverlay('confirm-wrap'); if (f) f(); });
}

/** 回列表（tab = 'links' 时到收藏标签），列表页出 toast msg */
function backToList(tab, msg){
  try { if (msg) G.sessionStorage.setItem(FLASH, msg); } catch (e) {}
  G.location.assign(BASE + (tab === 'links' ? '#links' : ''));
}
function showErr(msg){ var el = $('#edit-err'); if (!el) { toast(msg); return; } el.textContent = msg; el.classList.remove('hidden'); }
function clearErr(){ var el = $('#edit-err'); if (el) el.classList.add('hidden'); }
function failLoad(){ var n = $('#adm-note'); if (n) { n.textContent = T.loadFail || T.failed; n.classList.remove('hidden'); } }

var SWITCH = '<span class="shrink-0 w-12 h-7 rounded-full bg-[var(--sgx-switch-track-off)] peer-checked:bg-[var(--sgx-switch-track-on)] relative transition-colors after:content-[\'\'] after:absolute after:top-1 after:left-1 after:w-5 after:h-5 after:rounded-full after:bg-[var(--sgx-switch-thumb-off)] peer-checked:after:bg-[var(--sgx-switch-thumb-on)] after:shadow-sm after:transition-transform peer-checked:after:translate-x-5"></span>';
var UP = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 14l6-6 6 6"/></svg>';
var DOWN = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 10l6 6 6-6"/></svg>';
var LOCK = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
/* 状态列：被分组隐藏时只显示整句（第 3 条：设计稿原文「被分组隐藏，打开分组后生效」），不另标短状态 */
var STATUS = { 'public': 'statusPublic', hidden: 'hidden', groupHidden: 'groupHiddenHint' };

function orderBtns(i, n){
  return '<span class="cu-adm-order">'
    + '<button type="button" class="cu-adm-rbtn" data-move="-1" data-i="' + i + '" aria-label="' + esc(T.up) + '"' + (i === 0 ? ' disabled' : '') + '>' + UP + '</button>'
    + '<button type="button" class="cu-adm-rbtn" data-move="1" data-i="' + i + '" aria-label="' + esc(T.down) + '"' + (i === n - 1 ? ' disabled' : '') + '>' + DOWN + '</button></span>';
}
function switchHTML(on, title){
  return '<label class="cu-adm-sw"><input type="checkbox" class="peer sr-only" data-use' + (on ? ' checked' : '') + ' aria-label="' + esc(T.statusPublic + ' · ' + title) + '">' + SWITCH + '</label>';
}

/* ================= 列表 ================= */
function listPage(){
  var categories = [], links = [];
  var chip = '';
  var tab = 'categories';
  function setTab(t){
    tab = t === 'links' ? 'links' : 'categories';
    doc.querySelectorAll('[data-adm-tab]').forEach(function(a){
      if (a.getAttribute('data-adm-tab') === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
      a.setAttribute('aria-selected', a.getAttribute('data-adm-tab') === tab ? 'true' : 'false');
    });
    doc.querySelectorAll('[data-adm-pane]').forEach(function(p){ p.hidden = p.getAttribute('data-adm-pane') !== tab; });
  }
  function tabFromHash(){ return G.location.hash === '#links' ? 'links' : 'categories'; }
  G.addEventListener('hashchange', function(){ setTab(tabFromHash()); });
  setTab(tabFromHash());
  try { var f = G.sessionStorage.getItem(FLASH); if (f) { G.sessionStorage.removeItem(FLASH); toast(f); } } catch (e) {}

  function catOf(id){ return categories.filter(function(c){ return c.id === id; })[0] || null; }
  function countIn(id){ return links.filter(function(l){ return l.category_id === id; }).length; }
  function catRow(c, i, n){
    var st = L.categoryStatus(c), title = pick(c.name, lang);
    return '<li class="cu-adm-row" data-kind="c" data-id="' + esc(c.id) + '">'
      + '<a class="cu-adm-title" href="' + esc(BASE + 'categories/' + encodeURIComponent(c.id) + '/') + '">' + esc(title) + '</a>'
      + '<span class="cu-adm-n">' + esc(T.count(countIn(c.id))) + '</span>'
      + '<span class="cu-adm-st" data-st="' + st + '">' + esc(T[STATUS[st]]) + '</span>'
      + switchHTML(c.use === true, title) + orderBtns(i, n) + '</li>';
  }
  function linkRow(l){
    var c = catOf(l.category_id), st = L.linkStatus(l, c), title = L.linkTitle(l, lang);
    return '<li class="cu-adm-row" data-kind="l" data-id="' + esc(l.id) + '">'
      + '<a class="cu-adm-title" href="' + esc(BASE + 'links/' + encodeURIComponent(l.id) + '/') + '">' + esc(title) + '</a>'
      + '<span class="cu-adm-st" data-st="' + st + '">' + esc(T[STATUS[st]]) + '</span>'
      + switchHTML(l.use === true, title) + '</li>';
  }
  function renderChips(){
    var html = '<button type="button" role="tab" class="sgx-chip" aria-selected="' + (chip === '') + '" data-chip="">' + esc(T.all) + ' <i>' + links.length + '</i></button>';
    categories.forEach(function(c){
      html += '<button type="button" role="tab" class="sgx-chip" aria-selected="' + (chip === c.id) + '" data-chip="' + esc(c.id) + '">'
        + (L.categoryStatus(c) !== 'public' ? '<span class="cu-chip-lock" role="img" aria-label="' + esc(T.hidden) + '" title="' + esc(T.hidden) + '">' + LOCK + '</span>' : '')
        + esc(pick(c.name, lang)) + ' <i>' + countIn(c.id) + '</i></button>';
    });
    $('#adm-chips').innerHTML = html;
  }
  function render(){
    if (chip && !catOf(chip)) chip = '';
    var empty = '<li class="cu-note">' + esc(T.emptyVisitor) + '</li>';
    $('#adm-categories').innerHTML = categories.map(function(c, i){ return catRow(c, i, categories.length); }).join('') || empty;
    renderChips();
    var groups = categories.filter(function(c){ return !chip || c.id === chip; }).map(function(c){
      var mine = links.filter(function(l){ return l.category_id === c.id; });
      if (!mine.length) return '';
      var st = L.categoryStatus(c);
      return '<section class="cu-adm-group" data-cat="' + esc(c.id) + '"><h2 class="cu-adm-group-h"><span>' + esc(pick(c.name, lang)) + '</span>'
        + '<span class="cu-adm-st" data-st="' + st + '">' + esc(T[STATUS[st]]) + '</span></h2>'
        + '<ul class="cu-adm-list" role="list">' + mine.map(linkRow).join('') + '</ul></section>';
    }).join('');
    $('#adm-links').innerHTML = groups || '<p class="cu-note">' + esc(T.emptyVisitor) + '</p>';
  }
  function find(kind, id){ return (kind === 'c' ? categories : links).filter(function(x){ return x.id === id; })[0] || null; }
  main.addEventListener('change', function(e){
    var inp = e.target;
    if (!inp || !inp.hasAttribute || !inp.hasAttribute('data-use')) return;
    var li = inp.closest('.cu-adm-row'); if (!li) return;
    var kind = li.getAttribute('data-kind'), x = find(kind, li.getAttribute('data-id'));
    if (!x) return;
    var want = !!inp.checked, before = x.use === true;
    x.use = want; render();
    W.send('PATCH', (kind === 'c' ? '/categories/' : '/links/') + encodeURIComponent(x.id), { use: want }).then(function(d){
      if (d && typeof d.use === 'boolean') x.use = d.use;
      render();
    }).catch(function(err){
      x.use = before; render();
      if (!err.sgxLocked) toast(failText(err));
    });
  });
  main.addEventListener('click', function(e){
    var ch = e.target.closest && e.target.closest('[data-chip]');
    if (ch) { chip = ch.getAttribute('data-chip') || ''; render(); return; }
    var b = e.target.closest && e.target.closest('[data-move]');
    if (!b || b.disabled) return;
    var ids = categories.map(function(c){ return c.id; });
    var next = L.moveId(ids, ids[+b.dataset.i], +b.dataset.move);
    if (!next) return;
    var before = categories.slice();
    var by = {}; categories.forEach(function(c){ by[c.id] = c; });
    categories = next.map(function(id){ return by[id]; });
    render();
    W.send('POST', '/categories/reorder', { ids: next }).catch(function(err){
      categories = before; render();
      if (!err.sgxLocked) toast(failText(err));
    });
  });

  /* ---------- 导入 / 导出（第 10 条：root + GUI 通行密钥单次票；取消什么都不发） ---------- */
  var busy = false;
  $('#adm-import-open').addEventListener('click', function(){
    var box = $('#adm-import'), open = box.hidden;
    box.hidden = !open;
    this.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  $('#imp-go').addEventListener('click', function(){
    if (busy) return;
    var file = $('#imp-file').files && $('#imp-file').files[0];
    var out = $('#imp-result');
    if (!file) { toast(T.needFile); return; }
    busy = true;
    file.text().then(function(text){ return W.importFile(text, !!$('#imp-public').checked); }).then(function(d){
      haptic();
      out.textContent = tr('imported', { added: d.added || 0, skipped: d.skipped || 0 });
      out.classList.remove('hidden');
      $('#imp-file').value = '';
      return load();
    }).catch(function(err){ if (!err.sgxLocked) toast(failText(err)); }).then(function(){ busy = false; });
  });
  $('#adm-export').addEventListener('click', function(){
    if (busy) return;
    busy = true;
    W.exportFile(lang).then(function(f){
      var url = G.URL.createObjectURL(f.blob);
      var a = doc.createElement('a');
      a.href = url; a.download = f.name; a.rel = 'noopener';
      doc.body.appendChild(a); a.click(); a.remove();
      setTimeout(function(){ G.URL.revokeObjectURL(url); }, 4000);
      toast(T.exported);
    }).catch(function(err){ if (!err.sgxLocked) toast(failText(err)); }).then(function(){ busy = false; });
  });

  function load(){
    return Promise.all([W.getAll('/categories'), W.getAll('/links')]).then(function(res){
      categories = res[0]; links = res[1];
      $('#adm-note').classList.add('hidden');
      render();
    });
  }
  if (locked()) { waitUnlock(); return; }
  if (noApi()) return;
  load().catch(function(e){ if (!(e && e.sgxLocked)) failLoad(); });
}

/* ================= 分类编辑 ================= */
function categoryPage(route){
  var editing = null;
  var links = [];
  /* 这个分类里的收藏（第 7 条）：标题同列表，上移 / 下移；点了立刻 POST /api/links/reorder {category_id, ids: 全量}，失败回弹并 toast */
  function mine(){ return editing ? links.filter(function(l){ return l.category_id === editing.id; }) : []; }
  function renderLinks(){
    var list = mine();
    $('#c-links-sec').classList.toggle('hidden', !list.length);
    $('#c-links').innerHTML = list.map(function(l, i){
      return '<li class="cu-adm-row" data-id="' + esc(l.id) + '"><span class="cu-adm-title">' + esc(L.linkTitle(l, lang)) + '</span>' + orderBtns(i, list.length) + '</li>';
    }).join('');
    var empty = !list.length;
    $('#edit-del').disabled = !empty;
    $('#edit-del-hint').classList.toggle('hidden', !editing || empty);
  }
  $('#c-links').addEventListener('click', function(e){
    var b = e.target.closest && e.target.closest('[data-move]');
    if (!b || b.disabled || !editing) return;
    var list = mine(), ids = list.map(function(l){ return l.id; });
    var next = L.moveId(ids, ids[+b.dataset.i], +b.dataset.move);
    if (!next) return;
    var before = links.slice();
    var by = {}; list.forEach(function(l){ by[l.id] = l; });
    var others = links.filter(function(l){ return l.category_id !== editing.id; });
    links = others.concat(next.map(function(id){ return by[id]; }));
    renderLinks();
    W.send('POST', '/links/reorder', { category_id: editing.id, ids: next }).catch(function(err){
      links = before; renderLinks();
      if (!err.sgxLocked) toast(failText(err));
    });
  });
  function fill(c){
    editing = c || null;
    $('#edit-title').textContent = c ? T.editCat : T.newCat;
    $('#c-name-zh').value = c ? (c.name.zh || '') : '';
    $('#c-name-en').value = c ? (c.name.en || '') : '';
    $('#f-use').checked = !!(c && c.use === true); /* 新建默认关（第 2 条） */
    $('#edit-del').classList.toggle('hidden', !c);
    clearErr();
    renderLinks();
  }
  var saving = false;
  $('#edit-save').addEventListener('click', function(){
    if (saving) return;
    var zh = $('#c-name-zh').value.trim(), en = $('#c-name-en').value.trim();
    if (!zh && !en) { showErr(T.needName); $('#c-name-zh').focus(); return; }
    /* 名字是内容（库里 name_zh / name_en 两列）：这一页中英两格固定，按内容两列放进去 */
    var body = { name: L.contentPair('zh', zh, en), use: !!$('#f-use').checked };
    saving = true;
    var was = editing;
    var p = was ? W.send('PATCH', '/categories/' + encodeURIComponent(was.id), body) : W.send('POST', '/categories', body);
    p.then(function(){ haptic(); backToList('categories', T.saved); }).catch(function(e){
      saving = false;
      if (!e.sgxLocked) showErr(failText(e));
    });
  });
  $('#edit-del').addEventListener('click', function(){
    var c = editing; if (!c || this.disabled) return;
    ask(T.delCat, T.del, function(){
      W.send('DELETE', '/categories/' + encodeURIComponent(c.id)).then(function(){ backToList('categories', T.deleted); })
        .catch(function(e){ if (!e.sgxLocked) toast(failText(e)); });
    });
  });

  if (locked()) { waitUnlock(); return; }
  if (noApi()) return;
  var load = route.id ? Promise.all([W.getAll('/categories'), W.getAll('/links')]) : Promise.resolve([[], []]);
  load.then(function(res){
    links = res[1];
    var c = null;
    if (route.id) {
      c = res[0].filter(function(x){ return x.id === route.id; })[0] || null;
      if (!c) { failLoad(); return; }
    }
    fill(c);
    $('#adm-note').classList.add('hidden');
    $('#adm-body').hidden = false;
    if (!c) $('#c-name-zh').focus();
  }).catch(function(e){ if (!(e && e.sgxLocked)) failLoad(); });
}

/* ================= 收藏编辑 ================= */
function linkPage(route){
  var categories = [];
  var editing = null;
  var editCat = '';
  function renderCatPicker(){
    $('#f-cats').innerHTML = categories.map(function(c){
      return '<button type="button" role="radio" class="cu-chip cu-chip-sm" aria-checked="' + (editCat === c.id) + '" data-cat="' + esc(c.id) + '">'
        + (L.categoryStatus(c) !== 'public' ? '<span class="cu-chip-lock" role="img" aria-label="' + esc(T.hidden) + '">' + LOCK + '</span>' : '')
        + esc(pick(c.name, lang)) + '</button>';
    }).join('');
  }
  $('#f-cats').addEventListener('click', function(e){
    var b = e.target.closest('[data-cat]');
    if (!b) return;
    editCat = b.dataset.cat || '';
    renderCatPicker();
  });
  function fill(link){
    editing = link || null;
    var cl = L.contentLangs(lang), en1 = cl[0], en2 = cl[1];
    $('#edit-title').textContent = link ? T.edit : T.add;
    $('#f-url').value = link ? link.url : '';
    $('#f-name').value = link ? (link.name[en1] || '') : '';
    $('#f-desc').value = link ? (link.desc[en1] || '') : '';
    $('#f-name2').value = link ? (link.name[en2] || '') : '';
    $('#f-desc2').value = link ? (link.desc[en2] || '') : '';
    var hasSecond = !!(link && (link.name[en2] || link.desc[en2]));
    $('#f-en-wrap').classList.toggle('hidden', !hasSecond);
    $('#f-en-toggle').classList.toggle('hidden', hasSecond);
    $('#f-icon').value = link ? (link.icon || '') : '';
    $('#f-icon-wrap').classList.toggle('hidden', !(link && link.icon));
    $('#f-icon-toggle').classList.toggle('hidden', !!(link && link.icon));
    $('#f-use').checked = !!(link && link.use === true); /* 新建默认关（第 2 条） */
    editCat = link ? link.category_id : ((categories[0] && categories[0].id) || '');
    $('#f-cat-name').value = '';
    renderCatPicker();
    $('#edit-del').classList.toggle('hidden', !link);
    clearErr();
  }
  $('#f-en-toggle').addEventListener('click', function(){ $('#f-en-wrap').classList.remove('hidden'); $('#f-en-toggle').classList.add('hidden'); $('#f-name2').focus(); });
  $('#f-icon-toggle').addEventListener('click', function(){ $('#f-icon-wrap').classList.remove('hidden'); $('#f-icon-toggle').classList.add('hidden'); $('#f-icon').focus(); });
  $('#f-fill').addEventListener('click', function(){
    var url = L.normalizeUrl($('#f-url').value);
    if (!url) { showErr(T.needUrl); return; }
    $('#f-url').value = url;
    var btn = $('#f-fill');
    btn.disabled = true; btn.dataset.label = btn.dataset.label || btn.textContent; btn.textContent = T.filling;
    clearErr();
    W.send('POST', '/previews', { url: url }).then(function(d){
      if (!$('#f-name').value && d.title) $('#f-name').value = d.title;
      if (!$('#f-desc').value && d.desc) $('#f-desc').value = d.desc;
      if (d.url && d.url !== url) $('#f-url').value = d.url;
    }).catch(function(e){ if (!e.sgxLocked) showErr(T.fillFail); }).then(function(){ btn.disabled = false; btn.textContent = btn.dataset.label; });
  });
  $('#f-cat-add').addEventListener('click', function(){
    var name = $('#f-cat-name').value.trim();
    if (!name) return;
    /* 当场新建的分类同样默认关（第 2 条），去列表里打开 */
    W.send('POST', '/categories', { name: L.contentPair(lang, name, '') }).then(function(nc){
      categories.push(nc);
      editCat = nc.id;
      $('#f-cat-name').value = '';
      renderCatPicker(); haptic();
    }).catch(function(e){ if (!e.sgxLocked) showErr(failText(e)); });
  });
  var saving = false;
  $('#edit-save').addEventListener('click', function(){
    if (saving) return;
    var url = L.normalizeUrl($('#f-url').value);
    if (!url) { showErr(T.needUrl); return; }
    var a = $('#f-name').value.trim(), b = $('#f-name2').value.trim();
    if (!a && !b) { showErr(T.needName); return; }
    if (!editCat) { showErr(T.needCat); return; }
    var body = {
      category_id: editCat, url: url, name: L.contentPair(lang, a, b),
      desc: L.contentPair(lang, $('#f-desc').value.trim(), $('#f-desc2').value.trim()),
      icon: $('#f-icon').value.trim() ? L.normalizeUrl($('#f-icon').value) : '', use: !!$('#f-use').checked,
    };
    saving = true;
    var was = editing;
    var p = was ? W.send('PATCH', '/links/' + encodeURIComponent(was.id), body) : W.send('POST', '/links', body);
    p.then(function(){ haptic(); backToList('links', T.saved); }).catch(function(e){
      saving = false;
      if (!e.sgxLocked) showErr(failText(e));
    });
  });
  $('#edit-del').addEventListener('click', function(){
    var l = editing; if (!l) return;
    ask(T.delLink, T.del, function(){
      W.send('DELETE', '/links/' + encodeURIComponent(l.id)).then(function(){ backToList('links', T.deleted); })
        .catch(function(e){ if (!e.sgxLocked) toast(failText(e)); });
    });
  });

  if (locked()) { waitUnlock(); return; }
  if (noApi()) return;
  Promise.all([W.getAll('/categories'), route.id ? W.getAll('/links') : Promise.resolve([])]).then(function(res){
    categories = res[0];
    var l = null;
    if (route.id) {
      l = res[1].filter(function(x){ return x.id === route.id; })[0] || null;
      if (!l) { failLoad(); return; }
    }
    fill(l);
    $('#adm-note').classList.add('hidden');
    $('#adm-body').hidden = false;
    if (!l) $('#f-url').focus();
  }).catch(function(e){ if (!(e && e.sgxLocked)) failLoad(); });
}

T.count = function(n){ return tr('count', { n: n }); };
if (PAGE === 'list') listPage();
else {
  var route = L.adminRoute(G.location.pathname);
  var want = PAGE === 'category' ? 'categories' : 'links';
  if (!route || route.res !== want) { failLoad(); }
  else if (PAGE === 'category') categoryPage(route);
  else linkPage(route);
}
})();
