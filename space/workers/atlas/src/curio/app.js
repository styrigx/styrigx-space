/**
 * @fileoverview 奇趣、音乐、游戏的接口（styrigx-atlas 的 /curio/api/*、/music/api/*、/games/api/*，由 src/app.js 分流进来）。
 *
 * 数据接口都在这里，D1（D1_FINDS / D1_GAMES / D1_MUSIC，同一个库）和 R2（R2_PHOTOS：图标缓存、导入原文备份、游戏封面；
 * R2_MUSIC：私人音乐的音频和封面，同一个桶的 music/ 前缀）只绑在本 Worker 上；Pages 只放静态文件。
 * 本 Worker 不持任何钥匙：会话交给主站鉴权网关验（服务绑定 JANUS，见 api/_auth.js）。
 *
 * 三个前缀各查各的表（下面的 /api/* 都是去掉前缀后的路径）：/curio → routes.js，/music → ../music/routes.js，/games → ../games/routes.js；
 * 一个前缀查不到另一个前缀的行。请求顺序：
 *   1. 访问档：那张表的 ROUTE_ACCESS 按「方法 + 路径」给出 public / entry（不在表里 = entry），在这里套上那一档的守卫，
 *      entry 档在守卫里经网关 JanusVerifier.admit 问 v6 会话的档；public 档要私密行 / manage 的 handler 调公用 visibility / canSeePrivate
 *      （common/visibility.js，分别问 action private / manage）；每个请求每个 action 最多问一次。没有 v6 身份 → 401（不 302，fetch 不跟跳转），档不够 → 403。
 *   2. 按路由表交给 handler（奇趣、音乐表的路径参数 `:名` 逐段比对，解码后放进 context.params）；写要同源（handler 里查）。
 * 不在路由表里的路径 → 404；方法不支持 → 405。
 * 奇趣（/curio）、音乐（/music）的响应一律信封（API 契约 A4 curio、A4 music；atlas 公用 common/http.js），守卫与 404 / 405 / 500 也回信封；
 * 图标、导出文件、封面、头像、音频不套信封。游戏仍是旧形状（A4 games 那一批改）。
 *
 * 全站搜索：改内容的写接口成功后 ctx.waitUntil 重建 KV site:curio；每小时兜底（status 的 Cron 经服务绑定调 rpc/hourly-job.js），见 search-index.js。
 */
import * as curioRoutes from './routes.js';
import * as musicRoutes from '../music/routes.js';
import * as gamesRoutes from '../games/routes.js';
import { GUARDS, v6Of, publicRead } from './api/_auth.js';
import { fail } from '../common/http.js';
import { rebuildSearchIndex, isContentMutation } from './search-index.js';
import { sweepPhotos, isSweepHour } from './photo-sweep.js';
import { runMusicJanitor } from '../music/janitor.js';

const METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS'];
const NO_STORE = 'private, no-store';

/** /api/links/ 与 /api/links 等价（Pages 也这样匹配） */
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

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': NO_STORE },
  });
}

/** 前缀 → 那张路由表（/curio → 奇趣 routes.js，/music → ../music/routes.js，/games → ../games/routes.js） @param {string} base */
export function tableOf(base) {
  if (base === MUSIC_BASE) return musicRoutes;
  if (base === GAMES_BASE) return gamesRoutes;
  return curioRoutes;
}

/**
 * 找处理模块：{ mod, params, functionPath }（functionPath = 路由表路径）或 null（base 缺省 = 奇趣）。
 * 奇趣、音乐表有路径参数，按 matchRoute 逐段比对；游戏表是精确路径。
 * @param {string} pathname @param {string} [base]
 */
export function resolve(pathname, base) {
  const t = tableOf(base || BASE);
  const key = routeKey(pathname);
  const hit = typeof t.matchRoute === 'function' ? t.matchRoute(key) : (t.API_ROUTES.has(key) ? { pattern: key, params: {} } : null);
  const mod = hit ? t.API_ROUTES.get(hit.pattern) : null;
  return mod ? { mod, params: hit.params, functionPath: hit.pattern } : null;
}

/**
 * 奇趣的 entry 守卫（回信封，同书库 book/app.js requireEntry）：放行 → null；没有身份 401 common.unauthorized；档不够 403 common.forbidden。
 * @param {any} context @returns {Promise<Response|null>}
 */
export async function requireEntryEnvelope(context) {
  const v = await v6Of(context);
  if (v.allowed) { context.data.via = 'v6'; return null; }
  return fail(v.signedIn ? 'common.forbidden' : 'common.unauthorized');
}

/** 奇趣（/curio）、音乐（/music）用的守卫：回信封 */
export const ENVELOPE_GUARDS = Object.freeze({ public: publicRead, entry: requireEntryEnvelope });

/** 这个前缀回信封吗（奇趣、音乐；游戏仍是旧形状） @param {string} base */
export function enveloped(base) {
  return base === BASE || base === MUSIC_BASE;
}

/** 404 / 405 按前缀回：奇趣、音乐回信封，游戏回旧形状 @param {string} base @param {'not_found'|'method'} what */
function miss(base, what) {
  if (enveloped(base)) return fail(what === 'method' ? 'common.method_not_allowed' : 'common.not_found');
  return what === 'method' ? json(405, { ok: false, error: 'method' }) : json(404, { ok: false, error: 'not-found' });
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
    next: async () => miss(baseOf(new URL(request.url).pathname), 'not_found'),
  };
}

/* 接口直接由本 Worker 回答，不经过网关，网关加的 HSTS 到不了这里：自己补（值同主站网关，1 年、不带 includeSubDomains） */
const HSTS = 'max-age=31536000';

