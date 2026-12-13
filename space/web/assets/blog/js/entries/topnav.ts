// 顶栏（2026-11-04 P5-1 全大椭圆，各站同一个，标记 partials/common/frame/topbar.html）：NAVIGATE / 外观 / AI 窗口 / 音乐 / 盾牌徽章（浏览页，不挂终端）。
// 文章页阅读进度不在这里：2026-11-15 R-10 起画在共享外壳的顶栏底边滑页进度条上（panel.js mountProgress 按 #article-start 正文区间算）。
// 开合 / 互斥 / 两页 / 磁贴都在共享外壳 topbar.js；这里把状态机、外观写端、AI 内容、分享传进去。整页跳转，末尾的 initTopbar() 直接初始化。
import { mountTopbar } from '../../../common/js/frame/topbar/panel.js';
import { modalSheet } from '../../../common/js/ui/modal-sheet.js';
import { mountAiChat } from '../../../common/js/frame/ai/panel.js';
import { onKeyboardHeight } from '../../../common/js/ui/vk.js';
import * as prefs from '../../../common/js/prefs/prefs-write.js';
import { whoami, switches } from '../../../common/js/frame/account/identity/whoami.js';

function initTopbar() {
  const r = document.querySelector<HTMLElement>('[data-sgx-topbar-root]');
  if (!r || r.dataset.sgxReady === 'true') return;
  r.dataset.sgxReady = 'true';

  /* 快捷面板 + AI 窗口（共享外壳 topbar.js）：外观写端 prefs-write.js（写 localStorage + sgx-ui cookie，同源后主站同步生效）；
     语言行写偏好，实际语言变了就去 data-href（另一种语言的同一页）；布局行写 sgx-layout（四站同一套快捷面板，PR-4b） */
  mountTopbar({
    modalSheet,
    prefs: {
      isDark: prefs.isDark,
      palette: prefs.palette,
      setPalette: prefs.setPalette,
      DEFAULT_PALETTE: prefs.DEFAULT_PALETTE,
      setLang: (v: 'system' | 'zh' | 'en') => {
        prefs.setLangPref(v);
        return '';
      },
      langPref: prefs.langPref,
      layoutPref: prefs.layoutPref,
      setLayout: prefs.setLayout,
    },
    ai: mountAiChat,
    /* 三档身份（盾牌、提示符、AI 标签）的轻量 whoami；博客是浏览页，不挂终端（前后台分离设计稿 v1.4 §十一第 11 条） */
    whoami,
    /* 权限变量（v6.5.5 第 35 条）：入口按账号身份端点报的变量显示 / 隐藏 */
    switches,
    keyboard: onKeyboardHeight,
  });
}

initTopbar();
