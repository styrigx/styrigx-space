/**
 * @fileoverview 管理页顶栏（前后台分离设计稿 v1.4 §十一第 11 条：完整终端、命令表、>_、Ctrl / ⌘ K、NAVIGATE 的「$ terminal」、账号卡只在管理页）。
 * 只由管理页入口加载：主站 /admin/ 的 apps/entries/entry-space-admin.js、/admin 日刻页的 daymark/js/sgx/admin-host.js、/admin 奇趣页的 curio/js/sgx/admin-host.js。
 * 浏览页的宿主（topbar/quick-panel.js、各子站 topbar-host.js、博客 topnav.ts）不 import 本文件，也就不带终端与账号代码。
 *
 * topbar/panel.js mountTopbar 挂好顶栏其余部分后调 mountAdmin(ctx)：
 * - 终端 #sgx-term（term/terminal.js）：模态 <dialog>，外框与 AI 窗口同一套几何（CSS）；每次打开都是干净的新会话（S9）；触屏键盘跟随，下沿停在键盘上方 KB_GAP。
 *   v6 身份层（account/identity/layer.js）、账号层（account/cmd/layer.js）共用它的输入行。
 * - 账号卡 #sgx-acct（头像，account/window.js；只展示，点一行 = 收起卡片、终端预填命令）；头像角标 站长 $、root #。
 * - 终端身份 who（term/core/who.js）是本页唯一的身份来源：它的回答同步给顶栏的三档身份（ctx.ident），不另发 whoami；
 *   v6 命令（su / exit / lock / 空闲弹回）之后页面标记就地切（switchPageSession），登录了顺手重取 NAVIGATE STATUS。
 * - GUI 通行密钥单次票（account/identity/sudo-pass.js，v6.5.5 第 17 条，前后台分离 v1.4 §十二第 8 条）：挂 window.SgxSudoPass 给各站 /admin 页的 IIFE 脚本（日刻删专题、奇趣导入 / 导出）。
 * - sgx:sudo（auth/sudo.js SUDO_EVENT）：只剩预填终端一行（detail.line）这一路：打开终端、预填。/admin 页的 root 操作已改走上面的单次票，现在没有页面发它。
 * - 登录卡（account/login/card.js，管理页 GUI 登录设计稿 v1.1）只在独立登录页 /admin/login/（v1.2 §十二）：locked 时 >_、Ctrl / ⌘ K、NAVIGATE「$ terminal」不响应
 *   （救援形态例外，§六）；登录页上身份变化原地换形态（rescued ↔ signin）。
 * - 管理页（不是登录页）身份没了：终端里 exit 到底 / lock、接口 401（sgx:expired）、身份层发现会话没了 → 关终端，过期时写 sessionStorage 一次性标记，
 *   再 location.replace(同语言登录页?next=<本页 pathname + search>)（§十二 12.5、12.11、12.14 第 3、4 条）；没有网关标记的页面（本地 / 测试构建）不跳。
 *   原来的「就地显示登录卡」随 7 个管理页布局删掉登录卡一起取消；「未登录骨架唤终端、预填 su 」随锁屏终端退役（§七）。
 */
import * as T from '../term/terminal.js';
import { mountAccountWindow } from '../account/window.js';
import { mountAccountLayer } from '../account/cmd/layer.js';
import { mountIdentityLayer } from '../account/identity/layer.js';
import { whoami, switches } from '../account/identity/whoami.js';
import { KEY_SPACE_PASSWORD } from '../../core/key-names.js';
import { mountLoginCard, loginHref, markExpired } from '../account/login/card.js';
import { installSudoPass } from '../account/identity/sudo-pass.js';
import { mountKbGeometry, KB_GAP } from '../term/view/kb-geometry.js';
import { SUDO_EVENT, EXPIRED_EVENT } from '../../auth/sudo.js';
import { SESSION_EVENT } from '../../auth/guard.js';

/** 键盘打开时终端下沿离键盘上沿的距离（与 AI 窗口同一个值，§十一第 11 条 Gray 17:09；定义在 term/view/kb-geometry.js） */
export { KB_GAP };

