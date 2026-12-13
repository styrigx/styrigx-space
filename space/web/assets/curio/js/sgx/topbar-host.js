/**
 * 奇趣接上顶栏（2026-11-04 P5-1 全大椭圆，四站同一个；标记是共享外壳 partials/common/frame/topbar.html）。
 * 开合 / 互斥 / 导航面板 / 快捷设置 / 磁贴都在共享外壳 topbar.js（四站同一套，P4-3 PR-4b）；这里把依赖传进去：
 * - 状态机 modal-sheet.js；外观写端 prefs-write.js（写 localStorage + sgx-ui cookie，同源后主站同步生效，定案第 5 条）；
 * - 语言行（跟随系统 / 中文 / English）：写偏好，实际语言变了就去语言行的 data-href（另一种语言的同一页）；布局行写 sgx-layout；
 * - 浏览页不挂终端与账号卡（前后台分离设计稿 v1.4 §十一第 11 条）：只传轻量 whoami 给三档身份（盾牌、提示符、AI 标签）；
 * - AI 窗口内容 ai.js（v6 P4 起「分享本页」磁贴随分享短链删除）。
 * 取代原来的 topbar.js（导航抽屉）、share-host.js（右圆分享）。
 */
import { mountTopbar } from '../../../common/js/frame/topbar/panel.js';
import { modalSheet } from '../../../common/js/ui/modal-sheet.js';
import { mountAiChat } from '../../../common/js/frame/ai/panel.js';
import { whoami, switches } from '../../../common/js/frame/account/identity/whoami.js';
import { onKeyboardHeight } from '../../../common/js/ui/vk.js';
import * as prefs from '../../../common/js/prefs/prefs-write.js';

function boot() {
  mountTopbar({
    modalSheet,
    prefs: {
      isDark: prefs.isDark,
      palette: prefs.palette,
      setPalette: prefs.setPalette,
      DEFAULT_PALETTE: prefs.DEFAULT_PALETTE,
      setLang: function (v) {
        prefs.setLangPref(v);
        return '';
      },
      langPref: prefs.langPref,
      layoutPref: prefs.layoutPref,
      setLayout: prefs.setLayout,
    },
    ai: mountAiChat,
    /* 三档身份（盾牌、提示符、AI 标签）的轻量 whoami；浏览页不挂终端（前后台分离设计稿 v1.4 §十一第 11 条） */
    whoami: whoami,
    /* 权限变量（v6.5.5 第 35 条）：入口按账号身份端点报的变量显示 / 隐藏 */
    switches: switches,
    keyboard: onKeyboardHeight,
  });
}
/* 页内模态窗（音乐上传 #mu-up-wrap，2026-11-14）用同一个状态机：经典脚本 curio-music.js 拿不到 import，挂到全局。
 * 本文件在 pagejs 之前同步执行，子页脚本运行时已经有了。 */
window.SgxModalSheet = modalSheet;
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
