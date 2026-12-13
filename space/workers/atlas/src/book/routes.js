/**
 * @fileoverview 书库的接口路由表（公开地址 styrigx.com/book/api/*；设计稿 space-tasks「2026-11-28 书库并入 space 设计稿-v1.0」；
 * 路径按 API 契约 A4 book，SGX-API-001 §3，Gray 2026-12-08 定）：/api/<路径> → src/book/api/<路径>.js，由 src/book/app.js 按前缀 /book 选用本表。
 * 路径参数写 `:名`，对应的文件 / 目录名写 `[名]`（/api/books/:id/file → api/books/[id]/file.js）；字面路径优先（/api/books/count 不当成 :id）。
 * src/book/api/ 新增或删除接口文件时这里要同步，tests/workers/atlas/book.test.mjs 会检查两边一致。
 * 下划线开头的文件不是接口（_lib、uploads/_sessions）。
 * 同一文件里的 ROUTE_ACCESS 是书库接口在本 Worker 的访问表（谁能调哪个接口；组名在账号 Worker 路由表按 product 推：book-manage；v6.5.5 第 29 条起没有 book-use）。
 * 权限不进路径（SGX-API-001 §3.3）：同一个资源只有一条路径，档位只看这张表和账号 Worker 的路由表。
 */
import { makeMatcher, trimSlash } from '../common/route-path.js';
import * as status from './api/status.js';
import * as me from './api/me.js';
import * as books from './api/books.js';
import * as booksCount from './api/books/count.js';
import * as book from './api/books/[id].js';
import * as bookFile from './api/books/[id]/file.js';
import * as bookCover from './api/books/[id]/cover.js';
import * as bookProgress from './api/books/[id]/progress.js';
import * as covers from './api/covers.js';
import * as coversBackfill from './api/covers/backfill.js';
import * as uploads from './api/uploads.js';
import * as uploadPart from './api/uploads/[id]/parts/[n].js';
import * as uploadComplete from './api/uploads/[id]/complete.js';
import * as uploadAbort from './api/uploads/[id]/abort.js';

/** @type {Map<string, Record<string, Function>>} */
export const API_ROUTES = new Map([
  ['/api/status', status],
  ['/api/me', me],
  ['/api/books', books],
  ['/api/books/count', booksCount],
  ['/api/books/:id', book],
  ['/api/books/:id/file', bookFile],
  ['/api/books/:id/cover', bookCover],
  ['/api/books/:id/progress', bookProgress],
  ['/api/covers', covers],
  ['/api/covers/backfill', coversBackfill],
  ['/api/uploads', uploads],
  ['/api/uploads/:id/parts/:n', uploadPart],
  ['/api/uploads/:id/complete', uploadComplete],
  ['/api/uploads/:id/abort', uploadAbort],
]);

/**
 * 访问档（同 src/daymark/routes.js：一档一个守卫，见 app.js GUARDS）：
 * - public：谁都能调（不拒绝、不问网关）。书目 / 文件 / 封面的私密书按公用 canSeePrivate / privateNotFound 问 action private（= book-manage，v6.5.5 第 30 条），
 *   看不到的私密书 = 404，同不存在；GET /api/me 按 action private / manage 回 {use, manage}；状态接口完全公开。
 * - entry：按账号 Worker 路由表的档问 v6（没有身份 401 common.unauthorized，档不够 403 common.forbidden）：阅读进度 = book-manage（D4，处理器只读写自己的 uid）；
 *   计数、改 / 删一本、封面上传与补封面、分片上传 = book-manage；写在 handler 里另要同源。
 * - switch（v6.5.5 第 31、36 条）：挂了权限变量的读接口（行上 switch: '<产品>.<变量>'，同账号 Worker 路由表）。守卫 common/switch.js switchGuard
 *   带不带会话都经网关问账号 Worker：不能用 → 404 common.not_found（同不存在，从不出锁卡）；变量关时放行的成员响应改成 private, no-store。
 * 匹配「方法 + 路由表路径」（参数段逐段比对，字面路径优先；结尾一个 / 当同一条）；表里没有的方法 / 路径一律 entry（fail closed）。
 * product 都是 'book'（同账号 Worker 路由表 /book/api/* 行上的 product）；公用 visibility 从命中的这一行取。
 * 改这张表 = 改谁能调接口：tests/workers/atlas/book.test.mjs 对整张表做快照。
 * @type {ReadonlyArray<Readonly<{method: string, path: string, access: 'public'|'entry'|'switch', product: 'book', switch?: string}>>}
 */
export const ROUTE_ACCESS = Object.freeze([
  { method: 'GET', path: '/api/status', access: 'public', product: 'book' },
  { method: 'GET', path: '/api/me', access: 'public', product: 'book' },
  { method: 'GET', path: '/api/books', access: 'switch', product: 'book', switch: 'book.catalog' },
  { method: 'GET', path: '/api/books/count', access: 'entry', product: 'book' },
  { method: 'PATCH', path: '/api/books/:id', access: 'entry', product: 'book' },
  { method: 'DELETE', path: '/api/books/:id', access: 'entry', product: 'book' },
  { method: 'GET', path: '/api/books/:id/file', access: 'switch', product: 'book', switch: 'book.read' },
  { method: 'GET', path: '/api/books/:id/cover', access: 'switch', product: 'book', switch: 'book.cover' },
  { method: 'GET', path: '/api/books/:id/progress', access: 'entry', product: 'book' },
  { method: 'PUT', path: '/api/books/:id/progress', access: 'entry', product: 'book' },
  { method: 'POST', path: '/api/covers', access: 'entry', product: 'book' },
  { method: 'POST', path: '/api/covers/backfill', access: 'entry', product: 'book' },
  { method: 'POST', path: '/api/uploads', access: 'entry', product: 'book' },
  { method: 'PUT', path: '/api/uploads/:id/parts/:n', access: 'entry', product: 'book' },
  { method: 'POST', path: '/api/uploads/:id/complete', access: 'entry', product: 'book' },
  { method: 'POST', path: '/api/uploads/:id/abort', access: 'entry', product: 'book' },
].map((r) => Object.freeze(r)));

const ROUTE_KEYS = new Map(ROUTE_ACCESS.map((r) => [r.method + ' ' + r.path, r]));

/** 实际路径 → 路由表路径与参数（{ pattern, params }，参数已解码）；不在表里 → null。path = 去掉 /book 前缀后的路径。 */
export const matchRoute = makeMatcher(API_ROUTES.keys());

/**
 * 命中的表行（不在表里 → null）。path = 去掉 /book 前缀后的路径。
 * @param {string} method @param {string} path
 */
export function routeOf(method, path) {
  const hit = matchRoute(path);
  const p = hit ? hit.pattern : trimSlash(String(path || ''));
  return ROUTE_KEYS.get(String(method || 'GET').toUpperCase() + ' ' + p) || null;
}

/**
 * 这个请求是哪一档（不在表里 → entry）。path = 去掉 /book 前缀后的路径。
 * @param {string} method @param {string} path
 * @returns {'public'|'entry'}
 */
export function accessOf(method, path) {
  const r = routeOf(method, path);
  return r ? r.access : 'entry';
}
