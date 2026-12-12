/**
 * @fileoverview 2.4.0 D：VirtualKeyboard 统一封装（合并 capsule.js / page-browser.js 重复实现）。
 * - 有 VirtualKeyboard API（Chrome）：overlaysContent=true，键盘悬浮不顶页面；
 *   geometrychange → 回调键盘高度 h（CSS px，已按 visualViewport.scale 换算，同下面的无 API 分支）。
 * - 无 API：visualViewport resize/scroll → rAF 节流 → 回调估算高度。
 * 返回 disposer 数组的清理函数。
 */

/* 同时可能有多个订阅（搜索层 + 底部弹层）：引用计数，最后一个退订时才把
   overlaysContent 和 html.sgx-vk 还原，否则键盘会在整个会话里一直盖住页面。 */
let vkUsers = 0;
/** @type {boolean|null} */ let vkPrev = null;

/**
 * 订阅键盘高度变化。
 * @param {(h: number) => void} cb 键盘高度（px）变化回调
 * @param {HTMLElement} [syncEl] 无 VK API 时需要加 .sgx-kb-sync 类做 transform 跟随的元素
 * @returns {() => void} 清理函数
 */
export function onKeyboardHeight(cb, syncEl) {
  /** @type {Array<() => void>} */ const disposers = [];
  let useVK = false;
  try {
    const vk = /** @type {any} */ (navigator).virtualKeyboard;
    if (vk && 'overlaysContent' in vk) {
      if (vkUsers === 0) vkPrev = !!vk.overlaysContent;
      vk.overlaysContent = true;
      useVK = true;
    }
  } catch (e) {}
  if (useVK) {
    vkUsers++;
    document.documentElement.classList.add('sgx-vk');
    disposers.push(function () {
      vkUsers = Math.max(0, vkUsers - 1);
      if (vkUsers) return;
      document.documentElement.classList.remove('sgx-vk');
      try {
        /** @type {any} */ (navigator).virtualKeyboard.overlaysContent = !!vkPrev;
      } catch (e) {}
    });
    /* boundingRect 是 DIP（只除了浏览器缩放，不除双指 / 桌面版网页的页面缩放 visualViewport.scale）；
       回调统一给 CSS px（布局视口单位，同无 API 分支）：除以 scale。三星「桌面版网页」scale≈0.37 时不除，
       键盘只算到实际的 37%，下沿锚定的登录卡整张落到键盘后面（#585 重开，Gray 2026-12-12 20:04 录屏 4.1s） */
    const toCss = function (/** @type {number} */ h) {
      let s = 1;
      try { s = (window.visualViewport && window.visualViewport.scale) || 1; } catch (e) {}
      return s > 0 ? h / s : h;
    };
    /** @param {any} e */
    const onGeo = function (e) {
      let h = 0;
      try {
        h = (e.target && e.target.boundingRect && e.target.boundingRect.height) || 0;
      } catch (_) {}
      cb(Math.max(0, toCss(h)));
    };
    try {
      /** @type {any} */ (navigator).virtualKeyboard.addEventListener('geometrychange', onGeo);
    } catch (e) {}
    disposers.push(function () {
      try {
        /** @type {any} */ (navigator).virtualKeyboard.removeEventListener('geometrychange', onGeo);
      } catch (e) {}
    });
    /* 订阅时键盘可能已经弹出：按当前几何回调一次，而不是假定为 0 */
    let h0 = 0;
    try {
      h0 = /** @type {any} */ (navigator).virtualKeyboard.boundingRect.height || 0;
    } catch (e) {}
    cb(Math.max(0, toCss(h0)));
  } else {
    const vv = window.visualViewport;
    if (!vv) return function () {};
    if (syncEl) syncEl.classList.add('sgx-kb-sync');
    let raf = 0;
    const upd = function () {
      raf = 0;
      /* 双指放大时 visualViewport 也会变小：那不是键盘，不挪弹层（以前会把弹层顶出手指下面，2026-10-24） */
      const h = vv.scale > 1.01 ? 0 : Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      cb(h);
    };
    const sched = function () {
      if (!raf) raf = requestAnimationFrame(upd);
    };
    vv.addEventListener('resize', sched);
    vv.addEventListener('scroll', sched);
    disposers.push(function () {
      vv.removeEventListener('resize', sched);
      vv.removeEventListener('scroll', sched);
      if (raf) cancelAnimationFrame(raf);
      if (syncEl) syncEl.classList.remove('sgx-kb-sync');
    });
    sched();
  }
  let disposed = false;
  return function () {
    if (disposed) return;
    disposed = true;
    disposers.forEach(function (d) {
      try {
        d();
      } catch (e) {}
    });
  };
}

