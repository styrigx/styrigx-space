/**
 * @fileoverview 顶栏的弹出窗口（2026-11-04 P5-1；2026-11 UI 重设计 PR-1 顶栏 v3；前后台分离设计稿 v1.4 §十一第 11 条顶栏重排）：
 * NAVIGATE #sgx-nav（四格按钮）、外观 #sgx-qp（调色盘按钮，只在浏览页）、AI 窗口 #sgx-ai（顶栏 AI 聊天按钮 .sgx-tb-ask）、音乐小遥控层 #sgx-mu（只在浏览页），
 * 外加顶栏底边的滑页进度条 .sgx-tb-prog、tmux 页脚的 CST 时钟、三档身份显示。
 * 共享外壳组件：各站共用这一份（主站 topbar/quick-panel.js 调它，子站 / 博客入口脚本调它）。
 * 自成一体：不 import 任何东西；状态机（modal-sheet.js）、外观 setter（主站 prefs/prefs.js / 子站 prefs-write.js）、AI 内容（ai/panel.js）、
 * 键盘高度订阅（vk.js 的 onKeyboardHeight，转给 AI 窗口）、轻量 whoami（account/identity/whoami.js）都由调用方传进来。
 *
 * - 窗口都是非模态 <dialog>（modalSheet modal:false → show()）：从顶栏下方落下，顶栏留在上面可点；开合 / 系统返回 / Esc / bfcache 走 modalSheet。
 * - 互斥：一个开着时点顶栏上别的东西，先关这个（等哨兵出栈）再补点那一下。
 * - 点遮罩（面板以外）关闭；焦点打开时进面板，关上时还给按钮；Tab / Shift+Tab 圈在「按钮 + 面板控件」里。
 * - NAVIGATE：00 主页 … 06 书库（当前项「开」态）；已在当前项那一页时点它只关面板，其余关完再跳（不留哨兵）。
 *   lang 分段 EN | Auto | 中文（选中即保存；明确的语言和本页不同就去另一种语言的同一页，Auto 只在主站首页换）、layout 分段（Mobile | Auto | DeX，模式规则见共享外壳 layout-mode.js）、
 *   STATUS、esc 关闭；管理页页脚多一行「$ terminal ›」（开终端，由 topbar/admin.js 接）。
 * - 外观：PALETTE 色板列表 + 恢复默认（2026-11-12 调色板 v4：MODE 三段删除，深浅只由调色板决定）。
 * - 盾牌（浏览页）：普通链接，href 永远是对应语言的 /admin/，本文件不接点击；只画三档身份徽章（data-sgx-tier：guest / webmaster / root）。
 * - 三档身份（mountIdent）：nobody / styrigx / root，只在页面标记 data-sgx-lock-session = valid 时问一次轻量 whoami；没标记、locked（含救援会话）、
 *   whoami 失败、普通 / 临时会话一律 nobody。盾牌、主页 neofetch 提示符、页头提示符、AI 窗口登入登出标签都读它；
 *   浏览页接口 401（会话已没）发 window 'sgx:session' { ok: false, live: true }，这里当场降回 nobody。
 * - 音乐图标（音乐方案 2c）：mountMusic——没开就弹出播放器小窗（手机是新标签页）、已开就切过去、被拦直接跳到播放器页；单窗口。
 * - 管理页（o.admin = topbar/admin.js mountAdmin，只由管理页入口传）：终端、账号卡、Ctrl / ⌘ K、>_ 都在那边；浏览页不传，不挂终端。
 * - 入口可见（v6.5 权限设计稿 v6.5.5 第 35 条、D3）：o.switches（account/identity/whoami.js switches，账号身份端点报的 15 个变量「当前调用者能不能用」）
 *   回来后按变量藏入口（applyEntries）：NAVIGATE 的日刻 / 音乐 / 奇趣 / 书库格、顶栏音乐键、AI 键、STATUS 区与「systemctl status」链接；
 *   status.summary 关时不问 /api/status（第 34 条 (c)：前端不去调已关的路由）。只在页面经过网关（有 data-sgx-lock-session 标记）时问；
 *   问不到（网络错）不改入口。su / exit / lock 之后（window 'sgx:session' live）重问一次。
 */

const QP_MS = 240;
/** AI 窗口在减弱动效下的淡入淡出（减弱动效只做短淡入淡出、不位移） */
const AI_RM_MS = 120;

/** 入口 → 跟哪个权限变量（第 35 条的表；首页、博客没有变量，一直在） */
export const ENTRY_SWITCHES = Object.freeze({ daymark: 'daymark.list', music: 'music.playlist', curio: 'curio.links', book: 'book.catalog' });

/**
 * 按权限变量藏 / 显入口（第 35 条）。sw = undefined（没问到）→ 不动。
 * @param {Document} doc @param {Record<string, boolean>|undefined} sw
 */
export function applyEntries(doc, sw) {
  if (!sw) return;
  /** @param {Element|null} el @param {boolean} on */
  const show = function (el, on) { if (el) /** @type {HTMLElement} */ (el).hidden = !on; };
  for (const id of Object.keys(ENTRY_SWITCHES)) {
    const on = sw[/** @type {keyof typeof ENTRY_SWITCHES} */ (ENTRY_SWITCHES[/** @type {keyof typeof ENTRY_SWITCHES} */ (id)])] === true;
    doc.querySelectorAll('[data-nav="' + id + '"]').forEach(function (a) { show(a.closest('li') || a, on); });
    doc.querySelectorAll('.sgx-foot-win [data-win="' + id + '"]').forEach(function (a) { show(a, on); });
  }
  doc.querySelectorAll('.sgx-tb-music').forEach(function (b) { show(b, sw['music.playlist'] === true); });
  doc.querySelectorAll('.sgx-tb-ask').forEach(function (b) { show(b, sw['ai.ask'] === true); });
  const st = sw['status.summary'] === true;
  doc.querySelectorAll('[data-nav-status], .sgx-nav-flink[href], [data-sgx-status-count]').forEach(function (el) { show(el, st); });
}

/** 三档身份 → 盾牌徽章（data-sgx-tier） */
export const SHIELD_TIER = Object.freeze({ nobody: 'guest', styrigx: 'webmaster', root: 'root' });

/**
 * whoami 的 user → 三档身份（§十一第 11 条）：root（不含救援）· styrigx（站长，whoami 的 webmaster 标记）· 其余（访客、普通 / 临时会话、救援）nobody。
 * @param {any} u @returns {'nobody'|'styrigx'|'root'}
 */
export function tierOfUser(u) {
  if (!u || typeof u.name !== 'string' || !u.name || u.rescue === true) return 'nobody';
  if (u.root === true) return 'root';
  return u.webmaster === true ? 'styrigx' : 'nobody';
}

/** 三档身份的提示符（主页 neofetch [data-sgx-ps]）：nobody@space:~$ · styrigx@space:~$ · root@space:~# @param {string} t */
export function psOf(t) {
  return t === 'root' ? 'root@space:~#' : (t === 'styrigx' ? 'styrigx' : 'nobody') + '@space:~$';
}

/**
 * 三档身份状态（§十一第 11 条：盾牌、提示符、AI 标签共用一份、一次轻量 whoami）。
 * - 首帧：页面标记是 valid 才问 whoami（o.whoami）；否则一直是 nobody（不发请求）。
 * - window 'sgx:session'：ok:false（浏览页接口 401、管理页 exit / lock）→ nobody；ok:true live（管理页 su 之后）→ 跟着来源重问。
 * - follow(who)：管理页把终端身份（term/core/who.js）交进来，以它为准，不另发 whoami。
 * @param {Document} doc @param {(() => Promise<any>)|undefined} whoami
 */
