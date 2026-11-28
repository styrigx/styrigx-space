/**
 * @fileoverview 书库的接口路由表（公开地址 styrigx.com/book/api/*；设计稿 space-tasks「2026-11-28 书库并入 space 设计稿-v1.0」）：
 * /api/<路径> → src/book/api/<路径>.js，由 src/book/app.js 按前缀 /book 选用本表。
 * src/book/api/ 新增或删除接口文件时这里要同步，tests/workers/atlas-core/book.test.mjs 会检查两边一致。
 * 下划线开头的文件不是接口（_lib、admin/upload/_sessions）。
 * 同一文件里的 ROUTE_ACCESS 是书库接口在本 Worker 的访问表（谁能调哪个接口；组名在账号 Worker 路由表按 product 推：book-use / book-manage）。
 */
import * as adminBook from './api/admin/book.js';
import * as adminBooks from './api/admin/books.js';
import * as adminBackfillCovers from './api/admin/books/backfill-covers.js';
import * as adminCover from './api/admin/cover.js';
import * as uploadAbort from './api/admin/upload/abort.js';
import * as uploadComplete from './api/admin/upload/complete.js';
import * as uploadInit from './api/admin/upload/init.js';
import * as uploadPart from './api/admin/upload/part.js';
import * as books from './api/books.js';
import * as cover from './api/cover.js';
import * as file from './api/file.js';
import * as privateBooks from './api/private/books.js';
import * as privateCover from './api/private/cover.js';
import * as privateFile from './api/private/file.js';
import * as privateMe from './api/private/me.js';
import * as privateProgress from './api/private/progress.js';
import * as shelf from './api/shelf.js';
import * as shelfCover from './api/shelf/cover.js';
import * as status from './api/status.js';

/** @type {Map<string, Record<string, Function>>} */
export const API_ROUTES = new Map([
  ['/api/admin/book', adminBook],
  ['/api/admin/books', adminBooks],
  ['/api/admin/books/backfill-covers', adminBackfillCovers],
  ['/api/admin/cover', adminCover],
  ['/api/admin/upload/abort', uploadAbort],
  ['/api/admin/upload/complete', uploadComplete],
  ['/api/admin/upload/init', uploadInit],
  ['/api/admin/upload/part', uploadPart],
  ['/api/books', books],
  ['/api/cover', cover],
  ['/api/file', file],
  ['/api/private/books', privateBooks],
  ['/api/private/cover', privateCover],
  ['/api/private/file', privateFile],
  ['/api/private/me', privateMe],
  ['/api/private/progress', privateProgress],
  ['/api/shelf', shelf],
  ['/api/shelf/cover', shelfCover],
  ['/api/status', status],
]);

/**
 * 访问档（同 src/daymark/routes.js：一档一个守卫，见 app.js GUARDS）：
 * - public：谁都能调（不拒绝、不问网关）。书目 / 封面 / 文件 / 书单的私密书按公用 canSeePrivate / privateNotFound 问 action private（= book-use），
 *   看不到的私密书 = 404，同不存在；状态接口完全公开。
 * - entry：按账号 Worker 路由表的档问 v6（没有身份 401 unauthorized，档不够 403 forbidden）：/api/private/*（读私密书、阅读进度）= book-use，
 *   /api/admin/*（上传、编辑、删除、改可见性、补封面）= book-manage；写在 handler 里另要同源。
 * 精确匹配「方法 + 路由表路径」（结尾一个 / 当同一条）；表里没有的方法 / 路径一律 entry（fail closed）。
 * product 都是 'book'（同账号 Worker 路由表 /book/api/* 行上的 product）；公用 visibility 从命中的这一行取。
 * 改这张表 = 改谁能调接口：tests/workers/atlas-core/book.test.mjs 对整张表做快照。
 * @type {ReadonlyArray<Readonly<{method: string, path: string, access: 'public'|'entry', product: 'book'}>>}
 */
export const ROUTE_ACCESS = Object.freeze([
  { method: 'GET', path: '/api/status', access: 'public', product: 'book' },
  { method: 'GET', path: '/api/books', access: 'public', product: 'book' },
  { method: 'GET', path: '/api/file', access: 'public', product: 'book' },
  { method: 'GET', path: '/api/cover', access: 'public', product: 'book' },
  { method: 'GET', path: '/api/shelf', access: 'public', product: 'book' },
  { method: 'OPTIONS', path: '/api/shelf', access: 'public', product: 'book' },
  { method: 'GET', path: '/api/shelf/cover', access: 'public', product: 'book' },
  { method: 'OPTIONS', path: '/api/shelf/cover', access: 'public', product: 'book' },
  { method: 'GET', path: '/api/private/books', access: 'entry', product: 'book' },
  { method: 'GET', path: '/api/private/file', access: 'entry', product: 'book' },
  { method: 'GET', path: '/api/private/cover', access: 'entry', product: 'book' },
  { method: 'GET', path: '/api/private/me', access: 'entry', product: 'book' },
  { method: 'GET', path: '/api/private/progress', access: 'entry', product: 'book' },
  { method: 'PUT', path: '/api/private/progress', access: 'entry', product: 'book' },
  { method: 'GET', path: '/api/admin/books', access: 'entry', product: 'book' },
  { method: 'PUT', path: '/api/admin/book', access: 'entry', product: 'book' },
  { method: 'DELETE', path: '/api/admin/book', access: 'entry', product: 'book' },
  { method: 'POST', path: '/api/admin/books/backfill-covers', access: 'entry', product: 'book' },
  { method: 'POST', path: '/api/admin/cover', access: 'entry', product: 'book' },
  { method: 'POST', path: '/api/admin/upload/init', access: 'entry', product: 'book' },
  { method: 'POST', path: '/api/admin/upload/part', access: 'entry', product: 'book' },
  { method: 'POST', path: '/api/admin/upload/complete', access: 'entry', product: 'book' },
  { method: 'POST', path: '/api/admin/upload/abort', access: 'entry', product: 'book' },
].map((r) => Object.freeze(r)));

const ROUTE_KEYS = new Map(ROUTE_ACCESS.map((r) => [r.method + ' ' + r.path, r]));

/**
 * 命中的表行（不在表里 → null）。path = 去掉 /book 前缀后的路径。
 * @param {string} method @param {string} path
 */
export function routeOf(method, path) {
  const p = path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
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
