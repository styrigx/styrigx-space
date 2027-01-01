/* assets/curio/js/cu-lib.js —— 奇趣浏览页（curio.js）与 /admin 奇趣（admin.js）共用的小工具（浏览器 IIFE；node 测试时导出）。
 *
 * 模板把它和页面脚本拼成一个文件（resources.Concat，lib 在前）：本文件挂 window.SgxCurioLib，页面脚本从那里取（同日刻 dm-lib.js）。
 * - 纯函数：双语取值、域名 / 首字母、hash、筛选、挪位置、网址补全、分类树、文案表（readDict / makeTr）、转义；
 *   /admin 列表的标题与状态（前后台分离 v1.4 §六、§十二）、「未公开」标记的判定、编辑页地址里的 id。
 * - 浏览器：web(G, opts) 给出接口请求（/curio/api/*，信封 {ok, data, page?}）、toast；管理页模式（opts.admin）另有写请求、GUI 通行密钥单次票（window.SgxSudoPass）、
 *   导入（原文 POST）、导出（带票 fetch 拿文件）。浏览页只读（v1.4 §五：写控件全部搬到 /admin），没有写请求。
 * 纯函数导出给 tests/curio/curio.test.mjs、tests/curio/admin.test.mjs。
 */
(function(){
"use strict";
var G = typeof globalThis !== 'undefined' ? globalThis : this;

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
 * 返回新的分类数组（不改原数组）。有搜索词时只留有命中的分类；没有搜索词时空分类也保留（curio-manage 成员要能看到；访客拿到的本来就没有空分类）。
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
    if (links.length || !words.length) out.push({ id: c.id, name: c.name, use: c.use, links: links });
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
 * 写请求的 401 是不是「会话过期」：401 都是。
 * @param {number} status
 */
function isLockedReply(status){
  return status === 401;
}

/**
 * 分类、收藏两张列表拼成分类树：[{id, name, use, links:[...]}]（分类按列表顺序，收藏挂到 category_id 对得上的分类下，顺序照列表）。
 * use 只有 curio-manage 成员拿到的列表里才有（访客的响应没有这个键，v1.4 §四）。
 * @param {Array<{id:string}>} categories @param {Array<{category_id:string}>} links
 */
function buildTree(categories, links){
  var byId = {};
  var out = (categories || []).map(function(c){ var n = { id: c.id, name: c.name, use: c.use, links: [] }; byId[c.id] = n; return n; });
  (links || []).forEach(function(l){ var c = byId[l.category_id]; if (c) c.links.push(l); });
  return out;
}

/* ---------- 可见性（前后台分离 v1.4 §三、§五、§六；§十二 U2 定案） ---------- */

/**
 * 收藏的状态：'hidden' 未公开（自己 use 关）· 'groupHidden' 被分组隐藏（自己开，但所属分类关；/admin 状态列只显示整句「被分组隐藏，打开分组后生效」，浏览页同标「未公开」）· 'public' 公开。
 * 一条收藏只属于一个分类（不需要 OR）；分类不在 = 对外不可见，按 groupHidden 算。
 * @param {{use?: boolean}} l curio-manage 成员看到的收藏（带 use） @param {{use?: boolean}|null|undefined} cat 它的分类（带 use）
 */
function linkStatus(l, cat){
  if (!l || l.use !== true) return 'hidden';
  return cat && cat.use === true ? 'public' : 'groupHidden';
}

/** 分类的状态：'public' | 'hidden' @param {{use?: boolean}} c */
function categoryStatus(c){
  return c && c.use === true ? 'public' : 'hidden';
}

/** 浏览页「未公开」标记：收藏对外不可见（自己关，或被分类隐藏）就标；只在 manage 时调（访客的数据里没有 use） */
function hiddenMark(l, cat){
  return linkStatus(l, cat) !== 'public';
}

/** /admin 收藏列表的标题（v1.4 §六「列表只列标题」）：名字 · 域名，单行纯文字；没有名字只出域名 @param {any} l @param {string} lang */
function linkTitle(l, lang){
  if (!l) return '';
  var name = pick(l.name, lang), host = hostOf(l.url);
  return name ? name + (host ? ' · ' + host : '') : host;
}

/**
 * 编辑页地址 → {res, id}（v1.4 §六：/admin/curio/categories/<id>/、/admin/curio/links/<id>/，中文前缀 /zh/；new = 新建，id 为 ''）。
 * id 是正整数（API 的字符串 id）。认不出 → null。
 * @param {string} pathname
 */
function adminRoute(pathname){
  var m = /^(?:\/zh)?\/admin\/curio\/(categories|links)\/([^/]+)\/?$/.exec(String(pathname || ''));
  if (!m) return null;
  var seg;
  try { seg = decodeURIComponent(m[2]); } catch (e) { return null; }
  if (seg === 'new') return { res: m[1], id: '' };
  return /^[1-9][0-9]{0,9}$/.test(seg) ? { res: m[1], id: seg } : null;
}

/** 导出响应的 Content-Disposition → 文件名；没有就 curio.html @param {string|null} cd */
function fileNameOf(cd){
  var m = /filename="?([^";]+)"?/i.exec(String(cd || ''));
  var n = m ? m[1].trim() : '';
  return /^[\w.-]+$/.test(n) ? n : 'curio.html';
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

function esc(s){
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){ return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
}

/* ================= 浏览器 ================= */
var API = '/curio/api';
/* root 档的操作（导出 / 导入，账号 Worker 路由表 sudoTicket）走 GUI 通行密钥单次票（v6.5.5 第 17 条；v1.4 §十二第 8–10 条，Gray 2026-12-14 04:56）：
   管理页顶栏挂的 window.SgxSudoPass（common/js/frame/account/identity/sudo-pass.js，各站 /admin 共用）。root → 票是空串、直接发；否则就地弹一次通行密钥，
   验过后领一次性票，带 X-Sgx-Sudo 头只发一次真请求。只认通行密钥：取消 = 什么都不发，不给密码框、不唤终端。 */
var SUDO_HEADER = 'X-Sgx-Sudo';

/**
 * 接口请求与页面小件（G = window），按模式分：
 * - opts.admin（/admin 奇趣）：读写接口回 401 = 会话在页面上过期 → 发 sgx:expired（= common/js/auth/sudo.js EXPIRED_EVENT），管理页顶栏跳同语言登录页 ?next=、
 *   登录页显示「会话已过期」（管理页 GUI 登录设计稿 v1.2 §十二 12.5）；另有 send（写）、sudoTicket（单次票）、importFile、exportFile。
 * - 浏览页（不传）：只有读（getJSON / getAll）与 toast；读接口公开，401 照普通错误。
 */
function web(G, opts){
  var admin = !!(opts && opts.admin);
  var doc = G.document;
  function expired(){ try { doc.dispatchEvent(new CustomEvent('sgx:expired')); } catch (e) {} }
  function lockedError(){ expired(); return Object.assign(new Error('locked'), { sgxLocked: true }); }
  /** 失败信封 → Error（code = error.code） @param {any} j @param {number} status */
  function apiError(j, status){
    var e = j && j.error && typeof j.error === 'object' ? j.error : {};
    return Object.assign(new Error(e.code || ('HTTP ' + status)), { code: e.code || '', detail: e.detail || null });
  }
  /** GET 一个接口 → 信封；管理页 401 = 会话过期 @param {string} path */
  function getJSON(path){
    return G.fetch(API + path, { credentials: 'same-origin', cache: 'no-store' }).then(function(r){
      return r.json().catch(function(){ return {}; }).then(function(j){
        if (admin && isLockedReply(r.status)) throw lockedError();
        if (!r.ok || !j.ok) throw apiError(j, r.status);
        return j;
      });
    });
  }
  /** list 接口跟着 cursor 拉完 → 全部 data（一次拉全，v1.4 §十二第 6 条） @param {string} path */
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
  var toastTimer = null;
  /** 底部一行提示（#bk-toast） */
  function toast(msg){
    var el = doc.getElementById('bk-toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function(){ el.classList.add('hidden'); }, 2400);
  }
  function haptic(){ try { if (G.navigator && typeof G.navigator.vibrate === 'function') G.navigator.vibrate(12); } catch (e) {} }
  var out = { getJSON: getJSON, getAll: getAll, toast: toast, haptic: haptic };
  if (!admin) return out;

  /** 票 → 请求头 @param {string} t @param {Object} [h] */
  function sudoHeaders(t, h){ h = h || {}; if (t) h[SUDO_HEADER] = t; return h; }
  /** 信封响应 → data；401 = 会话过期 @param {Response} r */
  function envelope(r){
    return r.json().catch(function(){ return {}; }).then(function(j){
      if (isLockedReply(r.status)) throw lockedError();
      if (!r.ok || !j.ok) throw apiError(j, r.status);
      return j.data;
    });
  }
  /** 写请求（JSON）→ 信封的 data @param {string} method @param {string} path @param {any} [body] @param {string} [ticket] */
  function send(method, path, body, ticket){
    return G.fetch(API + path, {
      method: method, credentials: 'same-origin',
      headers: sudoHeaders(ticket || '', body === undefined ? {} : { 'Content-Type': 'application/json' }),
      body: body === undefined ? undefined : JSON.stringify(body),
    }).then(envelope);
  }
  /**
   * GUI 通行密钥单次票 → 票（root 时空串）。失败统一成 Error：取消 → sgxCancelled（调用方只提示「已取消」，什么都不发）；
   * 设备没有通行密钥 → sgxUnavailable；没有身份 → 会话过期（sgxLocked）；其余带 code（文案查外壳表 errors.*）。
   * @param {{method: string, path: string}} grant
   */
  function sudoTicket(grant){
    var P = G.SgxSudoPass;
    if (!P || typeof P.ticket !== 'function') return Promise.reject(Object.assign(new Error('unavailable'), { sgxUnavailable: true }));
    return P.ticket(grant).then(function(t){ return typeof t === 'string' ? t : ''; }, function(e){
      if (e && e.cancelled) throw Object.assign(new Error('cancelled'), { sgxCancelled: true });
      if (e && e.unavailable) throw Object.assign(new Error('unavailable'), { sgxUnavailable: true });
      if (e && e.code === 'common.unauthorized') throw lockedError();
      var code = (e && typeof e.code === 'string' && e.code) || '';
      throw Object.assign(new Error(code || 'failed'), { code: code, detail: null });
    });
  }
  /**
   * 导入（POST /api/links/import[?use=1]，root + 单次票）：先领票，再把书签文件原文 POST 一次 → 计数 {found, added, skipped, invalid, categories_added}。
   * @param {string} text 文件原文 @param {boolean} pub 导入为公开（?use=1；不勾 = 未公开，v1.4 §十二第 10 条）
   */
  function importFile(text, pub){
    var path = '/links/import';
    return sudoTicket({ method: 'POST', path: API + path }).then(function(t){
      return G.fetch(API + path + (pub ? '?use=1' : ''), {
        method: 'POST', credentials: 'same-origin',
        headers: sudoHeaders(t, { 'Content-Type': 'text/html; charset=utf-8' }), body: text,
      }).then(envelope);
    });
  }
  /**
   * 导出（GET /api/links/export?lang=，root + 单次票）：要带 X-Sgx-Sudo 头，不能用普通链接 → fetch 拿 blob → {blob, name}（调用方触发下载）。
   * @param {string} lang 页面语言（文件里的名字取哪种语言）
   */
  function exportFile(lang){
    var path = '/links/export';
    return sudoTicket({ method: 'GET', path: API + path }).then(function(t){
      return G.fetch(API + path + '?lang=' + encodeURIComponent(lang || 'en'), { credentials: 'same-origin', cache: 'no-store', headers: sudoHeaders(t) });
    }).then(function(r){
      if (isLockedReply(r.status)) throw lockedError();
      if (!r.ok) return r.json().catch(function(){ return {}; }).then(function(j){ throw apiError(j, r.status); });
      return r.blob().then(function(b){ return { blob: b, name: fileNameOf(r.headers.get('Content-Disposition')) }; });
    });
  }
  out.send = send;
  out.sudoTicket = sudoTicket;
  out.importFile = importFile;
  out.exportFile = exportFile;
  return out;
}

var lib = {
  API: API,
  pick: pick, contentLangs: contentLangs, contentPair: contentPair, hostOf: hostOf, initial: initial, parseHash: parseHash, catHash: catHash,
  filterCats: filterCats, countLinks: countLinks, moveId: moveId, normalizeUrl: normalizeUrl, isLockedReply: isLockedReply, buildTree: buildTree,
  linkStatus: linkStatus, categoryStatus: categoryStatus, hiddenMark: hiddenMark, linkTitle: linkTitle, adminRoute: adminRoute, fileNameOf: fileNameOf,
  readDict: readDict, makeTr: makeTr, esc: esc, web: web
};
G.SgxCurioLib = lib;
if (typeof module !== 'undefined' && module.exports) module.exports = lib;
})();
