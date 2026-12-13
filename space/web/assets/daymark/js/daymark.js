/* assets/daymark/js/daymark.js —— 日刻浏览页逻辑（浏览器 IIFE；node 测试时导出纯函数）。共用小工具在 dm-lib.js（window.SgxDaymarkLib，模板拼在本文件前面）。
 *
 * 浏览页只管看（前后台分离 v1.2 §五、§十一第 9 条）：写控件（记一句、点句子编辑、set today、专题的新建 / 排序 / 删除、编辑与新建专题浮层）都搬到 /admin/daymark/（admin.js）。
 * 三个分区（顺序固定；顶栏页名胶囊显示当前分区名）：余响 Echo（默认 = 首页）· 拾录 Trove · 百味 Flavors。
 *   hash：余响 = 无（看某一天 #d/<YYYY-MM-DD>），#trove，#flavors；百味里的分组 #flavors/c/<专题 id>、#flavors/a/<作者>。只用 replaceState，切分区不加历史。
 * - 余响（2026-11 对齐 PR-C2，设计稿 pg=day）：居中一句（今日一句 /api/today，当天锁定），上面「cat daymark/<日期>」和日期行「2026 · 11 · 08 · 星期日」。
 *   命令链：shuf -n1 再抽一句（从读接口给的句子里随机抽），抽过或看别的日子时多一条 cat today 回到今日。
 *   13 格日期条（以正在看的那天为中心；今天主题色描边；还没到 / 那天没记下的灰掉）：点格子看那天记下的句子（/api/days，只读往前已锁定的日子）。
 *   下面三个终端窗：余响（最近几天的句子，点了看那天）· 拾录（最新三句）· 百味（专题 / 人物），窗标题进完整列表；再下面前后日两卡（明天是「明天见」）。
 *   长按复制（toast 已复制）；分享本页并入顶栏 NAVIGATE share。
 * - 拾录：全部句子，新的在前；没有搜索。
 * - 百味：先是自建专题，再是按作者自动分组的「人物」；点进去是该组的句子（页内返回）。
 * - 「未公开」标记（v1.2 §五）：GET /api/me 回 manage（daymark-manage）时读接口回全部，每条带 use；use 关的句子 / 专题、被分组隐藏的句子（use 开但所属专题全关）在标题后加锁图标 +「未公开」。访客的响应没有 use，永远看不到。
 *
 * 数据（API 契约 A4 daymark，信封 {ok, data, page?}）：GET /api/me、/api/quotes、/api/collections（list 跟着 cursor 拉完）、/api/today、/api/days（往前几天）。
 * 权限变量（v6.5 权限设计稿 v6.5.5 第 32、34 条 (c)/(d)、37 条）：先读 GET /api/me → {manage, daymark.list, daymark.collections, daymark.days, daymark.today}
 *   （每个 = 当前调用者能不能用；四个互相独立），变量关的接口不去调：list 关 → 不取句子；collections 关 → 不取专题；days 关 → 不问往前几天；
 *   today 关 → 不问 /api/today，余响不显示今日一句（日期按北京时间本地算，日期条 / 往前几天照常，D3「只留顶栏 / 余响的今日一句」的反面同理）。
 * 纯函数导出给 tests/daymark/daymark.test.mjs。
 */
