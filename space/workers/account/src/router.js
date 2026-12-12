/**
 * @fileoverview styrigx-account 的路由（AccountService 放行之后的去向）：接口路由表 API_ROUTES 与头像文件 /avatar/<尺寸>.webp。
 *
 * 管站点账号的全部身份和数据：
 * - 设备会话（http/devices.js）：GET /api/devices、POST /api/devices/:id/revoke、POST /api/devices/revoke（API 契约 A2 起的资源路径，
 *   原 POST /api/account/devices { action }）。
 * - 代理订阅管理（http/proxy.js）：/proxy/api/{sources,maps,token,key,fp}（经服务绑定 PROXY 转给 styrigx-proxy 的
 *   ProxyAdmin；原 POST /api/account/proxy { action }）。
 * - 头像：GET /avatar/<尺寸>.webp（公开）、PUT / DELETE /api/avatar（v6 会话，档见 access/route-access.js）→ KV_PROFILE
 * - 个人资料（2026-11-07）：GET /api/profile（公开）、PUT /api/profile（v6 会话，site-manage 档，v6.5.4 第 27 条）→ KV_PROFILE 的 profile 键
 * - 设置云同步：GET / PUT /api/prefs（v6 会话）→ D1_ACCOUNT 的 settings_sync
 * - 控制台入口资格（v6.5.4 第 5b 条）：GET /api/console（console 档）→ 204，不带数据。
 * - v6 身份命令（P2）：POST /api/identity（whoami / su / sudo / exit / lock / passwd / passkey / groups / who / useradd / userdel / usermod；
 *   公开入口，每个 action 的档在 access/route-access.js，判断只经 access/groups.js permits）→ D1_ACCOUNT 的 account_users / account_sessions …
 * - 数字健康（/api/wellbeing）v6 P4 随数字健康整套删除（定稿 v5.5 §四）。
 *
 * 请求只经网关进来（浏览器 → 网关剥外部 x-styrigx-* 头、写客户端上下文头 → 服务绑定 ACCOUNT → 命名入口 AccountService，
 * 见 rpc/account-service.js）。默认 fetch（handler.js）一律 404，不经这里。
 *
 * 默认头像（没上传过）：读 Pages 上的静态文件 static/avatar/<尺寸>.webp。生产没有 env.ASSETS，发子请求到同一地址
 * （Worker 发往同一 zone 的子请求不再进任何 Worker，直接到 Pages）。
 */
import { fail, isApiPath } from './lib/http.js';
import * as avatar from './http/avatar.js';
import * as avatarFile from './http/avatar-file.js';
import * as prefs from './http/prefs.js';
import * as profile from './http/profile.js';
import * as identity from './http/identity.js';
import * as devices from './http/devices.js';
import * as proxy from './http/proxy.js';
import * as consoleEntry from './http/console.js';
import { paramsOf } from './access/route-access.js';

/**
 * 接口路由表（只经 AccountService 用）：路径（`:名` 是一段参数，同 access/route-access.js）→ 模块或 { onRequest<方法> }。
 * 网关转发表 space/workers/janus/src/router.js FORWARDING 的前缀覆盖这里每一条；档位在 access/route-access.js。
 * 查找：先字面路径，再带参数的（matchRoute）。
 * @type {Map<string, Record<string, Function>>}
 */
export const API_ROUTES = new Map([
  ['/api/devices', { onRequestGet: devices.list }],
  ['/api/devices/revoke', { onRequestPost: devices.revokeAll }],
  ['/api/devices/:id/revoke', { onRequestPost: devices.revoke }],
  ['/proxy/api/sources', { onRequestGet: proxy.listSources, onRequestPost: proxy.createSources }],
  ['/proxy/api/sources/:name', { onRequestPatch: proxy.updateSources, onRequestDelete: proxy.deleteSources }],
  ['/proxy/api/sources/:name/upload', { onRequestPost: proxy.uploadSources }],
  ['/proxy/api/sources/:name/refresh', { onRequestPost: proxy.refreshSources }],
  ['/proxy/api/sources/:name/nodes', { onRequestGet: proxy.listNodes }],
  ['/proxy/api/maps', { onRequestGet: proxy.listMaps, onRequestPost: proxy.createMaps }],
  ['/proxy/api/maps/:word', { onRequestDelete: proxy.deleteMaps }],
  ['/proxy/api/token', { onRequestGet: proxy.getToken }],
  ['/proxy/api/token/rotate', { onRequestPost: proxy.rotateToken }],
  ['/proxy/api/key', { onRequestPut: proxy.updateKey }],
  ['/proxy/api/fp', { onRequestGet: proxy.getFp, onRequestPut: proxy.updateFp }],
  ['/api/avatar', avatar],
  ['/api/prefs', prefs],
  ['/api/profile', profile],
  ['/api/identity', identity],
  /* v6.5.4 第 5b 条：控制台入口资格（console 档，204） */
  ['/api/console', consoleEntry],
]);

