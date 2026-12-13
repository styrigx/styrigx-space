/**
 * @fileoverview 日刻接口（styrigx-atlas 的 /daymark/api/*，由 src/app.js 分流进来；2026-11-14 前是独立的 styrigx-daymark-core）。
 *
 * 数据接口都在这里，D1（D1_QUOTES）只绑在本 Worker 上；Pages 只放静态文件。
 * 本 Worker 不持任何钥匙：会话交给主站鉴权网关验（服务绑定 JANUS，见 src/api/_auth.js）。
 *
 * 请求顺序（下面的 /api/* 都是去掉 /daymark 前缀后的路径，公开地址是 styrigx.com/daymark/api/*）：
 *   1. 访问档（v5 S3）：routes.js ROUTE_ACCESS 按「方法 + 路径」给出 public / entry（不在表里 = entry），在这里套上那一档的守卫
 *      （api/_auth.js GUARDS）。public：今日一句（只给北京时间的今天，边缘缓存最多 60 秒，见 api/today.js）、
 *      句子 / 专题 / 往日的读（不是 webmaster 只拿对外可见的；往日不分登录状态）。entry：经网关 JanusVerifier.admit 问 v6 会话的档，没有身份 → 401 unauthorized（不 302，fetch 不跟跳转）。
 *   2. 按路由表交给 src/daymark/api/<路径>.js（路径参数 `:名` 逐段比对，解码后放进 context.params）；读全部（关掉的句子、use、随手一笔）与管理提示都按 v6 action 'manage' 的档（= daymark-manage，前后台分离 v1.1 §四），经公用 canManage()（common/visibility.js），
 *      写按路由表的档 + 同源（_auth.js requireScope）
 * 不在路由表里的路径 → 404；方法不支持 → 405。响应一律信封（API 契约 A4 daymark；atlas 公用 common/http.js），守卫与 404 / 405 / 500 也回信封。
 *
 * 全站搜索索引（src/search-index.js）：写接口成功后用 ctx.waitUntil 重建 KV site:daymark；
 * 每小时兜底重建（2026-11-10 起本 Worker 不自带 Cron：styrigx-status 的 Cron 经服务绑定 JOB_DAYMARK 调命名入口 HourlyJob，rpc/hourly-job.js），内容没变不写 KV。重建出错只打日志，不影响接口响应。
 */
import { API_ROUTES, accessOf, routeOf, matchRoute } from './routes.js';
import { fail } from '../common/http.js';
import { withSwitchHeaders } from '../common/switch.js';
import { GUARDS, v6Of } from './api/_auth.js';
import { rebuildSearchIndex, isMutation } from './search-index.js';
import { purgeTodayCache } from './api/today.js';

export { HourlyJob } from './rpc/hourly-job.js';

const METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS'];

/** /api/quotes/ 与 /api/quotes 等价（Pages 也这样匹配） */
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

/** 找处理模块：{ mod, params, functionPath }（functionPath = 路由表路径）或 null */
export function resolve(pathname) {
  const hit = matchRoute(routeKey(pathname));
  const mod = hit ? API_ROUTES.get(hit.pattern) : null;
  return mod ? { mod, params: hit.params, functionPath: hit.pattern } : null;
}

function makeContext(request, env, ctx, params, functionPath) {
  return {
    request,
    env,
    params,
    data: {},
    functionPath,
    waitUntil: (p) => { if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(p); },
    passThroughOnException: () => {},
    next: async () => fail('common.not_found'),
  };
}

/* 接口直接由本 Worker 回答，不经过网关，网关加的 HSTS 到不了这里：自己补（值同主站网关，1 年、不带 includeSubDomains） */
const HSTS = 'max-age=31536000';

/**
 * 响应打上 X-Daymark-Runtime: worker，部署后能从外部确认接口真的走了本 Worker（不含敏感信息）；
 * 统一补 X-Content-Type-Options: nosniff 和 Strict-Transport-Security（公开的 /api/today 也一样）。
 */
function tag(res) {
  const out = new Response(res.body, res);
  out.headers.set('X-Daymark-Runtime', 'worker');
  out.headers.set('X-Content-Type-Options', 'nosniff');
  out.headers.set('Strict-Transport-Security', HSTS);
  return out;
}

/** 本站在主域名 styrigx.com 下的前缀：接口公开地址是 {BASE}/api/*，路由表按去掉前缀后的 /api/* 登记 */
export const BASE = '/daymark';

/** 公开地址 → 路由表里的路径（/daymark/api/x → /api/x）；不是本站接口返回 '' */
export function apiPath(pathname) {
  return pathname.startsWith(BASE + '/api/') ? pathname.slice(BASE.length) : '';
}

export async function handle(request, env, ctx) {
  const url = new URL(request.url);
  const path = apiPath(url.pathname);
  if (!path) return fail('common.not_found');

  const hit = resolve(path);
  const context = makeContext(request, env, ctx, hit ? hit.params : {}, hit ? hit.functionPath : path);
  /* 组权限 v1.1 §八：公用 visibility(context) 从命中的路由行取 product，经本产品的 v6Of 问 private / manage 两档（common/visibility.js） */
  context.data.route = routeOf(request.method, path);
  context.data.ask = v6Of;
  /* 先过访问档（不在路由表里的路径也是 entry：没进门 401，进了门才 404） */
  const denied = await GUARDS[accessOf(request.method, path)](context);
  if (denied) return denied;
  if (!hit) return fail('common.not_found');
  const handler = pickHandler(hit.mod, request.method);
  if (!handler) return fail('common.method_not_allowed');
  /* v6.5.5 第 34 条 (a)：变量关时成员拿到的响应 private, no-store */
  const res = withSwitchHeaders(context, await handler(context));
  /* 设为今日不改句子本身，不用重建搜索索引（它自己清今日缓存） */
  if (res && isMutation(request.method, res.status) && hit.functionPath !== '/api/today') {
    scheduleRebuild(env, ctx);
    /* 句子被删 / 改私密 / 改了字：今天那句可能跟着变，清掉本机房的今日边缘缓存 */
    const purge = purgeTodayCache(request);
    if (purge && ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(purge);
  }
  return res;
}

/** 写接口成功后，响应先回，索引在后台重建（rebuildSearchIndex 自己吞错） */
function scheduleRebuild(env, ctx) {
  try {
    const p = rebuildSearchIndex(env);
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(p);
  } catch (e) {
    console.error('[daymark-search] schedule failed');
  }
}

export default {
  /**
   * @param {Request} request
   * @param {Record<string, any>} env
   * @param {{ waitUntil(p: Promise<any>): void }} ctx
   */
  async fetch(request, env, ctx) {
    try {
      return tag(await handle(request, env, ctx));
    } catch (e) {
      console.error('[daymark] unhandled: ' + (e && e.name ? e.name : 'error'));
      return tag(fail('common.internal'));
    }
  },

  /**
   * Cron 入口（保留给手动触发；每小时那次由 HourlyJob 跑）：每小时重建一次搜索索引（首次部署后也靠它填上）；内容和 KV 里那份一样就不写（省账号共享的 KV 写额度）。
   * @param {any} controller
   * @param {Record<string, any>} env
   * @param {{ waitUntil(p: Promise<any>): void }} ctx
   */
  async scheduled(controller, env, ctx) {
    const p = rebuildSearchIndex(env, Date.now(), { skipUnchanged: true });
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(p);
    await p;
  },
};
