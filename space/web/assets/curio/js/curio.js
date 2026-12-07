/* assets/js/curio.js —— 奇趣「发现」页逻辑 + 确认框 / 提示条 / 弹层开关 / 页底一行（浏览器 IIFE；node 测试时导出纯函数）。
 *
 * - 「发现」= 奇趣首页 /curio/ 和 /curio/finds/（中文 /curio/zh/…；2026-11 对齐 PR-C2 起同一份内容）：分类 chips（全部 + 每个分类，hash #c/<分类 id>，只用 replaceState）。
 *   奇趣重组后奇趣只剩这一页（PR 2 游戏搬成子站 /games/、音乐早已是 /music/，PR 3 删了设备 / 电影子页和它们的条目页 ?id=），
 *   本文件不再给别的子页用；window.SgxCurioUI 只留确认框 / 提示条 / 弹层 / 进站这些（没有 #cu-list 时后面「发现」的部件不启动）。
 *   grep / 排序 / 分页在 curio-list.js（只动画好的卡片）；filterCats 的搜索词留给以后。
 * - 封面卡（设计稿 .cc）：封面位放站点图标（/api/links/<id>/icon，R2 缓存；取不到显示首字母方块）、「finds · 域名」、名字、#分类；私密的带小锁（只有账号已登录看得到私密的）。
 *   点卡片在新标签页打开网址。
 * - 能编辑（GET /api/me 回 manage：curio-manage）：页头命令链「收藏 / 管理分类 / 导入书签 / 导出书签」；长按卡片（或键盘 E 键）编辑。
 *   编辑弹层：网址（「自动填写」抓标题、简介、图标）、名字、英文名和英文简介、简介、分类（可就地新建）、自定义图标、仅自己可见、上移 / 下移、删除。
 * - 不能编辑（manage=false）：命令链里只有一条（#cu-signin，signinHint）：
 *   没登录 →「su · su 登录后可编辑」，点了打开顶栏终端、预填 su （2c，v6 割接；data-sec-open）；
 *   已以 v6 用户登录但不在 curio-manage → 无权限句「当前用户没有这个权限。」（「未获账号授权 → 应用授权」那一层随应用授权删除，v6 P4）。
 * - 中英文：名字、简介各两份，当前语言那份为空时显示另一份。
 *
 * 数据（API 契约 A4 curio，信封 {ok, data, page?} / {ok:false, error:{code, detail?}}）：GET /api/me、/api/categories、/api/links（跟着 cursor 拉完，拼成分类树）；
 * 写：POST /api/categories、PATCH / DELETE /api/categories/<id>、POST /api/categories/reorder，links 同样四个，POST /api/links/import（原文）；
 * POST /api/previews {url}；导出是 /api/links/export 的下载链接。写成功后整页重拉一次列表。id 都是字符串。
 * 读接口公开；写请求回 401 = 没进站 → 发 sgx:sudo（顶栏终端预填 su ）。纯函数导出给 tests/curio/curio.test.mjs。
 */