export function mountIdent(doc, whoami) {
  /** @type {'nobody'|'styrigx'|'root'} */
  let tier = 'nobody';
  /** @type {Array<(t: string) => void>} */
  const subs = [];
  /** @type {any} */
  let src = null;
  const valid = function () { return doc.documentElement.getAttribute('data-sgx-lock-session') === 'valid'; };
  const set = function (/** @type {'nobody'|'styrigx'|'root'} */ t) {
    if (t === tier) return;
    tier = t;
    paint();
    subs.forEach(function (f) { try { f(t); } catch (e) {} });
  };
  const shield = /** @type {HTMLElement|null} */ (doc.querySelector('#site-nav .sgx-tb-shield'));
  const paint = function () {
    if (shield) shield.setAttribute('data-sgx-tier', SHIELD_TIER[tier]);
    doc.querySelectorAll('[data-sgx-ps]').forEach(function (el) { el.textContent = psOf(tier); });
    /* 环境提示符 / AI 窗提问行（<html data-sgx-account-session>，layout-mode.js 首帧按页面标记写 nobody / out）：nobody / out（styrigx@space）/ in（root@space） */
    try {
      const de = doc.documentElement;
      de.setAttribute('data-sgx-account-session', tier === 'root' ? 'in' : tier === 'styrigx' ? 'out' : 'nobody');
      if (tier === 'styrigx') {
        de.style.setProperty('--sgx-ps-user', '"styrigx"');
        doc.querySelectorAll('.sgx-envps-u').forEach(function (el) { el.textContent = 'styrigx'; });
      } else de.style.removeProperty('--sgx-ps-user');
    } catch (e) {}
  };
  /** @type {Promise<void>|null} */
  let pending = null;
  const refresh = function () {
    if (src) return src.refresh().then(function () { set(tierOfUser(src.v6())); });
    if (!valid() || !whoami) { set('nobody'); return Promise.resolve(); }
    if (pending) return pending;
    pending = whoami().then(function (u) {
      pending = null;
      set(u === undefined || !valid() ? 'nobody' : tierOfUser(u));
    }, function () { pending = null; set('nobody'); });
    return pending;
  };
  /* 有标记时首帧提示符留着 layout-mode.js 按标记写的 out，等 whoami 回答再画；没标记当场画访客 */
  if (!(valid() && whoami)) paint();
  /** 首帧这一问（有标记时）；AI 窗的消息列表等它回答再显示 @type {Promise<any>} */
  let first = valid() && whoami ? refresh() : Promise.resolve();
  const win = doc.defaultView || window;
  win.addEventListener('sgx:session', function (/** @type {any} */ e) {
    const d = e && e.detail;
    if (!d || !d.live) return;
    if (!d.ok) { set('nobody'); return; }
    if (!src) refresh();
  });
  return {
    get: function () { return tier; },
    refresh: refresh,
    /** @param {(t: string) => void} f */
    on: function (f) { subs.push(f); },
    /** 管理页：以终端身份为准（它回答 / 变了就跟着画） @param {any} who */
    follow: function (who) {
      src = who;
      who.on(function () { set(tierOfUser(who.v6())); });
      set(tierOfUser(who.v6()));
      if (valid()) first = who.refresh();
    },
    /**
     * 首帧（AI 窗随页面恢复打开时）：有登录标记、whoami 还没回答前，AI 窗的消息列表（带 in / out 标签）先不显示，
     * 免得 root 先看到 out 那组标签；回答后（或出错）再显示（Gray 11-11 19:47）。管理页由终端身份回答时放开。
     * @param {HTMLElement|null} list
     */
    holdAiList: function (list) {
      if (!list || !valid()) return;
      list.style.visibility = 'hidden';
      const show = function () { list.style.visibility = ''; };
      first.then(show, show);
      subs.push(show);
    },
  };
}

/**
 * 语言偏好 → 实际语言（跟随系统看浏览器语言；语言列表第一项是默认语言 = 英文）
 * @param {string} v @param {string} [nav] @param {string[]} [langs] 本站语言（默认 en、zh；页面上取快捷面板的语言选项）
 */
export function resolveLang(v, nav, langs) {
  const L = langs && langs.length ? langs : ['en', 'zh'];
  if (v && v !== 'system' && L.indexOf(v) >= 0) return v;
  const n = String(nav || '').toLowerCase();
  for (const c of L) if (n === c || n.indexOf(c + '-') === 0) return c;
  return L[0];
}

/**
 * @typedef {Object} TopbarPrefs
 * @property {() => boolean} isDark
 * @property {() => string} palette
 * @property {(p: string) => void} setPalette
 * @property {string} DEFAULT_PALETTE
 * @property {(v: 'system'|'zh'|'en') => string} setLang 写语言偏好，返回要去的地址；返回 '' 时按实际语言决定：和本页不同就去语言行的 data-href
 * @property {() => string} [langPref] 当前语言偏好 system / zh / en（不传按本页语言）
 * @property {() => string} [layoutPref]
 * @property {(v: string) => void} [setLayout]
 */

/**
 * @param {{
 *   modalSheet: Function,
 *   prefs: TopbarPrefs,
 *   fetch?: typeof fetch,
 *   navigate?: (url: string) => void,
 *   replace?: (url: string) => void,
 *   ai?: (dlg: HTMLDialogElement, o: { lang: 'zh'|'en', close: Function, navigate: Function, keyboard?: Function }) => ({ onOpen?: () => void } | void),
 *   keyboard?: (cb: (h: number) => void) => () => void,
 *   whoami?: () => Promise<any>,
 *   switches?: (fresh?: boolean) => Promise<Record<string, boolean>|undefined>,
 *   admin?: (ctx: any) => any,
 *   subscribe?: (repaint: () => void) => void,
 *   reload?: () => void,
 *   doc?: Document,
 * }} o
 */
