/**
 * @fileoverview 软键盘几何（终端窗口与管理页登录卡同一条规则；终端触屏附加键设计稿 v1.2 §十一之二第 1 条，Gray 2026-12-11 22:01）。
 * 原在 topbar/admin.js（终端键盘跟随，Gray 2026-11-12 16:37；§十一第 11 条 Gray 17:09 改 12px），抽出来给登录卡（account/login/card.js）同用：
 * - 触屏输入框聚焦时订阅键盘高度（共享外壳 ui/vk.js 的 onKeyboardHeight，宿主传进来），写到宿主元素的 --sgx-kb / data-kb；
 * - 下沿停在 min(键盘上沿, 可视区底) − KB_GAP：浏览器平移 / 缩小可视区时（三星真机）也不越过可视区；
 *   上限写进 maxVar（下沿到 top() 之间还剩多少），下沿位置写进 bottomVar（离布局视口底多少，给下沿锚定的卡片用）；
 * - 键盘弹着时可视区 resize / scroll、打字、正文变长都重算；键盘升起过、现在收了而输入框还聚焦（系统返回 / 手势收键盘）→ 交出焦点；
 * - lockScroll：从聚焦起锁住页面滚动（<html data-sgx-kb-lock> + 滚动钉住），不让浏览器的「滚到焦点」和卡片自己的定位打架；
 * - 失焦（焦点没落到宿主里另一个输入框）/ 宿主自己收尾（end）全部恢复。桌面（精确指针）什么都不做。
 * 只许 import term/**（终端统一 T1）：本文件不 import 任何东西。
 */

/** 键盘打开时窗口 / 卡片下沿离键盘上沿的距离（与 AI 窗口同一个值，前后台分离设计稿 v1.4 §十一第 11 条 Gray 17:09） */
export const KB_GAP = 12;

/**
 * 键盘弹着时下沿能到的位置（布局视口坐标）：min(键盘上沿, 可视区底)。双指放大（scale > 1）时只看键盘
 * @param {number} kbH 键盘高度 @param {{ innerHeight: number, visualViewport?: { scale: number, offsetTop: number, height: number } | null }} w
 * @returns {number}
 */
export function kbBottom(kbH, w) {
  let bottom = w.innerHeight - kbH;
  const vv = w.visualViewport;
  if (vv && vv.scale <= 1.01) bottom = Math.min(bottom, vv.offsetTop + vv.height);
  return bottom;
}

/**
 * @param {Document} doc
 * @param {HTMLElement} host 写 --sgx-kb / data-kb 的元素（终端 <dialog>、登录卡 section）；在它里面的输入框聚焦才跟
 * @param {{
 *   keyboard?: Function,
 *   coarse: () => boolean,
 *   top: () => number,
 *   maxVar: string,
 *   bottomVar?: string,
 *   body?: HTMLElement|null,
 *   reveal?: HTMLElement|null,
 *   lockScroll?: boolean,
 * }} o top = 上沿（布局视口坐标，算上限用）；body = 键盘弹着时滚到底的正文；reveal = 卡片自己滚的容器（把聚焦的输入框滚进来）
 * @returns {() => void} end：收尾（宿主关窗时调）
 */
