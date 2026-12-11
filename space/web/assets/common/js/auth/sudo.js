/**
 * @fileoverview 管理页「要进站」的出口（前后台分离设计稿 v1.4 §十一第 11 条起只在管理页）：/admin 未登录骨架（apps/admin-gate.js）、
 * /admin 日刻接口回 401（daymark/js/dm-lib.js 管理页模式）都只发这一个事件；topbar/admin.js 接它：打开终端、预填 `su `。
 * detail.line（sudo 票，如 /admin 删专题的 sudo daymark collection rm <id>）：终端预填这一行，页面标记不动。
 * 浏览页不挂终端、不发这个事件：接口 401 改发 window 'sgx:session' { ok: false, live: true }，顶栏三档身份降回访客。
 * 子站的 IIFE 脚本（daymark dm-lib.js）直接写同一个字符串。
 */

/** document 上的事件名 */
export const SUDO_EVENT = 'sgx:sudo';

/**
 * 请人进站：打开终端并预填 su （v6 割接）。line 给了 = 已登录、只是这一件要 sudo 票：终端预填这一行，页面标记不改成 locked。
 * @param {Document} [doc] @param {string} [line]
 */
export function askSudo(doc, line) {
  const d = doc || document;
  try { d.dispatchEvent(line ? new CustomEvent(SUDO_EVENT, { detail: { line: line } }) : new CustomEvent(SUDO_EVENT)); } catch (e) {}
}