export function mountTopbar(o) {
  const doc = o.doc || document;
  /* 互斥的捕获点：整个 #site-nav（顶栏） */
  const topbar = doc.getElementById('site-nav');
  const navBtn = /** @type {HTMLElement|null} */ (doc.querySelector('.sgx-tb-grid'));
  const navDlg = /** @type {HTMLDialogElement|null} */ (doc.getElementById('sgx-nav'));
  const qpBtn = /** @type {HTMLElement|null} */ (doc.querySelector('.sgx-tb-quick'));
  const qpDlg = /** @type {HTMLDialogElement|null} */ (doc.getElementById('sgx-qp'));
  const aiBtn = /** @type {HTMLElement|null} */ (doc.querySelector('#site-nav .sgx-tb-ask'));
  const aiDlg = /** @type {HTMLDialogElement|null} */ (doc.getElementById('sgx-ai'));
  const navigate = o.navigate || function (/** @type {string} */ u) { location.href = u; };
  const replace = o.replace || function (/** @type {string} */ u) { location.replace(u); };
  /* 权限变量（v6.5.5 第 35、37 条）：只在页面经过网关（有登录标记）时问账号身份端点；没标记（本地 / 测试构建）= 不问、入口不动。
     管理页锁着（有登录卡 #sgx-login、标记 locked）：顶栏只有站标与语言、没有可藏的入口，也不问（没有 sgx-id 不问 whoami，登录后整页重载）。
     每次现读标记：同一页里登录 / 救援后发 sgx:session live 时按新标记再问。 */
  const gated = function () {
    const mark = doc.documentElement.getAttribute('data-sgx-lock-session') || '';
    if (mark === 'locked' && doc.getElementById('sgx-login')) return false;
    return mark === 'valid' || mark === 'locked';
  };
  /** @type {(fresh?: boolean) => Promise<Record<string, boolean>|undefined>} */
  const sw = function (fresh) { return gated() && o.switches ? o.switches(fresh) : Promise.resolve(undefined); };
  sw().then(function (v) { applyEntries(doc, v); });
  window.addEventListener('sgx:session', function (/** @type {any} */ e) {
    if (e && e.detail && e.detail.live) sw(true).then(function (v) { applyEntries(doc, v); });
  });
  /** @type {any[]} */
  const sheets = [];
  const raf = function (/** @type {() => void} */ f) {
    if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(f);
    else window.setTimeout(f, 16);
  };
  /** 布局重算（各站 __applyLayout：<html data-sgx-layout / data-sgx-device> + layout-* 类），再发 sgx-layout-change（同 __sgxLayoutWatch） */
  function relayout() {
    const w = /** @type {any} */ (window);
    try {
      if (typeof w.__applyLayout === 'function') w.__applyLayout();
      else if (typeof w.__sgxLayout === 'function') doc.documentElement.setAttribute('data-sgx-layout', w.__sgxLayout());
    } catch (e) {}
    try { window.dispatchEvent(new Event('sgx-layout-change')); } catch (e) {}
  }
  /**
   * 切出「DeX」：viewport meta 刚被 __sgxViewportSync 原地还原成 device-width，逐帧看新视口生效没有
   * （最多约 12 帧——浏览器应用新 meta 是异步的，忙的时候不止两帧）。cb(true) = 生效（不用重载），cb(false) = 只能整页重载。
   * 生效 = 布局视口回到手机宽（innerWidth < 720）且整页看得全（visualViewport 宽 ≥ 布局视口 90%，没停在放大比例上）。
   * 切进 DeX 不走这里，直接重载：2026-11-13 Gray S23 录屏，三星浏览器原地改成 980 宽后先整页适配半秒，
   * 接着把缩放弹回 1 倍（只剩 980 宽页面的左边一截），约 5 秒后才由兜底重载恢复；偶发。
   * @param {(ok: boolean) => void} cb
   */
  function viewportInPlace(cb) {
    const w = window;
    const good = function () {
      const vv = w.visualViewport;
      return w.innerWidth < 720 && (!vv || vv.width >= w.innerWidth * 0.9);
    };
    /** @param {number} n */
    const wait = function (n) {
      raf(function () {
        if (good()) return cb(true);
        if (n <= 1) return cb(false);
        wait(n - 1);
      });
    };
    wait(12);
  }

  /**
   * 一个顶栏窗口的通用接线：开合、互斥、遮罩、Tab 圈、焦点归还
   * @param {HTMLElement} btn @param {HTMLDialogElement} dlg @param {string} key @param {() => void} onOpen
   * @param {number} [reducedMs] 减弱动效下的短淡入淡出时长（AI 窗口传 AI_RM_MS；不传 = 直接到位）
   */
  function wire(btn, dlg, key, onOpen, reducedMs, onClosedCb) {
    if (typeof dlg.show !== 'function') return null;
    const sheet = /** @type {HTMLElement|null} */ (dlg.querySelector('.sgx-qp-sheet'));
    const ms = o.modalSheet(dlg, btn, {
      ms: QP_MS,
      reducedMs: reducedMs,
      stateKey: key,
      modal: false,
      onOpen: onOpen,
      onClosed: function () {
        if (onClosedCb) onClosedCb();
        const a = doc.activeElement;
        if (!a || a === doc.body || dlg.contains(a)) {
          try { btn.focus({ preventScroll: true }); } catch (e) {}
        }
      },
    });
    const me = { btn, dlg, ms };
    sheets.push(me);
    btn.addEventListener('click', function (e) {
      /* 盾牌 / 头像是链接（PR-5）：中键 / Ctrl / ⌘ / Shift / Alt 点照旧按链接走（新标签页等），只有普通点击开面板 */
      if (btn.tagName === 'A') {
        const me2 = /** @type {MouseEvent} */ (e);
        if (me2.button !== 0 || me2.metaKey || me2.ctrlKey || me2.shiftKey || me2.altKey) return;
        e.preventDefault();
      }
      e.stopPropagation();
      if (ms.isOpen()) ms.close();
      else ms.open();
    });
    dlg.addEventListener('click', function (e) {
      const tg = /** @type {Element|null} */ (e.target);
      /* 点的东西在 click 处理里被重画掉了（AI 窗口的重试 / 历史条目会 render 掉自己）：已脱离文档，不算点在面板外 */
      if (tg && tg.isConnected && (!sheet || !sheet.contains(tg))) ms.close();
    });
    /* Tab 圈在「图标 + 面板控件」里（非模态不会 inert 页面，自己圈住）；
       不在 Tab 顺序里的不算：inert / 收起（hidden）的、tabindex=-1 的 */
    doc.addEventListener('keydown', function (e) {
      if (e.key !== 'Tab' || !ms.isShown()) return;
      /* 图标被藏起来时（手机上 AI 浮钮开窗时淡出、visibility:hidden）不进圈：焦点给不到看不见的元素 */
      let btnOn = true;
      try { btnOn = getComputedStyle(btn).visibility !== 'hidden'; } catch (err) {}
      const list = (btnOn ? [btn] : []).concat(Array.from(dlg.querySelectorAll('a[href], button:not([disabled]), textarea, input')).filter(function (el) {
        return /** @type {HTMLElement} */ (el).offsetParent !== null && !el.closest('[inert]') && /** @type {HTMLElement} */ (el).tabIndex >= 0;
      }));
      const i = list.indexOf(/** @type {HTMLElement} */ (doc.activeElement));
      const n = list.length;
      const next = i < 0 ? (e.shiftKey ? n - 1 : 1 % n) : (i + (e.shiftKey ? n - 1 : 1)) % n;
      e.preventDefault();
      try { /** @type {HTMLElement} */ (list[next]).focus(); } catch (err) {}
    });
    return me;
  }

  /* 开着时点顶栏上别的东西（另一个窗口的图标也算）：先关，等哨兵出栈再补点一下，免得跳转和 history.back() 打架。
     补点放到下一个任务里：哨兵出栈的 popstate 还要派给另一个窗口的 modalSheet 监听，同一个事件里先把另一个窗口打开，
     它自己的 popstate 监听会把刚打开的窗口当成「系统返回」立刻关掉 */
  if (topbar) {
    topbar.addEventListener('click', function (e) {
      const open = sheets.find(function (s) { return s.ms.isShown(); });
      if (!open) return;
      const tg = /** @type {Element|null} */ (e.target);
      if (!tg || open.btn.contains(tg)) return;
      e.preventDefault();
      e.stopPropagation();
      const act = /** @type {HTMLElement|null} */ (tg.closest('a[href], button'));
      open.ms.close(act ? function () { window.setTimeout(function () { act.click(); }, 0); } : undefined);
    }, true);
  }

  const P = o.prefs;
  /** NAVIGATE 页脚「$ terminal ›」：只在管理页有，topbar/admin.js 经 onTerm 换成开终端 */
  let openTerm = function () {};
  const pageLang = doc.documentElement.lang || 'en';

  /* ---------------- NAVIGATE ---------------- */
  let nav = null;
  let paintNav = function () {};
  if (navBtn && navDlg) {
    /** @param {string} id */
    const ctl = function (id) { return /** @type {HTMLElement|null} */ (navDlg.querySelector('[data-qp="' + id + '"]')); };
    const langSeg = /** @type {HTMLElement|null} */ (navDlg.querySelector('[data-qp-langs]'));
    /** 语言分段上列出的语言（hugo.yaml languages） @returns {string[]} */
    const langCodes = function () {
      return Array.prototype.map.call(navDlg.querySelectorAll('[data-qp-lang]'), function (/** @type {Element} */ x) { return x.getAttribute('data-qp-lang') || ''; }).filter(function (/** @type {string} */ c) { return !!c && c !== 'system'; });
    };
    /** 当前语言偏好落到哪一段（EN | Auto | 中文，2026-11-09）：明确的某种语言 = 那一段；跟随系统 / 没存 = Auto（data-qp-lang="system"）。
        分段上没有 Auto（旧标记）时退回按浏览器语言算出的那种（resolveLang） */
    const langShown = function () {
      const v = P.langPref ? P.langPref() : pageLang;
      const codes = langCodes();
      if (v && v !== 'system' && codes.indexOf(v) >= 0) return v;
      if (navDlg.querySelector('[data-qp-lang="system"]')) return 'system';
      return resolveLang(v, (typeof navigator !== 'undefined' && navigator.language) || '', codes);
    };
    paintNav = function () {
      /* 布局：Mobile / Auto / DeX（值 phone / auto / desktop）；旧偏好 mobile / dex 按 phone / desktop 亮 */
      const lp = P.layoutPref ? P.layoutPref() : 'auto';
      const v = lp === 'mobile' ? 'phone' : lp === 'dex' ? 'desktop' : lp;
      navDlg.querySelectorAll('[data-qp-seg="layout"] button').forEach(function (b) {
        b.setAttribute('aria-pressed', b.getAttribute('data-v') === v ? 'true' : 'false');
      });
      const lv = langShown();
      navDlg.querySelectorAll('[data-qp-lang]').forEach(function (b) {
        b.setAttribute('aria-checked', b.getAttribute('data-qp-lang') === lv ? 'true' : 'false');
      });
    };
    nav = wire(navBtn, navDlg, 'sgxNav', function () { paintNav(); });
    if (nav) {
      const ms = nav.ms;
      /** 选了一种语言：保存；实际语言和本页不同就关面板去另一种语言的同一页。
          选 Auto（'system'）：只保存；只有在主站首页（/ ↔ /zh/，isHomePath）才按浏览器语言换过去，深链 / 子页不动（Gray 2026-11-09） @param {string} v */
      const pickLang = function (v) {
        const url = P.setLang(/** @type {any} */ (v)) || '';
        paintNav();
        if (v === 'system') {
          /* 本文件不 import：用首帧 lang-boot.js 挂的 window.SgxLang（四站都有）；没有就只保存不跳 */
          const SL = /** @type {any} */ (window).SgxLang;
          const ag = SL && SL.isHomePath && SL.isHomePath(location.pathname) ? SL.langSwitch(SL.systemLang(), location) || '' : '';
          if (ag) ms.close(function () { replace(ag); });
          return;
        }
        const here = location.pathname + location.search + location.hash;
        const go = url ? (url !== here ? url : '') : v !== pageLang ? (langSeg && langSeg.getAttribute('data-href')) || '' : '';
        if (go) ms.close(function () { replace(go); });
      };
      navDlg.addEventListener('click', function (e) {
        const tg = /** @type {Element|null} */ (e.target);
        if (!tg) return;
        const a = /** @type {HTMLAnchorElement|null} */ (tg.closest('a.sgx-nav-tile'));
        if (a) {
          if (e.defaultPrevented || /** @type {MouseEvent} */ (e).button !== 0 || /** @type {MouseEvent} */ (e).metaKey || /** @type {MouseEvent} */ (e).ctrlKey || /** @type {MouseEvent} */ (e).shiftKey || /** @type {MouseEvent} */ (e).altKey) return;
          e.preventDefault();
          /* 已经在这一项那一页：只关面板；其余关完再跳 */
          if (a.getAttribute('aria-current') === 'page' && a.pathname === location.pathname) ms.close();
          else {
            const href = a.href;
            ms.close(function () { navigate(href); });
          }
          return;
        }
        if (tg.closest('[data-nav-close]')) { ms.close(); return; }
        const opt = /** @type {HTMLElement|null} */ (tg.closest('[data-qp-lang]'));
        if (opt) { pickLang(opt.getAttribute('data-qp-lang') || 'system'); return; }
        const c = /** @type {HTMLElement|null} */ (tg.closest('[data-qp]'));
        if (c) {
          const id = c.getAttribute('data-qp');
          if (id === 'term') { ms.close(function () { window.setTimeout(openTerm, 0); }); return; }
          return;
        }
        const sb = /** @type {HTMLButtonElement|null} */ (tg.closest('[data-qp-seg="layout"] button'));
        if (sb && !sb.disabled) {
          if (P.setLayout) P.setLayout(sb.getAttribute('data-v') || '');
          /* 手机屏切进 / 切出「DeX」：共享外壳 layout-mode.js 把 viewport 换成 980 宽（或还原）。
             切进 DeX（meta 成了 width=N）：整页重载。原地改在三星浏览器上偶发弹回 1 倍缩放（2026-11-13 Gray S23 录屏），重载最稳。
             切出 DeX：先原地生效（viewportInPlace，2026-11-07 Gray 真机：一律重载会白闪），没生效才重载。
             重载前先关面板（退掉历史哨兵，返回键不多一步），并把此刻页面底色交给下一页首帧（layout-mode.js __sgxFirstPaint 读 sessionStorage sgx-fp-bg），不露浏览器白底 */
          const vw = /** @type {any} */ (window).__sgxViewportSync;
          if (typeof vw === 'function' && vw()) {
            const reload = function () {
              try { sessionStorage.setItem('sgx-fp-bg', getComputedStyle(doc.documentElement).backgroundColor); } catch (e) {}
              const go = o.reload || function () { location.reload(); };
              if (nav && nav.ms.isOpen()) nav.ms.close(go);
              else go();
            };
            const vm = doc.querySelector('meta[name="viewport"]');
            if (/^width=\d+$/.test(vm ? vm.getAttribute('content') || '' : '')) { reload(); return; }
            viewportInPlace(function (ok) {
              if (!ok) return reload();
              relayout();
              paintNav();
            });
            return;
          }
          paintNav();
        }
      });
      /* 语言分段：← → 在选项间移动焦点（不立即保存） */
      if (langSeg) {
        langSeg.addEventListener('keydown', function (e) {
          const opts = /** @type {HTMLElement[]} */ (Array.from(langSeg.querySelectorAll('[data-qp-lang]')));
          const i = opts.indexOf(/** @type {HTMLElement} */ (doc.activeElement));
          let n = -1;
          if (e.key === 'ArrowDown' || e.key === 'ArrowRight') n = (i + 1) % opts.length;
          else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') n = (i - 1 + opts.length) % opts.length;
          if (n < 0) return;
          e.preventDefault();
          opts[n].focus();
        });
      }
    }
  }

  /* ---------------- 外观（PALETTE；2026-11-12 调色板 v4：深浅模式删除，深浅只由调色板决定） ---------------- */
  let qp = null;
  let paint = function () {};
  if (qpBtn && qpDlg) {
    paint = function () {
      const p = P.palette();
      qpDlg.querySelectorAll('[data-qp-palette]').forEach(function (b) {
        b.setAttribute('aria-pressed', b.getAttribute('data-qp-palette') === p ? 'true' : 'false');
      });
      const rs = qpDlg.querySelector('[data-qp-reset]');
      if (rs) rs.setAttribute('aria-disabled', p === P.DEFAULT_PALETTE ? 'true' : 'false');
    };
    qp = wire(qpBtn, qpDlg, 'sgxQp', function () { paint(); });
    if (qp) {
      qpDlg.addEventListener('click', function (e) {
        const tg = /** @type {Element|null} */ (e.target);
        if (!tg) return;
        const rs = tg.closest('[data-qp-reset]');
        if (rs) {
          if (rs.getAttribute('aria-disabled') !== 'true') P.setPalette(P.DEFAULT_PALETTE);
          paint();
          return;
        }
        const sw = tg.closest('[data-qp-palette]');
        if (sw) {
          P.setPalette(sw.getAttribute('data-qp-palette') || P.DEFAULT_PALETTE);
          paint();
        }
      });
    }
  }
  const repaint = function () {
    if (qp && qp.ms.isOpen()) paint();
    if (nav && nav.ms.isOpen()) paintNav();
  };
  if (o.subscribe) o.subscribe(repaint);
  window.addEventListener('sgx-theme-changed', repaint);
  window.addEventListener('sgx-layout-change', repaint);

  /* ---------------- AI 窗口（§十一第 11 条：顶栏普通按钮 .sgx-tb-ask 打开；从顶部轻落 / 淡入，CSS） ---------------- */
  let ai = null;
  if (aiBtn && aiDlg) {
    /** @type {any} */
    let chat = null;
    ai = wire(aiBtn, aiDlg, 'sgxAi', function () {
      if (!chat && o.ai) chat = o.ai(aiDlg, { lang: doc.documentElement.lang || 'en', close: function (/** @type {any} */ after) { if (ai) ai.ms.close(after); }, navigate: navigate, keyboard: o.keyboard, switches: sw }) || {};
      if (chat && chat.onOpen) chat.onOpen();
    }, AI_RM_MS);
    /* 头部 ×（2026-11 PR-5 ai-v1）：同 Esc / 点遮罩 */
    if (ai) {
      const aiMs = ai.ms;
      aiDlg.addEventListener('click', function (e) {
        const tg = /** @type {Element|null} */ (e.target);
        if (tg && tg.closest('[data-ai-close]')) aiMs.close();
      });
    }
  }

  /** 外壳字符串表的一节（account / identity / errors；管理页终端用）：{key} 占位由调用方替换 @param {string} sec @returns {Record<string, string>} */
  const trSec = function (sec) {
    try {
      const el = doc.getElementById('sgx-i18n-frame');
      const j = el && el.textContent ? JSON.parse(el.textContent) : null;
      return j && j[sec] && typeof j[sec] === 'object' ? j[sec] : {};
    } catch (e) { return {}; }
  };

  /* ---------------- 三档身份（§十一第 11 条）：盾牌、主页 neofetch 提示符、页头提示符、AI 窗口登入登出标签共用这一份 ---------------- */
  const ident = mountIdent(doc, o.whoami);

  mountProgress(doc);
  mountPrefetch(doc);
  mountAvBusy(doc);
  mountFootLift(doc);
  mountClock(doc);
  mountMusic(doc);
  /* 小遥控层：mountMusic 先注册的点击处理放行时才轮到这里开 #sgx-mu（互斥 / 点外面关 / 返回键同其他顶栏窗口） */
  const muBtn = /** @type {HTMLElement|null} */ (doc.querySelector('.sgx-tb-music'));
  const muDlg = /** @type {HTMLDialogElement|null} */ (doc.getElementById('sgx-mu'));
  const mu = muBtn && muDlg ? wire(muBtn, muDlg, 'sgxMu', function () {}) : null;
  if (mu && muDlg) muDlg.addEventListener('click', function (e) {
    const b = /** @type {Element|null} */ (e.target);
    if (b && b.closest && b.closest('[data-mu="open"]')) mu.ms.close();
  });
  if (mu) doc.addEventListener('sgx-music-off', function () { if (mu.ms.isShown()) mu.ms.close(); });
  const status = mountStatus(doc, sw);
  if (status && navBtn) navBtn.addEventListener('click', function () { status(); });
  const out = { nav: nav && nav.ms, qp: qp && qp.ms, ai: ai && ai.ms, mu: mu && mu.ms, ident: ident, paint: paint, paintNav: paintNav };
  /* 管理页（只由管理页入口传 o.admin = topbar/admin.js mountAdmin）：终端、账号卡、Ctrl / ⌘ K、>_；浏览页不传，本文件不碰终端 */
  if (o.admin) {
    Object.assign(out, o.admin({
      doc: doc, sheets: sheets, wire: wire, modalSheet: o.modalSheet, ms: QP_MS, navigate: navigate, replace: replace, reload: o.reload, keyboard: o.keyboard, fetch: o.fetch,
      prefs: P, qp: qp, qpDlg: qpDlg, paint: paint, ai: ai, aiDlg: aiDlg, navDlg: navDlg, navBtn: navBtn,
      ident: ident, status: status, onTerm: function (/** @type {() => void} */ f) { openTerm = f; }, trSec: trSec,
    }) || {});
  }
  if (aiDlg) ident.holdAiList(/** @type {HTMLElement|null} */ (aiDlg.querySelector('[data-ai-list]')));
  return out;
}