/**
 * 2c：就地切页面标记 <html data-sgx-lock-session>（v6 su / exit / lock 之后，不整页刷新）。
 * 只在网关注入过标记（valid / locked）时切：没有标记 = 页面没经过网关（本地 / 测试构建），不动；没变不发事件。
 * @param {Document} doc @param {'valid'|'locked'} state @returns {boolean} 切了没有
 */
export function switchPageSession(doc, state) {
  const el = doc.documentElement;
  const cur = el.getAttribute('data-sgx-lock-session');
  if (cur !== 'valid' && cur !== 'locked') return false;
  if (state !== 'valid' && state !== 'locked') return false;
  if (cur === state) return false;
  el.setAttribute('data-sgx-lock-session', state);
  const w = doc.defaultView || (typeof window !== 'undefined' ? window : null);
  try { if (w) w.dispatchEvent(new CustomEvent(SESSION_EVENT, { detail: { ok: state === 'valid', live: true } })); } catch (e) {}
  return true;
}

/**
 * 取今日一句（GET /daymark/api/today）→ { text, by } / null（今天没有）；失败抛错。
 * @param {typeof fetch} f @returns {Promise<{text: string, by: string}|null>}
 */
function askToday(f) {
  return f('/daymark/api/today', { credentials: 'same-origin' }).then(function (r) {
    if (!r || !r.ok) throw new Error('http');
    return r.json();
  }).then(function (/** @type {any} */ j) {
    const q = j && j.ok && j.data && j.data.quote; /* 信封 {ok, data: {picked_on, quote}}（API 契约 A4 daymark） */
    if (!q || !q.text) return null;
    const by = [q.author, q.source].filter(Boolean).join(' · ');
    return { text: String(q.text), by: by ? '— ' + by : '' };
  });
}

/**
 * @param {{
 *   doc: Document, sheets: any[], wire: Function, modalSheet: Function, ms: number,
 *   navigate: (u: string) => void, replace: (u: string) => void, reload?: () => void, keyboard?: Function, fetch?: typeof fetch,
 *   prefs: any, qp: any, qpDlg: HTMLElement|null, paint: () => void, ai: any, aiDlg: HTMLElement|null, navDlg: HTMLElement|null, navBtn: HTMLElement|null,
 *   ident: any, status: (() => void)|null, onTerm: (f: () => void) => void, trSec: (s: string) => Record<string, string>,
 * }} ctx
 */
