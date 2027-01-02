/**
 * @fileoverview 管理页的两个文档事件（前后台分离设计稿 v1.4 §十一第 11 条起只在管理页；管理页 GUI 登录设计稿 v1.1 §五、§七）：
 * - SUDO_EVENT（sgx:sudo）只剩 sudo 票这一条路：detail.line（如 /admin 删专题的 sudo daymark collection rm <id>）——终端预填这一行，页面标记不动；
 *   topbar/admin.js 接。没有 line 的那一路（未登录骨架唤终端、预填 `su `）随锁屏终端退役（GUI 登录设计稿 §七）。
 * - EXPIRED_EVENT（sgx:expired）：管理页接口回 401（会话在页面上过期，daymark/js/dm-lib.js、curio/js/cu-lib.js 管理页模式）——管理页顶栏（topbar/admin.js）接：
 *   关终端、写 sessionStorage 一次性标记、跳同语言登录页 ?next=，登录页卡顶一行「会话已过期，请重新登录」（管理页 GUI 登录设计稿 v1.2 §十二 12.5、12.14 第 4 条：
 *   标记不进 URL、网关不注入，同 §十 第 6 条的本意）。
 * 浏览页不挂终端与登录卡、不发这两个事件：接口 401 改发 window 'sgx:session' { ok: false, live: true }，顶栏三档身份降回访客。
 * 子站的 IIFE 脚本（daymark dm-lib.js）直接写同样的字符串。
 */

/** document 上的事件名：sudo 票（detail.line 必填） */
export const SUDO_EVENT = 'sgx:sudo';

/** document 上的事件名：管理页会话在页面上过期（接口 401） */
export const EXPIRED_EVENT = 'sgx:expired';
