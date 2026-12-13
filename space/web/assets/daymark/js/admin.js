/* assets/daymark/js/admin.js —— /admin 日刻（前后台分离 v1.2 §六、§十一第 4–6、9–10 条；浏览器 IIFE）。共用小工具在 dm-lib.js（window.SgxDaymarkLib，模板拼在本文件前面）。
 *
 * 三张页（<main data-dm-admin>）：
 * - list：/admin/daymark/。「句子 / 专题」两个标签（#collections = 专题）；每行标题（dm-lib quoteTitle / 专题名）· 状态（公开 / 未公开 / 被分组隐藏，打开分组后生效——被分组隐藏时只显示这一整句）· use 开关。
 *   开关点了立刻 PATCH {"use": …}，失败回弹 + toast（不二次确认）；被分组隐藏时开关照常可点。
 *   专题：上移 / 下移（POST /api/collections/reorder，全量 ids；失败回弹 + toast）。顶部「新建」进 quotes/new/、collections/new/。
 * - quote：/admin/daymark/quotes/<id>/（new = 新建）。表单原样搬自浏览页原来的编辑浮层，加 use 开关（新建默认关）；设为今日（PUT /api/today，409 daymark.quote_hidden 出它的文案）；
 *   保存（POST / PATCH /api/quotes）后回列表、toast 已保存；删除（DELETE，manage）用确认框。
 * - collection：/admin/daymark/collections/<id>/（new = 新建）。名称、简介、use；专题里的句子上移 / 下移（PATCH /api/collections/:id {quote_ids: 全量}，失败回弹 + toast；没有句子不出）；保存后回列表（专题标签）；
 *   删除整个专题 = root + GUI 通行密钥单次票（dm-lib sudoTicket → window.SgxSudoPass，v6.5.5 第 17 条、v1.4 §十二第 8 条；取消什么都不发，只提示「已取消」）。
 * 带 id 的编辑页地址由 static/_redirects 200 改写到同一张静态页（new/），id 从 location.pathname 取（dm-lib adminRoute）。
 * 没登录：网关回骨架、页面标记 <html data-sgx-lock-session="locked">——不取任何数据；骨架就是登录页（登录卡 partials/common/frame/admin-login.html，
 * 管理页 GUI 登录设计稿 v1.1 §三），GUI 登录成功页面标记变成 valid 后重载当前 URL（深链保留）。原来的唤锁屏终端（sgx:sudo 预填 su ）随锁屏终端退役（§七）。
 * 测试构建（<html data-sgx-test-no-api>）不取数据，e2e 要测时先设 window.__sgxDaymarkApi = true。
 */
