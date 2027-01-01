/**
 * @fileoverview 页面入口：/admin/（中文 /zh/admin/；前后台分离 v1.2 §六）与独立登录页 /admin/login/（中文 /zh/admin/login/；管理页 GUI 登录设计稿 v1.2 §十二）
 * = 管理页顶栏（topbar/admin.js：终端、账号卡、Ctrl / ⌘ K，设计稿 v1.4 §十一第 11 条；登录页上的登录卡也由它挂）+ 公共 core + 页面模块（apps/space.js）。
 * 没登录的人由网关 302 到登录页（12.3），管理页本身不再以 locked 骨架出现，原来等登录后重载的 apps/admin-gate.js 已删（12.11）。
 */
import { useAdmin } from '../../topbar/quick-panel.js';
import { mountAdmin } from '../../topbar/admin.js';
import { initCore } from '../core.js';
import { mountSpace } from '../space.js';
useAdmin(mountAdmin);
mountSpace();
initCore();
