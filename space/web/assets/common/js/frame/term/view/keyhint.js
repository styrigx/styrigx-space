/**
 * @fileoverview 终端窗口底部的按键提示行（Gray 2026-11-09 细节 1）：一行淡灰等宽小字，跟着终端状态换，
 * 例如命令行「enter 执行 · esc 关闭」、选择「[n] 选择 · enter 默认项 · esc 返回 · ^C 退出」。
 * 触屏不显示按键文字，换成一排附加键 esc tab ↑ ↓ ^C ^L（终端触屏附加键设计稿 v1.2；键位随状态变，§四），esc = 这个状态的退出路径——每个终端状态都要有出口（Gray 2026-11-09）。
 * 真收到一次物理键盘的 keydown，键排这次打开里收起（§五，逻辑在 input-line.js）。
 *
 * 用在锁屏、盾牌（shell/space/term.js 的宿主）和账号下拉（account/term.js）。主页 / 抽屉终端（term/terminal.js）和 AI 窗口（ai/panel.js）
 * 只许 import term/**，各自画几行，英文底同用 term/core/strings.js 的 KH_EN；文案同一张表：#sgx-i18n-frame 的 kh 节（data/common/frame/i18n/<语言>.yaml，缺键回退英文）。
 *
 * 读屏：按键文字是装饰（aria-hidden）；键排是 role=toolbar 里的真按钮（名字走 kh 节 *Aria，键面字 aria-hidden）。
 */
import { KH_EN, frameSection } from '../core/strings.js';

/** 英文底（源文本）：终端统一 T1 起放在 term/core/strings.js，这里转出 */
export { KH_EN };

/**
 * #sgx-i18n-frame 的 kh 节叠在英文上
 * @param {Document} [doc] @returns {Record<string, string>}
 */
export function khStrings(doc) {
  return Object.assign({}, KH_EN, frameSection(doc, 'kh'));
}

/**
 * 输入行模式 → 提示键（space/term.js、account/term.js 的 mode）。cmd 由宿主按层给（cmd / cmdLayer / cmdDrawer），返回 '' = 不显示
 * @param {string} mode @param {string} cmdKey @param {boolean} [busyCancel] @returns {string}
 */
export function khKeyFor(mode, cmdKey, busyCancel) {
  if (mode === 'cmd') return cmdKey;
  if (mode === 'pick') return 'pick';
  if (mode === 'pkname') return 'name';
  if (mode === 'busy') return busyCancel ? 'busy' : '';
  if (mode === 'done') return '';
  return 'secret';
}

/** 触屏键排的键（终端触屏附加键设计稿 v1.2 §一）：顺序即显示顺序；键面字不翻译 */
export const KH_KEYS = Object.freeze(['esc', 'tab', 'up', 'down', 'cc', 'cl']);
/** 键面字 */
export const KH_FACE = Object.freeze({ esc: 'esc', tab: 'tab', up: '↑', down: '↓', cc: '^C', cl: '^L' });

/**
 * 输入行模式 → 触屏键排要显示的键（设计稿 §四；身份、路径只改提示符，不改键位）。[] = 整行隐藏
 * @param {string} mode @param {boolean} [busyCancel] @returns {string[]}
 */
export function khKeysFor(mode, busyCancel) {
  if (mode === 'cmd') return KH_KEYS.slice();
  if (mode === 'pick') return ['esc'];
  if (mode === 'busy') return busyCancel ? ['cc'] : [];
  if (mode === 'done') return [];
  /* 起名（pkname）与秘密输入（pw / rkey / newpw / newpw2 / suburl） */
  return ['esc', 'cc'];
}

/** 触屏（没有精确指针）：同 space/term.js focusIn 的判断；每次现读（平板接上鼠标后主指针可能变 fine，§七） */
export function isTouch() {
  try { return !window.matchMedia('(pointer: fine)').matches; } catch (e) { return false; }
}

/**
 * 把一个 <p class="sgx-kh"> 接上。set(key, keys)：
 * - 桌面（精确指针）：显示 key 对应的按键文字（'' = 整行隐藏），同以前一字不改；
 * - 触屏：显示 keys 这一排按钮（[] = 整行隐藏；设计稿 §二、§六）。按钮 pointerdown 不夺焦点（软键盘不收），动作在 click（读屏 / 键盘也能触发），按下调 onKey(键名)。
 * 触屏原来的「‹ 返回」由键排的 esc 承担（pager 与 AI 窗口自己的「‹ 返回」不动）。
 * @param {HTMLElement} el
 * @param {{ onKey: (name: string) => void, str?: Record<string, string>, touch?: () => boolean }} o
 */
export function mountKeyHint(el, o) {
  const doc = el.ownerDocument || document;
  const S = o.str || khStrings(doc);
  const touch = o.touch || isTouch;
  el.textContent = '';
  const text = doc.createElement('span');
  text.className = 'sgx-kh-k';
  text.setAttribute('aria-hidden', 'true');
  text.setAttribute('translate', 'no');
  el.appendChild(text);
  /** 现在画着的键（'a,b,c'），不变就不重画（焦点、按下态不丢） */
  let drawn = '';
  /** @param {string} name */
  function keyBtn(name) {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = 'sgx-kh-key';
    b.setAttribute('data-kh-key', name);
    b.setAttribute('aria-label', S[name + 'Aria'] || name);
    b.setAttribute('translate', 'no');
    const f = doc.createElement('span');
    f.setAttribute('aria-hidden', 'true');
    f.textContent = /** @type {Record<string, string>} */ (KH_FACE)[name] || name;
    b.appendChild(f);
    return b;
  }
  /** @param {string[]} keys */
  function paintKeys(keys) {
    const sig = keys.join(',');
    if (sig === drawn) return;
    drawn = sig;
    Array.prototype.slice.call(el.querySelectorAll('[data-kh-key]')).forEach(function (/** @type {Element} */ b) { b.remove(); });
    keys.forEach(function (k) { el.appendChild(keyBtn(k)); });
  }
  /* 点按钮不夺输入框焦点（软键盘不收）；原来没焦点也不会因为按一下去抢（§三） */
  const keep = function (/** @type {Event} */ e) {
    const t = /** @type {Element|null} */ (e.target);
    if (t && t.closest && t.closest('[data-kh-key]')) e.preventDefault();
  };
  el.addEventListener('pointerdown', keep);
  /* 鼠标（平板接鼠标、桌面模拟）：焦点在 mousedown 的默认动作里移，这里也拦 */
  el.addEventListener('mousedown', keep);
  el.addEventListener('click', function (e) {
    const t = /** @type {Element|null} */ (e.target);
    const b = t && t.closest ? t.closest('[data-kh-key]') : null;
    if (!b) return;
    e.preventDefault();
    e.stopPropagation();
    o.onKey(b.getAttribute('data-kh-key') || '');
  });
  /** @param {string} key @param {string[]} [keys] */
  function set(key, keys) {
    const list = keys || [];
    if (touch()) {
      text.textContent = '';
      paintKeys(list);
      el.classList.add('sgx-kh--keys');
      el.setAttribute('role', 'toolbar');
      el.setAttribute('aria-label', S.keysAria);
      el.hidden = !list.length;
      return;
    }
    paintKeys([]);
    el.classList.remove('sgx-kh--keys');
    el.removeAttribute('role');
    el.removeAttribute('aria-label');
    text.textContent = (key && S[key]) || '';
    el.hidden = !text.textContent;
  }
  return { set: set, el: el };
}