(function(){
"use strict";
var G = typeof globalThis !== 'undefined' ? globalThis : this;

/* ================= 纯函数 ================= */

/**
 * 收藏的名字 / 简介是内容（库里 name_zh / name_en 两列，不是界面文案）：取页面语言那份，空就先用英文、再用随便哪份有字的。
 * @param {Record<string,string>|null} pair @param {string} lang 页面语言代码
 */
function pick(pair, lang){
  if (!pair) return '';
  if (pair[lang]) return pair[lang];
  if (pair.en) return pair.en;
  for (var k in pair) if (pair[k]) return pair[k];
  return '';
}
/** 内容的两列（CONTENT_LANGS = 库里的列）：页面语言是其中之一就它在前，否则英文在前（英文是源） @param {string} lang @returns {string[]} [主, 另一份] */
var CONTENT_LANGS = ['en', 'zh'];
function contentLangs(lang){
  var a = CONTENT_LANGS.indexOf(lang) >= 0 ? lang : 'en';
  return [a].concat(CONTENT_LANGS.filter(function(x){ return x !== a; }));
}
/** 按 contentLangs 的顺序把两个输入值放进内容对象 @param {string} lang @param {string} a 主语言那份 @param {string} b 另一份 */
function contentPair(lang, a, b){
  var ls = contentLangs(lang), o = {};
  o[ls[0]] = a; o[ls[1]] = b;
  return o;
}

/** 网址的域名（去 www.），坏网址返回原文 */
function hostOf(url){
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return String(url || ''); }
}

/** 首字母方块里的字：名字第一个字（字母大写），没有就用域名 */
function initial(name, url){
  var s = String(name || '').trim() || hostOf(url);
  var ch = Array.from(s)[0] || '?';
  return ch.toUpperCase();
}

/** hash → 选中的分类 id（字符串；'' = 全部） */
function parseHash(hash){
  var m = /^#c\/(\d+)$/.exec(String(hash || ''));
  return m ? m[1] : '';
}
function catHash(id){ return id ? '#c/' + id : ''; }

/**
 * 筛选：cat 为 '' 是全部；q 按空白切成多个词，每个词都要出现在名字（两种语言）、简介（两种语言）或网址里。
 * 返回新的分类数组（不改原数组）。有搜索词时只留有命中的分类；没有搜索词时空分类也保留（账号已登录要能看到、往里加；没登录拿到的本来就没有空分类）。
 */
function filterCats(cats, q, cat){
  var words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  var out = [];
  (cats || []).forEach(function(c){
    if (cat && c.id !== cat) return;
    var links = (c.links || []).filter(function(l){
      if (!words.length) return true;
      var hay = [l.name && l.name.zh, l.name && l.name.en, l.desc && l.desc.zh, l.desc && l.desc.en, l.url].join(' ').toLowerCase();
      return words.every(function(w){ return hay.indexOf(w) >= 0; });
    });
    if (links.length || !words.length) out.push({ id: c.id, name: c.name, private: c.private, links: links });
  });
  return out;
}

/** 数一共多少条 */
function countLinks(cats){
  return (cats || []).reduce(function(n, c){ return n + (c.links || []).length; }, 0);
}

/** 把 id 在列表里往前 / 往后挪一位，返回新的 id 数组；挪不动返回 null */
function moveId(ids, id, dir){
  var i = ids.indexOf(id), j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return null;
  var out = ids.slice();
  out[i] = ids[j]; out[j] = id;
  return out;
}

/** 输入的网址补协议：没写 http(s):// 的当 https；空返回 '' */
function normalizeUrl(s){
  s = String(s || '').trim();
  if (!s) return '';
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = 'https://' + s.replace(/^\/+/, '');
  try {
    var u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : '';
  } catch (e) { return ''; }
}

/**
 * 写请求的 401 是不是「锁定了」（要刷新去锁屏）：401 都是。
 * @param {number} status
 */
function isLockedReply(status){
  return status === 401;
}

/** 导入结果的一句话（文案在字符串表 js.curio.imp*） @param {{added:number, categories_added:number, skipped:number}} r @param {(k:string, v?:object)=>string} tr */
function importSummary(r, tr){
  return tr('impAdded', { n: r.added }) + (r.categories_added ? tr('impCats', { n: r.categories_added }) : '') + (r.skipped ? tr('impSkipped', { n: r.skipped }) : '') + tr('impEnd');
}

/**
 * 分类、收藏两张列表拼成分类树：[{id, name, private, links:[...]}]（分类按列表顺序，收藏挂到 category_id 对得上的分类下，顺序照列表）。
 * @param {Array<{id:string}>} categories @param {Array<{category_id:string}>} links
 */
function buildTree(categories, links){
  var byId = {};
  var out = (categories || []).map(function(c){ var n = { id: c.id, name: c.name, private: c.private, links: [] }; byId[c.id] = n; return n; });
  (links || []).forEach(function(l){ var c = byId[l.category_id]; if (c) c.links.push(l); });
  return out;
}


/* ---------- 文案表（语言包化第二部分 2026-11-07；curio / daymark 各脚本同一份小工具） ---------- */
/** 页面里 #sgx-i18n-<表> 的扁平字典；没有 / 坏了返回 {} */
function readDict(doc, table){
  try {
    var el = doc && doc.getElementById('sgx-i18n-' + table);
    var o = el && el.textContent ? JSON.parse(el.textContent) : null;
    return o && typeof o === 'object' ? o : {};
  } catch (e) { return {}; }
}
/**
 * 字典 → tr(键, 变量)：{名} 占位替换；变量里有数字 n 时先按 Intl.PluralRules(lang) 找「键_one」这类复数形式，没有就用键本身；缺键返回 ''。
 * 语言自己的规则（英文 1 link / 2 links，中文不分）都在字符串表里，脚本不分语言。
 */
function makeTr(dict, lang){
  /* 先拷一份原始文案：调用方会把带数字的键改挂成函数（例如数量键被改成按 n 取文案的函数），
     tr 若直接读同一个字典，拿到的就是那个函数而不是「{n} 条」 */
  var src = {};
  for (var k0 in dict) if (Object.prototype.hasOwnProperty.call(dict, k0)) src[k0] = dict[k0];
  var pr = null;
  try { pr = new Intl.PluralRules(lang || 'en'); } catch (e) { pr = null; }
  return function tr(key, vars){
    var s = null;
    if (vars && typeof vars.n === 'number' && pr) s = src[key + '_' + pr.select(vars.n)];
    if (s == null) s = src[key];
    s = s == null ? '' : String(s);
    if (vars) for (var k in vars) s = s.split('{' + k + '}').join(String(vars[k]));
    return s;
  };
}

var pure = { readDict: readDict, makeTr: makeTr, pick: pick, hostOf: hostOf, initial: initial, parseHash: parseHash, catHash: catHash, filterCats: filterCats, countLinks: countLinks, moveId: moveId, normalizeUrl: normalizeUrl, importSummary: importSummary, buildTree: buildTree, contentLangs: contentLangs, contentPair: contentPair, isLockedReply: isLockedReply };
if (typeof module !== 'undefined' && module.exports) { module.exports = pure; return; }
G.SgxCurio = pure;

/* ================= 页面 ================= */
var doc = G.document;
/* 界面文案（语言包化第二部分 2026-11-07）：页面里的 #sgx-i18n-curio，模板从字符串表 data/curio/i18n/<语言>.yaml 的 js.curio 输出，
   已经是「英文表 ← 页面语言表」的合并（缺键回退英文）；本文件不再认识任何语言。带数字的文案走 tr（复数按 Intl.PluralRules）。 */
var lang = doc.documentElement.lang || 'en';
var T = readDict(doc, 'curio');
var tr = makeTr(T, lang);
T.count = function(n){ return tr('count', { n: n }); };

var $ = function(s){ return doc.querySelector(s); };
var cats = [];
var canManage = false;    /* GET /api/me 的 manage：curio-manage */
var showPrivate = false; /* GET /api/me 的 use：curio-use（看得到私密的；manage 包含 use） */
var loaded = false;
var cat = '';
var query = '';
var editing = null; /* 正在编辑的收藏（null = 新建） */
var editCat = '';
var toastTimer = null;

function esc(s){
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){ return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
}
/** 请人进站：顶栏终端预填 su （topbar/panel.js 接 sgx:sudo，= common/js/auth/sudo.js SUDO_EVENT）；子页经 SgxCurioUI.sudo 用同一个 */
function askSudo(){ try { doc.dispatchEvent(new CustomEvent('sgx:sudo')); } catch (e) {} }
/* D-3 a′「先验后发票」（偏离稿 v3.12 第 9 节）：root 档的操作（奇趣导出 / 导入，音乐删专辑经 SgxCurioUI.sudoTicket）。当前身份是 root → 直接发；
   否则在 window 上登记待办（键名同 common/js/auth/sudo.js SUDO_GRANT_KEY）并预填终端 sudo 行，回车验过自己的凭据后终端交回一次性票，
   带 X-Sgx-Sudo 头只发一次真请求（文件只传一遍）。没回车就一直等，下次点会顶掉这笔待办。 */
var SUDO_GRANT_KEY = '__sgxSudoGrant', SUDO_HEADER = 'X-Sgx-Sudo';
function whoIsRoot(){
  return fetch('/api/identity', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: '{"action":"whoami"}' })
    .then(function(r){ return r.json(); }).then(function(j){ return !!(j && j.ok && j.data && j.data.user && j.data.user.root); }, function(){ return false; }); /* A2 起是信封 data.user */
}
/** @returns {Promise<string>} 票（root 时空串） */
function sudoTicket(line, grant){
  return whoIsRoot().then(function(root){
    if (root) return '';
    return new Promise(function(resolve){
      G[SUDO_GRANT_KEY] = { line: line, grant: grant, done: resolve, at: Date.now() };
      try { doc.dispatchEvent(new CustomEvent('sgx:sudo', { detail: { line: line } })); } catch (e) {}
    });
  });
}
/** 票 → 请求头 @param {string} t @param {Object} [h] */
function sudoHeaders(t, h){ h = h || {}; if (t) h[SUDO_HEADER] = t; return h; }

