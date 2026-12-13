/**
 * @fileoverview 日刻的接口路由表（公开地址 styrigx.com/daymark/api/*；路径按 API 契约 A4 daymark，SGX-API-001 §3，Gray 2026-12-08 定）：
 * /api/<路径> → src/daymark/api/<路径>.js，由 src/daymark/index.js 选用本表。
 * 路径参数写 `:名`，对应的文件名写 `[名]`（/api/quotes/:id → api/quotes/[id].js）；字面路径优先（/api/collections/reorder 不当成 :id）。
 * src/daymark/api/ 新增或删除接口文件时这里要同步，tests/workers/atlas/daymark.test.mjs 会检查两边一致。
 * 下划线开头的文件不是接口（_auth、_quotes、_rest、_store、_today）。
 * 同一文件里的 ROUTE_ACCESS 是日刻接口在本 Worker 的访问表（谁能调哪个接口；组名在账号 Worker 路由表按 product 推：daymark-manage；v6.5.5 第 29 条起没有 daymark-use）。
 * 权限不进路径（SGX-API-001 §3.3）：同一个资源只有一条路径，档位只看这张表和账号 Worker 的路由表。
 */
import { makeMatcher, trimSlash } from '../common/route-path.js';
import * as me from './api/me.js';
import * as quotes from './api/quotes.js';
import * as quote from './api/quotes/[id].js';
import * as collections from './api/collections.js';
import * as collection from './api/collections/[id].js';
import * as collectionsReorder from './api/collections/reorder.js';
import * as today from './api/today.js';
import * as days from './api/days.js';

/** @type {Map<string, Record<string, Function>>} */
export const API_ROUTES = new Map([
  ['/api/me', me],
  ['/api/quotes', quotes],
  ['/api/quotes/:id', quote],
  ['/api/collections', collections],
  ['/api/collections/:id', collection],
  ['/api/collections/reorder', collectionsReorder],
  ['/api/today', today],
  ['/api/days', days],
]);

/**
 * 访问档（一档一个守卫，见 api/_auth.js GUARDS；index.js handle 是唯一套用它们的地方）：
 * - public：谁都能调（publicRead：不拒绝、不问网关）。列表按公用 canManage() 问 action manage（= daymark-manage）：是 webmaster 回全部，否则只回对外可见的（前后台分离 v1.1 §四）；
 *   GET /api/me 回 {manage}。
 * - entry：按账号 Worker 路由表的档问 v6（没有身份 401 common.unauthorized，档不够 403 common.forbidden）：增删改、排序、设为今日 = daymark-manage；
 *   删整个专题 = root（非 root 带一次性 sudo 票）；写在 handler 里另要同源。
 * - switch（v6.5.5 第 31、36 条）：挂了权限变量的读接口（行上 switch: '<产品>.<变量>'，同账号 Worker 路由表）。守卫 common/switch.js switchGuard
 *   带不带会话都经网关问账号 Worker：不能用 → 404 common.not_found（同不存在，从不出锁卡）；变量关时放行的成员响应改成 private, no-store。
 * 匹配「方法 + 路由表路径」（参数段逐段比对，字面路径优先；结尾一个 / 当同一条）；表里没有的方法 / 路径一律 entry（fail closed）。
 * product 都是 'daymark'（同账号 Worker 路由表 /daymark/api/* 行上的 product）；公用 visibility 从命中的这一行取。
 * 改这张表 = 改谁能调接口：tests/workers/atlas/daymark.test.mjs 对整张表做快照。
 * @type {ReadonlyArray<Readonly<{method: string, path: string, access: 'public'|'entry'|'switch', product: 'daymark', switch?: string}>>}
 */
export const ROUTE_ACCESS = Object.freeze([
  { method: 'GET', path: '/api/me', access: 'public', product: 'daymark' },
  { method: 'GET', path: '/api/quotes', access: 'switch', product: 'daymark', switch: 'daymark.list' },
  { method: 'POST', path: '/api/quotes', access: 'entry', product: 'daymark' },
  { method: 'PATCH', path: '/api/quotes/:id', access: 'entry', product: 'daymark' },
  { method: 'DELETE', path: '/api/quotes/:id', access: 'entry', product: 'daymark' },
  { method: 'GET', path: '/api/collections', access: 'switch', product: 'daymark', switch: 'daymark.collections' },
  { method: 'POST', path: '/api/collections', access: 'entry', product: 'daymark' },
  { method: 'PATCH', path: '/api/collections/:id', access: 'entry', product: 'daymark' },
  { method: 'DELETE', path: '/api/collections/:id', access: 'entry', product: 'daymark' },
  { method: 'POST', path: '/api/collections/reorder', access: 'entry', product: 'daymark' },
  { method: 'GET', path: '/api/today', access: 'switch', product: 'daymark', switch: 'daymark.today' },
  { method: 'PUT', path: '/api/today', access: 'entry', product: 'daymark' },
  { method: 'GET', path: '/api/days', access: 'switch', product: 'daymark', switch: 'daymark.days' },
].map((r) => Object.freeze(r)));

const ROUTE_KEYS = new Map(ROUTE_ACCESS.map((r) => [r.method + ' ' + r.path, r]));

/** 实际路径 → 路由表路径与参数（{ pattern, params }，参数已解码）；不在表里 → null。path = 去掉 /daymark 前缀后的路径。 */
export const matchRoute = makeMatcher(API_ROUTES.keys());

/**
 * 命中的表行（不在表里 → null）。path = 去掉 /daymark 前缀后的路径。
 * @param {string} method @param {string} path
 */
export function routeOf(method, path) {
  const hit = matchRoute(path);
  const p = hit ? hit.pattern : trimSlash(String(path || ''));
  return ROUTE_KEYS.get(String(method || 'GET').toUpperCase() + ' ' + p) || null;
}

/**
 * 这个请求是哪一档（不在表里 → entry）。path = 去掉 /daymark 前缀后的路径。
 * @param {string} method @param {string} path
 * @returns {'public'|'entry'}
 */
export function accessOf(method, path) {
  const r = routeOf(method, path);
  return r ? r.access : 'entry';
}
