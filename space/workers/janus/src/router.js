/**
 * @fileoverview 网关的路由（门放行之后的去向，L2）：
 * - API_ROUTES：/api/<名字> → api/<名字>.js（代替 Pages 的「按文件路由」）。api/ 新增或删除文件时这里要同步，
 *   tests/workers/janus/auth-worker.test.mjs 会检查两边一致，漏了 CI 会红。/api/layer-status 已删（前端无调用方）。
 * - FORWARDING：转发表（账号拆分 PR3，方案第 4 节），这些路径验完门后经服务绑定原样转给账号 Worker styrigx-account，不在 API_ROUTES 里。
 * - route()：转发表 → /api/* 路由表 → 回源（fromOrigin）。
 * 2026-11-02 Worker 骨架统一：原 src/routes.js、src/forwarding.js 和 src/index.js 里的分发函数合成这一份。
 *
 * 转发表：
 * 放行后经服务绑定原样转给账号 Worker styrigx-account（ACCOUNT = AccountService），网关路由表 router.js 里不再有它们。
 *
 * | 路径            | 绑定    | 进门之后（要不要 v6 会话只看 gate.js 的访问表 ROUTE_ACCESS）              |
 * |-----------------|---------|---------------------------------------------------------------------------|
 * | /api/devices*   | ACCOUNT | 设备会话（A2 起资源路径：列表 site-manage（v6.5.4 第 27 条）、踢出 root，档在账号 Worker 的访问表） |
 * | /proxy/api/*    | ACCOUNT | 代理订阅管理（A2 起挂 /proxy/api/，root；账号 Worker 做门卫，转 styrigx-proxy） |
 * | /api/prefs*     | ACCOUNT | 账号会话 + prefs.sync 在账号 Worker 里查                                    |
 * | /api/avatar*    | ACCOUNT | PUT / DELETE 在账号 Worker 里查账号会话 + avatar.write                      |
 * | /api/profile*   | ACCOUNT | GET 公开（v6 P2c），PUT 要 site-manage（v6.5.4 第 27 条；root 由 permits 放行） |
 * | /api/identity   | ACCOUNT | v6 身份命令（P2）：公开入口，每个 action 的档在账号 Worker 判（permits）       |
 * | /api/console    | ACCOUNT | 控制台入口资格（v6.5.4 第 5b 条）：console 档，204；/admin 守卫的 ADMIN_PROBE 只问它 |
 * | /avatar/*       | ACCOUNT | 页面路径，公开                                                              |
 *
 * 匹配（只决定转给谁，不决定能不能进）：/api/* 条目 = 路径本身或其子路径（p 或 p + '/…'；
 * /api/prefsX 这类不转发，落到网关路由表 → 404）；以 / 结尾的条目（/avatar/、/proxy/api/）= 前缀。
 * 转发时用浏览器的原请求构造（URL 仍是 styrigx.com、Origin / Cookie 原样，账号侧 isSameOrigin 成立），见 forward.js forwardToService。
 * 表里的路径只转发：没绑定 ACCOUNT → 503 common.unavailable，绑定出错 → 502 common.upstream（router.js forward），不落回网关路由表、不回源静态文件。
 * space/scripts/check/check-worker-routes.mjs 和单测都读这张表。

 */
import { fail } from './lib/http.js';
import { forwardToService, clientContextOf } from './forward.js';
import * as answers from './http/answers.js';
import * as find from './http/find.js';
import * as geo from './http/geo.js';
import * as audits from './http/audits.js';
import * as status from './http/status.js';
import * as models from './http/models.js';

/** @type {Map<string, Record<string, Function>>} */
export const API_ROUTES = new Map([
  ['/api/answers', answers],
  ['/api/models', models],
  ['/api/find', find],
  ['/api/geo', geo],
  ['/api/audits', audits],
  ['/api/status', status],
]);

/** @typedef {{path:string, binding:string}} ForwardRule */

/** @type {ReadonlyArray<Readonly<ForwardRule>>} */
export const FORWARDING = Object.freeze([
  Object.freeze({ path: '/api/devices', binding: 'ACCOUNT' }),
  Object.freeze({ path: '/proxy/api/', binding: 'ACCOUNT' }),
  Object.freeze({ path: '/api/prefs', binding: 'ACCOUNT' }),
  Object.freeze({ path: '/api/avatar', binding: 'ACCOUNT' }),
  Object.freeze({ path: '/api/profile', binding: 'ACCOUNT' }),
  Object.freeze({ path: '/api/identity', binding: 'ACCOUNT' }),
  Object.freeze({ path: '/api/console', binding: 'ACCOUNT' }),
  Object.freeze({ path: '/avatar/', binding: 'ACCOUNT' }),
]);

