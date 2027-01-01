/* assets/daymark/js/dm-lib.js —— 日刻浏览页（daymark.js）与 /admin 日刻（admin.js）共用的小工具（浏览器 IIFE；node 测试时导出）。
 *
 * 模板把它和页面脚本拼成一个文件（resources.Concat，lib 在前）：本文件挂 window.SgxDaymarkLib，页面脚本从那里取。
 * - 纯函数：文案表（readDict / makeTr）、标签块、作者 / 出处补全、署名、复制文本、/admin 列表的标题与状态、编辑页地址里的 id。
 * - 浏览器：web(G, opts) 给出接口请求（/daymark/api/*，信封 {ok, data, page?}）、转义、toast；管理页模式（opts.admin）另有 GUI 通行密钥单次票（window.SgxSudoPass）。
 * 纯函数导出给 tests/daymark/daymark.test.mjs、tests/daymark/admin.test.mjs。
 */
(function(){
"use strict";
var G = typeof globalThis !== 'undefined' ? globalThis : this;

var SOURCE_TYPES = ['poetry', 'book', 'film', 'song', 'interview', 'mine'];
var MAX_TAGS = 8;

/** 标签输入 → 标签数组（逗号、顿号、空格分隔；去 #、去重、最多 8 个、每个 20 字） */
function parseTagInput(s){
  var out = [];
  String(s || '').split(/[,，、\s]+/).forEach(function(t){
    t = t.replace(/^#+/, '').trim().slice(0, 20);
    if (t && out.indexOf(t) < 0 && out.length < MAX_TAGS) out.push(t);
  });
  return out;
}

/** 已有标签块 + 新输入的文字 → 新的标签块（保持顺序、去重、最多 8 个） */
function addTags(tags, input){
  var out = (tags || []).slice();
  parseTagInput(input).forEach(function(t){ if (out.indexOf(t) < 0 && out.length < MAX_TAGS) out.push(t); });
  return out;
}

/** 按某个字段计数，次数多的在前，同数按字母；空值跳过 → [{name, count}] */
function countBy(quotes, pick){
  var n = {};
  (quotes || []).forEach(function(q){
    var v = pick(q);
    (Array.isArray(v) ? v : [v]).forEach(function(x){ x = String(x || '').trim(); if (x) n[x] = (n[x] || 0) + 1; });
  });
  return Object.keys(n).sort(function(a, b){ return n[b] - n[a] || (a < b ? -1 : a > b ? 1 : 0); })
    .map(function(k){ return { name: k, count: n[k] }; });
}

/** 全部标签，按出现次数从多到少（同数按字母） */
function allTags(quotes){
  return countBy(quotes, function(q){ return q.tags || []; }).map(function(x){ return x.name; });
}

/** 百味 · 人物：每位作者一组（没写作者的不分组） */
function authorGroups(quotes){ return countBy(quotes, function(q){ return q.author; }); }

/** 最近用过的作者（按添加时间新→旧去重），最多 n 个 */
function recentAuthors(quotes, n){
  var out = [];
  (quotes || []).slice().sort(function(a, b){ var x = String(a.created_at || ''), y = String(b.created_at || ''); return x < y ? 1 : x > y ? -1 : 0; }).forEach(function(q){
    var a = String(q.author || '').trim();
    if (a && out.indexOf(a) < 0 && out.length < (n || 6)) out.push(a);
  });
  return out;
}

/** 出处名字候选：给了类型就只要同类型的，常用的在前 */
function knownSources(quotes, type){
  return countBy((quotes || []).filter(function(q){ return !type || q.source_type === type; }), function(q){ return q.source; })
    .map(function(x){ return x.name; });
}

/** 自动补全：包含输入（不分大小写）的候选，开头就匹配的排前面；和输入完全一样的不出；最多 n 个 */
function suggest(list, input, n){
  var q = String(input || '').trim().toLowerCase();
  if (!q) return [];
  var head = [], mid = [];
  (list || []).forEach(function(s){
    var l = String(s).toLowerCase();
    if (l === q) return;
    var i = l.indexOf(q);
    if (i === 0) head.push(s); else if (i > 0) mid.push(s);
  });
  return head.concat(mid).slice(0, n || 5);
}

/** 数组里第 i 项挪 delta 位（越界不动），返回新数组 */
function moveItem(arr, i, delta){
  var out = (arr || []).slice();
  var j = i + delta;
  if (i < 0 || i >= out.length || j < 0 || j >= out.length) return out;
  var x = out.splice(i, 1)[0];
  out.splice(j, 0, x);
  return out;
}

/**
 * 写请求的 401 是不是「锁定了」（要人进站）：401 都是（同奇趣 curio.js）。
 * @param {number} status
 */
function isLockedReply(status){
  return status === 401;
}

/** 署名「作者 · 《出处》」：诗词 / 书 / 电影 / 歌加书名号（出处里已有书名号就原样用），访谈 / 自己 / 没选类型不加；英文 "Author · Source" */
/* 出处的书名格式按语言在字符串表 js.daymark.sourceTitle（英文「{s}」原样，中文「《{s}》」）；没给 = 原样 */
function attribution(q, titleTpl){
  var a = String((q && q.author) || '').trim();
  var s = String((q && q.source) || '').trim();
  var tpl = typeof titleTpl === 'string' && titleTpl.indexOf('{s}') >= 0 ? titleTpl : '{s}';
  if (s && tpl !== '{s}') {
    var t = q.source_type || '';
    /* 自己已经带书名号的（如「《查拉图斯特拉如是说》·序言 3」）原样用 */
    if (!/[《》]/.test(s) && (t === 'poetry' || t === 'book' || t === 'film' || t === 'song')) s = tpl.split('{s}').join(s);
  }
  return [a, s].filter(Boolean).join(' · ');
}

/** 复制 / 分享用的纯文本 @param {any} q @param {string} [titleTpl] 出处书名格式（同 attribution） */
function shareText(q, titleTpl){
  if (!q) return '';
  var a = attribution(q, titleTpl);
  return [q.text, q.trans, a ? '—— ' + a : ''].filter(Boolean).join('\n');
}

/** 一句的开头：最多 n 个字（按码点），长了加「……」；空白压成一个空格 @param {string} text @param {number} [n] */
function snippet(text, n){
  var a = Array.from(String(text || '').replace(/\s+/g, ' ').trim());
  n = n || 14;
  return a.length > n ? a.slice(0, n).join('') + '……' : a.join('');
}

/** /admin 句子列表的标题（前后台分离 v1.2 §十一第 9 条）：正文前 20 字（超出加省略号）+「——作者」，单行纯文字；作者空时不加（同 shareText） */
function quoteTitle(q){
  if (!q) return '';
  var a = String(q.author || '').trim();
  return snippet(q.text, 20) + (a ? '——' + a : '');
}

/**
 * 句子的状态（v1.2 §三、§五、§六）：'hidden' 未公开（自己 use 关）· 'groupHidden' 被分组隐藏（自己开，但所属专题全关；/admin 状态列只显示整句「被分组隐藏，打开分组后生效」，浏览页同标「未公开」）· 'public' 公开。
 * 多专题按 OR：任一所属专题开就公开；不属于任何专题只看自己。
 * @param {{use?: boolean, collections?: string[]}} q webmaster 看到的句子（带 use、collections）
 * @param {{id: string, use?: boolean}[]} cols 全部专题（带 use）
 */
function quoteStatus(q, cols){
  if (!q || q.use !== true) return 'hidden';
  var on = {}, known = {};
  (cols || []).forEach(function(c){ known[c.id] = true; on[c.id] = c.use === true; });
  var mine = (q.collections || []).filter(function(id){ return known[id]; });
  if (!mine.length) return 'public';
  return mine.some(function(id){ return on[id]; }) ? 'public' : 'groupHidden';
}

/** /admin 专题的状态：'public' | 'hidden' @param {{use?: boolean}} c */
function collectionStatus(c){
  return c && c.use === true ? 'public' : 'hidden';
}

/**
 * 编辑页地址 → {res, id}（v1.2 §六：/admin/daymark/quotes/<id>/、/admin/daymark/collections/<id>/，中文前缀 /zh/；new = 新建，id 为 ''）。
 * 认不出 → null。
 * @param {string} pathname
 */
function adminRoute(pathname){
  var m = /^(?:\/zh)?\/admin\/daymark\/(quotes|collections)\/([^/]+)\/?$/.exec(String(pathname || ''));
  if (!m) return null;
  var seg;
  try { seg = decodeURIComponent(m[2]); } catch (e) { return null; }
  if (seg === 'new') return { res: m[1], id: '' };
  return /^[0-9a-f]{12}$/.test(seg) ? { res: m[1], id: seg } : null;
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
  /* 先拷一份原始文案：调用方会把带数字的键改挂成函数（T.count = function(n){ return tr('count', …) }），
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

function esc(s){
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){ return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
}

/* ================= 浏览器 ================= */
var API = '/daymark/api';
/* root 档的操作（/admin 删整个专题）走 GUI 通行密钥单次票（v6.5.5 第 17 条；前后台分离 v1.4 §十二第 8、9 条，Gray 2026-12-14 04:56）：
   管理页顶栏（common/js/frame/topbar/admin.js）挂的 window.SgxSudoPass（common/js/frame/account/identity/sudo-pass.js，各站 /admin 共用）。
   当前身份是 root → 票是空串、直接发；否则就地弹一次通行密钥，验过后领一次性票，带 X-Sgx-Sudo 头只发一次真请求。
   只认通行密钥：取消 = 什么都不发；不给密码框、不唤终端（原来预填终端 sudo 行的做法 U2 起退役）。只在管理页模式（浏览页没有 root 写入口，v1.4 §十一第 11 条）。 */
var SUDO_HEADER = 'X-Sgx-Sudo';

/**
 * 接口请求与页面小件（G = window），按模式分（前后台分离设计稿 v1.4 §十一第 11 条）：
 * - opts.admin（/admin 日刻）：读写接口回 401 = 会话在页面上过期 → 发 sgx:expired（= common/js/auth/sudo.js EXPIRED_EVENT），
 *   管理页顶栏（common/js/frame/topbar/admin.js）关终端、写一次性过期标记、跳同语言登录页 ?next=（管理页 GUI 登录设计稿 v1.2 §十二 12.5）；带 sudoTicket（删专题，GUI 单次票）。
 * - 浏览页（不传）：读接口公开不锁；写接口回 401 = 会话已没 → 页面标记降成 locked、发 window 'sgx:session' { ok: false, live: true }，
 *   顶栏三档身份当场降回访客（不弹终端、不发 sgx:sudo）；没有 sudoTicket。
 */
function web(G, opts){
  var admin = !!(opts && opts.admin);
  var doc = G.document;
  /** 管理页：会话过期（管理页顶栏接 sgx:expired：跳登录页 +「会话已过期」；= common/js/auth/sudo.js EXPIRED_EVENT） */
  function expired(){ try { doc.dispatchEvent(new CustomEvent('sgx:expired')); } catch (e) {} }
  /** 浏览页：会话已没，降回访客（同 topbar/panel.js mountIdent 接的 sgx:session） */
  function dropGuest(){
    var de = doc.documentElement;
    /* 只在页面标记是 valid（顶栏当成已登录）时降：访客本来就是访客，不重复发 */
    if (de.getAttribute('data-sgx-lock-session') !== 'valid') return;
    de.setAttribute('data-sgx-lock-session', 'locked');
    try { G.dispatchEvent(new CustomEvent('sgx:session', { detail: { ok: false, live: true } })); } catch (e) {}
  }
  /** 401 怎么办：管理页出登录卡（会话已过期），浏览页降回访客 */
  function onLocked(){ if (admin) expired(); else dropGuest(); }
  /**
   * GUI 通行密钥单次票（window.SgxSudoPass，见上）→ 票（root 时空串）。失败统一成 Error：
   * 取消 → sgxCancelled（调用方只提示「已取消」，什么都不发）；设备没有通行密钥 → sgxUnavailable；没有身份 → 会话过期（sgxLocked，发 sgx:expired）；其余带 code。
   * @param {{method: string, path: string}} grant @returns {Promise<string>}
   */
  function sudoTicket(grant){
    var P = G.SgxSudoPass;
    if (!P || typeof P.ticket !== 'function') return Promise.reject(Object.assign(new Error('unavailable'), { sgxUnavailable: true }));
    return P.ticket(grant).then(function(t){ return typeof t === 'string' ? t : ''; }, function(e){
      if (e && e.cancelled) throw Object.assign(new Error('cancelled'), { sgxCancelled: true });
      if (e && e.unavailable) throw Object.assign(new Error('unavailable'), { sgxUnavailable: true });
      if (e && e.code === 'common.unauthorized') { expired(); throw Object.assign(new Error('locked'), { sgxLocked: true }); }
      var code = (e && typeof e.code === 'string' && e.code) || '';
      throw Object.assign(new Error(code || 'failed'), { code: code, detail: null });
    });
  }
  /** 票 → 请求头 @param {string} t @param {Object} [h] */
  function sudoHeaders(t, h){ h = h || {}; if (t) h[SUDO_HEADER] = t; return h; }
  /** 失败信封 → Error（code = error.code） @param {any} j @param {number} status */
  function apiError(j, status){
    var e = j && j.error && typeof j.error === 'object' ? j.error : {};
    return Object.assign(new Error(e.code || ('HTTP ' + status)), { code: e.code || '', detail: e.detail || null });
  }
  /** GET 一个接口 → 信封（data、page）；管理页 401 = 会话过期（发 sgx:expired）；浏览页读接口公开，401 照普通错误 @param {string} path */
  function getJSON(path){
    return G.fetch(API + path, { credentials: 'same-origin', cache: 'no-store' }).then(function(r){
      return r.json().catch(function(){ return {}; }).then(function(j){
        if (admin && isLockedReply(r.status)) { expired(); throw Object.assign(new Error('locked'), { sgxLocked: true }); }
        if (!r.ok || !j.ok) throw apiError(j, r.status);
        return j;
      });
    });
  }
  /** list 接口跟着 cursor 拉完 → 全部 data @param {string} path 可带查询串 */
  function getAll(path){
    var out = [];
    function next(cursor){
      return getJSON(path + (path.indexOf('?') < 0 ? '?' : '&') + 'limit=200' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : '')).then(function(j){
        out = out.concat(j.data || []);
        return j.page && j.page.next_cursor ? next(j.page.next_cursor) : out;
      });
    }
    return next('');
  }
  /** 写请求 → 信封的 data；401：管理页出登录卡（会话已过期），浏览页降回访客 */
  function send(method, path, body, ticket){
    return G.fetch(API + path, {
      method: method, credentials: 'same-origin',
      headers: sudoHeaders(ticket || '', body ? { 'Content-Type': 'application/json' } : {}),
      body: body ? JSON.stringify(body) : undefined,
    }).then(function(r){
      return r.json().catch(function(){ return {}; }).then(function(j){
        if (isLockedReply(r.status)) { onLocked(); throw Object.assign(new Error('locked'), { sgxLocked: true }); }
        if (!r.ok || !j.ok) throw apiError(j, r.status);
        return j.data;
      });
    });
  }
  var toastTimer = null;
  /** 底部一行提示（#bk-toast） */
  function toast(msg){
    var el = doc.getElementById('bk-toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function(){ el.classList.add('hidden'); }, 2200);
  }
  function haptic(){ try { if (G.navigator && typeof G.navigator.vibrate === 'function') G.navigator.vibrate(12); } catch (e) {} }
  var out = { getJSON: getJSON, getAll: getAll, send: send, toast: toast, haptic: haptic };
  if (admin) { out.sudoTicket = sudoTicket; }
  return out;
}

var lib = {
  SOURCE_TYPES: SOURCE_TYPES, MAX_TAGS: MAX_TAGS, API: API,
  parseTagInput: parseTagInput, addTags: addTags, countBy: countBy, allTags: allTags, authorGroups: authorGroups, recentAuthors: recentAuthors,
  knownSources: knownSources, suggest: suggest, moveItem: moveItem, isLockedReply: isLockedReply, attribution: attribution, shareText: shareText,
  snippet: snippet, quoteTitle: quoteTitle, quoteStatus: quoteStatus, collectionStatus: collectionStatus, adminRoute: adminRoute,
  readDict: readDict, makeTr: makeTr, esc: esc, web: web
};
G.SgxDaymarkLib = lib;
if (typeof module !== 'undefined' && module.exports) module.exports = lib;
})();