/**
 * P2-13：让底部弹层跟随键盘上移的可复用 hook。
 * 输入框聚焦时订阅键盘高度（onKeyboardHeight），弹层整体上移 h（px）；
 * 失焦或弹层关闭（<dialog> close 事件，含 Esc）时恢复原位并取消订阅。
 * @param {HTMLElement} sheetEl 要上移的弹层元素（<dialog> 或遮罩/容器 div）
 * @param {HTMLInputElement|Array<HTMLInputElement>} inputEl 触发的输入框（可多个）
 * @returns {() => void} 清理函数（解绑监听、恢复原位；供页面卸载等场景）
 */
export function followKeyboard(sheetEl, inputEl) {
  const noop = function () {};
  if (!sheetEl || !inputEl) return noop;
  const inputs = (Array.isArray(inputEl) ? inputEl : [inputEl]).filter(function (el) {
    return !!el;
  });
  if (!inputs.length) return noop;
  /** @type {(() => void)|null} */ let stopKb = null;
  const clear = function () {
    try {
      sheetEl.style.transform = '';
    } catch (e) {}
    if (stopKb) {
      try {
        stopKb();
      } catch (e2) {}
      stopKb = null;
    }
  };
  const start = function () {
    if (stopKb) return;
    try {
      stopKb = onKeyboardHeight(function (h) {
        try {
          sheetEl.style.transform = h > 0 ? 'translateY(' + Math.round(-h) + 'px)' : '';
        } catch (e) {}
      });
    } catch (e) {
      stopKb = null;
    }
  };
  const onFocus = function () {
    start();
  };
  /**
   * @param {FocusEvent} e
   */
  const onBlur = function (e) {
    /* 整个页面失焦（Samsung Pass 等系统自动填充 / 指纹窗口盖上来）不算离开输入框：
       不立刻把弹层摔回原位，交给键盘高度回调跟着键盘收起；填完焦点回来继续跟随（2026-10-24 修「窗口会跳」） */
    try {
      if (!document.hasFocus()) return;
    } catch (e3) {}
    /* 焦点在同弹层的输入框之间切换（双密码框）时不恢复 */
    try {
      const rt = e && e.relatedTarget;
      if (rt && inputs.indexOf(rt) !== -1) return;
    } catch (e2) {}
    clear();
  };
  const onClose = function () {
    clear();
  };
  inputs.forEach(function (inp) {
    inp.addEventListener('focus', onFocus);
    inp.addEventListener('blur', onBlur);
  });
  /* <dialog> 原生关闭（Esc/表单提交）也要清理 */
  let hostDlg = null;
  try {
    hostDlg = sheetEl.tagName === 'DIALOG' ? sheetEl : sheetEl.closest('dialog');
  } catch (e) {}
  if (hostDlg) hostDlg.addEventListener('close', onClose);
  /* 调用方先 focus 再挂 hook 时直接启动 */
  try {
    if (inputs.indexOf(document.activeElement) !== -1) start();
  } catch (e) {}
  return function () {
    inputs.forEach(function (inp) {
      try {
        inp.removeEventListener('focus', onFocus);
      } catch (e) {}
      try {
        inp.removeEventListener('blur', onBlur);
      } catch (e2) {}
    });
    try {
      if (hostDlg) hostDlg.removeEventListener('close', onClose);
    } catch (e3) {}
    clear();
  };
}
