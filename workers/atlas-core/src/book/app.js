/**
 * @fileoverview 书库接口（styrigx-atlas-core 的 /book/api/*，由 src/app.js 分流进来；设计稿 space-tasks「2026-11-28 书库并入 space 设计稿-v1.0」）。
 *
 * D1（D1_BOOKS：book_items / book_progress / book_upload_sessions，库 styrigx-atlas-core）和 R2（R2_BOOKS：书文件 book/files/、封面 book/covers/，
 * 桶 styrigx-atlas-core）只绑在本 Worker 上。本 Worker 不持任何钥匙：v6 会话经服务绑定 SPACE（SpaceVerifier.admit）问账号 Worker。
 *
 * 请求顺序（下面的 /api/* 都是去掉 /book 前缀后的路径，公开地址是 styrigx.com/book/api/*）：
 *   1. 访问档：routes.js ROUTE_ACCESS 按「方法 + 路径」给出 public / entry（不在表里 = entry），在这里套上那一档的守卫（GUARDS，
 *      守卫与 v6Of 用奇趣的 curio/api/_auth.js，同音乐、游戏）。entry 没有身份 → 401 unauthorized（不 302，fetch 不跟跳转），档不够 → 403 forbidden。
 *   2. 按路由表交给 src/book/api/<路径>.js；public 档读私密书按公用 canSeePrivate / privateNotFound（common/visibility.js，action private = book-use）；
 *      写要同源（handler 里查，非同源 403 origin）。
 * 不在路由表里的路径 → 404；方法不支持 → 405。书库不进全站搜索索引，没有每小时任务。
 */
import { API_ROUTES, accessOf, routeOf } from './routes.js';
import { publicRead, requireEntry, v6Of } from '../curio/api/_auth.js';

const METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS'];
const NO_STORE = 'private, no-store';

/** 档名 → 守卫（public 不拒绝；entry 按账号 Worker 路由表的档问 v6） */
export const GUARDS = Object.freeze({ public: publicRead, entry: requireEntry });

/** /api/books/ 与 /api/books 等价 */
export function routeKey(pathname) {
  return pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}

/** 挑处理函数：onRequest<Method> 优先，其次 onRequest */
export function pickHandler(mod, method) {
  if (!mod) return null;
  const m = String(method || 'GET').toUpperCase();
  if (!METHODS.includes(m)) return null;
  const name = 'onRequest' + m.charAt(0) + m.slice(1).toLowerCase();
  if (typeof mod[name] === 'function') return mod[name];
  if (typeof mod.onRequest === 'function') return mod.onRequest;
  return null;
}

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': NO_STORE },
  });
}

/** 找处理模块：{ mod, params, functionPath } 或 null */
export function resolve(pathname) {
  const key = routeKey(pathname);
  const mod = API_ROUTES.get(key);
  return mod ? { mod, params: {}, functionPath: key } : null;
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
    next: async () => json(404, { ok: false, error: 'not-found' }),
  };
}

/* 接口直接由本 Worker 回答，不经过网关：自己补 HSTS（值同主站网关，1 年、不带 includeSubDomains） */
const HSTS = 'max-age=31536000';

/** 响应打上 X-Book-Runtime: worker（从外部确认接口走了本 Worker），统一补 nosniff 和 HSTS */
function tag(res) {
  const out = new Response(res.body, res);
  out.headers.set('X-Book-Runtime', 'worker');
  out.headers.set('X-Content-Type-Options', 'nosniff');
  out.headers.set('Strict-Transport-Security', HSTS);
  return out;
}

/** 本站在主域名 styrigx.com 下的前缀：接口公开地址是 {BASE}/api/*，路由表按去掉前缀后的 /api/* 登记 */
export const BASE = '/book';

/** 公开地址 → 路由表里的路径（/book/api/x → /api/x）；不是本站接口返回 '' */
export function apiPath(pathname) {
  return pathname.startsWith(BASE + '/api/') ? pathname.slice(BASE.length) : '';
}

export async function handle(request, env, ctx) {
  const url = new URL(request.url);
  const path = apiPath(url.pathname);
  if (!path) return json(404, { ok: false, error: 'not-found' });

  const hit = resolve(path);
  const context = makeContext(request, env, ctx, hit ? hit.params : {}, hit ? hit.functionPath : path);
  /* 公用 visibility / canSeePrivate / privateNotFound 从命中的路由行取 product，经 v6Of 问 private / manage（common/visibility.js） */
  context.data.route = routeOf(request.method, path);
  context.data.ask = v6Of;
  /* 先过访问档（不在路由表里的路径也是 entry：没有身份 401，有身份才看 404，不让陌生人探路由表） */
  const denied = await GUARDS[accessOf(request.method, path)](context);
  if (denied) return denied;
  if (!hit) return json(404, { ok: false, error: 'not-found' });
  const handler = pickHandler(hit.mod, request.method);
  if (!handler) return json(405, { ok: false, error: 'method' });
  return handler(context);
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
      console.error('[book] unhandled: ' + (e && e.name ? e.name : 'error'));
      return tag(json(500, { ok: false, error: 'internal' }));
    }
  },
};
