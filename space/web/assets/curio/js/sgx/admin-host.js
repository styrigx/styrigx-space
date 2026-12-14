/**
 * /admin 奇趣页（/admin/curio/…，中文 /zh/admin/curio/…；前后台分离 v1.4 §十二）接上管理页顶栏（前后台分离设计稿 v1.4 §十一第 11 条）：
 * 同浏览页的 topbar-host.js（共享外壳 topbar/panel.js + modal-sheet.js + AI 窗口 + prefs-write.js），再把管理页模块 topbar/admin.js 交进去——
 * 终端 #sgx-term、账号卡 #sgx-acct、>_、Ctrl / ⌘ K、NAVIGATE「$ terminal」只在管理页；mountAdmin 同时挂 GUI 通行密钥单次票 window.SgxSudoPass（导入 / 导出用，account/identity/sudo-pass.js）。三档身份跟终端身份走（不传 whoami，不另问）。
 */
import { mountTopbar } from '../../../common/js/frame/topbar/panel.js';
import { mountAdmin } from '../../../common/js/frame/topbar/admin.js';
import { modalSheet } from '../../../common/js/ui/modal-sheet.js';
import { mountAiChat } from '../../../common/js/frame/ai/panel.js';
import { onKeyboardHeight } from '../../../common/js/ui/vk.js';
import * as prefs from '../../../common/js/prefs/prefs-write.js';
import { switches } from '../../../common/js/frame/account/identity/whoami.js';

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
    admin: mountAdmin,
    /* 权限变量（v6.5.5 第 35 条）：入口按账号身份端点报的变量显示 / 隐藏（管理页也一样） */
    switches: switches,
    keyboard: onKeyboardHeight,
  });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
