/**
 * @fileoverview 奇趣的接口路由表（公开地址 styrigx.com/curio/api/*；路径按 API 契约 A4 curio，SGX-API-001 §3，Gray 2026-12-08 定）：
 * /api/<路径> → src/curio/api/<路径>.js，由 src/curio/app.js 按前缀 /curio 选用本表。
 * 路径参数写 `:名`，对应的文件 / 目录名写 `[名]`（/api/links/:id/icon → api/links/[id]/icon.js）；字面路径优先（/api/links/export 不当成 :id）。
 * src/curio/api/ 新增或删除接口文件时这里要同步，tests/workers/atlas/curio.test.mjs 会检查两边一致。
 * 下划线开头的文件不是接口（_auth、_lib、_rest、_store、_netscape、_preview、_image）；
 * 其中 _auth、_image、_lib 的 isSameOrigin 音乐也用（src/music/api/）。
 * 同一文件里的 ROUTE_ACCESS 是奇趣接口在本 Worker 的访问表（谁能调哪个接口；组名在账号 Worker 路由表按 product 推：curio-manage；v6.5.5 第 29 条起没有 curio-use）。
 * 权限不进路径（SGX-API-001 §3.3）：同一个资源只有一条路径，档位只看这张表和账号 Worker 的路由表。
 */
import { makeMatcher, trimSlash } from '../common/route-path.js';
import * as me from './api/me.js';
import * as categories from './api/categories.js';
import * as category from './api/categories/[id].js';
import * as categoriesReorder from './api/categories/reorder.js';
import * as links from './api/links.js';
import * as link from './api/links/[id].js';
import * as linkIcon from './api/links/[id]/icon.js';
import * as linksReorder from './api/links/reorder.js';
import * as linksExport from './api/links/export.js';
import * as linksImport from './api/links/import.js';
import * as previews from './api/previews.js';

/** @type {Map<string, Record<string, Function>>} */
export const API_ROUTES = new Map([
  ['/api/me', me],
  ['/api/categories', categories],
  ['/api/categories/:id', category],
  ['/api/categories/reorder', categoriesReorder],
  ['/api/links', links],
  ['/api/links/:id', link],
  ['/api/links/:id/icon', linkIcon],
  ['/api/links/reorder', linksReorder],
  ['/api/links/export', linksExport],
  ['/api/links/import', linksImport],
  ['/api/previews', previews],
]);

/**
 * 访问档（一档一个守卫，见 app.js；/curio 前缀用回信封的守卫）：
 * - public：谁都能调（不拒绝、不问网关）。GET /api/me 按 action manage 回 {manage, curio.links, curio.icon}（v6.5.5 第 37 条）。
 *   列表（switch 档，见下）按公用 canManage 问 action manage（= curio-manage，v6.5.5 第 30 条）：成员拿全部、每条带 use，访客只拿对外可见的（use 规则，前后台分离 v1.4 §三、§十二）；
 *   图标对外不可见时按 canSeePrivate 问 action private（同 = curio-manage），看不到 = 404，同不存在。
 * - entry：按账号 Worker 路由表的档问 v6（没有身份 401 common.unauthorized，档不够 403 common.forbidden）：增删改、排序、抓预览 = curio-manage；
 *   导出、导入 = root（非 root 带一次性 sudo 票）；写在 handler 里另要同源。
 * - switch（v6.5.5 第 31、36 条）：挂了权限变量的读接口（行上 switch: '<产品>.<变量>'，同账号 Worker 路由表）。守卫 common/switch.js switchGuard
 *   带不带会话都经网关问账号 Worker：不能用 → 404 common.not_found（同不存在，从不出锁卡）；变量关时放行的成员响应改成 private, no-store。
 * 匹配「方法 + 路由表路径」（参数段逐段比对，字面路径优先；结尾一个 / 当同一条）；表里没有的方法 / 路径一律 entry（fail closed）。
 * product 都是 'curio'（同账号 Worker 路由表 /curio/api/* 行上的 product）；公用 visibility 从命中的这一行取。
 * 改这张表 = 改谁能调接口：tests/workers/atlas/curio.test.mjs 对整张表做快照。
 * @type {ReadonlyArray<Readonly<{method: string, path: string, access: 'public'|'entry'|'switch', product: 'curio', switch?: string}>>}
 */
export const ROUTE_ACCESS = Object.freeze([
  { method: 'GET', path: '/api/me', access: 'public', product: 'curio' },
  { method: 'GET', path: '/api/categories', access: 'switch', product: 'curio', switch: 'curio.links' },
  { method: 'POST', path: '/api/categories', access: 'entry', product: 'curio' },
  { method: 'PATCH', path: '/api/categories/:id', access: 'entry', product: 'curio' },
  { method: 'DELETE', path: '/api/categories/:id', access: 'entry', product: 'curio' },
  { method: 'POST', path: '/api/categories/reorder', access: 'entry', product: 'curio' },
  { method: 'GET', path: '/api/links', access: 'switch', product: 'curio', switch: 'curio.links' },
  { method: 'POST', path: '/api/links', access: 'entry', product: 'curio' },
  { method: 'PATCH', path: '/api/links/:id', access: 'entry', product: 'curio' },
  { method: 'DELETE', path: '/api/links/:id', access: 'entry', product: 'curio' },
  { method: 'GET', path: '/api/links/:id/icon', access: 'switch', product: 'curio', switch: 'curio.icon' },
  { method: 'POST', path: '/api/links/reorder', access: 'entry', product: 'curio' },
  { method: 'GET', path: '/api/links/export', access: 'entry', product: 'curio' },
  { method: 'POST', path: '/api/links/import', access: 'entry', product: 'curio' },
  { method: 'POST', path: '/api/previews', access: 'entry', product: 'curio' },
].map((r) => Object.freeze(r)));

const ROUTE_KEYS = new Map(ROUTE_ACCESS.map((r) => [r.method + ' ' + r.path, r]));

/** 实际路径 → 路由表路径与参数（{ pattern, params }，参数已解码）；不在表里 → null。path = 去掉 /curio 前缀后的路径。 */
export const matchRoute = makeMatcher(API_ROUTES.keys());

/**
 * 命中的表行（不在表里 → null）。path = 去掉 /curio 前缀后的路径。
 * @param {string} method @param {string} path
 */
export function routeOf(method, path) {
  const hit = matchRoute(path);
  const p = hit ? hit.pattern : trimSlash(String(path || ''));
  return ROUTE_KEYS.get(String(method || 'GET').toUpperCase() + ' ' + p) || null;
}

/**
 * 这个请求是哪一档（不在表里 → entry）。path = 去掉 /curio 前缀后的路径。
 * @param {string} method @param {string} path
 * @returns {'public'|'entry'}
 */
export function accessOf(method, path) {
  const r = routeOf(method, path);
  return r ? r.access : 'entry';
}