/** 弹出播放器的窗口名（音乐分层方案 v1.13 §7.1「只开一个」：入口固定这个名字，播放器页自己也把 window.name 设成它） */
export const MUSIC_WIN = 'sgx-music-player';
/** 桌面 / DeX 小窗的尺寸（手机 Chrome 不认，开成新标签页，方案 §7.1） */
export const MUSIC_FEATURES = 'popup,width=420,height=720';
/** 播放器页路径（英文 /music/player/、中文 /music/zh/player/；music 搬家第 3 步前是 /curio/music/player/、/curio/zh/music/player/，同一条正则都认；
 * 新中文地址的 zh/ 在 music/ 和 player/ 中间，要单独认，不然中文播放器页的顶栏会当自己不是播放器、弹遥控层） */
export const MUSIC_PATH = /\/music\/(?:zh\/)?player\/?$/;
/** 主窗口肯跳去的歌手页地址（M4）：只认音乐页（中英，music 搬家第 3 步起 /music/、/music/zh/）+ ?artist=<数字>，别的一律不跳 */
export const ARTIST_URL = /^\/music\/(?:zh\/)?\?artist=\d{1,10}$/;
/** 音乐的记录 / 歌手 id（API 契约 A4 music 起 ID 是字符串，SGX-API-001 §6.3；库里是正整数）：1–10 位数字的字符串 @param {any} v */
export function musicIdOk(v) {
  return typeof v === 'string' && /^[1-9]\d{0,9}$/.test(v);
}
/** 播放器 ⋯ 的专辑 / 曲库（打磨 6.4）：音乐页 ?album=<数字>，或音乐页本身；别的一律不跳 */
export const ALBUM_URL = /^\/music\/(?:zh\/)?\?album=\d{1,10}$/;
export const LIBRARY_URL = /^\/music\/(?:zh\/)?$/;
/** 本页是不是音乐页（/music/、/music/zh/，不管带不带查询）：答 artist-here 时带 music: true，播放器优先挑它（打磨 6.4） */
export const MUSIC_PAGE = /^\/music\/(?:zh\/)?$/;
/**
 * artist-go 要本页去哪（M4 歌手；打磨 6.4 加 kind：album / library）：回 {kind, id, url}，不认的 null。
 * 不带 kind 的是 6.4 之前的播放器（只会发歌手），照旧当歌手。
 * @param {any} m
 * @returns {{kind: 'artist'|'album'|'library', id: string, url: string}|null}
 */