(function(){
"use strict";
var G = typeof globalThis !== 'undefined' ? globalThis : this;
var L = G.SgxDaymarkLib;

/* ================= 纯函数 ================= */

var TABS = ['echo', 'trove', 'flavors'];

function parseHash(hash){
  var h = String(hash || '').replace(/^#/, '');
  if (!h) return { tab: 'echo' };
  var dm = /^d\/(\d{4}-\d{2}-\d{2})$/.exec(h);
  if (dm) return { tab: 'echo', day: dm[1] };
  var parts = h.split('/');
  var tab = parts[0];
  if (TABS.indexOf(tab) < 0) return null;
  if (tab === 'flavors' && (parts[1] === 'c' || parts[1] === 'a') && parts.length > 2) {
    var key;
    try { key = decodeURIComponent(parts.slice(2).join('/')); } catch (e) { return { tab: 'flavors' }; }
    if (key) return { tab: 'flavors', group: { kind: parts[1], key: key } };
  }
  return { tab: tab };
}

/** 路由 → hash */
function routeHash(r){
  if (r && r.tab === 'echo' && r.day) return '#d/' + r.day;
  if (!r || r.tab === 'echo') return '';
  if (r.tab === 'flavors' && r.group) return '#flavors/' + r.group.kind + '/' + encodeURIComponent(r.group.key);
  return '#' + r.tab;
}

/** 再抽一句：随机一条，尽量不和现在这条相同；空列表返回 null */
function pickRandom(list, excludeId, rnd){
  var pool = (list || []).filter(function(q){ return q.id !== excludeId; });
  if (!pool.length) pool = list || [];
  if (!pool.length) return null;
  var r = typeof rnd === 'function' ? rnd() : Math.random();
  return pool[Math.min(pool.length - 1, Math.floor(r * pool.length))];
}

/** 百味分组里的句子：自建专题按专题顺序；人物按添加时间新→旧（quotes 已是新→旧） */
function groupQuotes(quotes, collections, group){
  if (!group) return [];
  if (group.kind === 'a') return (quotes || []).filter(function(q){ return q.author === group.key; });
  var c = (collections || []).filter(function(x){ return x.id === group.key; })[0];
  if (!c) return [];
  var by = {};
  (quotes || []).forEach(function(q){ by[q.id] = q; });
  return (c.quote_ids || []).map(function(id){ return by[id]; }).filter(Boolean);
}

/** Intl 日期（坏语言代码退回英文） */
function intlDate(d, lang, opts){
  try { return new Intl.DateTimeFormat(lang || 'en', opts).format(d); } catch (e) { return new Intl.DateTimeFormat('en', opts).format(d); }
}

/** 今日的日期行：YYYY-MM-DD → 按页面语言交给 Intl（en "Tuesday, Oct 20"，zh「10月20日星期二」） @param {string} day @param {string} lang */
function fmtDay(day, lang){
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day || '');
  if (!m) return '';
  var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return intlDate(d, lang, { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/**
 * 抽到的句子的日期行：记下它的那天（北京时间）→ 字符串表 keptOn「Kept {d}」/「拾于 {d}」，日期按语言交给 Intl；没有时间 → fromTrove。
 * @param {number} ts @param {string} lang @param {(k:string, v?:object)=>string} tr
 */
function fmtKept(ts, lang, tr){
  var t = ts ? Date.parse(ts) : NaN; /* created_at 是 ISO 字符串（API 契约 A4 daymark） */
  if (!isFinite(t)) return tr('fromTrove');
  var d = new Date(t + 8 * 3600 * 1000);
  return tr('keptOn', { d: intlDate(d, lang, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) });
}

/** 'YYYY-MM-DD' 加 n 天（UTC 算） @param {string} day @param {number} n */
function addDay(day, n){
  var t = Date.parse(day + 'T00:00:00Z');
  if (isNaN(t)) return '';
  return new Date(t + n * 86400000).toISOString().slice(0, 10);
}
/** 余响的日期行（设计稿「2026 · 11 · 08 · 星期日」）：年 · 月 · 日 · 星期（星期按页面语言交给 Intl） @param {string} day @param {string} lang */
function dayDots(day, lang){
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day || '');
  if (!m) return '';
  var wd = intlDate(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])), lang, { weekday: 'long', timeZone: 'UTC' });
  return [m[1], m[2], m[3], wd].join(' · ');
}
/**
 * 日期条：以 center 为中心的 n 格（默认 13）→ [{day, dd, today, future}]
 * @param {string} center @param {string} today @param {number} [n]
 */
function stripDays(center, today, n){
  n = n || 13;
  var half = Math.floor(n / 2), out = [];
  for (var i = -half; i < n - half; i++) {
    var d = addDay(center, i);
    if (d) out.push({ day: d, dd: d.slice(8, 10), today: d === today, future: !!today && d > today });
  }
  return out;
}

var pure = {
  TABS: TABS, parseHash: parseHash, routeHash: routeHash, pickRandom: pickRandom, groupQuotes: groupQuotes,
  fmtDay: fmtDay, fmtKept: fmtKept, addDay: addDay, dayDots: dayDots, stripDays: stripDays
};
if (typeof module !== 'undefined' && module.exports) { module.exports = pure; return; }

/* ================= 页面 ================= */
var doc = G.document;
/* 界面文案（语言包化第二部分 2026-11-07）：页面里的 #sgx-i18n-daymark，模板从字符串表 data/daymark/i18n/<语言>.yaml 的 js.daymark 输出，
   已经是「英文表 ← 页面语言表」的合并（缺键回退英文）；本文件不再认识任何语言。带数字的文案走 tr（复数按 Intl.PluralRules）。 */
var lang = doc.documentElement.lang || 'en';
var T = L.readDict(doc, 'daymark');
var tr = L.makeTr(T, lang);
function sub(p){ var o = {}; for (var k in T) if (k.indexOf(p) === 0) o[k.slice(p.length)] = T[k]; return o; }
T.count = function(n){ return tr('count', { n: n }); };
/* 出处类型名：字符串表 js.daymark.st_<类型> */
var ST_LABEL = sub('st_');
var W = L.web(G);
var esc = L.esc, toast = W.toast, haptic = W.haptic;

var $ = function(s){ return doc.querySelector(s); };
var quotes = [];
var collections = [];
var canManage = false;    /* GET /api/me 的 manage（daymark-manage）：读接口回全部、每条带 use，显示「未公开」标记 */
var sw = { list: true, collections: true, days: true, today: true }; /* GET /api/me 的四个权限变量（v6.5.5；读到 /me 前不调任何读接口） */
var loaded = false;
var today = { day: '', quote: null };
var echoQuote = null;
var drawn = false;
var view = '';           /* 余响正在看的那天（'' = 今天）；#d/<日期> */
var picks = {};          /* 往前几天记下的句子：日期 → 句子（null = 那天没记下 / 已删 / 对外不可见）；/api/days */
var loadingDays = {};
var tab = 'echo';
var group = null;
var scrolls = { echo: 0, trove: 0, flavors: 0 };

function copyText(s){
  function fallback(){
    var ta = doc.createElement('textarea');
    ta.value = s; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
    doc.body.appendChild(ta); ta.select();
    var ok = false; try { ok = doc.execCommand('copy'); } catch (e) {}
    ta.remove();
    return ok ? Promise.resolve() : Promise.reject(new Error('copy'));
  }
  if (G.navigator && navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(s).catch(fallback);
  return fallback();
}
function copyQuote(q){ if (q) copyText(L.shareText(q, T.sourceTitle)).then(function(){ haptic(); toast(T.copied); }, function(){ toast(T.failed); }); }

/** 长按（≈550ms，手指不挪）触发 fn；触发后吞掉随后的那次点击 */
function onLongPress(el, fn){
  var timer = 0, x0 = 0, y0 = 0, fired = false;
  el.addEventListener('pointerdown', function(e){
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    fired = false; x0 = e.clientX; y0 = e.clientY;
    clearTimeout(timer);
    var target = e.target;
    timer = setTimeout(function(){ fired = true; fn(target); }, 550);
  });
  el.addEventListener('pointermove', function(e){ if (Math.abs(e.clientX - x0) > 10 || Math.abs(e.clientY - y0) > 10) clearTimeout(timer); });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(function(t){ el.addEventListener(t, function(){ clearTimeout(timer); }); });
  el.addEventListener('contextmenu', function(e){ e.preventDefault(); });
  el.addEventListener('click', function(e){ if (fired) { fired = false; e.preventDefault(); e.stopImmediatePropagation(); } }, true);
}

/* ---------- 句子的几种画法 ---------- */
/* 「未公开」标记（v1.2 §五）：共享图标集的锁（partials/common/icon.html lock）+「未公开」，跟在标题后面同一行、小一档、弱化灰色、不加底色。
   只有 webmaster 的响应里有 use；use 是 false 才标。句子另按 quoteStatus：use 开但所属专题全关（被分组隐藏）同样标（v1.2 §五，Gray 12-10 17:49）——
   webmaster 的 /api/quotes 每句带 collections，/api/collections 每个带 use；/today、/days 回的句子没带 collections，按 id 到 quotes 里找全的那份 */
var LOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path stroke-linecap="round" stroke-linejoin="round" d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
function markHTML(){ return ' <span class="dm-hidden-mark">' + LOCK + esc(T.hidden) + '</span>'; }
function hiddenMark(x){ return x && x.use === false ? markHTML() : ''; }
function quoteMark(q){
  if (!canManage || !q) return '';
  var full = quotes.filter(function(x){ return x.id === q.id; })[0] || q;
  if (typeof full.use !== 'boolean') return '';
  return L.quoteStatus(full, collections) === 'public' ? '' : markHTML();
}
function bodyHTML(q){
  var a = L.attribution(q, T.sourceTitle);
  return '<p class="dm-text"><span class="dm-q">' + esc(q.text) + '</span>' + quoteMark(q) + '</p>'
    + (q.trans ? '<p class="dm-trans">' + esc(q.trans) + '</p>' : '')
    + (a ? '<p class="dm-attr">' + esc(a) + '</p>' : '');
}
function cardHTML(q){
  return '<article class="dm-card" data-id="' + esc(q.id) + '">'
    + bodyHTML(q)
    + ((q.tags || []).length ? '<div class="dm-meta">' + q.tags.map(function(t){ return '<span class="dm-tag">#' + esc(t) + '</span>'; }).join('') + '</div>' : '')
    + '</article>';
}
function findQuote(id){ return quotes.filter(function(x){ return x.id === id; })[0] || null; }
function bindCards(box){
  box.querySelectorAll('.dm-card').forEach(function(card){
    onLongPress(card, function(){ copyQuote(findQuote(card.dataset.id)); });
  });
}

/* ---------- 余响 ---------- */
function shownDay(){ return view || today.day || ''; }
function renderEcho(){
  var q = echoQuote, d = shownDay(), past = !!(view && view !== today.day);
  $('#dm-cmd-day').textContent = drawn ? 'trove | shuf -n1' : (d || 'today');
  $('#dm-echo-day').textContent = drawn ? fmtKept(q && q.created_at, lang, tr) : dayDots(d, lang);
  var none = past ? (view > today.day ? T.notYet : (view in picks ? T.noDay : '')) : (!sw.today ? '' : (loaded || today.day ? T.noToday : ''));
  $('#dm-echo-body').innerHTML = q ? bodyHTML(q) : '<p class="dm-trans">' + esc(none) + '</p>';
  $('#dm-back-today').classList.toggle('hidden', !(drawn || past));
  renderStrip(); renderNx(); renderWindows();
}
/** 某天的句子：今天 = /api/today 那句；往前 = /api/days 记下的（undefined = 还没问到） */
function quoteOn(day){ return day === today.day ? today.quote : picks[day]; }
function renderStrip(){
  var box = $('#dm-dcal');
  if (!today.day) { box.innerHTML = ''; return; }
  var cur = drawn ? today.day : shownDay();
  box.innerHTML = stripDays(cur, today.day).map(function(c){
    var off = c.future || (!c.today && picks[c.day] === null);
    return '<button type="button" class="dm-dc' + (c.day === cur ? ' on' : '') + (c.today ? ' is-today' : '') + '" data-day="' + c.day + '" aria-label="' + esc(c.day) + '"'
      + (c.day === cur ? ' aria-current="date"' : '') + (off ? ' disabled' : '') + '>' + c.dd + '</button>';
  }).join('');
}
function renderNx(){
  var box = $('#dm-nx');
  if (!today.day) { box.innerHTML = ''; return; }
  var cur = drawn ? today.day : shownDay();
  var p = addDay(cur, -1), n = addDay(cur, 1);
  var pq = quoteOn(p), nq = quoteOn(n);
  var title = function(q, d){ return q ? L.snippet(q.text) : q === null ? T.noDay : d; };
  box.innerHTML = '<li><a class="sgx-nx-a" href="#d/' + p + '" data-day="' + p + '">‹ cat ' + p + '<b>' + esc(title(pq, p)) + '</b></a></li>'
    + (n > today.day
      ? '<li><span class="sgx-nx-a is-next is-off" aria-disabled="true">cat ' + n + ' ›<b>' + esc(T.tomorrow) + '</b></span></li>'
      : '<li><a class="sgx-nx-a is-next" href="' + (n === today.day ? '#' : '#d/' + n) + '" data-day="' + n + '">cat ' + n + ' ›<b>' + esc(title(nq, n)) + '</b></a></li>');
}
function li(href, k, text, attrs){ return '<a class="dm-li" href="' + href + '"' + (attrs || '') + '><i>' + esc(k) + '</i><span>' + esc(text) + '</span></a>'; }
function renderWindows(){
  /* 余响：往前记下的（新→旧）前三条。今天那句已经是上面的大字，这里不再重复（2026-11-15 偏离收尾 P3 / R-15，主号 22:14 口径：
     一天一句不变、不动 D1 和写入接口，只改显示）；计数 = 记下的往前几天（days.length） */
  var days = Object.keys(picks).filter(function(d){ return d !== today.day && picks[d]; }).sort().reverse();
  var rows = days.slice(0, 3).map(function(d){ return li('#d/' + d, d.slice(5), picks[d].text); });
  $('#dm-w-echo').innerHTML = rows.join('') || '<p class="dm-li-none">' + esc(loaded ? T.emptyVisitor : '…') + '</p>';
  $('#dm-n-echo').textContent = String(days.length);
  /* 拾录：最新三句（出处类型当左边小字） */
  $('#dm-w-trove').innerHTML = quotes.slice(0, 3).map(function(q){ return li('#trove', ST_LABEL[q.source_type] || '·', q.text); }).join('') || '<p class="dm-li-none">' + esc(loaded ? T.emptyVisitor : '…') + '</p>';
  $('#dm-n-trove').textContent = loaded ? String(quotes.length) : '';
  /* 百味：专题在前、再是人物（左边小字 = 句数） */
  var groups = collections.map(function(c){ return { h: '#flavors/c/' + encodeURIComponent(c.id), n: groupQuotes(quotes, collections, { kind: 'c', key: c.id }).length, name: c.name }; })
    .concat(L.authorGroups(quotes).map(function(a){ return { h: '#flavors/a/' + encodeURIComponent(a.name), n: a.count, name: a.name }; }));
  $('#dm-w-flavors').innerHTML = groups.slice(0, 3).map(function(g){ return li(g.h, String(g.n), g.name); }).join('') || '<p class="dm-li-none">' + esc(loaded ? T.emptyVisitor : '…') + '</p>';
  $('#dm-n-flavors').textContent = loaded ? String(groups.length) : '';
}
/** 问 /api/days 补齐以 center 为中心那 13 天（只问今天以前、还没问过的） */
function ensureDays(center){
  if (!today.day) return;
  /* 测试构建（<html data-sgx-test-no-api>，CI 静态服务器没有接口）不问，免得 404 进控制台；e2e 要测时先设 window.__sgxDaymarkApi = true */
  if (G.document.documentElement.hasAttribute('data-sgx-test-no-api') && !G.__sgxDaymarkApi) return;
  if (!sw.days) return; /* v6.5.5：daymark.days 关 → 不问 */
  var from = addDay(center, -6), to = addDay(center, 6);
  if (to >= today.day) to = addDay(today.day, -1);
  if (!from || from > to) return;
  var need = false;
  for (var d = from; d && d <= to; d = addDay(d, 1)) if (!(d in picks)) { need = true; break; }
  var key = from + '_' + to;
  if (!need || loadingDays[key]) return;
  loadingDays[key] = true;
  W.getAll('/days?from=' + from + '&to=' + to).then(function(list){
    for (var x = from; x && x <= to; x = addDay(x, 1)) if (!(x in picks)) picks[x] = null;
    list.forEach(function(r){ if (r && r.picked_on) picks[r.picked_on] = r.quote || null; });
    if (view && view !== today.day) echoQuote = quoteOn(view) || null;
    renderEcho();
  }, function(){ loadingDays[key] = false; });
}
/** 看某一天（'' 或今天 = 回到今天这句） */
function showDay(day){
  view = day && day !== today.day ? day : '';
  drawn = false;
  echoQuote = view ? (quoteOn(view) || null) : today.quote;
  renderEcho();
  ensureDays(view || today.day);
}
$('#dm-draw').addEventListener('click', function(){
  var q = pickRandom(quotes, echoQuote && echoQuote.id);
  if (!q) { toast(T.nothingToDraw); return; }
  echoQuote = q; drawn = true; view = '';
  if (tab === 'echo') writeHash();
  renderEcho();
});
$('#dm-back-today').addEventListener('click', function(){ go({ tab: 'echo' }); showDay(''); });
$('#dm-dcal').addEventListener('click', function(e){
  var b = e.target.closest && e.target.closest('[data-day]');
  if (!b || b.disabled) return;
  go({ tab: 'echo', day: b.dataset.day === today.day ? '' : b.dataset.day });
});
onLongPress($('#dm-echo'), function(){ copyQuote(echoQuote); });

/* ---------- 拾录 ---------- */
function renderTrove(){
  $('#dm-loading').classList.toggle('hidden', loaded);
  var box = $('#dm-list');
  box.innerHTML = quotes.map(function(q){ return cardHTML(q); }).join('');
  bindCards(box);
  $('#dm-empty').textContent = T.emptyVisitor;
  $('#dm-empty').classList.toggle('hidden', !loaded || quotes.length > 0);
}

/* ---------- 百味 ---------- */
function renderFlavors(){
  var showCols = collections.length > 0;
  $('#dm-cols-sec').classList.toggle('hidden', !showCols);
  $('#dm-cols').innerHTML = collections.map(function(c){
    var n = groupQuotes(quotes, collections, { kind: 'c', key: c.id }).length;
    return '<button type="button" class="dm-fcard" data-group="c" data-key="' + esc(c.id) + '">'
      + '<span class="dm-fcard-name">' + esc(c.name) + hiddenMark(c) + '</span>'
      + (c.intro ? '<span class="dm-fcard-intro">' + esc(c.intro) + '</span>' : '')
      + '<span class="dm-fcard-count">' + esc(T.count(n)) + '</span></button>';
  }).join('');
  var authors = L.authorGroups(quotes);
  $('#dm-authors-sec').classList.toggle('hidden', !authors.length);
  $('#dm-authors').innerHTML = authors.map(function(a){
    return '<button type="button" class="dm-fcard dm-fcard-person" data-group="a" data-key="' + esc(a.name) + '">'
      + '<span class="dm-fcard-name">' + esc(a.name) + '</span><span class="dm-fcard-count">' + esc(T.count(a.count)) + '</span></button>';
  }).join('');
  $('#dm-fl-empty').classList.toggle('hidden', !loaded || showCols || authors.length > 0);
  $('#dm-fl-empty').textContent = T.emptyVisitor;
  doc.querySelectorAll('#dm-fl-home [data-group]').forEach(function(b){
    b.addEventListener('click', function(){ go({ tab: 'flavors', group: { kind: b.dataset.group, key: b.dataset.key } }); });
  });
  renderGroup();
}
function currentCollection(){
  return group && group.kind === 'c' ? collections.filter(function(c){ return c.id === group.key; })[0] || null : null;
}
function renderGroup(){
  var inGroup = !!group;
  $('#dm-fl-home').classList.toggle('hidden', inGroup);
  $('#dm-fl-group').classList.toggle('hidden', !inGroup);
  if (!inGroup) return;
  var col = currentCollection();
  var list = groupQuotes(quotes, collections, group);
  $('#dm-g-title').innerHTML = group.kind === 'c' ? (col ? esc(col.name) + hiddenMark(col) : '') : esc(group.key);
  $('#dm-g-intro').textContent = col && col.intro ? col.intro : '';
  $('#dm-g-intro').classList.toggle('hidden', !(col && col.intro));
  $('#dm-g-count').textContent = T.count(list.length);
  var box = $('#dm-g-list');
  box.innerHTML = list.map(function(q){ return cardHTML(q); }).join('');
  $('#dm-g-empty').classList.toggle('hidden', list.length > 0);
  $('#dm-g-empty').textContent = T.groupEmpty;
  bindCards(box);
}
$('#dm-fl-back').addEventListener('click', function(){ go({ tab: 'flavors' }); });

/* ---------- 页签 ---------- */
/* 页名胶囊 + 首页分区入口（P4-3 PR-4b：顶栏不再有分区页签）：切到第 i 个分区时胶囊显示 data-sgx-titles[i]（第 0 个 = 站名），
   分区入口（[data-sgx-entries]，首页正文的目录）只在第 0 个分区（余响 = 首页本身）显示 */
function syncTitle(i){
  var t = doc.querySelector('.sgx-tb-title[data-sgx-titles]');
  if (t) { try { var names = JSON.parse(t.getAttribute('data-sgx-titles')); if (names[i]) t.textContent = names[i]; } catch (e) {} }
  var ents = doc.querySelector('[data-sgx-entries]');
  if (ents) ents.hidden = i !== 0;
}
function writeHash(){
  var h = routeHash({ tab: tab, group: tab === 'flavors' ? group : null, day: tab === 'echo' && !drawn ? view : '' });
  var url = G.location.pathname + G.location.search + h;
  if (url !== G.location.pathname + G.location.search + G.location.hash) { try { history.replaceState(history.state, '', url); } catch (e) {} }
}
function setTab(next, opts){
  opts = opts || {};
  var i = TABS.indexOf(next); if (i < 0) return;
  if (!opts.initial) scrolls[tab] = G.scrollY;
  var changed = next !== tab;
  tab = next;
  TABS.forEach(function(id){
    var p = doc.getElementById('dm-pane-' + id);
    if (id === next) { p.hidden = false; p.removeAttribute('inert'); } else { p.hidden = true; p.setAttribute('inert', ''); }
  });
  syncTitle(i);
  doc.documentElement.setAttribute('data-dm-active', next);
  writeHash();
  if (changed && !opts.initial) G.scrollTo({ top: scrolls[next] || 0, behavior: 'auto' });
}
function go(r, opts){
  opts = opts || {};
  if (r.tab === 'echo' && (r.day || '') !== view && !opts.initial) { setTab('echo', opts); showDay(r.day || ''); writeHash(); return; }
  if (r.tab === 'echo' && opts.initial) view = r.day || '';
  var g = r.tab === 'flavors' ? (r.group || null) : group;
  var groupChanged = r.tab === 'flavors' && JSON.stringify(g) !== JSON.stringify(group);
  if (r.tab === 'flavors') { group = g; renderGroup(); }
  setTab(r.tab, opts);
  if (groupChanged && !opts.initial) G.scrollTo({ top: 0, behavior: 'auto' });
}
G.addEventListener('hashchange', function(){ var r = parseHash(G.location.hash); if (r) go(r); });
/* 左右滑切页签（竖着滑照常滚动；在按钮行里不算） */
(function(){
  var panes = $('#dm-panes'), x0 = 0, y0 = 0, t0 = 0, on = false;
  panes.addEventListener('touchstart', function(e){
    if (e.touches.length !== 1) { on = false; return; }
    on = true; x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; t0 = Date.now();
  }, { passive: true });
  panes.addEventListener('touchend', function(e){
    if (!on) return; on = false;
    var t = e.changedTouches[0], dx = t.clientX - x0, dy = t.clientY - y0;
    if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 1.6 || Date.now() - t0 > 700) return;
    var i = TABS.indexOf(tab) + (dx < 0 ? 1 : -1);
    if (i >= 0 && i < TABS.length) setTab(TABS[i]);
  }, { passive: true });
})();

/* ---------- 启动 ---------- */
function renderAll(){ renderEcho(); renderTrove(); renderFlavors(); }
function loadToday(){
  return W.getJSON('/today').then(function(j){
    var d = j.data || {};
    var wasToday = !drawn && !view;
    today = { day: d.picked_on || '', quote: d.quote || null };
    if (view === today.day) view = '';
    if (wasToday) echoQuote = today.quote;
    renderEcho();
    ensureDays(view || today.day);
  }, function(e){ if (!e.sgxLocked) renderEcho(); });
}
/** 北京时间的今天（YYYY-MM-DD）：daymark.today 关时余响不问 /api/today，日期条按它画（上海不用夏令时，恒 UTC+8） */
function bjToday(){ return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10); }
function boot(){
  var r = parseHash(G.location.hash) || { tab: 'echo' };
  go(r, { initial: true });
  renderEcho();
  W.getJSON('/me').then(function(m){
    var me = (m && m.data) || {};
    canManage = !!me.manage;
    sw = { list: me['daymark.list'] === true, collections: me['daymark.collections'] === true, days: me['daymark.days'] === true, today: me['daymark.today'] === true };
    if (sw.today) loadToday();
    else { today = { day: bjToday(), quote: null }; echoQuote = null; renderEcho(); ensureDays(view || today.day); }
    return Promise.all([sw.list ? W.getAll('/quotes') : [], sw.collections ? W.getAll('/collections').catch(function(e){ if (e && e.sgxLocked) throw e; return []; }) : []]);
  }).then(function(res){
    quotes = res[0];
    collections = res[1];
    loaded = true;
    renderAll();
    setTab(tab, { initial: true });
  }).catch(function(e){
    if (e && e.sgxLocked) return;
    $('#dm-loading').textContent = T.failed;
  });
}
boot();
})();
