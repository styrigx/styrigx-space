/**
 * @fileoverview 页面入口：/admin/（中文 /zh/admin/；前后台分离 v1.2 §六）= 管理页顶栏（topbar/admin.js：终端、账号卡、Ctrl / ⌘ K，设计稿 v1.4 §十一第 11 条）
 * + 公共 core + 页面模块（apps/space.js）+ 锁（apps/admin-gate.js：没登录的骨架就是登录页——登录卡在 topbar/admin.js 挂，GUI 登录后重载当前 URL；管理页 GUI 登录设计稿 v1.1）。
 */
import { useAdmin } from '../../topbar/quick-panel.js';
import { mountAdmin } from '../../topbar/admin.js';
import { initCore } from '../core.js';
import { mountSpace } from '../space.js';
import { mountAdminGate } from '../admin-gate.js';
useAdmin(mountAdmin);
mountSpace();
initCore();
mountAdminGate(document, window);