(function(){
"use strict";
var G = window, doc = document, L = G.SgxDaymarkLib;
var main = doc.getElementById('dm-admin');
if (!main || !L) return;
var PAGE = main.getAttribute('data-dm-admin');
/* 只认本站的 /admin/daymark/ 与 /zh/admin/daymark/（属性来自模板；别的值一律回默认，不跳外站） */
var BASE = /^\/(zh\/)?admin\/daymark\/$/.test(main.getAttribute('data-dm-base') || '') ? (main.getAttribute('data-dm-base') === '/zh/admin/daymark/' ? '/zh/admin/daymark/' : '/admin/daymark/') : '/admin/daymark/';
var lang = doc.documentElement.lang || 'en';
var T = L.readDict(doc, 'daymark');
var tr = L.makeTr(T, lang);
var FRAME = L.readDict(doc, 'frame');
var W = L.web(G, { admin: true });
var esc = L.esc, toast = W.toast;
var $ = function(s){ return doc.querySelector(s); };
/* 出处类型名：字符串表 js.daymark.st_<类型> */
var ST_LABEL = {};
for (var k in T) if (k.indexOf('st_') === 0) ST_LABEL[k.slice(3)] = T[k];
/* 保存 / 删除后回列表，toast 在列表页出（跨页一次性提示，键只在本页用） */
var FLASH = 'sgx-dm-admin-flash';

/** 写失败的提示：单次票取消 / 没有通行密钥 = 外壳表 login.passkeyCancelled / passkeyUnavailable；错误码在共享外壳表 errors.<产品>.<码>（如 daymark.quote_hidden、account.passkey_unverified）就用它；
 *  403 common.forbidden = 无权限句；其余通用 */
function failText(e){
  var LG = FRAME.login || {};
  if (e && e.sgxCancelled) return LG.passkeyCancelled || T.failed;
  if (e && e.sgxUnavailable) return LG.passkeyUnavailable || T.failed;
  var c = (e && e.code) || '';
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
function noApi(){ return doc.documentElement.hasAttribute('data-sgx-test-no-api') && !G.__sgxDaymarkApi; }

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

/** 回列表（tab = 'collections' 时到专题标签），列表页出 toast msg */
function backToList(tab, msg){
  try { if (msg) G.sessionStorage.setItem(FLASH, msg); } catch (e) {}
  G.location.assign(BASE + (tab === 'collections' ? '#collections' : ''));
}
function showErr(msg){ var el = $('#edit-err'); if (!el) { toast(msg); return; } el.textContent = msg; el.classList.remove('hidden'); }
function failLoad(){ var n = $('#adm-note'); if (n) { n.textContent = T.failed; n.classList.remove('hidden'); } }

var SWITCH = '<span class="shrink-0 w-12 h-7 rounded-full bg-[var(--sgx-switch-track-off)] peer-checked:bg-[var(--sgx-switch-track-on)] relative transition-colors after:content-[\'\'] after:absolute after:top-1 after:left-1 after:w-5 after:h-5 after:rounded-full after:bg-[var(--sgx-switch-thumb-off)] peer-checked:after:bg-[var(--sgx-switch-thumb-on)] after:shadow-sm after:transition-transform peer-checked:after:translate-x-5"></span>';
var UP = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 14l6-6 6 6"/></svg>';
var DOWN = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 10l6 6 6-6"/></svg>';
/* 状态列：被分组隐藏时只显示整句「被分组隐藏，打开分组后生效」，不另标短状态（v1.2 §六，Gray 12-10 17:49） */
var STATUS = { 'public': 'statusPublic', hidden: 'hidden', groupHidden: 'groupHiddenHint' };

/* ================= 列表 ================= */
function listPage(){
  var quotes = [], collections = [];
  var tab = 'quotes';
  function setTab(t){
    tab = t === 'collections' ? 'collections' : 'quotes';
    doc.querySelectorAll('[data-adm-tab]').forEach(function(a){
      if (a.getAttribute('data-adm-tab') === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
      a.setAttribute('aria-selected', a.getAttribute('data-adm-tab') === tab ? 'true' : 'false');
    });
    doc.querySelectorAll('[data-adm-pane]').forEach(function(p){ p.hidden = p.getAttribute('data-adm-pane') !== tab; });
  }
  function tabFromHash(){ return G.location.hash === '#collections' ? 'collections' : 'quotes'; }
  G.addEventListener('hashchange', function(){ setTab(tabFromHash()); });
  setTab(tabFromHash());
  try { var f = G.sessionStorage.getItem(FLASH); if (f) { G.sessionStorage.removeItem(FLASH); toast(f); } } catch (e) {}

  function row(kind, x, i, n){
    var st = kind === 'q' ? L.quoteStatus(x, collections) : L.collectionStatus(x);
    var title = kind === 'q' ? L.quoteTitle(x) : x.name;
    var href = BASE + (kind === 'q' ? 'quotes/' : 'collections/') + encodeURIComponent(x.id) + '/';
    var order = kind === 'c' ? '<span class="dm-adm-order">'
      + '<button type="button" class="dm-rbtn" data-move="-1" data-i="' + i + '" aria-label="' + esc(T.up) + '"' + (i === 0 ? ' disabled' : '') + '>' + UP + '</button>'
      + '<button type="button" class="dm-rbtn" data-move="1" data-i="' + i + '" aria-label="' + esc(T.down) + '"' + (i === n - 1 ? ' disabled' : '') + '>' + DOWN + '</button></span>' : '';
    return '<li class="dm-adm-row" data-kind="' + kind + '" data-id="' + esc(x.id) + '">'
      + '<a class="dm-adm-title" href="' + esc(href) + '">' + esc(title) + '</a>'
      + '<span class="dm-adm-st" data-st="' + st + '">' + esc(T[STATUS[st]]) + '</span>'
      + '<label class="dm-adm-sw"><input type="checkbox" class="peer sr-only" data-use' + (x.use === true ? ' checked' : '') + ' aria-label="' + esc(T.statusPublic + ' · ' + title) + '">' + SWITCH + '</label>'
      + order + '</li>';
  }
  function render(){
    $('#adm-quotes').innerHTML = quotes.map(function(q, i){ return row('q', q, i, quotes.length); }).join('') || '<li class="dm-note">' + esc(T.emptyVisitor) + '</li>';
    $('#adm-collections').innerHTML = collections.map(function(c, i){ return row('c', c, i, collections.length); }).join('') || '<li class="dm-note">' + esc(T.emptyVisitor) + '</li>';
  }
  function find(kind, id){ return (kind === 'q' ? quotes : collections).filter(function(x){ return x.id === id; })[0] || null; }
  main.addEventListener('change', function(e){
    var inp = e.target;
    if (!inp || !inp.hasAttribute || !inp.hasAttribute('data-use')) return;
    var li = inp.closest('.dm-adm-row'); if (!li) return;
    var kind = li.getAttribute('data-kind'), x = find(kind, li.getAttribute('data-id'));
    if (!x) return;
    var want = !!inp.checked, before = x.use === true;
    x.use = want; render();
    W.send('PATCH', (kind === 'q' ? '/quotes/' : '/collections/') + encodeURIComponent(x.id), { use: want }).then(function(d){
      if (d && typeof d.use === 'boolean') x.use = d.use;
      render();
    }).catch(function(err){
      x.use = before; render();
      if (!err.sgxLocked) toast(failText(err));
    });
  });
  main.addEventListener('click', function(e){
    var b = e.target.closest && e.target.closest('[data-move]');
    if (!b || b.disabled) return;
    var ids = collections.map(function(c){ return c.id; });
    var next = L.moveItem(ids, +b.dataset.i, +b.dataset.move);
    var before = collections.slice();
    var by = {}; collections.forEach(function(c){ by[c.id] = c; });
    collections = next.map(function(id){ return by[id]; });
    render();
    W.send('POST', '/collections/reorder', { ids: next }).catch(function(err){
      collections = before; render();
      if (!err.sgxLocked) toast(failText(err));
    });
  });
  if (locked()) { waitUnlock(); return; }
  if (noApi()) return;
  Promise.all([W.getAll('/quotes'), W.getAll('/collections')]).then(function(res){
    quotes = res[0]; collections = res[1];
    $('#adm-note').classList.add('hidden');
    render();
  }).catch(function(e){ if (!(e && e.sgxLocked)) failLoad(); });
}

/* ================= 句子编辑 ================= */
function quotePage(route){
  var quotes = [], collections = [];
  var editing = null;
  var ed = { tags: [], cols: [], stype: '' };
  function bodyHTML(q){
    var a = L.attribution(q, T.sourceTitle);
    return '<p class="dm-text"><span class="dm-q">' + esc(q.text) + '</span></p>'
      + (q.trans ? '<p class="dm-trans">' + esc(q.trans) + '</p>' : '')
      + (a ? '<p class="dm-attr">' + esc(a) + '</p>' : '');
  }
  function edQuote(){
    return { text: $('#f-text').value.trim(), trans: $('#f-trans').value.trim(), author: $('#f-author').value.trim(), source: $('#f-source').value.trim(), source_type: ed.stype };
  }
  function renderPreview(){
    var q = edQuote();
    $('#ed-preview-body').innerHTML = q.text ? bodyHTML(q) : '<p class="dm-preview-ph">' + esc(T.previewPh) + '</p>';
  }
  function renderStype(){
    $('#f-stype').innerHTML = L.SOURCE_TYPES.map(function(t){
      return '<button type="button" class="dm-chip" data-st="' + t + '" aria-pressed="' + (ed.stype === t) + '">' + esc(ST_LABEL[t]) + '</button>';
    }).join('');
    $('#f-stype').querySelectorAll('[data-st]').forEach(function(b){
      b.addEventListener('click', function(){ ed.stype = ed.stype === b.dataset.st ? '' : b.dataset.st; renderStype(); renderPreview(); });
    });
  }
  function renderRecent(){
    var list = L.recentAuthors(quotes, 6);
    var box = $('#f-author-recent');
    box.classList.toggle('hidden', !list.length);
    box.innerHTML = list.map(function(a){ return '<button type="button" class="dm-chip dm-chip-sm" data-author="' + esc(a) + '">' + esc(a) + '</button>'; }).join('');
    box.querySelectorAll('[data-author]').forEach(function(b){
      b.addEventListener('click', function(){ $('#f-author').value = b.dataset.author; hideAc('#f-author-ac'); renderPreview(); });
    });
  }
  function renderCols(){
    var box = $('#f-cols');
    box.innerHTML = collections.map(function(c){
      return '<button type="button" class="dm-chip" data-col="' + esc(c.id) + '" aria-pressed="' + (ed.cols.indexOf(c.id) >= 0) + '">' + esc(c.name) + '</button>';
    }).join('') + '<button type="button" class="dm-chip dm-chip-new" id="f-col-new">' + T.plus + ' ' + esc(T.newCol) + '</button>';
    box.querySelectorAll('[data-col]').forEach(function(b){
      b.addEventListener('click', function(){
        var id = b.dataset.col, i = ed.cols.indexOf(id);
        if (i >= 0) ed.cols.splice(i, 1); else ed.cols.push(id);
        renderCols();
      });
    });
    $('#f-col-new').addEventListener('click', function(){
      $('#f-col-new-row').classList.remove('hidden');
      $('#f-col-name').value = '';
      $('#f-col-name').focus();
    });
  }
  function addInlineCol(){
    var name = $('#f-col-name').value.trim();
    if (!name) { $('#f-col-name').focus(); return; }
    W.send('POST', '/collections', { name: name, intro: '' }).then(function(c){
      collections.push(c);
      ed.cols.push(c.id);
      $('#f-col-new-row').classList.add('hidden');
      renderCols(); haptic();
    }).catch(function(e){ if (!e.sgxLocked) toast(failText(e)); });
  }
  $('#f-col-add').addEventListener('click', addInlineCol);
  $('#f-col-name').addEventListener('keydown', function(e){ if (e.key === 'Enter') { e.preventDefault(); addInlineCol(); } });

  function renderTags(){
    var box = $('#f-tagchips');
    box.innerHTML = ed.tags.map(function(t, i){
      return '<span class="dm-tagchip">#' + esc(t) + '<button type="button" data-untag="' + i + '" aria-label="' + esc(tr('untag', { t: t })) + '">×</button></span>';
    }).join('');
    box.querySelectorAll('[data-untag]').forEach(function(b){
      b.addEventListener('click', function(){ ed.tags.splice(+b.dataset.untag, 1); renderTags(); $('#f-tag-input').focus(); });
    });
    var q = $('#f-tag-input').value.replace(/^#+/, '').trim().toLowerCase();
    var sugg = L.allTags(quotes).filter(function(t){ return ed.tags.indexOf(t) < 0 && (!q || t.toLowerCase().indexOf(q) >= 0); }).slice(0, 8);
    var sb = $('#f-tag-sugg');
    sb.classList.toggle('hidden', !sugg.length || ed.tags.length >= L.MAX_TAGS);
    sb.innerHTML = sugg.map(function(t){ return '<button type="button" class="dm-chip dm-chip-sm" data-addtag="' + esc(t) + '">#' + esc(t) + '</button>'; }).join('');
    sb.querySelectorAll('[data-addtag]').forEach(function(b){
      b.addEventListener('click', function(){ ed.tags = L.addTags(ed.tags, b.dataset.addtag); $('#f-tag-input').value = ''; renderTags(); });
    });
    $('#f-tag-input').classList.toggle('hidden', ed.tags.length >= L.MAX_TAGS);
  }
  function commitTagInput(){
    var inp = $('#f-tag-input');
    if (!inp.value.trim()) return false;
    ed.tags = L.addTags(ed.tags, inp.value);
    inp.value = '';
    renderTags();
    return true;
  }
  $('#f-tag-input').addEventListener('keydown', function(e){
    if (e.key === 'Enter' || e.key === ',' || e.key === '，') { e.preventDefault(); commitTagInput(); }
    else if (e.key === 'Backspace' && !e.target.value && ed.tags.length) { ed.tags.pop(); renderTags(); }
  });
  $('#f-tag-input').addEventListener('input', function(e){
    /* 手机输入法常常不发 keydown：输入里出现逗号 / 顿号就成块 */
    if (/[,，、]/.test(e.target.value)) commitTagInput(); else renderTags();
  });
  $('#f-tag-input').addEventListener('blur', function(){ commitTagInput(); });
  $('#f-tagbox').addEventListener('click', function(e){ if (e.target === e.currentTarget || e.target.id === 'f-tagchips') $('#f-tag-input').focus(); });

  /* 自动补全下拉（作者 / 出处） */
  function hideAc(sel){ var el = $(sel); el.classList.add('hidden'); el.innerHTML = ''; }
  function bindAc(inputSel, listSel, source){
    var inp = $(inputSel), box = $(listSel);
    function show(){
      var items = L.suggest(source(), inp.value, 5);
      box.classList.toggle('hidden', !items.length);
      box.innerHTML = items.map(function(s){ return '<button type="button" role="option" class="dm-ac-item">' + esc(s) + '</button>'; }).join('');
      box.querySelectorAll('.dm-ac-item').forEach(function(b){
        b.addEventListener('pointerdown', function(e){ e.preventDefault(); });
        b.addEventListener('click', function(){ inp.value = b.textContent; hideAc(listSel); renderPreview(); });
      });
    }
    inp.addEventListener('input', function(){ show(); renderPreview(); });
    inp.addEventListener('focus', show);
    inp.addEventListener('blur', function(){ setTimeout(function(){ hideAc(listSel); }, 150); });
    inp.addEventListener('keydown', function(e){ if (e.key === 'Escape' && !box.classList.contains('hidden')) { e.stopPropagation(); hideAc(listSel); } });
  }
  bindAc('#f-author', '#f-author-ac', function(){ return L.authorGroups(quotes).map(function(a){ return a.name; }); });
  bindAc('#f-source', '#f-source-ac', function(){ return L.knownSources(quotes, ed.stype); });
  $('#f-text').addEventListener('input', renderPreview);
  $('#f-trans').addEventListener('input', renderPreview);
  function showTrans(on){
    $('#f-trans-wrap').classList.toggle('hidden', !on);
    $('#f-trans-toggle').classList.toggle('hidden', on);
  }
  $('#f-trans-toggle').addEventListener('click', function(){ showTrans(true); $('#f-trans').focus(); });

  function fill(q){
    editing = q || null;
    $('#edit-title').textContent = q ? T.edit : T.add;
    $('#f-text').value = q ? q.text : '';
    $('#f-trans').value = q ? q.trans : '';
    showTrans(!!(q && q.trans));
    $('#f-author').value = q ? q.author : '';
    $('#f-source').value = q ? q.source : '';
    $('#f-note').value = q ? (q.note || '') : '';
    $('#f-use').checked = !!(q && q.use === true); /* 新建默认关（v1.2 §三） */
    $('#f-tag-input').value = '';
    $('#f-col-new-row').classList.add('hidden');
    ed = { tags: q ? (q.tags || []).slice() : [], cols: q ? (q.collections || []).slice() : [], stype: q ? (q.source_type || '') : '' };
    hideAc('#f-author-ac'); hideAc('#f-source-ac');
    renderStype(); renderRecent(); renderCols(); renderTags(); renderPreview();
    $('#edit-del').classList.toggle('hidden', !q);
    $('#edit-today').classList.toggle('hidden', !q);
    $('#edit-err').classList.add('hidden');
  }
  function formBody(){
    commitTagInput();
    return {
      text: $('#f-text').value, trans: $('#f-trans').value, author: $('#f-author').value, source: $('#f-source').value,
      source_type: ed.stype, tags: ed.tags.slice(), use: !!$('#f-use').checked,
      note: $('#f-note').value, collections: ed.cols.filter(function(id){ return collections.some(function(c){ return c.id === id; }); }),
    };
  }
  var saving = false;
  $('#edit-save').addEventListener('click', function(){
    if (saving) return;
    var body = formBody();
    if (!body.text.trim()) { showErr(T.needText); $('#f-text').focus(); return; }
    saving = true;
    var was = editing;
    var p = was ? W.send('PATCH', '/quotes/' + encodeURIComponent(was.id), body) : W.send('POST', '/quotes', body);
    p.then(function(){ haptic(); backToList('quotes', T.saved); }).catch(function(e){
      saving = false;
      if (!e.sgxLocked) showErr(failText(e));
    });
  });
  var settingToday = false;
  $('#edit-today').addEventListener('click', function(){
    var q = editing;
    if (!q || settingToday) return;
    settingToday = true;
    W.send('PUT', '/today', { quote_id: q.id }).then(function(){ haptic(); toast(T.setToday); })
      .catch(function(e){ if (!e.sgxLocked) toast(failText(e)); })
      .then(function(){ settingToday = false; });
  });
  $('#edit-del').addEventListener('click', function(){
    var q = editing; if (!q) return;
    ask(T.delQuote, T.del, function(){
      W.send('DELETE', '/quotes/' + encodeURIComponent(q.id)).then(function(){ backToList('quotes', T.deleted); })
        .catch(function(e){ if (!e.sgxLocked) toast(failText(e)); });
    });
  });

  if (locked()) { waitUnlock(); return; }
  if (noApi()) return;
  Promise.all([W.getAll('/quotes'), W.getAll('/collections')]).then(function(res){
    quotes = res[0]; collections = res[1];
    var q = null;
    if (route.id) {
      q = quotes.filter(function(x){ return x.id === route.id; })[0] || null;
      if (!q) { failLoad(); return; }
    }
    fill(q);
    $('#adm-note').classList.add('hidden');
    $('#adm-body').hidden = false;
    if (!q) $('#f-text').focus();
  }).catch(function(e){ if (!(e && e.sgxLocked)) failLoad(); });
}

/* ================= 专题编辑 ================= */
function collectionPage(route){
  var editing = null;
  var quotes = [];
  /* 专题里的句子（v1.2 §十一第 10 条）：标题同列表，上移 / 下移；点了立刻 PATCH {quote_ids: 全量}，失败回弹并 toast（同列表的专题排序） */
  function renderQuotes(){
    var c = editing;
    var by = {}; quotes.forEach(function(q){ by[q.id] = q; });
    var ids = c ? (c.quote_ids || []).filter(function(id){ return by[id]; }) : [];
    $('#c-quotes-sec').classList.toggle('hidden', !ids.length);
    $('#c-quotes').innerHTML = ids.map(function(id, i){
      return '<li class="dm-adm-row" data-id="' + esc(id) + '"><span class="dm-adm-title">' + esc(L.quoteTitle(by[id])) + '</span>'
        + '<span class="dm-adm-order">'
        + '<button type="button" class="dm-rbtn" data-move="-1" data-i="' + i + '" aria-label="' + esc(T.up) + '"' + (i === 0 ? ' disabled' : '') + '>' + UP + '</button>'
        + '<button type="button" class="dm-rbtn" data-move="1" data-i="' + i + '" aria-label="' + esc(T.down) + '"' + (i === ids.length - 1 ? ' disabled' : '') + '>' + DOWN + '</button></span></li>';
    }).join('');
  }
  $('#c-quotes').addEventListener('click', function(e){
    var b = e.target.closest && e.target.closest('[data-move]');
    var c = editing;
    if (!b || b.disabled || !c) return;
    var by = {}; quotes.forEach(function(q){ by[q.id] = q; });
    var before = (c.quote_ids || []).slice();
    var next = L.moveItem(before.filter(function(id){ return by[id]; }), +b.dataset.i, +b.dataset.move);
    c.quote_ids = next; renderQuotes();
    W.send('PATCH', '/collections/' + encodeURIComponent(c.id), { quote_ids: next }).then(function(d){
      if (d && Array.isArray(d.quote_ids)) { c.quote_ids = d.quote_ids; renderQuotes(); }
    }).catch(function(err){
      c.quote_ids = before; renderQuotes();
      if (!err.sgxLocked) toast(failText(err));
    });
  });
  function fill(c){
    editing = c || null;
    $('#edit-title').textContent = c ? T.edit2 : $('#edit-title').getAttribute('data-t-new');
    $('#c-name').value = c ? c.name : '';
    $('#c-intro').value = c ? (c.intro || '') : '';
    $('#f-use').checked = !!(c && c.use === true); /* 新建默认关（v1.2 §三） */
    $('#edit-del').classList.toggle('hidden', !c);
    $('#edit-err').classList.add('hidden');
    renderQuotes();
  }
  var saving = false;
  $('#edit-save').addEventListener('click', function(){
    if (saving) return;
    var name = $('#c-name').value.trim();
    if (!name) { showErr(T.needName); $('#c-name').focus(); return; }
    var body = { name: name, intro: $('#c-intro').value.trim(), use: !!$('#f-use').checked };
    saving = true;
    var was = editing;
    var p = was ? W.send('PATCH', '/collections/' + encodeURIComponent(was.id), body) : W.send('POST', '/collections', body);
    p.then(function(){ haptic(); backToList('collections', T.saved); }).catch(function(e){
      saving = false;
      if (!e.sgxLocked) showErr(failText(e));
    });
  });
  $('#edit-del').addEventListener('click', function(){
    var col = editing; if (!col) return;
    ask(T.delCol, T.del, function(){
      var path = '/collections/' + encodeURIComponent(col.id);
      W.sudoTicket({ method: 'DELETE', path: L.API + path }).then(function(t){
        return W.send('DELETE', path, undefined, t);
      }).then(function(){ backToList('collections', T.deleted); })
        .catch(function(e){ if (!e.sgxLocked) toast(failText(e)); });
    });
  });

  if (locked()) { waitUnlock(); return; }
  if (noApi()) return;
  var load = route.id ? Promise.all([W.getAll('/collections'), W.getAll('/quotes')]) : Promise.resolve([[], []]);
  load.then(function(res){
    var list = res[0];
    quotes = res[1];
    var c = null;
    if (route.id) {
      c = list.filter(function(x){ return x.id === route.id; })[0] || null;
      if (!c) { failLoad(); return; }
    }
    fill(c);
    $('#adm-note').classList.add('hidden');
    $('#adm-body').hidden = false;
    if (!c) $('#c-name').focus();
  }).catch(function(e){ if (!(e && e.sgxLocked)) failLoad(); });
}

if (PAGE === 'list') listPage();
else {
  var route = L.adminRoute(G.location.pathname);
  var want = PAGE === 'quote' ? 'quotes' : 'collections';
  if (!route || route.res !== want) { failLoad(); }
  else if (PAGE === 'quote') quotePage(route);
  else collectionPage(route);
}
})();
