/**
 * @fileoverview 页面入口：/admin/（中文 /zh/admin/；前后台分离 v1.2 §六）= 公共 core + 页面模块（apps/space.js）+ 锁（apps/admin-gate.js：没登录不取数据、唤起锁屏、解锁后重载）。
 */
import { initCore } from '../core.js';
import { mountSpace } from '../space.js';
import { mountAdminGate } from '../admin-gate.js';
mountSpace();
initCore();
mountAdminGate(document, window);