var API = '/curio/api';
/** 失败信封 → Error（code = error.code） @param {any} j @param {number} status */
function apiError(j, status){
  var e = j && j.error && typeof j.error === 'object' ? j.error : {};
  return Object.assign(new Error(e.code || ('HTTP ' + status)), { code: e.code || '', detail: e.detail || null });
}
/** GET 一个接口 → 信封 */
function getJSON(url){
  return fetch(url, { credentials: 'same-origin', cache: 'no-store' }).then(function(r){
    return r.json().catch(function(){ return {}; }).then(function(j){
      if (!r.ok || !j.ok) throw apiError(j, r.status);
      return j;
    });
  });
}
/** list 接口跟着 cursor 拉完 → 全部 data @param {string} path */
function getAll(path){
  var out = [];
  function next(cursor){
    return getJSON(API + path + '?limit=200' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : '')).then(function(j){
      out = out.concat(j.data || []);
      return j.page && j.page.next_cursor ? next(j.page.next_cursor) : out;
    });
  }
  return next('');
}
/** 重拉分类、收藏，拼成树再画 */
function reload(){
  return Promise.all([getAll('/categories'), getAll('/links')]).then(function(r){ cats = buildTree(r[0], r[1]); render(); });
}
/** 写请求 → 信封的 data；401 = 没进站（发 sgx:sudo） */
function send(method, path, body, type, extra){
  return fetch(API + path, {
    method: method, credentials: 'same-origin',
    headers: sudoHeaders(extra || '', body === undefined ? {} : { 'Content-Type': type || 'application/json' }),
    body: body === undefined ? undefined : type ? body : JSON.stringify(body),
  }).then(function(r){
    return r.json().catch(function(){ return {}; }).then(function(j){
      if (isLockedReply(r.status)) { askSudo(); throw Object.assign(new Error('locked'), { sgxLocked: true }); }
      if (!r.ok || !j.ok) throw apiError(j, r.status);
      return j.data;
    });
  });
}
/** 写一次再重拉列表 → 写接口回的 data */
function write(method, path, body){ return send(method, path, body).then(function(d){ return reload().then(function(){ return d; }); }); }
function toast(msg){
  var el = $('#bk-toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function(){ el.classList.add('hidden'); }, 2400);
}
function errText(e){
  var c = e && e.code;
  var field = e && e.detail && e.detail.field;
  return c === 'curio.duplicate_url' ? T.dup : c === 'curio.category_not_empty' ? T.notEmpty
    : c === 'common.bad_params' && field === 'url' ? T.needUrl : c === 'common.bad_params' && field === 'name' ? T.needName
    : c === 'curio.not_bookmarks' ? T.notBookmarks : c === 'curio.import_empty' ? T.emptyFile : c === 'common.too_large' ? T.tooLarge
    : c === 'curio.limit_reached' ? T.limit : c === 'curio.backup_failed' ? T.backup
    : c === 'common.forbidden' ? (T.noPermission || T.failed) : T.failed; /* v6 身份档不够（403 common.forbidden） */
}

/**
 * 不能编辑时那一条（2c 起是 su 入口，data-sec-open）：没登录 → su；已以 v6 用户登录但不在写组 → 无权限句，仍是 su。
 * @returns {string} 说明文字
 */
function signinHint(){
  /* 2d：已经以 v6 用户登录（登录标记 sgx-id=1，同 identity/api.js hasMarker）、只是不在写组 → 命令仍是 su（缺组时提示 su），
     文字换成站内已上线的无权限句 noPermission「当前用户没有这个权限。」，不再说「su 登录后可编辑」 */
  if (v6SignedIn() && T.noPermission) return T.noPermission;
  /* 2c（v6 割接）：没登录 → 「su 登录后可编辑」（入口 su / data-sec-open / #sec 在模板里） */
  return T.signin;
}
/** 有没有 v6 登录标记（服务端随 sgx-session 写的 sgx-id=1；不含秘密） */
function v6SignedIn(){
  try { return /(?:^|;\s*)sgx-id=1(?:;|$)/.test(doc.cookie || ''); } catch (e) { return false; }
}

/** 长按（≈550ms，手指不挪）触发 fn；触发后吞掉随后的那次点击（不打开网址） */
function onLongPress(root, sel, fn){
  var timer = 0, x0 = 0, y0 = 0, fired = false;
  root.addEventListener('pointerdown', function(e){
    var el = e.target.closest && e.target.closest(sel);
    if (!el || (e.pointerType === 'mouse' && e.button !== 0)) return;
    fired = false; x0 = e.clientX; y0 = e.clientY;
    clearTimeout(timer);
    timer = setTimeout(function(){ fired = true; fn(el); }, 550);
  });
  root.addEventListener('pointermove', function(e){ if (Math.abs(e.clientX - x0) > 10 || Math.abs(e.clientY - y0) > 10) clearTimeout(timer); });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(function(t){ root.addEventListener(t, function(){ clearTimeout(timer); }); });
  root.addEventListener('contextmenu', function(e){ if (canManage && e.target.closest && e.target.closest(sel)) e.preventDefault(); });
  root.addEventListener('click', function(e){ if (fired) { fired = false; e.preventDefault(); e.stopImmediatePropagation(); } }, true);
}

/* ---------- 弹层 ---------- */
function openOverlay(id){ var el = doc.getElementById(id); if (!el) return; el.classList.add('open'); doc.body.style.overflow = 'hidden'; }
function closeOverlay(id){
  var el = doc.getElementById(id); if (!el) return;
  el.classList.remove('open');
  if (!doc.querySelector('.bk-overlay.open')) doc.body.style.overflow = '';
}
doc.querySelectorAll('[data-close]').forEach(function(b){ b.addEventListener('click', function(){ closeOverlay(b.dataset.close + '-wrap'); }); });
doc.addEventListener('keydown', function(e){
  if (e.key !== 'Escape') return;
  var open = doc.querySelectorAll('.bk-overlay.open');
  if (open.length) closeOverlay(open[open.length - 1].id);
});
var confirmFn = null;
function ask(msg, okLabel, fn){
  $('#confirm-msg').textContent = msg;
  $('#confirm-ok').textContent = okLabel;
  confirmFn = fn;
  openOverlay('confirm-wrap');
}
$('#confirm-cancel').addEventListener('click', function(){ confirmFn = null; closeOverlay('confirm-wrap'); });
$('#confirm-ok').addEventListener('click', function(){ var f = confirmFn; confirmFn = null; closeOverlay('confirm-wrap'); if (f) f(); });
/** 页底那一行（#cu-signin）：能编辑就藏起来；不能编辑时按有没有账号会话换字和链接 */
function applySignin(can){
  var hint = $('#cu-signin');
  if (!hint) return;
  hint.classList.toggle('hidden', !!can);
  if (!can) {
    var t = hint.querySelector('[data-signin-text]');
    if (t) t.textContent = signinHint();
  }
}

G.SgxCurioUI = { ask: function(m, l, f){ ask(m, l, f); }, toast: function(m){ toast(m); }, sudo: askSudo, sudoTicket: sudoTicket, openOverlay: openOverlay, closeOverlay: closeOverlay, signin: applySignin };
/* 下面是「发现」（奇趣首页）自己的部件 */
if (!doc.getElementById('cu-list')) return;

/* ---------- 画 ---------- */
var LOCK = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
function findLink(id){
  for (var i = 0; i < cats.length; i++) for (var j = 0; j < cats[i].links.length; j++) if (cats[i].links[j].id === id) return { cat: cats[i], link: cats[i].links[j] };
  return null;
}
/** 封面卡（设计稿 .cc）：封面位 = 站点图标（取不到是首字母），「finds · 域名」/ 名字 / #分类；data-q 给 grep，data-s-* 给排序 */
function cardHTML(l, c, i){
  var name = pick(l.name, lang) || hostOf(l.url);
  var desc = pick(l.desc, lang);
  var cname = pick(c.name, lang);
  var locked = showPrivate && (l.private || c.private);
  var q = [l.name && l.name.zh, l.name && l.name.en, l.desc && l.desc.zh, l.desc && l.desc.en, hostOf(l.url), cname].join(' ');
  return '<a class="sgx-cc cu-cc" href="' + esc(l.url) + '" target="_blank" rel="noopener noreferrer" data-id="' + l.id + '" title="' + esc((desc ? desc + ' · ' : '') + l.url) + '"'
    + ' data-q="' + esc(q) + '" data-ord="' + i + '" data-s-recent="' + l.id + '" data-s-order="' + i + '" data-s-name="' + esc(name) + '">'
    + '<span class="sgx-cc-im"><span class="cu-ic"><span class="cu-ic-letter" aria-hidden="true">' + esc(initial(name, l.url)) + '</span>'
    + '<img src="/curio/api/links/' + esc(l.id) + '/icon" alt="" width="48" height="48" loading="lazy" decoding="async" onerror="this.remove()"></span></span>'
    + '<span class="sgx-cc-ci"><span class="sgx-cc-m" translate="no">finds · ' + esc(hostOf(l.url)) + '</span>'
    + '<span class="sgx-cc-t"><span class="cu-name">' + esc(name) + '</span>'
    + (locked ? '<span class="cu-lock" role="img" aria-label="' + esc(T.priv) + '" title="' + esc(T.priv) + '">' + LOCK + '</span>' : '') + '</span>'
    + '<span class="sgx-cc-k">#' + esc(cname) + '</span></span>'
    + '</a>';
}
function renderChips(){
  var html = '<button type="button" role="tab" class="sgx-chip" aria-selected="' + (cat === '') + '" data-cat="">' + esc(T.all) + ' <i>' + countLinks(cats) + '</i></button>';
  cats.forEach(function(c){
    if (!showPrivate && !c.links.length) return;
    html += '<button type="button" role="tab" class="sgx-chip" aria-selected="' + (cat === c.id) + '" data-cat="' + c.id + '">'
      + (showPrivate && c.private ? '<span class="cu-chip-lock">' + LOCK + '</span>' : '') + esc(pick(c.name, lang)) + ' <i>' + c.links.length + '</i></button>';
  });
  $('#cu-chips').innerHTML = html;
}
function render(){
  if (cat && !cats.some(function(c){ return c.id === cat; })) cat = 0;
  renderChips();
  var shown = filterCats(cats, query, cat);
  var list = $('#cu-list'), i = 0, html = '';
  shown.forEach(function(c){ c.links.forEach(function(l){ html += cardHTML(l, c, i++); }); });
  list.innerHTML = html;
  var empty = $('#cu-empty');
  var none = loaded && !countLinks(shown);
  empty.textContent = query ? T.noMatch : canManage ? T.emptyAdmin : T.emptyVisitor;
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
/* 同页改 hash（手输 #c/<分类>、从 #games 等不认识的 hash 跳过来；奇趣重组 PR 2 起 #games 不再整页跳走）：就地换分类 */
G.addEventListener('hashchange', function(){
  var next = parseHash(G.location.hash);
  if (next === cat) return;
  cat = next;
  if (loaded) render();
});
/* ---------- 编辑 ---------- */
function setErr(msg){ var el = $('#edit-err'); el.textContent = msg || ''; el.classList.toggle('hidden', !msg); }
function renderCatPicker(){
  $('#f-cats').innerHTML = cats.map(function(c){
    return '<button type="button" role="radio" class="cu-chip cu-chip-sm" aria-checked="' + (editCat === c.id) + '" data-cat="' + c.id + '">' + esc(pick(c.name, lang)) + '</button>';
  }).join('');
}
$('#f-cats').addEventListener('click', function(e){
  var b = e.target.closest('[data-cat]');
  if (!b) return;
  editCat = b.dataset.cat || '';
  renderCatPicker();
});
function openEdit(link, inCat){
  editing = link;
  var cl = contentLangs(lang), en1 = cl[0], en2 = cl[1];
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
  $('#f-private').checked = !!(link && link.private);
  editCat = inCat || cat || (cats[0] && cats[0].id) || '';
  $('#f-cat-name').value = '';
  renderCatPicker();
  $('#f-move').classList.toggle('hidden', !link);
  $('#edit-del').classList.toggle('hidden', !link);
  setErr('');
  openOverlay('edit-wrap');
  if (!link) setTimeout(function(){ $('#f-url').focus(); }, 50);
}
$('#f-en-toggle').addEventListener('click', function(){ $('#f-en-wrap').classList.remove('hidden'); $('#f-en-toggle').classList.add('hidden'); $('#f-name2').focus(); });
$('#f-icon-toggle').addEventListener('click', function(){ $('#f-icon-wrap').classList.remove('hidden'); $('#f-icon-toggle').classList.add('hidden'); $('#f-icon').focus(); });
$('#f-fill').addEventListener('click', function(){
  var url = normalizeUrl($('#f-url').value);
  if (!url) { setErr(T.needUrl); return; }
  $('#f-url').value = url;
  var btn = $('#f-fill');
  btn.disabled = true; btn.dataset.label = btn.dataset.label || btn.textContent; btn.textContent = T.filling;
  setErr('');
  send('POST', '/previews', { url: url }).then(function(d){
    if (!$('#f-name').value && d.title) $('#f-name').value = d.title;
    if (!$('#f-desc').value && d.desc) $('#f-desc').value = d.desc;
    if (d.url && d.url !== url) $('#f-url').value = d.url;
  }).catch(function(e){ if (!e.sgxLocked) setErr(T.fillFail); }).then(function(){ btn.disabled = false; btn.textContent = btn.dataset.label; });
});
$('#f-cat-add').addEventListener('click', function(){
  var name = $('#f-cat-name').value.trim();
  if (!name) return;
  write('POST', '/categories', { name: contentPair(lang, name, '') }).then(function(nc){
    if (nc) editCat = nc.id;
    $('#f-cat-name').value = '';
    renderCatPicker();
  }).catch(function(e){ if (!e.sgxLocked) setErr(errText(e)); });
});
$('#edit-save').addEventListener('click', function(){
  var url = normalizeUrl($('#f-url').value);
  if (!url) { setErr(T.needUrl); return; }
  var a = $('#f-name').value.trim(), b = $('#f-name2').value.trim();
  if (!a && !b) { setErr(T.needName); return; }
  if (!editCat) { setErr(T.needCat); return; }
  var name = contentPair(lang, a, b);
  var desc = contentPair(lang, $('#f-desc').value.trim(), $('#f-desc2').value.trim());
  var body = { category_id: editCat, url: url, name: name, desc: desc, icon: $('#f-icon').value.trim() ? normalizeUrl($('#f-icon').value) : '', private: $('#f-private').checked };
  var btn = $('#edit-save');
  btn.disabled = true;
  (editing ? write('PATCH', '/links/' + encodeURIComponent(editing.id), body) : write('POST', '/links', body)).then(function(){ closeOverlay('edit-wrap'); toast(T.saved); }).catch(function(e){ if (!e.sgxLocked) setErr(errText(e)); }).then(function(){ btn.disabled = false; });
});
$('#edit-del').addEventListener('click', function(){
  if (!editing) return;
  var id = editing.id;
  ask(T.delLink, T.del, function(){
    write('DELETE', '/links/' + encodeURIComponent(id)).then(function(){ closeOverlay('edit-wrap'); toast(T.deleted); }).catch(function(e){ if (!e.sgxLocked) toast(errText(e)); });
  });
});
function moveLink(dir){
  if (!editing) return;
  var hit = findLink(editing.id);
  if (!hit) return;
  var ids = moveId(hit.cat.links.map(function(l){ return l.id; }), editing.id, dir);
  if (!ids) return;
  write('POST', '/links/reorder', { category_id: hit.cat.id, ids: ids }).catch(function(e){ if (!e.sgxLocked) toast(errText(e)); });
}
$('#f-up').addEventListener('click', function(){ moveLink(-1); });
$('#f-down').addEventListener('click', function(){ moveLink(1); });
$('#cu-fab').addEventListener('click', function(){ openEdit(null); });

/* 能编辑：长按卡片编辑；键盘：卡片上按 E 编辑 */
onLongPress($('#cu-list'), '.cu-cc', function(el){
  if (!canManage) return;
  var hit = findLink(el.dataset.id);
  if (hit) { try { navigator.vibrate && navigator.vibrate(12); } catch (e) {} openEdit(hit.link, hit.cat.id); }
});
$('#cu-list').addEventListener('keydown', function(e){
  if (!canManage || (e.key !== 'e' && e.key !== 'E')) return;
  var el = e.target.closest && e.target.closest('.cu-cc');
  var hit = el && findLink(el.dataset.id);
  if (hit) { e.preventDefault(); openEdit(hit.link, hit.cat.id); }
});

/* ---------- 管理分类 / 导入（页头命令链；导出是命令链里的下载链接） ---------- */
$('#menu-cats').addEventListener('click', function(){ renderCatsSheet(); openOverlay('cats-wrap'); });
$('#menu-import').addEventListener('click', function(){ resetImport(); openOverlay('import-wrap'); });

function renderCatsSheet(){
  var ids = cats.map(function(c){ return c.id; });
  $('#cats-list').innerHTML = cats.map(function(c, i){
    return '<div class="cu-catrow" data-id="' + c.id + '">'
      + '<input type="text" maxlength="80" value="' + esc(pick(c.name, lang)) + '" aria-label="' + esc(pick(c.name, lang)) + '">'
      + '<span class="cu-catrow-n">' + c.links.length + '</span>'
      + '<button type="button" class="cu-rbtn" data-act="priv" aria-pressed="' + !!c.private + '" title="' + esc(c.private ? T.makePublic : T.makePrivate) + '" aria-label="' + esc(T.makePrivate) + '">' + LOCK + '</button>'
      + '<button type="button" class="cu-rbtn" data-act="up" aria-label="' + esc(T.up) + '"' + (i === 0 ? ' disabled' : '') + '><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg></button>'
      + '<button type="button" class="cu-rbtn" data-act="down" aria-label="' + esc(T.down) + '"' + (i === ids.length - 1 ? ' disabled' : '') + '><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button>'
      + '<button type="button" class="cu-rbtn cu-rbtn-x" data-act="del" aria-label="' + esc(T.del) + '"' + (c.links.length ? ' disabled' : '') + '><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>'
      + '</div>';
  }).join('');
}
function catOp(method, path, body){ return write(method, path, body).then(renderCatsSheet).catch(function(e){ if (!e.sgxLocked) toast(errText(e)); }); }
$('#cats-list').addEventListener('click', function(e){
  var b = e.target.closest('[data-act]');
  if (!b) return;
  var id = b.closest('[data-id]').dataset.id;
  var c = cats.filter(function(x){ return x.id === id; })[0];
  if (!c) return;
  var act = b.dataset.act;
  var one = '/categories/' + encodeURIComponent(id);
  if (act === 'priv') catOp('PATCH', one, { private: !c.private });
  else if (act === 'up' || act === 'down') { var ids = moveId(cats.map(function(x){ return x.id; }), id, act === 'up' ? -1 : 1); if (ids) catOp('POST', '/categories/reorder', { ids: ids }); }
  else if (act === 'del') ask(T.delCat, T.del, function(){ catOp('DELETE', one); });
});
$('#cats-list').addEventListener('change', function(e){
  var input = e.target;
  if (input.tagName !== 'INPUT') return;
  var id = input.closest('[data-id]').dataset.id;
  var c = cats.filter(function(x){ return x.id === id; })[0];
  var v = input.value.trim();
  if (!c || !v || v === pick(c.name, lang)) { if (c) input.value = pick(c.name, lang); return; }
  var name = Object.assign({}, c.name);
  name[contentLangs(lang)[0]] = v;
  catOp('PATCH', '/categories/' + encodeURIComponent(id), { name: name });
});
$('#cats-add').addEventListener('click', function(){
  var v = $('#cats-new').value.trim();
  if (!v) return;
  catOp('POST', '/categories', { name: contentPair(lang, v, '') }).then(function(){ $('#cats-new').value = ''; });
});

var impFile = null;
function impMsg(text, bad){
  var el = $('#imp-msg');
  el.textContent = text || '';
  el.classList.toggle('hidden', !text); el.classList.toggle('text-m-error', !!bad);
}
function resetImport(){
  impFile = null;
  $('#imp-file').value = '';
  var nameEl = $('#imp-file-name');
  nameEl.textContent = nameEl.dataset.ph || nameEl.textContent;
  nameEl.dataset.ph = nameEl.textContent;
  $('#imp-go').disabled = true;
  impMsg('');
}
$('#imp-file').addEventListener('change', function(){
  impFile = this.files && this.files[0] || null;
  var nameEl = $('#imp-file-name');
  nameEl.dataset.ph = nameEl.dataset.ph || nameEl.textContent;
  nameEl.textContent = impFile ? impFile.name : nameEl.dataset.ph;
  $('#imp-go').disabled = !impFile;
  impMsg('');
});
/** @returns {Promise<void>} */
function runImport(){
  if (!impFile) return Promise.resolve();
  var btn = $('#imp-go');
  btn.disabled = true;
  impMsg(T.importing);
  return impFile.text().then(function(text){
    return sudoTicket('sudo curio import', { method: 'POST', path: API + '/links/import' }).then(function(t){
      return send('POST', '/links/import' + ($('#imp-private').checked ? '' : '?private=0'), text, 'text/html', t);
    });
  }).then(function(d){
    return reload().then(function(){ return d; });
  }).then(function(d){
    impMsg(importSummary(d, tr));
    impFile = null;
  }).catch(function(e){
    if (e.sgxLocked) return;
    impMsg(errText(e), true);
    btn.disabled = false;
  });
}
$('#imp-go').addEventListener('click', function(){ runImport(); });

/* 导出（D-3 a′）：不再直接跟下载链接走（非 root 会下到一份 403），先拿票，再取文件存下来 */
$('#menu-export').addEventListener('click', function(e){
  e.preventDefault();
  var href = this.getAttribute('href');
  sudoTicket('sudo curio export', { method: 'GET', path: API + '/links/export' }).then(function(t){
    return fetch(href, { credentials: 'same-origin', cache: 'no-store', headers: sudoHeaders(t) });
  }).then(function(r){
    if (!r.ok) return r.json().catch(function(){ return {}; }).then(function(j){ throw apiError(j, r.status); });
    var m = /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') || '');
    return r.blob().then(function(b){
      var u = URL.createObjectURL(b), a = doc.createElement('a');
      a.href = u; a.download = m ? m[1] : 'curio.html'; doc.body.appendChild(a); a.click(); a.remove();
      setTimeout(function(){ URL.revokeObjectURL(u); }, 1000);
    });
  }).catch(function(err){ toast(errText(err)); });
});

/* ---------- 启动 ---------- */
function boot(){
  cat = parseHash(G.location.hash);
  Promise.all([getJSON(API + '/me'), getAll('/categories'), getAll('/links')]).then(function(r){
    var me = r[0].data || {};
    canManage = !!me.manage;
    showPrivate = !!me.use;
    cats = buildTree(r[1], r[2]);
    loaded = true;
    doc.documentElement.classList.toggle('cu-can-write', canManage);
    ['#cu-fab', '#menu-cats', '#menu-import', '#menu-export'].forEach(function(id){ $(id).classList.toggle('hidden', !canManage); });
    applySignin(canManage);
    $('#cu-loading').classList.add('hidden');
    render();
  }).catch(function(e){
    if (e && e.sgxLocked) return;
    $('#cu-loading').textContent = (T.loadFail || T.failed);
  });
}
boot();
})();
