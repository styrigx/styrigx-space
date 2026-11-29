/**
 * 书库接上顶栏（共享外壳 partials/common/frame/topbar.html，四站同一个）。
 * 开合 / 互斥 / 导航面板 / 快捷设置 / 磁贴都在共享外壳 topbar.js；这里把依赖传进去（同日刻 assets/daymark/js/sgx/topbar-host.js）：
 * - 状态机 modal-sheet.js；外观写端 prefs-write.js（写 localStorage + sgx-ui cookie，同源后主站同步生效）；
 * - 语言行（跟随系统 / 中文 / English）：写偏好，实际语言变了就去语言行的 data-href（另一种语言的同一页）；布局行写 sgx-layout；
 * - 终端里的 v6 身份层 = identity/layer.js、账号层 = account/cmd/layer.js、账号卡片 = account/window.js（只展示）；
 * - AI 窗口内容 ai.js。
 */
import { mountTopbar } from '../../../common/js/frame/topbar/panel.js';
import { modalSheet } from '../../../common/js/ui/modal-sheet.js';
import { mountAiChat } from '../../../common/js/frame/ai/panel.js';
import { mountAccountWindow, layerFromPath } from '../../../common/js/frame/account/window.js';
import { mountAccountLayer } from '../../../common/js/frame/account/cmd/layer.js';
import { mountIdentityLayer } from '../../../common/js/frame/account/identity/layer.js';
import { whoami as identityWhoami, hasMarker as identityMarker } from '../../../common/js/frame/account/identity/api.js';
import { KEY_SPACE_PASSWORD } from '../../../common/js/core/key-names.js';
import { onKeyboardHeight } from '../../../common/js/ui/vk.js';
import * as prefs from '../../../common/js/prefs/prefs-write.js';
import * as terminal from '../../../common/js/frame/term/terminal.js';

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
    account: mountAccountWindow,
    accountTerm: mountAccountLayer,
    accountLayer: layerFromPath,
    /* v6 身份层（同主站 quick-panel.js；全站一个终端：子站终端里 su / su root / sudo / exit / lock / whoami … 同样能用） */
    identityTerm: mountIdentityLayer,
    identityWhoami: identityWhoami,
    identityMarker: identityMarker,
    /* 密码输入行的隐藏用户名（密码管理器认它；v6 su / sudo 的 Password: 行用同一个） */
    pmUser: KEY_SPACE_PASSWORD,
    /* 全站终端（Ctrl / ⌘ K、NAVIGATE「$ terminal」） */
    terminal,
    keyboard: onKeyboardHeight,
  });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
