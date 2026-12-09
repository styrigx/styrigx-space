/**
 * @fileoverview 游戏的接口路由表（公开地址 styrigx.com/games/api/*；路径按 API 契约 A4 games，SGX-API-001 §3，Gray 2026-12-09 定）：
 * /api/<路径> → src/games/api/<路径>.js，由 src/curio/app.js 按前缀 /games 选用本表。
 * 路径参数写 `:名`，对应的文件 / 目录名写 `[名]`（/api/games/:id/cover → api/games/[id]/cover.js）。
 * src/games/api/ 新增或删除接口文件时这里要同步，tests/workers/atlas/games.test.mjs 会检查两边一致。
 * 下划线开头的文件不是接口（_rest、_store）。
 * 同一文件里的 ROUTE_ACCESS 是游戏接口在本 Worker 的访问表（谁能调哪个接口；组名在账号 Worker 路由表按 product 推：games-use / games-manage）。
 * 权限不进路径（SGX-API-001 §3.3）：同一个资源只有一条路径，档位只看这张表和账号 Worker 的路由表。
 */
import { makeMatcher, trimSlash } from '../common/route-path.js';
import * as me from './api/me.js';
import * as games from './api/games.js';
import * as game from './api/games/[id].js';
import * as gameCover from './api/games/[id]/cover.js';
import * as gamesReorder from './api/games/reorder.js';

/** @type {Map<string, Record<string, Function>>} */
export const API_ROUTES = new Map([
  ['/api/me', me],
  ['/api/games', games],
  ['/api/games/reorder', gamesReorder],
  ['/api/games/:id', game],
  ['/api/games/:id/cover', gameCover],
]);

/**
 * 访问档（一档一个守卫，见 curio/api/_auth.js GUARDS，curio/app.js 套用）：
 * - public：谁都能调（不拒绝、不问网关）。游戏列表、封面（私密行与私密封面按公用 canSeePrivate / privateNotFound 问 action private = games-use）；
 *   GET /api/me 按 action private / manage 回 {use, manage}。
 * - entry：按账号 Worker 路由表的档问 v6（没有身份 401 common.unauthorized，档不够 403 common.forbidden）：增改删、排序、换 / 删封面 = games-manage；
 *   写在 handler 里另要同源。
 * 匹配「方法 + 路由表路径」（参数段逐段比对，字面路径优先；结尾一个 / 当同一条）；表里没有的方法 / 路径一律 entry（fail closed）。
 * product 都是 'games'（同账号 Worker 路由表 /games/api/* 行上的 product）；公用 visibility 从命中的这一行取。
 * 改这张表 = 改谁能调接口：tests/workers/atlas/games.test.mjs 对整张表做快照。
 * @type {ReadonlyArray<Readonly<{method: string, path: string, access: 'public'|'entry', product: 'games'}>>}
 */
export const ROUTE_ACCESS = Object.freeze([
  { method: 'GET', path: '/api/me', access: 'public', product: 'games' },
  { method: 'GET', path: '/api/games', access: 'public', product: 'games' },
  { method: 'POST', path: '/api/games', access: 'entry', product: 'games' },
  { method: 'POST', path: '/api/games/reorder', access: 'entry', product: 'games' },
  { method: 'PATCH', path: '/api/games/:id', access: 'entry', product: 'games' },
  { method: 'DELETE', path: '/api/games/:id', access: 'entry', product: 'games' },
  { method: 'GET', path: '/api/games/:id/cover', access: 'public', product: 'games' },
  { method: 'PUT', path: '/api/games/:id/cover', access: 'entry', product: 'games' },
  { method: 'DELETE', path: '/api/games/:id/cover', access: 'entry', product: 'games' },
].map((r) => Object.freeze(r)));

const ROUTE_KEYS = new Map(ROUTE_ACCESS.map((r) => [r.method + ' ' + r.path, r]));

/** 实际路径 → 路由表路径与参数（{ pattern, params }，参数已解码）；不在表里 → null。path = 去掉 /games 前缀后的路径。 */
export const matchRoute = makeMatcher(API_ROUTES.keys());

/**
 * 命中的表行（不在表里 → null）。path = 去掉 /games 前缀后的路径。
 * @param {string} method @param {string} path
 */
export function routeOf(method, path) {
  const hit = matchRoute(path);
  const p = hit ? hit.pattern : trimSlash(String(path || ''));
  return ROUTE_KEYS.get(String(method || 'GET').toUpperCase() + ' ' + p) || null;
}

/**
 * 这个请求是哪一档（不在表里 → entry）。path = 去掉 /games 前缀后的路径。
 * @param {string} method @param {string} path
 * @returns {'public'|'entry'}
 */
export function accessOf(method, path) {
  const r = routeOf(method, path);
  return r ? r.access : 'entry';
}