export function mountKbGeometry(doc, host, o) {
  const de = doc.documentElement;
  const win = /** @type {any} */ (doc.defaultView || window);
  /** @type {(() => void)|null} */ let kbStop = null;
  let kbSeen = false;
  /** @type {number} */ let kbH = 0;
  /** @type {(() => void)|null} */ let vvStop = null;
  /** @type {(() => void)|null} */ let unpin = null;

  /** 把聚焦的输入框滚进卡片自己的可视范围（卡片被压缩、自己滚的时候） */
  const reveal = function () {
    const sc = o.reveal;
    const a = /** @type {HTMLElement|null} */ (doc.activeElement);
    if (!sc || !a || !sc.contains(a) || sc.scrollHeight <= sc.clientHeight) return;
    const r = a.getBoundingClientRect();
    const s = sc.getBoundingClientRect();
    if (r.bottom > s.bottom - 8) sc.scrollTop += r.bottom - s.bottom + 8;
    else if (r.top < s.top + 8) sc.scrollTop -= s.top + 8 - r.top;
  };
  const fit = function () {
    if (!(kbH > 0)) return;
    const bottom = kbBottom(kbH, win);
    if (o.bottomVar) host.style.setProperty(o.bottomVar, Math.max(0, Math.round(win.innerHeight - bottom + KB_GAP)) + 'px');
    host.style.setProperty(o.maxVar, Math.max(120, Math.floor(bottom - o.top() - KB_GAP)) + 'px');
    if (o.body) o.body.scrollTop = o.body.scrollHeight;
    reveal();
  };
  let fitRaf = 0;
  const fitSoon = function () {
    if (!fitRaf) fitRaf = requestAnimationFrame(function () { fitRaf = 0; fit(); });
  };
  const set = function (/** @type {number} */ h) {
    kbH = h > 0 ? Math.round(h) : 0;
    host.style.setProperty('--sgx-kb', kbH + 'px');
    host.toggleAttribute('data-kb', kbH > 0);
    /* 先挂 data-kb 再算、再滚到底：滚动要按收窄后的正文高度算 */
    if (kbH > 0) fit();
    else {
      host.style.setProperty(o.maxVar, '');
      if (o.bottomVar) host.style.setProperty(o.bottomVar, '');
    }
    /* 键盘弹着时：可视区 resize / scroll、打字、输出变长都重算（VirtualKeyboard API 只在键盘几何变时发 geometrychange） */
    if (kbH > 0 && !vvStop) {
      const vv = win.visualViewport;
      /** @type {MutationObserver|null} */ let mo = null;
      if (vv) { vv.addEventListener('resize', fitSoon); vv.addEventListener('scroll', fitSoon); }
      host.addEventListener('input', fitSoon);
      try { if (o.body) { mo = new MutationObserver(fitSoon); mo.observe(o.body, { childList: true, subtree: true }); } } catch (e) { mo = null; }
      vvStop = function () {
        if (vv) { vv.removeEventListener('resize', fitSoon); vv.removeEventListener('scroll', fitSoon); }
        host.removeEventListener('input', fitSoon);
        if (mo) mo.disconnect();
        if (fitRaf) { cancelAnimationFrame(fitRaf); fitRaf = 0; }
      };
    } else if (!(kbH > 0) && vvStop) {
      const st = vvStop;
      vvStop = null;
      st();
    }
  };
  /** 锁住页面滚动：浏览器为露出焦点去滚页面（或别的原因滚了）就滚回原处；卡片的位置只由键盘几何定 */
  const pin = function () {
    if (unpin || !o.lockScroll) return;
    const x = win.scrollX || 0;
    const y = win.scrollY || 0;
    de.setAttribute('data-sgx-kb-lock', '');
    const back = function () { if ((win.scrollX || 0) !== x || (win.scrollY || 0) !== y) win.scrollTo(x, y); };
    win.addEventListener('scroll', back, { passive: true });
    unpin = function () {
      win.removeEventListener('scroll', back);
      de.removeAttribute('data-sgx-kb-lock');
    };
  };
  const end = function () {
    const s = kbStop;
    kbStop = null;
    kbSeen = false;
    if (s) { try { s(); } catch (e) {} }
    set(0);
    if (unpin) { const u = unpin; unpin = null; u(); }
  };
  host.addEventListener('focusin', function (e) {
    const t = /** @type {any} */ (e.target);
    if (kbStop || !o.keyboard || !o.coarse() || !t || t.tagName !== 'INPUT') return;
    kbSeen = false;
    pin();
    try {
      kbStop = o.keyboard(function (/** @type {number} */ h) {
        if (h > 0) { kbSeen = true; set(h); return; }
        /* 键盘升起过、现在收了而输入框还聚焦（系统返回 / 手势收键盘）→ 交出焦点，下次点输入框再弹 */
        const a = /** @type {any} */ (doc.activeElement);
        if (kbSeen && a && a.tagName === 'INPUT' && host.contains(a)) { a.blur(); return; }
        set(0);
      }) || null;
    } catch (err) { kbStop = null; }
  });
  host.addEventListener('focusout', function (e) {
    const n = /** @type {any} */ (e.relatedTarget);
    if (n && n.tagName === 'INPUT' && host.contains(n)) return;
    end();
  });
  return end;
}