export function linkOf(m) {
  if (!m || typeof m !== 'object') return null;
  const kind = m.kind == null ? 'artist' : m.kind;
  const u = typeof m.url === 'string' ? m.url : '';
  if (kind === 'library') return { kind: 'library', id: '', url: LIBRARY_URL.test(u) ? u : '' };
  if (kind !== 'artist' && kind !== 'album') return null;
  if (!musicIdOk(m.id)) return null;
  const re = kind === 'artist' ? ARTIST_URL : ALBUM_URL;
  return { kind: kind, id: m.id, url: re.test(u) ? u : '' };
}
/** 音乐页「播放」交过来时肯开的播放器地址（music 搬家第 3 步 3.3）：/music/player/（中文 /music/zh/player/）?album=<数字>&t=<数字>，别的一律不开 */
export const PLAYER_URL = /^\/music\/(?:zh\/)?player\/\?album=\d{1,10}&t=\d{1,4}$/;
/** 交接握手等播放器回答的上限（打磨 6.3）：只等第一个回答，到点没人答当没开 */
export const HANDOFF_WAIT_MS = 300;
/**
 * 播放器广播的 player-state → 本页记的状态（打磨 6.4：多记音乐页迷你播放条 / 曲目高亮要的几样，类型不对的丢掉）。
 * @param {any} m
 */
export function stateOf(m) {
  const num = function (/** @type {any} */ v, /** @type {number} */ d) { const n = Number(v); return isFinite(n) ? n : d; };
  const cover = typeof m.cover === 'string' && /^\/music\/api\/(?:albums\/\d+\/cover|artists\/\d+\/avatar)(?:\?v=\d+)?$/.test(m.cover) ? m.cover : '';
  return {
    on: !!m.on, playing: !!m.playing, title: String(m.title || ''), artist: String(m.artist || ''),
    album: musicIdOk(m.album) ? m.album : '', i: Number.isInteger(m.i) ? m.i : -1, queue: !!m.queue, cover: cover,
    t: Math.max(0, num(m.t, 0)), d: Math.max(0, num(m.d, 0)), rate: num(m.rate, 1) || 1, at: num(m.at, 0),
  };
}
/** 音乐页交过来的 cmd 只认 play：{cmd:'play', i, album} 或 {cmd:'play', i, queue:[记录 id…]}；别的一律不发 @param {any} c */
export function playCmdOk(c) {
  if (!c || typeof c !== 'object' || c.cmd !== 'play' || !Number.isInteger(c.i) || c.i < 0) return false;
  if (Array.isArray(c.queue)) return c.queue.length > 0 && c.queue.length <= 1000 && c.queue.every(musicIdOk);
  return musicIdOk(c.album);
}

/**
 * 顶栏音乐图标点开播放器（音乐分层方案 v1.13 第二步 2c）：图标是链接（href = 播放器页，当前语言），没 JS / 中键 / Ctrl / ⌘ / Shift / Alt 照旧按链接走。
 * 普通点击：
 * - 先 window.open('', MUSIC_WIN) 找同名窗口——空 URL 不会让已开的播放器重新加载，歌不断；
 * - 拿到的是新开的空白窗（about:blank）或同名窗口已走到别的页 → 让它去播放器页；拿到的是已开的播放器 → 只 focus 切过去（单窗口）；
 *   拿到的是本页自己（本标签页曾跳到过播放器、名字没清掉）且不是播放器 → 本页跳过去；
 * - window.open 回 null（弹窗被拦）→ 本页直接跳到播放器页（方案 §7.1 退路）。
 * 小遥控层（方案 v1.13 §三 / §九）：BroadcastChannel「sgx-music」，本页加载先发 player-hello 问「现在在播什么」，播放器答 player-state
 * （on / playing / title / artist），之后播放状态一变它也广播，关窗发 player-bye。播放器答过、而且有一首在播或暂停着（on）→ 普通点击不再开窗，
 * 交给 mountTopbar 接的 #sgx-mu 弹层（歌名、歌手、上一曲、播放/暂停、下一曲、切到播放器）；没答 / 没在播 → 照旧开播放器（只显示入口）。
 * 图标上的小点（.is-playing）= 正在出声，不占宽度。播放器页自己的顶栏不弹遥控，点了只切过去。
 * 歌手页（M4，音乐 v1.19 十二 M4 第 3 条「弹出播放器经 BroadcastChannel 通知主窗口切过去，播放器不跳走」）：播放器点了歌手名发 artist-ask，
 * 每个主窗口（本页不是播放器）答 artist-here（带本页最近一次用过的时间 at），播放器挑一个发 artist-go 只给它（to = 本页的 id）；
 * 挑中的页先发可取消的 sgx-music-artist 事件（音乐页接住就在页内换视图），没人接就整页跳到歌手页（地址只认音乐页 ?artist=<数字>）。
 * 交接先握手（打磨 6.3，Gray 2026-11-22）：音乐页点播放发可取消的 sgx-music-open {url, cmd}，顶栏音乐图标、遥控层「播放器」钮也一样，都走 reach(url, cmd)：
 * - 频道上发 {type:'player-hello', req, from: 本页 id}；开着的播放器（不管是顶栏开的还是手动开的）答 {type:'player-state', id, req, mine}，
 *   mine = 那个播放器的 opener 就是问的这一页（本页 id 挂在 window.sgxMusicPageId 上，播放器读 opener 的）。只等第一个回答，最多 HANDOFF_WAIT_MS。
 *   本页加载时就握一次手，播放器平时广播状态也带 id 和 by（它 opener 的页 id）：点的时候多半已经知道，不用再等——
 *   等完再 window.open 的新窗口 Chromium 不让自动播放（e2e 实测），所以只有「刚加载 300ms 内就点」才真的等。
 * - 有人答：cmd 照发 remote-cmd（带 to = 它的 id，播放器只认给自己的；不带 to 的照旧都认）；切到前面：mine → go()（window.open('', 窗口名) 找得到它）；
 *   不是本页开的（手动开的、别的标签页开的）→ 发 {type:'player-focus', to}，播放器自己 focus()（浏览器不一定让，尽力）。不再开第二个窗口。
 * - 没人答：照旧 go(url) 开（url 带 ?album=&t=，新窗口自己从那首放；被拦整页跳）。地址只认 PLAYER_URL（顶栏图标 / 遥控层用图标的 href）。
 * - 没有频道（老浏览器）：直接 go()，同步，还在点击的激活期里。真要等的那 300ms 也还在弹窗的激活期里（Chrome / Firefox 约 5 秒，Safari 约 1 秒），被拦照旧整页跳。
 * @param {Document} [d] @param {{ open?: (url: string, name: string, features: string) => any, navigate?: (url: string) => void, channel?: any, path?: string, wait?: number }} [o] 测试注入
 */