/**
 * 响应打上 X-Curio-Runtime: worker，部署后能从外部确认接口真的走了本 Worker（不含敏感信息）；
 * 统一补 X-Content-Type-Options: nosniff 和 Strict-Transport-Security。
 */
function tag(res) {
  const out = new Response(res.body, res);
  out.headers.set('X-Curio-Runtime', 'worker');
  out.headers.set('X-Content-Type-Options', 'nosniff');
  out.headers.set('Strict-Transport-Security', HSTS);
  return out;
}

/** 本站在主域名 styrigx.com 下的前缀：接口公开地址是 {BASE}/api/*，路由表按去掉前缀后的 /api/* 登记 */
export const BASE = '/curio';
/** 音乐的前缀（music 搬家设计稿 v1.0 第 2 步；第 4 步起是音乐唯一的接口地址）：/music/api/* 只查 ../music/routes.js，handler 在 ../music/api/ */
export const MUSIC_BASE = '/music';
/** 游戏的前缀（奇趣重组设计稿 v1.0 第三节 PR 1）：/games/api/* 只查 ../games/routes.js，handler 复用奇趣的数据层与照片规则 */
export const GAMES_BASE = '/games';

/** 公开地址 → 路由表里的路径（/curio/api/x、/music/api/x、/games/api/x → /api/x）；不是本站接口返回 '' */
export function apiPath(pathname) {
  if (pathname.startsWith(BASE + '/api/')) return pathname.slice(BASE.length);
  if (pathname.startsWith(MUSIC_BASE + '/api/')) return pathname.slice(MUSIC_BASE.length);
  if (pathname.startsWith(GAMES_BASE + '/api/')) return pathname.slice(GAMES_BASE.length);
  return '';
}

/** 这个公开地址走的是哪个前缀（'/curio'、'/music' 或 '/games'；不是本站接口 → ''） @param {string} pathname */
export function baseOf(pathname) {
  if (pathname.startsWith(BASE + '/api/')) return BASE;
  if (pathname.startsWith(MUSIC_BASE + '/api/')) return MUSIC_BASE;
  if (pathname.startsWith(GAMES_BASE + '/api/')) return GAMES_BASE;
  return '';
}

export async function handle(request, env, ctx) {
  const url = new URL(request.url);
  const path = apiPath(url.pathname);
  if (!path) return json(404, { ok: false, error: 'not-found' });
  const base = baseOf(url.pathname);

  /* 三个前缀各查各的表，谁都不能从另一个前缀绕进去（表外路径 = entry 档 → 账号 Worker 表里也没有 → 一律 401） */
  const table = tableOf(base);
  const row = table.routeOf(request.method, path);
  const hit = resolve(path, base);
  const context = makeContext(request, env, ctx, hit ? hit.params : {}, hit ? hit.functionPath : path);
  /* 公用 visibility(context) 从命中的路由行取 product，经本产品的 v6Of 问 private / manage 两档（common/visibility.js） */
  context.data.route = row;
  context.data.ask = v6Of;
  /* 先过访问档（不在路由表里的路径也是 entry：没有身份 401，有身份才看 404，不让陌生人探路由表） */
  const guards = enveloped(base) ? ENVELOPE_GUARDS : GUARDS;
  const denied = await guards[table.accessOf(request.method, path)](context);
  if (denied) return denied;
  if (!hit) return miss(base, 'not_found');
  const handler = pickHandler(hit.mod, request.method);
  if (!handler) return miss(base, 'method');
  const res = await handler(context);
  if (res && isContentMutation(hit.functionPath, request.method, res.status) && ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(rebuildSearchIndex(env));
  }
  return res;
}

/**
 * 每小时任务（2026-11-10 起由 styrigx-status 的 Cron 经服务绑定调 rpc/hourly-job.js，本 Worker 不再自带 Cron；scheduled 保留给手动 / 本地触发）。
 * 兜底重建：内容和 KV 里那份一样就不写（省账号共享的 KV 写额度）；清扫时段顺带清照片、跑音乐空记录清理
 * （../music/janitor.js；开关 env.MUSIC_JANITOR，缺省 report 只报不删）。
 * @param {Record<string, any>} env @param {number} at
 */
export function runHourly(env, at) {
  const jobs = [rebuildSearchIndex(env, Date.now(), { skipUnchanged: true })];
  if (isSweepHour(at)) {
    jobs.push(sweepPhotos(env, at).catch(() => {}));
    jobs.push(runMusicJanitor(env, at).catch(() => {}));
  }
  return Promise.all(jobs);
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
      console.error('[curio] unhandled: ' + (e && e.name ? e.name : 'error'));
      const base = baseOf(new URL(request.url).pathname);
      return tag(enveloped(base) ? fail('common.internal') : json(500, { ok: false, error: 'internal' }));
    }
  },

  /**
   * Cron 入口（2026-11-10 起 wrangler.toml 不再挂 Cron，每小时由 status 调 HourlyJob；这里保留给手动触发）：每小时兜底重建全站搜索索引（内容没变不写 KV）；每天一次（UTC 19 点那轮）顺带清扫没人引用的照片（src/photo-sweep.js）。出错只打日志。
   * @param {any} controller
   * @param {Record<string, any>} env
   * @param {{ waitUntil(p: Promise<any>): void }} ctx
   */
  async scheduled(controller, env, ctx) {
    const at = controller && controller.scheduledTime ? Number(controller.scheduledTime) : Date.now();
    const p = runHourly(env, at);
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(p);
    await p;
  },
};
