/**
 * @fileoverview 音乐的接口路由表（公开地址 styrigx.com/music/api/*；路径按 API 契约 A4 music，SGX-API-001 §3，Gray 2026-12-08 定）：
 * /api/<路径> → src/music/api/<路径>.js，由 src/curio/app.js 按前缀 /music 选用本表。
 * 路径参数写 `:名`，对应的文件 / 目录名写 `[名]`（/api/albums/:id/cover → api/albums/[id]/cover.js）。
 * src/music/api/ 新增或删除接口文件时这里要同步，tests/workers/atlas/curio-music.test.mjs 会检查两边一致。
 * 下划线开头的文件不是接口（_rest、_store）。
 * 同一文件里的 ROUTE_ACCESS 是音乐接口在本 Worker 的访问表（谁能调哪个接口；组名在账号 Worker 路由表按 product 推：music-use / music-manage）。
 * 权限不进路径（SGX-API-001 §3.3）：同一个资源只有一条路径，档位只看这张表和账号 Worker 的路由表。
 */
import { makeMatcher, trimSlash } from '../common/route-path.js';
import * as me from './api/me.js';
import * as albums from './api/albums.js';
import * as album from './api/albums/[id].js';
import * as albumCover from './api/albums/[id]/cover.js';
import * as albumTracks from './api/albums/[id]/tracks.js';
import * as albumPlay from './api/albums/[id]/play.js';
import * as track from './api/tracks/[id].js';
import * as trackAudio from './api/tracks/[id]/audio.js';
import * as artists from './api/artists.js';
import * as artist from './api/artists/[id].js';
import * as artistAvatar from './api/artists/[id]/avatar.js';
import * as artistMerge from './api/artists/[id]/merge.js';

/** @type {Map<string, Record<string, Function>>} */
export const API_ROUTES = new Map([
  ['/api/me', me],
  ['/api/albums', albums],
  ['/api/albums/:id', album],
  ['/api/albums/:id/cover', albumCover],
  ['/api/albums/:id/tracks', albumTracks],
  ['/api/albums/:id/play', albumPlay],
  ['/api/tracks/:id', track],
  ['/api/tracks/:id/audio', trackAudio],
  ['/api/artists', artists],
  ['/api/artists/:id', artist],
  ['/api/artists/:id/avatar', artistAvatar],
  ['/api/artists/:id/merge', artistMerge],
]);

/**
 * 访问档（一档一个守卫，见 curio/app.js；/music 前缀用回信封的守卫）：
 * - public：谁都能调（不拒绝、不问网关）。歌单 / 歌手表 / 封面 / 头像（不含任何音频地址）；歌单的 size / type / has_lyrics 按公用 visibility 问 action manage（= music-manage）；
 *   GET /api/me 按 action private / manage 回 {use, manage}。
 * - entry：按账号 Worker 路由表的档问 v6（没有身份 401 common.unauthorized，档不够 403 common.forbidden）：
 *   听（签播放令牌、取音频）= music-use；上传、增改、删曲目 = music-manage；删专辑、合并 / 删歌手 = root（非 root 带一次性 sudo 票）；写在 handler 里另要同源。
 * 匹配「方法 + 路由表路径」（参数段逐段比对；结尾一个 / 当同一条）；表里没有的方法 / 路径一律 entry（fail closed）。
 * product 都是 'music'（同账号 Worker 路由表 /music/api/* 行上的 product）；公用 visibility 从命中的这一行取。
 * 改这张表 = 改谁能调接口：tests/workers/atlas/curio.test.mjs 对整张表做快照。
 * @type {ReadonlyArray<Readonly<{method: string, path: string, access: 'public'|'entry', product: 'music'}>>}
 */
export const ROUTE_ACCESS = Object.freeze([
  { method: 'GET', path: '/api/me', access: 'public', product: 'music' },
  { method: 'GET', path: '/api/albums', access: 'public', product: 'music' },
  { method: 'POST', path: '/api/albums', access: 'entry', product: 'music' },
  { method: 'PATCH', path: '/api/albums/:id', access: 'entry', product: 'music' },
  { method: 'DELETE', path: '/api/albums/:id', access: 'entry', product: 'music' },
  { method: 'GET', path: '/api/albums/:id/cover', access: 'public', product: 'music' },
  { method: 'PUT', path: '/api/albums/:id/cover', access: 'entry', product: 'music' },
  { method: 'POST', path: '/api/albums/:id/tracks', access: 'entry', product: 'music' },
  { method: 'POST', path: '/api/albums/:id/play', access: 'entry', product: 'music' },
  { method: 'PATCH', path: '/api/tracks/:id', access: 'entry', product: 'music' },
  { method: 'DELETE', path: '/api/tracks/:id', access: 'entry', product: 'music' },
  { method: 'GET', path: '/api/tracks/:id/audio', access: 'entry', product: 'music' },
  { method: 'HEAD', path: '/api/tracks/:id/audio', access: 'entry', product: 'music' },
  { method: 'GET', path: '/api/artists', access: 'public', product: 'music' },
  { method: 'PATCH', path: '/api/artists/:id', access: 'entry', product: 'music' },
  { method: 'DELETE', path: '/api/artists/:id', access: 'entry', product: 'music' },
  { method: 'GET', path: '/api/artists/:id/avatar', access: 'public', product: 'music' },
  { method: 'PUT', path: '/api/artists/:id/avatar', access: 'entry', product: 'music' },
  { method: 'POST', path: '/api/artists/:id/merge', access: 'entry', product: 'music' },
].map((r) => Object.freeze(r)));

const ROUTE_KEYS = new Map(ROUTE_ACCESS.map((r) => [r.method + ' ' + r.path, r]));

/** 实际路径 → 路由表路径与参数（{ pattern, params }，参数已解码）；不在表里 → null。path = 去掉 /music 前缀后的路径。 */
export const matchRoute = makeMatcher(API_ROUTES.keys());

/**
 * 命中的表行（不在表里 → null）。path = 去掉 /music 前缀后的路径。
 * @param {string} method @param {string} path
 */
export function routeOf(method, path) {
  const hit = matchRoute(path);
  const p = hit ? hit.pattern : trimSlash(String(path || ''));
  return ROUTE_KEYS.get(String(method || 'GET').toUpperCase() + ' ' + p) || null;
}

/**
 * 这个请求是哪一档（不在表里 → entry）。path = 去掉 /music 前缀后的路径。
 * @param {string} method @param {string} path
 * @returns {'public'|'entry'}
 */
export function accessOf(method, path) {
  const r = routeOf(method, path);
  return r ? r.access : 'entry';
}