export function mountMusic(d, o) {
  const doc = d || document;
  const opt = o || {};
  const btn = /** @type {HTMLAnchorElement|null} */ (doc.querySelector('.sgx-tb-music'));
  if (!btn) return null;
  const open = opt.open || function (/** @type {string} */ u, /** @type {string} */ n, /** @type {string} */ f) { return window.open(u, n, f); };
  const navigate = opt.navigate || function (/** @type {string} */ u) { location.href = u; };
  /** @param {string} url @returns {'opened'|'focused'|'navigated'} */
  const go = function (url) {
    let w = null;
    try { w = open('', MUSIC_WIN, MUSIC_FEATURES); } catch (e) { w = null; }
    if (!w) { navigate(url); return 'navigated'; }
    /* 拿到的窗口在哪：空白（新开的）/ 播放器页 / 别的页（同名窗口已经走开了）；读不了（不同源）当它是播放器 */
    let at = 'player';
    try {
      const h = w.location && w.location.href;
      at = !h || h === 'about:blank' ? 'blank' : (MUSIC_PATH.test(w.location.pathname) ? 'player' : 'other');
    } catch (e) {}
    if (at !== 'player') {
      if (typeof window !== 'undefined' && w === window) { navigate(url); return 'navigated'; }
      try { w.location.href = url; } catch (e) { navigate(url); return 'navigated'; }
    }
    try { w.focus(); } catch (e) {}
    return at === 'player' ? 'focused' : 'opened';
  };
  /** 播放器最近一次答的状态；null = 没答 / 已关（打磨 6.4 多记 album / i / queue / cover / 进度，见 stateOf） @type {any} */
  let state = null;
  /** 正在等回答的握手：req → 收尾函数 @type {Record<string, (a: {id: string, mine: boolean}|null) => void>} */
  const waits = {};
  /** 本页发过的握手 req（别的页的握手回答里的 mine 是对那页说的，不算） @type {Set<string>} */
  const mineReqs = new Set();
  /** 答过的播放器：id → {mine, at}（player-bye 删掉） @type {Map<string, {mine: boolean, at: number}>} */
  const known = new Map();
  /** 上一次加载时握手的时间：过了 HANDOFF_WAIT_MS 还没人答 = 没开 */
  let helloAt = 0;
  const onPlayer = MUSIC_PATH.test(opt.path != null ? opt.path : ((doc.defaultView && doc.defaultView.location && doc.defaultView.location.pathname) || ''));
  const dlg = typeof doc.getElementById === 'function' ? doc.getElementById('sgx-mu') : null;
  let ch = opt.channel || null;
  if (!ch && typeof window !== 'undefined' && typeof BroadcastChannel === 'function') { try { ch = new BroadcastChannel('sgx-music'); } catch (e) { ch = null; } }
  /** 遥控层能不能用：播放器答了、有一首在播 / 暂停着、本页不是播放器 */
  const remoteOn = function () { return !!(state && state.on && !onPlayer && dlg); };
  const paint = function () {
    if (btn.classList) btn.classList.toggle('is-playing', !!(state && state.playing));
    if (!dlg) return;
    const q = function (/** @type {string} */ s) { return /** @type {HTMLElement|null} */ (dlg.querySelector(s)); };
    const t = q('[data-mu-title]'); const a = q('[data-mu-artist]'); const tg = q('[data-mu="toggle"]');
    if (t) t.textContent = state ? state.title : '';
    if (a) { a.textContent = state ? state.artist : ''; a.hidden = !(state && state.artist); }
    if (tg) {
      const on = !!(state && state.playing);
      tg.classList.toggle('is-playing', on);
      const l = tg.getAttribute(on ? 'data-l-pause' : 'data-l-play') || '';
      tg.setAttribute('aria-label', l); tg.title = l;
    }
    dlg.setAttribute('data-mu-on', remoteOn() ? '1' : '');
    /* 播放器关了 / 放完停了：开着的遥控层没东西可控，让 mountTopbar 收起 */
    if (!remoteOn()) { try { doc.dispatchEvent(new CustomEvent('sgx-music-off')); } catch (e) {} }
    /* 打磨 6.4：音乐页的迷你播放条 / 曲目高亮跟着这个事件画（detail = 状态的一份拷贝，没开 / 关了 null） */
    try { doc.dispatchEvent(new CustomEvent('sgx-music-state', { detail: state ? Object.assign({}, state) : null })); } catch (e) {}
  };
  /** @param {any} m */
  const post = function (m) { if (ch) { try { ch.postMessage(m); } catch (e) {} } };
  /* 歌手页（M4）：本页的 id 和最近一次用过的时间（播放器按它挑主窗口） */
  const pageId = Math.random().toString(36).slice(2) + Date.now().toString(36);
  /* 打磨 6.3：播放器读 opener 的这个值，判断「问的这一页是不是开我的那一页」（mine） */
  if (typeof window !== 'undefined' && doc.defaultView === window) { try { /** @type {any} */ (window).sgxMusicPageId = pageId; } catch (e) {} }
  let lastActive = Date.now();
  const touch = function () { lastActive = Date.now(); };
  if (doc.defaultView) doc.defaultView.addEventListener('focus', touch);
  if (typeof doc.addEventListener === 'function') {
    doc.addEventListener('pointerdown', touch, true);
    doc.addEventListener('visibilitychange', function () { if (doc.visibilityState === 'visible') touch(); });
  }
  /** @param {any} m */
  /* 打磨 6.4：本页是音乐页就在 artist-here 里带 music: true（播放器 ⋯ 优先回到开着的音乐页） */
  const onMusicPage = MUSIC_PAGE.test(opt.path != null ? opt.path : ((doc.defaultView && doc.defaultView.location && doc.defaultView.location.pathname) || ''));
  const onArtist = function (m) {
    if (onPlayer) return;
    if (m.type === 'artist-ask' && typeof m.req === 'string') post({ type: 'artist-here', req: m.req, from: pageId, at: lastActive, music: onMusicPage });
    else if (m.type === 'artist-go' && m.to === pageId) {
      const k = linkOf(m);
      if (!k) return;
      /* 歌手照旧发 sgx-music-artist（音乐页页内换视图）；专辑 / 曲库发 sgx-music-link（打磨 6.4）；没人接就整页跳 */
      let handled = false;
      try {
        const ev = k.kind === 'artist' ? new CustomEvent('sgx-music-artist', { detail: { id: k.id, url: k.url }, cancelable: true })
          : new CustomEvent('sgx-music-link', { detail: { kind: k.kind, id: k.id, url: k.url }, cancelable: true });
        handled = !doc.dispatchEvent(ev);
      } catch (e) {}
      if (!handled && k.url) navigate(k.url);
      try { if (doc.defaultView) doc.defaultView.focus(); } catch (e) {}
    }
  };
  const prevMsg = ch && ch.onmessage;
  if (ch) ch.onmessage = function (/** @type {any} */ ev) {
    if (typeof prevMsg === 'function') { try { prevMsg.call(ch, ev); } catch (e) {} }
    const m = ev && ev.data;
    if (!m) return;
    if (m.type === 'player-state') {
      state = stateOf(m);
      if (typeof m.id === 'string' && m.id) {
        /* mine：答本页的握手看 mine；别的（播放器自己广播、答别的页的握手）看 by（它的 opener 的页 id） */
        const ours = typeof m.req === 'string' && mineReqs.has(m.req);
        const a = { id: m.id, mine: ours ? m.mine === true : m.by === pageId };
        known.set(m.id, { mine: a.mine, at: Date.now() });
        if (ours && waits[m.req]) waits[m.req](a);
      }
    }
    else if (m.type === 'player-bye') { state = null; if (typeof m.id === 'string') known.delete(m.id); else known.clear(); }
    else { onArtist(m); return; }
    paint();
  };
  const waitMs = typeof opt.wait === 'number' ? opt.wait : HANDOFF_WAIT_MS;
  /** 发一次握手 player-hello {req, from}，记下 req（只信答本页握手的 mine）；回 req */
  const hello = function () {
    const req = Math.random().toString(36).slice(2) + Date.now().toString(36);
    mineReqs.add(req);
    post({ type: 'player-hello', req: req, from: pageId });
    return req;
  };
  /* 加载时就握一次手：开着的播放器先答，点播放时多半已经知道有没有（不用再等，window.open 还在点击里同步，新窗口能自动播放） */
  hello();
  helloAt = Date.now();
  if (doc.defaultView) doc.defaultView.addEventListener('pageshow', function (e) { if (/** @type {PageTransitionEvent} */ (e).persisted) { state = null; known.clear(); paint(); hello(); helloAt = Date.now(); } });
  /** 握手等第一个回答，最多 waitMs；没人答回 null @returns {Promise<{id: string, mine: boolean}|null>} */
  const ask = function () {
    return new Promise(function (resolve) {
      const req = hello();
      const timer = setTimeout(function () { if (waits[req]) { delete waits[req]; resolve(null); } }, waitMs);
      waits[req] = function (a) { delete waits[req]; clearTimeout(timer); resolve(a); };
    });
  };
  /** 最近答过的播放器 @returns {{id: string, mine: boolean}|null} */
  const live = function () {
    let best = null, at = -1;
    known.forEach(function (v, id) { if (v.at > at) { at = v.at; best = { id: id, mine: v.mine }; } });
    return best;
  };
  /**
   * 交给播放器（打磨 6.3）：握手问开着的播放器，有人答就发 cmd（to = 它）并切过去，没人答才 go(url) 开。
   * 回答多半在点之前就到了（加载时握过手、播放器状态一变就广播）：
   * - 已经知道有播放器：同步发 cmd、切过去（mine → go()；不是 → player-focus），再握一次手确认它还在，到点没人答（崩了没发 bye）才开窗；
   * - 加载时握的手已过 HANDOFF_WAIT_MS 没人答：当没开，同步 go()（还在点击里，新窗口能自动播放）；
   * - 刚加载就点（还没到点）：等第一个回答，最多到点。
   * @param {string} url 没开时开的地址 @param {any} [cmd] remote-cmd 的内容（{cmd:'play', …}），null = 只切过去
   * @returns {Promise<'opened'|'focused'|'navigated'|'asked'>} asked = 发了 player-focus，切不切得过去看浏览器
   */
  const reach = function (url, cmd) {
    if (!ch) return Promise.resolve(go(url));
    /** @param {{id: string, mine: boolean}} a */
    const hand = function (a) {
      if (cmd) post(Object.assign({}, cmd, { type: 'remote-cmd', to: a.id }));
      if (a.mine) return go(url);
      post({ type: 'player-focus', to: a.id });
      return 'asked';
    };
    const k = live();
    if (k) {
      const r = hand(k);
      if (k.mine) return Promise.resolve(r);
      return ask().then(function (a) { if (a) return r; known.delete(k.id); return go(url); });
    }
    if (Date.now() - helloAt >= waitMs) return Promise.resolve(go(url));
    return ask().then(function (a) { return a ? hand(a) : go(url); });
  };
  /* 音乐页的「播放」交接（music 搬家第 3 步 3.3；打磨 6.3 起带 cmd、先握手）：页面在点击里发 sgx-music-open {url, cmd}，这里接住走 reach() */
  if (typeof doc.addEventListener === 'function') doc.addEventListener('sgx-music-open', function (/** @type {any} */ e) {
    const u = e && e.detail && e.detail.url;
    const c = e && e.detail && e.detail.cmd;
    if (onPlayer || typeof u !== 'string' || !PLAYER_URL.test(u)) return;
    e.preventDefault();
    /* 绝对地址：go() 可能把它写进另一个窗口的 location（相对地址按调用方解析，写成绝对的不用想） */
    let abs = u;
    try { abs = new URL(u, doc.baseURI || undefined).href; } catch (x) { abs = u; }
    /** @type {any} */ let cm = null;
    if (playCmdOk(c)) { cm = { cmd: 'play', i: c.i }; if (Array.isArray(c.queue)) cm.queue = c.queue.slice(); else cm.album = c.album; }
    reach(abs, cm);
  });
  /* 打磨 6.4 音乐页迷你播放条：sgx-music-dock {act}——open = 切到播放器（同顶栏图标，走 reach）；queue = 切过去并让它开队列；
     toggle / prev / next = 遥控（同遥控层，不带 to） */
  if (typeof doc.addEventListener === 'function') doc.addEventListener('sgx-music-dock', function (/** @type {any} */ e) {
    const act = e && e.detail && e.detail.act;
    if (onPlayer) return;
    if (act === 'open') { e.preventDefault(); reach(btn.href, null); }
    else if (act === 'queue') { e.preventDefault(); reach(btn.href, { cmd: 'show', what: 'queue' }); }
    else if (act === 'toggle' || act === 'prev' || act === 'next') {
      e.preventDefault();
      post({ type: 'remote-cmd', cmd: act });
      if (act === 'toggle' && state) { state.playing = !state.playing; paint(); }
    }
  });
  /* 先于 mountTopbar 的 wire 注册：遥控层能用就放行（wire 开 #sgx-mu），不能用就开 / 切播放器并拦住 wire */
  btn.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    if (remoteOn()) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    reach(btn.href, null);
  });
  if (dlg) dlg.addEventListener('click', function (e) {
    const b = /** @type {HTMLElement|null} */ (e.target && /** @type {Element} */ (e.target).closest ? /** @type {Element} */ (e.target).closest('[data-mu]') : null);
    if (!b) return;
    const k = b.getAttribute('data-mu');
    if (k === 'open') { reach(btn.href, null); return; }
    post({ type: 'remote-cmd', cmd: k });
    /* 等播放器回新状态再画；先把按钮翻过去，别让人以为没点上 */
    if (k === 'toggle' && state) { state.playing = !state.playing; paint(); }
  });
  paint();
  const api = /** @type {any} */ (go);
  api.state = function () { return state; };
  api.remoteOn = remoteOn;
  api.reach = reach;
  api.pageId = pageId;
  return go;
}