/**
 * 路径 → 路由表的一行与路径参数；没有 → null。字面路径优先，其次带参数的（每个参数精确一段）。
 * @param {string} key 已 routeKey 的路径 @param {Map<string, Record<string, Function>>} [routes]
 * @returns {{ pattern: string, mod: Record<string, Function>, params: Record<string, string> }|null}
 */
export function matchRoute(key, routes = API_ROUTES) {
  const hit = routes.get(key);
  if (hit && key.indexOf('/:') === -1) return { pattern: key, mod: hit, params: {} };
  for (const [pattern, mod] of routes) {
    if (pattern.indexOf('/:') === -1) continue;
    const params = paramsOf(pattern, key);
    if (params) return { pattern, mod, params };
  }
  return null;
}

/** /avatar/<文件名>（不认识的尺寸由处理函数回 404） */
export const AVATAR_PATH_RE = /^\/avatar\/([^/]+)$/;

const METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS'];

/** /api/prefs/ 与 /api/prefs 等价（同网关） */
export function routeKey(pathname) {
  return pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}

/** 同网关：onRequest<Method> 优先，其次 onRequest */
export function pickHandler(mod, method) {
  if (!mod) return null;
  const m = String(method || 'GET').toUpperCase();
  if (!METHODS.includes(m)) return null;
  const name = 'onRequest' + m.charAt(0) + m.slice(1).toLowerCase();
  if (typeof mod[name] === 'function') return mod[name];
  if (typeof mod.onRequest === 'function') return mod.onRequest;
  return null;
}

/**
 * 回源取静态文件（默认头像、不支持的方法）。有 env.ASSETS（测试）就直接读；否则发子请求，由 Pages 回。
 * @param {Request} req
 * @param {Record<string, any>} env
 */
export function fromOrigin(req, env) {
  if (env && env.ASSETS && typeof env.ASSETS.fetch === 'function') return env.ASSETS.fetch(req);
  return fetch(new Request(req, { redirect: 'manual' }));
}

function withAssets(env) {
  if (env.ASSETS && typeof env.ASSETS.fetch === 'function') return env;
  return Object.assign({}, env, {
    ASSETS: { fetch: (input, init) => fromOrigin(new Request(input, init), env) },
  });
}

function makeContext(request, env, ctx, auth, functionPath, params, routes) {
  return {
    request,
    env,
    auth,
    /* 接口路由表（v6 P2c：sudo 借 root 在本 Worker 里调另一条接口用，http/sudo-route.js；不 import 本文件免得循环依赖） */
    routes: routes || API_ROUTES,
    params: params || {},
    data: {},
    functionPath,
    waitUntil: (p) => { if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(p); },
  };
}

/**
 * AccountService 放行后的去向（rpc/account-service.js serviceFetch 调）。
 * routes：接口路由表，默认 API_ROUTES。
 */
export async function route(request, env, ctx, auth, routes = API_ROUTES) {
  const url = new URL(request.url);
  if (isApiPath(url.pathname)) {
    const key = routeKey(url.pathname);
    const m = matchRoute(key, routes);
    if (!m) return fail('common.not_found');
    const handler = pickHandler(m.mod, request.method);
    if (!handler) return fail('common.method_not_allowed');
    return handler(makeContext(request, env, ctx, auth, m.pattern, m.params, routes));
  }
  const m = AVATAR_PATH_RE.exec(url.pathname);
  if (m) {
    const handler = pickHandler(avatarFile, request.method);
    if (!handler) return fromOrigin(request, env); /* 只有 GET 有处理函数，其他方法落到静态文件（同网关） */
    return handler(makeContext(request, withAssets(env), ctx, auth, '/avatar/[file]', { file: m[1] }));
  }
  /* 网关只转发表里的路径；别的路径不在这里出页面，也不回源 */
  return fail('common.not_found');
}