/**
 * 这个路径归哪条转发规则；不在表里 → null。
 * @param {string} pathname
 * @returns {Readonly<ForwardRule>|null}
 */
export function matchForwarding(pathname) {
  const p = String(pathname || '');
  for (const r of FORWARDING) {
    if (r.path.endsWith('/') ? p.startsWith(r.path) : (p === r.path || p.startsWith(r.path + '/'))) return r;
  }
  return null;
}

const METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS'];

/** /api/geo/ 与 /api/geo 等价（Pages 也这样匹配） */
export function routeKey(pathname) {
  return pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}

/** 按 Pages 规则挑处理函数：onRequest<Method> 优先，其次 onRequest */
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
 * 转发给账号（src/router.js 的转发表 FORWARDING）。路径不在转发表里 → null（调用方按 /api/* 路由表或回源处理）。
 * 在表里就只转发：没有这条绑定 → 503 common.unavailable；绑定抛错 → 502 common.upstream（不落回网关路由表、不回源静态文件）。
 * @param {Request} request @param {Record<string, any>} env @param {Record<string, any>} [data]
 * @returns {Promise<Response|null>}
 */
export async function forward(request, env, data) {
  const url = new URL(request.url);
  const rule = matchForwarding(url.pathname);
  if (!rule) return null;
  const svc = env && env[rule.binding];
  if (!svc || typeof svc.fetch !== 'function') {
    console.error('[sgx-auth] forward ' + rule.binding + ' not bound');
    return fail('common.unavailable');
  }
  const d = data || {};
  const clientContext = d.clientContext || clientContextOf(request);
  try {
    return await forwardToService(svc, request, clientContext);
  } catch (e) {
    console.error('[sgx-auth] forward ' + rule.binding + ' failed: ' + (e && /** @type {any} */ (e).name ? /** @type {any} */ (e).name : 'error'));
    return fail('common.upstream');
  }
}

/** 交给 api 的处理函数（middleware 的 next） */
async function dispatch(request, env, ctx, data) {
  const url = new URL(request.url);
  const key = routeKey(url.pathname);
  const mod = API_ROUTES.get(key);
  if (!mod) return fail('common.not_found');
  const handler = pickHandler(mod, request.method);
  if (!handler) return fail('common.method_not_allowed');
  return handler(makeContext(request, env, ctx, key, () => fail('common.not_found'), data));
}

/**
 * 回源取静态文件。有 env.ASSETS（预览里作为 Pages 的 _worker.js 运行）就直接读；
 * 否则（生产）发子请求到同一地址，由 Pages 回静态文件。
 * redirect: manual —— Pages 的 301/308（补尾斜杠、_redirects）原样交回浏览器。
 * cache: 'no-store' —— 回源子请求不读不写边缘缓存（2026-12-14 加）。删掉的页面（/games/、/games/zh/）
 *   新版已是 404，但子请求层留着旧版 HTML 的副本，Age 累加到 8 万秒以上，zone 的 Custom Purge 清不掉，
 *   部署冒烟因此回滚两次。静态文件本来就由 Pages 自己的资产层提供，跳过这一层缓存不影响带哈希资源的长期缓存（浏览器侧）。
 * @param {Request} req
 * @param {Record<string, any>} [env]
 */
export function fromOrigin(req, env) {
  if (env && env.ASSETS && typeof env.ASSETS.fetch === 'function') return env.ASSETS.fetch(req);
  return fetch(new Request(req, { redirect: 'manual', cache: 'no-store' }));
}

/**
 * middleware 放行后的去向：转发表 → /api/* 路由表 → 回源。
 * data：middleware 的 context.data（clientContext），转发给账号时写客户端上下文头。
 */
export async function route(request, env, ctx, data) {
  const fwd = await forward(request, env, data);
  if (fwd) return fwd;
  const url = new URL(request.url);
  if (url.pathname.startsWith('/api/')) return dispatch(request, env, ctx, data);
  if (url.pathname === '/proxy/api' || url.pathname.startsWith('/proxy/api/')) return fail('common.not_found');
  return fromOrigin(request, env);
}

export function makeContext(request, env, ctx, functionPath, next, data) {
  return {
    request,
    env,
    params: {},
    data: data || {},
    functionPath,
    waitUntil: (p) => { if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(p); },
    passThroughOnException: () => {},
    next: async (input, init) => {
      const req = input === undefined ? request : (input instanceof Request ? input : new Request(input, init));
      return next(req);
    },
  };
}