/**
 * 顶栏头像外圈的弧（Gray 2026-11-09，参考 mahmad.me）：平时 2.4 秒一圈；页面还在加载、终端在取数据（› fetching…）、Gray AI 在回答时
 * 头像按钮加 .is-busy，CSS 把一圈改成 0.9 秒。各处发 document 上的 `sgx-busy` 事件（detail = true / false），这里按计数合并（几件事同时等也只算一次忙）。
 * @param {Document} [d]
 */
export function mountAvBusy(d) {
  const doc = d || document;
  let n = 0;
  let loading = doc.readyState !== 'complete';
  function paint() {
    const on = n > 0 || loading;
    doc.querySelectorAll('.sgx-tb-av').forEach(function (a) { a.classList.toggle('is-busy', on); });
  }
  doc.addEventListener('sgx-busy', function (e) {
    n = Math.max(0, n + (/** @type {CustomEvent} */ (e).detail ? 1 : -1));
    paint();
  });
  if (loading) {
    const w = doc.defaultView || window;
    w.addEventListener('load', function () { loading = false; paint(); }, { once: true });
  }
  paint();
}

/**
 * 同源链接预取（Gray 2026-11-09）：鼠标停在链接上 65ms / 手指按下时，往 <head> 插一个 <link rel="prefetch">，点下去时页面多半已在缓存里
 * （配合共享外壳 CSS 的跨页 View Transitions 淡入淡出）。只取同源 http(s) 的页面：不取 /api/、/s/（分享短链会消耗）、带下载 / 新窗口 / data-no-prefetch 的、
 * 只差 #锚点的本页；省流量模式（Save-Data / prefers-reduced-data）不取，减弱动效照取；每个地址只取一次。不写内联脚本（CSP 不变）。
 * @param {Document} [d]
 */
