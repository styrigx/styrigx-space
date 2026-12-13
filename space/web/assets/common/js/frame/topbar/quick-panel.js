/**
 * @fileoverview 主站接上顶栏的导航面板 #sgx-nav、外观 #sgx-qp、AI 窗口 #sgx-ai（2026-11-04 P5-1；P4-3 PR-4b 九宫格回来、快捷面板四站同一套）。
 * 开合、互斥、磁贴点击都在共享外壳组件 topbar/panel.js（各站同一份）；这里只把主站自己的东西传进去：
 * - 状态机 modal-sheet.js；外观 setter 是设置页同一套（prefs/prefs.js，经 features.js 写同一个 localStorage key，面板和设置页互相即时同步）；
 * - 语言行（跟随系统 / 中文 / English）：prefs/prefs.js setLang 写偏好、算目标语言的同一页地址，和本页不同就关面板后 replace 过去（不留历史）；
 * - 布局行（手机 / 自动 / 桌面，P4-3 PR-4b；模式规则见 ui/layout-mode.js）；
 * - AI 窗口内容 ai/panel.js，键盘高度订阅 ui/vk.js；三档身份的轻量 whoami（account/identity/whoami.js）。
 * 浏览页不挂终端（前后台分离设计稿 v1.4 §十一第 11 条）：本文件不 import 终端与账号代码；主站 /admin/ 的入口（apps/entries/entry-space-admin.js）
 * 在 initCore 之前调 useAdmin(mountAdmin)，把管理页模块 topbar/admin.js 交进来，这时不传 whoami（三档身份跟终端身份走）。
 */
import { on as featOn } from '../../features/features.js';
import { sgxNavigate, sgxReplace } from '../../core/navigate.js';
import {
  isDark,
  palette,
  setPalette,
  DEFAULT_PALETTE,
  layoutPref,
  setLayout,
  setLang,
} from '../../prefs/prefs.js';
import { isLang } from '../../i18n/lang-path.js';
import { modalSheet } from '../../ui/modal-sheet.js';
import { mountTopbar } from './panel.js';
import { mountAiChat } from '../ai/panel.js';
import { whoami, switches } from '../account/identity/whoami.js';
import { onKeyboardHeight } from '../../ui/vk.js';

/** 管理页模块（topbar/admin.js mountAdmin）；只有管理页入口会设 @type {((ctx: any) => any)|null} */
let adminHook = null;
/** 管理页入口在 initCore 之前调：顶栏挂管理页那一套（终端、账号卡、Ctrl / ⌘ K） @param {(ctx: any) => any} f */
export function useAdmin(f) {
  adminHook = f;
}

/** 语言偏好（sgx-lang：配置里的语言；'system' / 旧版没存 = 跟随系统） @returns {string} */
function langPref() {
  let v = null;
  try { v = localStorage.getItem('sgx-lang'); } catch (e) {}
  return isLang(v) ? /** @type {string} */ (v) : 'system';
}

export function initQuickPanel() {
  /* 打磨 6.4：播放器页（/music/player/，套主站 baseof，经典脚本 music-player.js）的队列 / ⋯ 悬浮卡片要同一个状态机（同子站 topbar-host.js 挂的那个） */
  /** @type {any} */ (window).SgxModalSheet = modalSheet;
  mountTopbar({
    modalSheet,
    prefs: {
      isDark,
      palette,
      setPalette,
      DEFAULT_PALETTE,
      setLang: function (v) { return setLang(v); },
      langPref,
      layoutPref,
      setLayout,
    },
    navigate: sgxNavigate,
    replace: sgxReplace,
    ai: mountAiChat,
    whoami: adminHook ? undefined : whoami,
    /* 权限变量（v6.5.5 第 35 条）：入口按账号身份端点报的变量显示 / 隐藏（管理页也一样） */
    switches: switches,
    admin: adminHook || undefined,
    keyboard: onKeyboardHeight,
    /* 设置页（或别的标签页）改了同一项：面板开着时即时重绘 */
    subscribe: function (repaint) {
      ['palette', 'layout', 'lang'].forEach(function (id) {
        featOn(id, repaint);
      });
    },
  });
}