export function mountAdmin(ctx) {
  const doc = ctx.doc;
  installSudoPass(doc.defaultView || (typeof window !== 'undefined' ? window : null));
  const sheets = ctx.sheets;
  const navigate = ctx.navigate;
  const navDlg = ctx.navDlg;
  const P = ctx.prefs;
  const termDlg = /** @type {HTMLDialogElement|null} */ (doc.getElementById('sgx-term'));
  const acctBtn = /** @type {HTMLElement|null} */ (doc.querySelector('#site-nav .sgx-tb-av'));
  const acctDlg = /** @type {HTMLDialogElement|null} */ (doc.getElementById('sgx-acct'));
  const termBtn = /** @type {HTMLElement|null} */ (doc.querySelector('#site-nav .sgx-tb-term'));
  /** @type {any} */ let termSheet = null;
  /** @type {any} */ let view = null;
  /** @type {any} */ let acctWin = null;
  /** @type {any} */ let acct = null;
  const reducedM = function () {
    try { return doc.documentElement.classList.contains('reduced-motion') || window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
  };
  const coarse = function () { try { return window.matchMedia('(pointer: coarse)').matches; } catch (e) { return false; } };
  const fetchFn = function () { return ctx.fetch || (typeof fetch === 'function' ? fetch : null); };
  /** 先关掉开着的顶栏窗口 / 终端，再做 f（放到下一个任务里：哨兵出栈的 popstate 还要派给别的窗口，同顶栏互斥） */
  const closeAll = function (/** @type {() => void} */ f) {
    const later = function () { window.setTimeout(f, 0); };
    if (termSheet && termSheet.isOpen()) { termSheet.close(later); return; }
    const open = sheets.find(function (x) { return x.ms.isOpen(); });
    if (open) { open.ms.close(later); return; }
    f();
  };
  /** 开终端窗口；正在收起（哨兵还没出栈）时等它收完再开（最多约 1 秒） @param {number} [n] */
  const openDrawer = function (n) {
    if (!termSheet) return;
    if (!termSheet.isOpen()) { termSheet.open(); return; }
    const left = typeof n === 'number' ? n : 16;
    if (!termSheet.isShown() && left > 0) window.setTimeout(function () { openDrawer(left - 1); }, 60);
  };
  /** 打开终端窗口，然后 f @param {() => void} [f] */
  const showTerm = function (f) {
    const then = function () { if (f) f(); if (view) view.focus(); };
    if (!termSheet) { closeAll(then); return; }
    if (termSheet.isShown() && !sheets.some(function (x) { return x.ms.isOpen(); })) { then(); return; }
    closeAll(function () { openDrawer(); then(); });
  };
  /** 收起终端窗口，然后 after @param {() => void} [after] */
  const closeTerm = function (after) {
    const f = after || function () {};
    if (termSheet && termSheet.isOpen()) termSheet.close(f);
    else f();
  };
  /** 登录卡（挂好终端后才有；没有 #sgx-login 的页面 = null） @type {any} */
  let login = null;
  /** 终端能不能开：页面标记 locked（登录卡）时不能，救援形态例外（GUI 登录设计稿 v1.1 §三、§六） */
  const termAllowed = function () {
    if (doc.documentElement.getAttribute('data-sgx-lock-session') !== 'locked') return true;
    return !!(login && login.rescue());
  };
  /* NAVIGATE 页脚「$ terminal ›」 */
  ctx.onTerm(function () { if (termAllowed()) showTerm(); });

  /* 终端身份：POST /api/identity whoami；只在页面标记是 valid 时首帧就问（§十一第 11 条 whoami 标记），以回答为准 */
  const who = T.createWho({
    whoami: whoami,
    v6Hint: function () { return doc.documentElement.getAttribute('data-sgx-lock-session') === 'valid'; },
  });
  /* 顶栏三档身份（提示符、AI 标签）跟终端身份走，不另发 whoami */
  if (ctx.ident) ctx.ident.follow(who);
  const termLink = { close: closeTerm, shown: function () { return !!(termSheet && termSheet.isShown()); } };

  /** 打开终端、输入行预填一条命令（账号卡片的行） @type {(cmd: string) => void} */
  let termPrefill = function () {};
  /* 头像角标：root「#」、站长「$」（同提示符末字）；其余不加。没有身份（登录页）头像无角标 */
  const paintAv = function () {
    if (!acctBtn) return;
    const u = who.v6();
    const ch = u ? (u.root ? '#' : u.webmaster === true ? '$' : '') : '';
    let mark = acctBtn.querySelector('.sgx-tb-av-mark');
    if (ch) {
      if (!mark) {
        mark = doc.createElement('span');
        mark.className = 'sgx-tb-av-mark';
        mark.setAttribute('aria-hidden', 'true');
        acctBtn.appendChild(mark);
      }
      if (mark.textContent !== ch) mark.textContent = ch;
    } else if (mark) mark.remove();
  };
  if (acctBtn) {
    paintAv();
    who.on(paintAv);
  }
  if (acctBtn && acctDlg) {
    acct = ctx.wire(acctBtn, acctDlg, 'sgxAcct', function () {
      if (!acctWin) acctWin = mountAccountWindow({ dlg: acctDlg, ms: acct.ms, S: ctx.trSec('account'), who: who, run: function (/** @type {string} */ c) { termPrefill(c); } });
      acctWin.onOpen();
    }, undefined, function () { if (acctWin) acctWin.onClose(); });
  }
  const openAcct = function () {
    if (!acct || acct.ms.isOpen()) return;
    closeAll(function () { acct.ms.open(); });
  };

  const tile = function (/** @type {string} */ id) { return /** @type {HTMLAnchorElement|null} */ (navDlg ? navDlg.querySelector('a.sgx-nav-tile[data-nav="' + id + '"]') : null); };
  const hrefOf = function (/** @type {string} */ id, /** @type {string} */ dflt) { const a = tile(id); return a ? a.href : dflt; };
  /** 命令的动作 @type {any} */
  const act = {
    cd: function (/** @type {string} */ dir) {
      /* 主页上 cd ~ 滚回首屏；主页内容区块（data-term-dir 落点）已删，其余目录一律跳站 */
      const sec = dir === '~' ? doc.getElementById('home-hero') : null;
      if (sec) {
        const scroll = function () { try { sec.scrollIntoView({ behavior: reducedM() ? 'auto' : 'smooth', block: 'start' }); } catch (e) {} };
        if (termSheet && termSheet.isOpen()) termSheet.close(scroll);
        else scroll();
        return { kind: 'scroll', label: '' };
      }
      const href = hrefOf(dir === '~' ? 'home' : dir, '/');
      return { kind: 'nav', href: href, go: function () { closeAll(function () { navigate(href); }); } };
    },
    /** ls ~/proxy：来源列表（GET /proxy/api/sources，信封 data.sources；没登录 / 读不到 → null） @returns {Promise<any[]|null>} */
    proxyList: function () {
      const f = fetchFn();
      if (!f) return Promise.resolve(null);
      return f('/proxy/api/sources', { method: 'GET', credentials: 'same-origin' })
        .then(function (/** @type {Response} */ r) { return r.ok ? r.json() : null; })
        .then(function (/** @type {any} */ j) { return j && j.ok && j.data ? j.data.sources || [] : null; }, function () { return null; });
    },
    /** theme <调色板 id>：切调色板（id 由终端命令校验；不带参数时命令只列调色板，不调这里） */
    theme: function (/** @type {string} */ id) {
      P.setPalette(id);
      ctx.paint();
    },
    ask: function (/** @type {string} */ q) {
      const ai = ctx.ai;
      const aiDlg = ctx.aiDlg;
      closeAll(function () {
        if (!ai || !aiDlg) return;
        if (!ai.ms.isOpen()) ai.ms.open();
        if (!q) return;
        window.setTimeout(function () {
          const inp = /** @type {HTMLTextAreaElement|null} */ (aiDlg.querySelector('[data-ai-in]'));
          const fm = /** @type {HTMLFormElement|null} */ (aiDlg.querySelector('[data-ai-form]'));
          if (!inp || !fm) return;
          inp.value = q.slice(0, inp.maxLength > 0 ? inp.maxLength : 200);
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          if (fm.requestSubmit) fm.requestSubmit();
          else fm.dispatchEvent(new Event('submit', { cancelable: true }));
        }, 0);
      });
    },
    /* cat daymark/today：v6.5.5 第 34 条 (d)、D3——先看账号身份端点报的 daymark.today，关（当前调用者不能用）→ 回 { hidden: true }（终端当没有这个文件），不去调接口 */
    today: function () {
      const f = fetchFn();
      if (!f) return Promise.reject(new Error('no fetch'));
      return switches().then(function (/** @type {any} */ sw) {
        if (sw && sw['daymark.today'] !== true) return { hidden: true };
        return askToday(f);
      });
    },
    /** find <词>（v5 S4）：GET /api/find（公开，不走模型），信封 { ok, data: { q, results, degraded? } }，这里交出 data。429 → { limited }；别的失败 → { degraded } */
    find: function (/** @type {string} */ q) {
      const f = fetchFn();
      if (!f) return Promise.resolve({ degraded: true });
      const lang = /^zh/i.test(doc.documentElement.lang || '') ? 'zh' : 'en';
      return f('/api/find?q=' + encodeURIComponent(q) + '&lang=' + lang, { credentials: 'same-origin' }).then(function (/** @type {Response} */ r) {
        if (r && r.status === 429) return { limited: true };
        if (!r || !r.ok) return { degraded: true };
        return r.json();
      }).then(function (/** @type {any} */ j) { return j && j.limited ? j : j && j.ok && j.data && typeof j.data === 'object' ? j.data : { degraded: true }; }, function () { return { degraded: true }; });
    },
    daymarkHref: function () { return hrefOf('daymark', '/daymark/'); },
    /* open ~/account：打开账号卡片 */
    account: function () {
      return { href: '~/account', go: function () { closeAll(openAcct); } };
    },
    /* exit：收起终端窗口 */
    close: function () { closeTerm(); },
  };
  const term = T.createShell({ str: T.termStrings(doc), cwd: '~', act: act, who: who });
  const termEl = termDlg ? termDlg.querySelector('[data-sgx-term]') || termDlg : null;
  if (termDlg && typeof termDlg.showModal === 'function') {
    const opener = termBtn || ctx.navBtn || /** @type {HTMLElement} */ (doc.body);
    termSheet = ctx.modalSheet(termDlg, opener, {
      ms: ctx.ms,
      stateKey: 'sgxTerm',
      onOpen: function () {
        /* 每次打开都是干净的新会话（S9） */
        if (view) view.fresh();
        who.refresh();
        /* 触屏不直接聚焦输入框（会弹键盘 / 桌面版网站下放大），点一下输入行再打字 */
        if (view && !coarse()) view.focus();
      },
      onClosed: function () {
        if (view) view.closed();
        const a = doc.activeElement;
        if (!a || a === doc.body || termDlg.contains(a)) { try { opener.focus({ preventScroll: true }); } catch (e) {} }
      },
    });
    /* 点遮罩（窗口外）关 */
    termDlg.addEventListener('click', function (e) { if (e.target === termDlg && termSheet) termSheet.close(); });
    mountTermKeyboard(doc, termDlg, ctx.keyboard, coarse);
  }
  if (termEl) {
    view = T.mountTerminal(termEl, term, {
      kh: 'cmdDrawer',
      onBack: function () { if (termSheet) termSheet.close(); },
      isShown: function () { return !!(termSheet && termSheet.isShown()); },
      pmUser: KEY_SPACE_PASSWORD,
      layers: function (/** @type {any} */ line) {
        const acctTerm = mountAccountLayer({ S: ctx.trSec('account'), E: ctx.trSec('errors'), line: line, who: who, term: termLink, replace: ctx.replace, reload: ctx.reload });
        const ident = mountIdentityLayer({ S: ctx.trSec('identity'), line: line, who: who });
        return { acct: acctTerm, ident: ident };
      },
    });
  }
  termPrefill = function (/** @type {string} */ c) { showTerm(function () { if (view) view.prefill(c); }); };
  /* 首帧页面标记是 valid 才问 whoami；没有 = 访客，等 su 时再问 */
  if (who.v6Hinted()) who.refresh();
  /* sudo 票（detail.line，如删专题的 sudo daymark collection rm <id>）：打开终端、预填（不替人回车）。没有 line 的不理（锁屏终端退役，GUI 登录设计稿 §七） */
  doc.addEventListener(SUDO_EVENT, function (/** @type {any} */ ev) {
    const want = ev && ev.detail && typeof ev.detail.line === 'string' ? ev.detail.line : '';
    if (!want || !termAllowed()) return;
    showTerm(function () { if (view) view.prefill(want); });
  });
  /* 登录卡（GUI 登录设计稿 v1.1）：只在独立登录页 /admin/login/ 有 #sgx-login（v1.2 §十二 12.11） */
  login = mountLoginCard({
    doc: doc,
    who: who,
    openTerm: function () { showTerm(); },
    closeTerm: closeTerm,
    reload: ctx.reload,
    setLang: function (/** @type {string} */ code) { return P && typeof P.setLang === 'function' ? P.setLang(code) || '' : ''; },
    navigate: ctx.replace,
    keyboard: ctx.keyboard,
  });
  /* >_ 终端按钮：开合终端（同 Ctrl / ⌘ K） */
  if (termBtn) {
    termBtn.addEventListener('click', function (e) {
      e.preventDefault();
      if (!termSheet || !termAllowed()) return;
      if (termSheet.isShown()) termSheet.close();
      else showTerm();
    });
  }
  /* Ctrl / ⌘ K（管理页，桌面）：开合终端窗口（输入法组字时不理） */
  doc.addEventListener('keydown', function (e) {
    if (e.isComposing || e.altKey || e.shiftKey || !(e.ctrlKey || e.metaKey) || (e.key !== 'k' && e.key !== 'K')) return;
    if (!termSheet || !termAllowed()) return;
    e.preventDefault();
    if (termSheet.isShown()) termSheet.close();
    else showTerm();
  });
  /** 页面经过网关（有 valid / locked 标记）：本地 / 测试构建没有标记，身份没了也不跳 */
  const marked = function () { const v = doc.documentElement.getAttribute('data-sgx-lock-session'); return v === 'valid' || v === 'locked'; };
  /**
   * 管理页（不是登录页）身份没了 → 去同语言登录页、带 next（§十二 12.5、12.14 第 3 条）；过期时先写一次性标记（12.14 第 4 条，不进 URL）
   * @param {boolean} expired
   */
  const toLogin = function (expired) {
    const w = doc.defaultView || window;
    if (expired) { try { markExpired(w.sessionStorage); } catch (e) {} }
    const href = loginHref(w.location.pathname, w.location.search);
    closeTerm(function () { ctx.replace(href); });
  };
  /* 管理页接口 401（daymark/js/dm-lib.js、curio/js/cu-lib.js 管理页模式发 sgx:expired）：本地身份清掉，跳登录页 +「会话已过期」 */
  if (!login) {
    doc.addEventListener(EXPIRED_EVENT, function () {
      if (typeof who.drop === 'function') who.drop();
      if (marked()) toLogin(true);
    });
  }
  /* 2c：v6 命令（su / exit / lock / 空闲弹回）与 GUI 登录之后页面标记就地切；登录了顺手重取 NAVIGATE STATUS（之前 401 是灰的）。
     管理页上切到 locked（exit 到底 / lock、身份层说会话没了）：跳登录页（toLogin，why = 'expired' 时带一次性提示）。
     登录页上：救援会话（也算 locked）由登录卡自己换救援形态；救援里 exit / 到期原地回登录卡 */
  who.onV6(function (/** @type {'valid'|'locked'} */ st, /** @type {string|undefined} */ why) {
    if (!login) {
      if (st === 'locked' && marked()) { toLogin(why === 'expired'); return; }
      if (switchPageSession(doc, st) && st === 'valid' && ctx.status) ctx.status();
      return;
    }
    const moved = switchPageSession(doc, st);
    if (moved && st === 'valid' && ctx.status) ctx.status();
    if (st !== 'locked') return;
    const u = who.v6();
    if (u && u.rescue === true) return;
    if (moved || why === 'expired' || login.view() === 'rescued') login.lock(why === 'expired');
  });
  return { acct: acct && acct.ms, openAccount: openAcct, term: termSheet, termShell: term, termView: view, who: who };
}

/**
 * 终端键盘跟随（Gray 2026-11-12 16:37；§十一第 11 条 Gray 17:09 改 12px）：触屏输入框聚焦时把键盘高度写进 --sgx-kb，
 * 窗口下沿停在 min(键盘上沿, 可视区底) − KB_GAP，头部不动、中间压缩、输入行贴着键盘；收起 / 失焦 / 关窗恢复。桌面不动。
 * 浏览器平移 / 缩小可视区时（三星真机）也不让窗口越过可视区，否则浏览器为露出光标把整页往上推、顶栏出屏（Gray 2026-11-12 真机视频）。
 * 几何本身在 term/view/kb-geometry.js（管理页登录卡同用一条规则，终端触屏附加键设计稿 v1.2 §十一之二第 1 条）。
 * @param {Document} doc @param {HTMLDialogElement} termDlg @param {Function|undefined} keyboard @param {() => boolean} coarse
 */
function mountTermKeyboard(doc, termDlg, keyboard, coarse) {
  const body = /** @type {HTMLElement|null} */ (termDlg.querySelector('[data-term-body]'));
  const card = /** @type {HTMLElement|null} */ (termDlg.querySelector('.sgx-term'));
  const end = mountKbGeometry(doc, termDlg, {
    keyboard: keyboard,
    coarse: coarse,
    top: function () { return card ? card.getBoundingClientRect().top : 0; },
    maxVar: '--sgx-term-kb-max',
    body: body,
  });
  termDlg.addEventListener('close', end);
}