export function mountPrefetch(d) {
  const doc = d || document;
  try {
    const c = /** @type {any} */ (navigator).connection;
    if (c && (c.saveData || /(^|-)2g$/.test(String(c.effectiveType || '')))) return;
    /* 系统「减少数据用量」也不取；「减弱动效」不影响预取 */
    if (window.matchMedia && window.matchMedia('(prefers-reduced-data: reduce)').matches) return;
    const probe = doc.createElement('link');
    if (!probe.relList || !probe.relList.supports || !probe.relList.supports('prefetch')) return;
  } catch (e) { return; }
  /** @type {Set<string>} */
  const done = new Set([location.href.split('#')[0]]);
  /** @type {number} */ let timer = 0;
  /** @param {EventTarget|null} t @returns {HTMLAnchorElement|null} */
  function linkOf(t) {
    const el = /** @type {Element|null} */ (t && /** @type {any} */ (t).closest ? t : null);
    const a = /** @type {HTMLAnchorElement|null} */ (el && el.closest('a[href]'));
    if (!a || a.hasAttribute('download') || a.hasAttribute('data-no-prefetch') || (a.target && a.target !== '_self')) return null;
    if (a.protocol !== location.protocol || a.host !== location.host) return null;
    if (/^\/(api|s)\//.test(a.pathname)) return null;
    return a;
  }
  /** @param {HTMLAnchorElement} a */
  function go(a) {
    const u = a.href.split('#')[0];
    if (done.has(u)) return;
    done.add(u);
    const l = doc.createElement('link');
    l.rel = 'prefetch';
    l.href = u;
    l.setAttribute('data-sgx-prefetch', '');
    doc.head.appendChild(l);
  }
  doc.addEventListener('mouseover', function (e) {
    const a = linkOf(e.target);
    if (!a) return;
    clearTimeout(timer);
    timer = window.setTimeout(function () { go(a); }, 65);
  }, { passive: true });
  doc.addEventListener('mouseout', function () { clearTimeout(timer); }, { passive: true });
  doc.addEventListener('touchstart', function (e) {
    const a = linkOf(e.target);
    if (a) go(a);
  }, { passive: true });
}

/**
 * 滑页进度条（顶栏 v3 prog-v1）：已滚比例 → .sgx-tb-prog 的 --sgx-prog（0–100%）；页面不够长 / 在顶上 = data-empty（不显示）。
 * 文章页（有 #article-start，2026-11-15 偏离收尾 P3 / R-10，设计稿 p.8「阅读进度跟顶栏进度条同步」）：按正文区间算——
 * 正文顶到顶栏下沿 = 0，正文底离开视口底 = 100%（原博客 topnav.ts 里那根看不见的文章进度条的算法，那根已删）；其他页照旧按整页。
 * 滚动 / 尺寸变化时按帧合并写一次；不支持的环境什么也不做。
 * @param {Document} [d]
 * @returns {(() => void) | null} 立刻重算一次（测试 / 内容变长后用）
 */
export function mountProgress(d) {
  const doc = d || document;
  const bar = /** @type {HTMLElement|null} */ (doc.querySelector('#site-nav .sgx-tb-prog'));
  if (!bar) return null;
  let queued = false;
  const calc = function () {
    queued = false;
    const se = doc.scrollingElement || doc.documentElement;
    const y = window.scrollY || se.scrollTop || 0;
    const body = doc.getElementById('article-start');
    let p = 0;
    if (body) {
      const r = body.getBoundingClientRect();
      /* 顶栏下沿 = 进度条自己的下沿（它贴在固定顶栏 .sgx-topbar 底边；#site-nav 外层不固定，不能用它） */
      const off = Math.max(0, bar.getBoundingClientRect().bottom) || 80;
      const start = y + r.top - off;
      const end = y + r.bottom - window.innerHeight;
      p = Math.min(100, Math.max(0, ((y - start) / Math.max(1, end - start)) * 100));
    } else {
      const max = Math.max(0, se.scrollHeight - window.innerHeight);
      p = max > 0 ? Math.min(100, Math.max(0, (y / max) * 100)) : 0;
    }
    bar.style.setProperty('--sgx-prog', p.toFixed(2) + '%');
    if (p > 0) bar.removeAttribute('data-empty');
    else bar.setAttribute('data-empty', '');
  };
  const queue = function () {
    if (queued) return;
    queued = true;
    if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(calc);
    else window.setTimeout(calc, 16);
  };
  window.addEventListener('scroll', queue, { passive: true });
  window.addEventListener('resize', queue, { passive: true });
  calc();
  return calc;
}

/**
 * 浮钮给页脚让位（2026-11-08 PR-A；§十一第 11 条起只有回到顶部与 [data-sgx-foot-lift]，AI 浮钮已删）：tmux 页脚 .sgx-foot 露出视口多高，就把 --sgx-foot-lift 写成多少 px（不露 = 0），
 * 写到博客回顶按钮 [data-scroll-top-button]、音乐页迷你播放条等 [data-sgx-foot-lift] 元素自己身上——CSS 的 bottom 用 max(安全区, --sgx-foot-lift) 叠在基准上，
 * 所以滑到底时它们停在页脚上沿之上、不压状态栏和「联系」。只写这几个元素、值不变不写，不让整页重算样式；滚动 / 尺寸变化按帧合并。
 * @param {Document} [d]
 * @returns {(() => void) | null} 立刻重算一次（测试 / 内容变长后用）
 */
export function mountFootLift(d) {
  const doc = d || document;
  const foot = /** @type {HTMLElement|null} */ (doc.querySelector('.sgx-foot'));
  if (!foot || typeof foot.getBoundingClientRect !== 'function') return null;
  let queued = false;
  let last = -1;
  const calc = function () {
    queued = false;
    const vh = window.innerHeight || doc.documentElement.clientHeight || 0;
    const top = foot.getBoundingClientRect().top;
    const lift = Math.max(0, Math.round(vh - top));
    if (lift === last) return;
    last = lift;
    const v = lift + 'px';
    doc.querySelectorAll('[data-scroll-top-button], [data-sgx-foot-lift]').forEach(function (el) {
      /** @type {HTMLElement} */ (el).style.setProperty('--sgx-foot-lift', v);
    });
  };
  const queue = function () {
    if (queued) return;
    queued = true;
    if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(calc);
    else window.setTimeout(calc, 16);
  };
  window.addEventListener('scroll', queue, { passive: true });
  window.addEventListener('resize', queue, { passive: true });
  /* 内容晚到（列表、状态卡）把页脚往下推、但没有滚动时也要重算 */
  if (typeof ResizeObserver === 'function' && doc.body) {
    try { new ResizeObserver(queue).observe(doc.body); } catch (e) {}
  }
  calc();
  return function () { last = -1; calc(); };
}

/**
 * tmux 页脚的 CST 时钟（[data-sgx-clock]）：北京时间 HH:MM，每 30 秒写一次；页面藏起来时不跑，回来立刻补一次。
 * @param {Document} [d]
 * @returns {(() => void) | null}
 */
export function mountClock(d) {
  const doc = d || document;
  const els = Array.from(doc.querySelectorAll('[data-sgx-clock]'));
  if (!els.length) return null;
  const tick = function () {
    let s = '';
    try {
      s = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
    } catch (e) {
      const t = new Date(Date.now() + 8 * 3600 * 1000);
      s = ('0' + t.getUTCHours()).slice(-2) + ':' + ('0' + t.getUTCMinutes()).slice(-2);
    }
    els.forEach(function (el) { if (el.textContent !== s) el.textContent = s; });
  };
  tick();
  window.setInterval(function () { if (!doc.hidden) tick(); }, 30000);
  doc.addEventListener('visibilitychange', function () { if (!doc.hidden) tick(); });
  return tick;
}

/**
 * 服务状态（2026-11 UI 重设计对齐 PR-A，设计稿 nav-v2 STATUS + foot-v1「● 6/6」）：NAVIGATE 的 STATUS 五格（P4 R-07 前为六格） [data-nav-status] 和 tmux 页脚 [data-sgx-status-count]。
 * 数据 = GET /api/status 信封里的 data（同源网关 → styrigx-status 的 /summary，要进门会话；监测项见 space/workers/status/src/targets.js）：
 *   P4 R-07 起五格：space（Pages + 网关）、atlas（atlas）、account、proxy（规则集）、gray-ai，口径同 frame/status/view.js UNITS；
 *   auth = 网关本身（这一问能回 200 就是在线，延迟 = 这一问的往返）。延迟取各项最近一次检查的 last.ms。
 * 页面加载后空闲时取一次；结果在 sessionStorage 存 2 分钟（翻页不重复问）；打开 NAVIGATE 时过期了再取。
 * 取不到（锁着 401 / 出错 / 离线）：点保持灰色、延迟空着，头部维持「待接入」字样，页脚 –/5。
 * v6.5.5（第 34 条 (c)、35 条）：先等 sw()（权限变量）；status.summary 关（当前调用者不能用）→ 不问 /api/status，STATUS 区由 applyEntries 藏起来。
 * @param {Document} [d] @param {() => Promise<Record<string, boolean>|undefined>} [sw]
 * @returns {(() => void) | null} 刷新（缓存没过期就不发请求）
 */
export function mountStatus(d, sw) {
  const doc = d || document;
  const box = doc.querySelector('[data-nav-status]');
  const counts = Array.from(doc.querySelectorAll('[data-sgx-status-count]'));
  if (!box && !counts.length) return null;
  const KEY = 'sgx-status-cache', TTL = 120000;
  /** @param {any} v */
  const paint = function (v) {
    if (!v || !v.cells) return;
    let up = 0;
    for (const id of Object.keys(v.cells)) {
      const c = v.cells[id];
      if (c.up) up++;
      const li = box && box.querySelector('[data-st="' + id + '"]');
      if (!li) continue;
      li.setAttribute('data-up', c.up ? '1' : '0');
      const em = li.querySelector('[data-st-ms]');
      if (em) em.textContent = typeof c.ms === 'number' ? Math.round(c.ms) + 'ms' : '';
    }
    const n = Object.keys(v.cells).length;
    if (box) {
      box.setAttribute('data-state', up === n ? 'up' : 'partial');
      const sum = box.querySelector('[data-st-sum]');
      if (sum) sum.textContent = up === n ? (sum.getAttribute('data-up-text') || '● ' + up + '/' + n) : up + '/' + n;
    }
    counts.forEach(function (el) {
      const i = el.querySelector('i');
      el.textContent = ' ' + up + '/' + n;
      if (i) el.insertBefore(i, el.firstChild);
      el.setAttribute('data-up', up === n ? '1' : '0');
    });
    /* 主页首屏胶囊（apps/index.js）接同一份结果，不另取（[04] 旷野 status 小卡 2026-11-12 删除） */
    try { doc.dispatchEvent(new CustomEvent('sgx:status-cells', { detail: v })); } catch (e) {}
  };
  /** @param {any} j @param {number|null} rtt */
  const cellsOf = function (j, rtt) {
    /** @type {Record<string, any>} */
    const by = {};
    (j && Array.isArray(j.sites) ? j.sites : []).forEach(function (/** @type {any} */ x) { if (x && x.site) by[x.site] = x; });
    /** @param {any} x */
    const one = function (x) { return x ? { up: !!x.up, ms: x.last && typeof x.last.ms === 'number' ? x.last.ms : null } : { up: false, ms: null }; };
    const sp = one(by.space);
    return { space: sp, atlas: one(by.atlas), account: one(by.account), proxy: one(by.proxy || by['proxy-rules'] /* 旧名兼容到 2027-02-21 */), 'gray-ai': one(by.ai) };
  };
  let busy = false;
  /* 服务状态页（/status/，#st-root）自己每 60 秒取 /api/status：外壳不再另问一遍，接它取到的结果（sgx:status 事件）来画、写缓存 */
  const ownPage = !!doc.getElementById('st-root');
  if (ownPage) {
    doc.addEventListener('sgx:status', function (/** @type {any} */ e) {
      const j = e && e.detail; /* = /api/status 信封里的 data（apps/space-status.js 发） */
      if (!j) return;
      const v = { t: Date.now(), cells: cellsOf(j, null) };
      try { sessionStorage.setItem(KEY, JSON.stringify(v)); } catch (err) {}
      paint(v);
    });
  }
  /** 变量的结论：undefined = 没问到 / 没经过网关（照旧问）；false = status.summary 关（不问） */
  let allow = /** @type {boolean|undefined} */ (undefined);
  const refresh = function () {
    if (allow === false) return;
    if (allow === undefined && sw) { sw().then(function (v) { allow = v ? v['status.summary'] === true : true; refresh(); }); return; }
    let cached = null;
    try { cached = JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch (e) {}
    if (cached && cached.t && (ownPage || Date.now() - cached.t < TTL)) { paint(cached); return; }
    if (ownPage || busy || typeof fetch !== 'function') return;
    busy = true;
    const t0 = Date.now();
    fetch('/api/status', { credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (!j || j.ok !== true || !j.data) return;
        const v = { t: Date.now(), cells: cellsOf(j.data, Date.now() - t0) };
        try { sessionStorage.setItem(KEY, JSON.stringify(v)); } catch (e) {}
        paint(v);
      })
      .catch(function () {})
      .then(function () { busy = false; });
  };
  /* CI 静态测试构建（SGX_TEST_NO_WB）没有 /api：加载时不自动问，免得 404 进控制台（Lighthouse errors-in-console）；
     e2e 要测这条时先设 window.__sgxStatusApi = true（只在测试构建里有这个分支，生产构建 define 为 false 整段摇掉；博客测试构建同样定义（partials/blog/script.html，对齐 PR-C1）；奇趣 / 日刻构建没有这个 define，按生产走） */
  const noApi = typeof SGX_TEST_NO_WB !== 'undefined' && SGX_TEST_NO_WB && !(/** @type {any} */ (window).__sgxStatusApi);
  if (noApi) return function () {};
  const idle = /** @type {any} */ (window).requestIdleCallback || function (/** @type {() => void} */ f) { return window.setTimeout(f, 1200); };
  idle(refresh);
  return refresh;
}
