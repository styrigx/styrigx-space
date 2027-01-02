/**
 * @fileoverview 网关的访问关口（L1）：谁能进来、页面拿到什么会话标记（主站关口、子站关口、HTML 会话标记、访问表）。
 * 页面一律公开（例外：/admin、/zh/admin 由 adminPage 前缀守卫按 console 组拦，v6.5.4 第 5 条；原 v1.2 §六按 webmaster 档），接口按一张访问表 ROUTE_ACCESS 决定要不要 v6 会话；主站和子站同一个放行函数 admit。
 *
 * 调用点（handler.js）：
 * - 子站 styrigx.com/blog/ /curio/ /daymark/ /music/ /book/：handleSubsite(request, env, origin)（按路径前缀）
 * - 主站 styrigx.com 其余路径：onRequest(context)（域名、会话、访问表、no-store），放行后 context.next() 交给 router.js
 * 会话只认 v6 会话（admit/identity-admit.js）。
 * 只 import admit/、lib/，不 import router / handler / http。
 */
import { withNoStore, fail } from './lib/http.js';
import { newSessionConclusion, newSessionSignedIn, newSessionAdmin, switchConclusion } from './admit/identity-admit.js';
import { adminLoginPath, safeAdminNext } from './lib/admin-next.js';

export { safeAdminNext };

/* ================= HTML 会话标记（原 _kernel/html.js） ================= */

/**
 * 网关改写 HTML：会话标记（data-sgx-lock-session）的注入，以及旧标记（含账号首帧提示 account-session，命名 v2 起不再注入）的清理。
 * 主站和子站共用（admit → injectSessionState）。
 */
/* 网关注入的会话标记（只有这些会被先清掉再重新写）。
   2026-10-21：以前清的是 <html> 上所有 data-sgx-*，把 baseof.html 写的构建标记 data-sgx-build 也一起删了；
   现在只清网关会写的 lock-session / account-session，外加 P2-3 退役的旧标记（等级标记、升级验证标记），
   防止页面源码或旧缓存里混进伪造 / 过时的标记（方案 3.2）。 */
const SESSION_ATTR_RE = /\s+data-sgx-(?:lock-session|role|account-session|upgrade|upgrade-return)="[^"]*"/gi;

/**
 * 去掉 <html> 标签上已有的会话标记（SESSION_ATTR_RE），再由下面重新注入。
 * 页面经网关回源时，Pages 也会注入一次；不去掉就会出现重复属性。
 * 也防止页面源码里混进伪造的会话标记。其他 data-sgx-*（如构建标记 data-sgx-build）原样保留。
 * @param {string} html
 */
export function stripSessionAttrs(html) {
  return html.replace(/<html\b[^>]*>/i, (tag) => tag.replace(SESSION_ATTR_RE, ''));
}

/**
 * L1 向 HTML 注入会话状态（2.4.1 分层规范）。
 * 把 <html> 变成 <html data-sgx-lock-session="valid|locked">；页面内容两态相同（v5 S3 整站放开），前端只拿它决定要不要绑自动回锁。
 * 同时设置 Cache-Control: private, no-store（su / exit / lock 后切回标签页不拿到旧状态的页面）。
 * 非 HTML 响应原样返回。
 * @param {Response} res
 * @param {'valid'|'locked'} state
 */
export async function injectSessionState(res, state) {
  const ct = res.headers.get('Content-Type') || '';
  if (!ct.includes('text/html')) return res;
  const html = stripSessionAttrs(await res.text()).replace(/<html(\s|>)/i, '<html data-sgx-lock-session="' + state + '"$1');
  const headers = new Headers(res.headers);
  headers.set('Cache-Control', 'private, no-store');
  headers.delete('Content-Length');
  return new Response(html, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

/* ================= 访问表（唯一决定「要不要 v6 会话」的地方） ================= */

/**
 * 访问档：public = 不要会话；entry = 要 v6 会话，够不够这条路由的档由账号 Worker 按它的路由表判（admit/identity-admit.js）。
 */
export const ACCESS = Object.freeze({ PUBLIC: 'public', ENTRY: 'entry', SWITCH: 'switch' });

/**
 * 网关的访问表（v5 S3）。规则只有三条：
 * 1. 页面和静态文件（不在 /api/ 下、也不在 /<子站>/api/ 下的路径）一律 public：整站 HTML、RSS、files-index.json、子站 index.json / sitemap 都公开。
 * 2. /api/* 和 /<子站>/api/*：只有下表逐条写出的「方法 + 路径」是 public；其余（表里没有的路径、表里路径换了方法、
 *    路径后面多一段 /x）一律 entry（fail closed）。精确匹配，从不按前缀；只把结尾一个 / 当同一条（/api/geo/ = /api/geo）。
 * 3. 表里没有路径参数。
 * 子站接口（/curio/api/*、/daymark/api/*、/music/api/*、/book/api/*）归各自的接口 Worker，有它们自己的访问表；漏到网关时按第 2 条一律 entry。
 * /proxy/api/*（API_SITES）同第 2 条一律 entry，经转发表交给账号 Worker。
 * /api/csp-report 在 handler.js 里先于网关回答（只记日志、204），不过这张表。
 * 改这张表 = 改谁能不登录调接口：tests/workers/janus/route-access.test.mjs 对整张表做快照，改动在评审里一眼可见。
 * @type {ReadonlyArray<Readonly<{method: string, path: string, access: 'public'|'entry', why: string}>>}
 */
export const ROUTE_ACCESS = Object.freeze([
  /* v6 身份（定稿 v5.2 §六；P4 起进站 / 分享短链的公开条目删了，§十二、§二第 19 行） */
  { method: 'POST', path: '/api/identity', access: 'public', why: 'v6 身份命令（P2：whoami / su 登录要在进站前用；每个 action 的档在账号 Worker 判，permits）' },
  /* 公开的数据 */
  { method: 'GET', path: '/api/geo', access: 'public', why: '只回调用者自己的城市 / 时区' },
  { method: 'GET', path: '/api/profile', access: 'public', why: '站点名片（姓名 / 昵称 / 签名 / 对外邮箱 + 头像版本号），公开只读（v6 P2c，定稿 v5 §五）' },
  { method: 'GET', path: '/api/find', access: 'public', why: '关键词搜索（v5 S4）：只回公开页面元数据，接口内按 IP 限流（FIND_LIMITER）' },
  /* v6.5.5 第 31、36 条：挂权限变量的接口——带不带会话都问账号 Worker；变量关且不是该组成员 → 404（从不出锁卡、不回 401 / 403） */
  { method: 'GET', path: '/api/status', access: 'switch', why: '状态卡 / 监测页（变量 status.summary）' },
  { method: 'POST', path: '/api/answers', access: 'switch', why: 'AI 问答（变量 ai.ask）' },
  { method: 'GET', path: '/api/models', access: 'switch', why: 'AI 模型列表（变量 ai.models，父 ai.ask）' },
].map((r) => Object.freeze(r)));

/** 表的查找键：方法 + 路径 */
const ACCESS_KEYS = new Map(ROUTE_ACCESS.map((r) => [r.method + ' ' + r.path, r.access]));

/** 结尾一个 / 当同一条；不解码、不合并斜杠（编码 / 多斜杠的路径对不上表 → entry） @param {string} p */
function trimSlash(p) {
  return p.length > 1 && p.endsWith('/') ? p.slice(0, -1) : p;
}

/** 接口路径：/api/… 或 /<子站>/api/…（按归一后的路径判断，编码 / 大小写绕不过去） @param {string} pathname */
export function isApiPath(pathname) {
  const p = normPath(pathname);
  if (p === '/api' || p.startsWith('/api/')) return true;
  if (!/^\/[^/]+\/api(\/|$)/.test(p)) return false;
  const site = p.split('/')[1];
  return Object.prototype.hasOwnProperty.call(SUBSITES, site) || API_SITES.indexOf(site) !== -1;
}

/**
 * 没有页面、只有接口的站（API 契约 A2，Gray 2026-12-04）：proxy 的订阅管理挂 /proxy/api/，同子站 /<站>/api/ 的写法，
 * 经转发表交给账号 Worker（门卫）。只用于判「是不是接口路径」（fail closed、no-store），不进 SUBSITES（没有页面、没有子站关口）。
 */
export const API_SITES = Object.freeze(['proxy']);

/**
 * 这个请求要哪一档（上面三条规则）。
 * @param {string} method
 * @param {string} pathname
 * @returns {'public'|'entry'}
 */
export function accessOf(method, pathname) {
  const m = String(method || 'GET').toUpperCase();
  const key = trimSlash(String(pathname || ''));
  const hit = ACCESS_KEYS.get(m + ' ' + key);
  if (hit) return hit;
  return isApiPath(pathname) ? ACCESS.ENTRY : ACCESS.PUBLIC;
}

/* ================= 主站关口（原 functions/_middleware.js） ================= */

/* 旧 /en/ 前缀：主站与各子站同一条规则（语言规则全站通用：英文是根路径上的源，中文 /zh/ 是翻译层，/en/ 不是任何东西）。
   主站 /en、/en/…；子站 /<站>/en、/<站>/en/…（站名取 SUBSITES，和子站关口同一张表）。
   按 normPath 归一后逐段比：/EN/、/%65n/、//en/、/BLOG/En/、//blog//en/ 都算；/enx/、/english/、/blog/english-post/、
   /zh/en/、/blog/zh/en/、/daymark/api/en/（第二段是 api，不是 en）都不算。 */

/**
 * 旧英文前缀命中时返回所在站的前缀（主站 ''，子站 '/blog'、'/curio'、'/daymark'、'/music'、'/book'），没命中返回 null。
 * @param {string} pathname
 * @returns {string|null}
 */
export function retiredEnSitePrefix(pathname) {
  const segs = normPath(pathname).split('/');
  if (segs[1] === 'en') return '';
  if (segs[2] === 'en' && Object.prototype.hasOwnProperty.call(SUBSITES, segs[1])) return '/' + SUBSITES[segs[1]].site;
  return null;
}

/**
 * 是不是旧英文前缀（主站与各子站：/en…、/blog/en…、/curio/en… 等；/en/ 不该有任何产物或路由）。
 * @param {string} pathname
 * @returns {boolean}
 */
export function isRetiredEnPath(pathname) {
  return retiredEnSitePrefix(pathname) !== null;
}

/* 删掉的产品（删产品后的路由收尾，不是墓碑兼容；Gray 2026-12-14 01:45）：
   旧地址一律 404（不 410、不 301），由网关在回源前直接判，不回源取旧地址。
   起因：/games/ 删掉后（2026-12-13）新产物里已没有 games，但 Cloudflare 回源链路上某层清不到的旧 HTML 副本
   （zone Custom Purge、Purge Everything、janus 回源 cache: no-store 都清不掉，Age 累加到 8 万秒以上）把 /games/zh/ 回成 200，
   部署冒烟因此回滚四次。以后删页面同法：把一级路径段加进这张表，单测 tests/workers/janus/removed-products.test.mjs 照着补。
   按 normPath 归一后比第一段：/games、/games/…、/GAMES/、/%67ames/、//games/ 都算；/gamesx/、/zh/games/ 不算。 */
export const REMOVED_PRODUCTS = Object.freeze(['games']);

/**
 * 是不是删掉的产品路径（主站第一段命中 REMOVED_PRODUCTS）。
 * @param {string} pathname
 * @returns {boolean}
 */
export function isRemovedProductPath(pathname) {
  const seg = normPath(pathname).split('/')[1];
  return REMOVED_PRODUCTS.indexOf(seg) !== -1;
}

/** 回源取 404 页用的地址（站内）：产物里必然没有（Pages 对不存在的路径回最近的 404.html，状态 404）。子站在前面加站前缀，取的是该站自己的 404 */
export const NOT_FOUND_PROBE_PATH = '/__sgx-not-found__/';

/**
 * 是不是 /admin 页面（前后台分离 v1.2 §六）：/admin、/admin/…、中文 /zh/admin、/zh/admin/…（主站页面，按 normPath 逐段比）。
 * /administrator/、/zh/admins/、/blog/admin/ 都不算。
 * @param {string} pathname
 * @returns {boolean}
 */
export function isAdminPath(pathname) {
  const segs = normPath(pathname).split('/');
  return segs[1] === 'admin' || (segs[1] === 'zh' && segs[2] === 'admin');
}

/**
 * 是不是管理页登录页（管理页 GUI 登录设计稿 v1.2 §十二 12.1 第 1 条、12.3）：按 normPath 归一后 ∈ /admin/login(/)、/zh/admin/login(/)。
 * @param {string} pathname @returns {boolean}
 */
export function isAdminLoginPath(pathname) {
  const p = normPath(pathname);
  return p === '/admin/login' || p === '/admin/login/' || p === '/zh/admin/login' || p === '/zh/admin/login/';
}

/**
 * 网关自己回的 302（v1.2 §十二 12.3、12.9）：Location 只写站内路径（以单个 / 开头，不拼主机名）；同一个 URL 对不同身份回不同的 Location，
 * 所以 private, no-store。安全头由 handler.js 套 applyMainSiteHeaders（主站所有 301 / 302 都套）。
 * @param {string} location @returns {Response}
 */
function seeOther(location) {
  return new Response(null, { status: 302, headers: { 'Location': location, 'Cache-Control': 'private, no-store' } });
}

/**
 * /admin 的前缀守卫（v1.2 §六，Gray 2026-12-10 16:46；v6.5.4 第 5 条起按 console 组；管理页 GUI 登录设计稿 v1.2 §十二 12.3 起未登录 302 到独立登录页）。
 * 页面不进账号路由表，守卫只在这里：
 * - 在 console 组或 root（ADMIN_PROBE = GET /api/console 放行，v6.5.4 第 5b 条）：登录页 → 302 到 safeAdminNext(next)（12.4，不合格回同语言 /admin/）；其余 → 回源，注入 valid
 * - 已登录但不在 console：一律 404 页、不带 Location（同「不存在」，不暴露 /admin 在不在；登录页同样，12.3 之二）
 * - 没有身份（没 cookie / 过期 / 坏令牌 / 救援会话 / RPC 出错，fail closed）：登录页 → 回源，注入 locked（救援会话由页面问 whoami 进 rescued 形态）；
 *   其余 GET / HEAD → 302 到同语言登录页 ?next=<原 pathname + 查询串>（不回源，访客拿不到哪个 /admin 路径存在）；其他方法照旧回源、注入 locked
 * @param {Request} request @param {(req?: Request) => Promise<Response>} next @param {Record<string, any>} env
 */
async function adminPage(request, next, env) {
  const url = new URL(request.url);
  const zh = normPath(url.pathname).split('/')[1] === 'zh';
  const login = isAdminLoginPath(url.pathname);
  if (await newSessionAdmin(env, request)) {
    return login ? seeOther(safeAdminNext(url.searchParams.get('next'), zh)) : injectSessionState(await next(), 'valid');
  }
  const state = await pageStateOf(env, request);
  if (state === 'valid') return notFoundPage(request, next, '', state);
  if (login) return injectSessionState(await next(), 'locked');
  if (request.method === 'GET' || request.method === 'HEAD') {
    return seeOther(adminLoginPath(zh) + '?next=' + encodeURIComponent(url.pathname + url.search));
  }
  return injectSessionState(await next(), 'locked');
}

/**
 * 网关判 404 的页面回答（旧 /en/…、不在 console 组的身份访问 /admin；主站与各子站共用）：回源取「站前缀 + NOT_FOUND_PROBE_PATH」拿该站自己的 404 页，状态码一律 404、private no-store，绝不带 Location。
 * 回源拿到的不是 HTML（或是跳转、或回源失败）→ 纯文本 404。
 * @param {Request} request
 * @param {(input?: Request) => Promise<Response>} next 回源函数
 * @param {string} prefix 站前缀（主站 ''，子站 '/blog' 这类）
 * @param {'valid'|'locked'} state 注入 404 页的会话状态
 * @returns {Promise<Response>}
 */
async function notFoundPage(request, next, prefix, state) {
  const plain = () => new Response('not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'private, no-store' } });
  let res;
  try {
    const probe = new URL(prefix + NOT_FOUND_PROBE_PATH, request.url);
    res = await next(new Request(probe.toString(), { method: 'GET', headers: request.headers }));
  } catch (e) {
    return plain();
  }
  const ct = (res && res.headers.get('Content-Type')) || '';
  if (!res || (res.status >= 300 && res.status < 400) || !ct.includes('text/html')) {
    if (res && res.body) res.body.cancel().catch(() => {});
    return plain();
  }
  const out = await injectSessionState(res, state);
  const headers = new Headers(out.headers);
  headers.delete('Location');
  headers.delete('Content-Length');
  headers.set('Cache-Control', 'private, no-store');
  return new Response(out.body, { status: 404, headers });
}

/**
 * 主站和子站共用的放行（v6 P4 起只认 v6 会话，定稿 v5.2 §十二第 105 行：janus 不再签发 / 验进站会话）：
 * - 接口（isApiPath）：accessOf = public → 交给 next；否则问账号 Worker 这个 v6 会话够不够这条路由的档（admit/identity-admit.js，
 *   一次 D1 查询在账号侧）→ 够就交给 next；有 v6 身份但档不够 403 forbidden；没有 v6 身份 401 common.unauthorized（不 302，fetch 不跟跳转；信封见 lib/http.js fail）
 * - 页面 / 静态文件：一律回源，HTML 注入会话状态（valid / locked，pageStateOf）
 * @param {Request} request
 * @param {(req?: Request) => Promise<Response>} next
 * @param {Record<string, any>} env
 * @param {Record<string, any>} [data] context.data（主站关口）：放 v6 结论给接口用
 */
async function admit(request, next, env, data) {
  const pathname = new URL(request.url).pathname;
  if (isApiPath(pathname)) {
    const access = accessOf(request.method, pathname);
    if (access === ACCESS.SWITCH) {
      /* v6.5.5 第 31、36 条：权限变量路由——访客也问；不能用 → 404（同不存在），能用的结论交给接口（switchGate 不再问一次） */
      const sw = await switchConclusion(env, request);
      if (data) data.sw = sw;
      if (!sw.allowed) return fail('common.not_found');
      return next();
    }
    if (access !== ACCESS.PUBLIC) {
      const v6 = await newSessionConclusion(env, request);
      /* 结论交给接口（admit/identity-admit.js v6ConclusionOf：/api/status、/api/answers、/api/models 不再问一次） */
      if (data) data.v6 = v6;
      /* 有 v6 身份但档不够 → 403 forbidden（同子站接口 Worker），不是 401：前端把 401 当「没登录」（清身份、预填 su） */
      if (!v6.allowed) return v6.signedIn ? fail('common.forbidden') : fail('common.unauthorized');
    }
    return next();
  }
  if (isAdminPath(pathname)) return adminPage(request, next, env);
  return injectSessionState(await next(), await pageStateOf(env, request));
}

/**
 * 页面状态（注入 data-sgx-lock-session）：v6 会话有效（admit/identity-admit.js newSessionSignedIn）→ valid；否则 locked。
 * 没带 sgx-session 不问账号 Worker。
 * @param {Record<string, any>} env @param {Request} request
 * @returns {Promise<'valid'|'locked'>}
 */
export async function pageStateOf(env, request) {
  return (await newSessionSignedIn(env, request)) ? 'valid' : 'locked';
}

/* 跳过会话检查的环境名（本地开发 / 单测 / passkey-e2e 预览）。其余值和缺失都按生产 */
const NON_PROD_ENVS = new Set(['preview', 'development', 'test']);

/** @param {any} context */
export async function onRequest(context) {
  const res = await handleRequest(context);
  /* /api/* 默认不缓存（各接口自己设过 Cache-Control 的不动） */
  try {
    if (isApiPath(new URL(context.request.url).pathname)) return withNoStore(res);
  } catch (e) {}
  return res;
}

/** @param {any} context */
async function handleRequest(context) {
  const { request, next, env } = context;
  const url = new URL(request.url);
  const host = url.hostname;
  const pathname = url.pathname;

  /* L1 链首：pages.dev 生产别名 301 到正式域名。
     只精确匹配 styrigx-space.pages.dev；hash/分支预览别名
     （如 xxx.styrigx-space.pages.dev）放行，不跳转。
     Cache-Control: no-store：绝不缓存这个跳转。 */
  if (host === 'styrigx-space.pages.dev') {
    return new Response(null, {
      status: 301,
      headers: {
        'Location': 'https://styrigx.com' + url.pathname + url.search,
        'Cache-Control': 'no-store',
      },
    });
  }

  /* 会话检查默认启用（fail closed）：只有 SGX_ENV 显式写成非生产值（NON_PROD_ENVS）且不是正式域名时才跳过；
     缺 SGX_ENV 或写错一律按生产处理 */
  const nonProd = !!(env && NON_PROD_ENVS.has(env.SGX_ENV));
  const isProd = !nonProd || host === 'styrigx.com' || host === 'www.styrigx.com';
  if (!isProd) return next();

  if (host === 'www.styrigx.com') {
    url.hostname = 'styrigx.com';
    return Response.redirect(url.toString(), 301);
  }
  if (host !== 'styrigx.com') {
    if (isApiPath(pathname)) {
      return fail('common.forbidden');
    }
    url.protocol = 'https:';
    url.hostname = 'styrigx.com';
    url.port = '';
    return Response.redirect(url.toString(), 301);
  }

  /* SGX_SITE 不是 'space' 一律拒绝（fail closed，与子站一致；配错站点名不再静默放行）。 */
  const site = env && env.SGX_SITE;
  if (site !== 'space') {
    console.error('[sgx-mw] SGX_SITE misconfigured: ' + JSON.stringify(site));
    if (isApiPath(pathname)) {
      return fail('common.internal');
    }
    return new Response('Server misconfigured', { status: 500 });
  }

  /* 旧 /en/…（P4-3 PR-4c 起英文是根路径上的源、中文 /zh/ 是翻译层，/en/ 不是任何东西）：网关自己判 404，不回源取 /en/ 地址、不 301。
     这里一律换成回源取一个必然不存在的地址（Pages 回最近的 404.html），状态码强制 404、no-store。 */
  const enPrefix = retiredEnSitePrefix(pathname);
  if (enPrefix !== null) return notFoundPage(request, next, enPrefix, await pageStateOf(env, request));

  /* 删掉的产品（/games、/games/…）：网关回源前直接 404，取主站自己的 404 页（见 REMOVED_PRODUCTS） */
  if (isRemovedProductPath(pathname)) return notFoundPage(request, next, '', await pageStateOf(env, request));

  return admit(request, next, env, context.data);
}

/* ================= 子站关口（原 src/subsites.js；合并 PR3 起按主域名路径前缀） ================= */

/**
 * 子站：博客、奇趣、日刻在主域名 styrigx.com 的 /blog/、/curio/、/daymark/ 下（合并 PR2 起和主站拼成一棵树、同一个 Pages），
 * 会话检查由网关统一做（合并 PR3，2026-11-03）；v5 S3 起和主站同一套放行（admit + 访问表 accessOf）。
 *
 * 子站 Pages 不持有任何公钥、不带验票代码。网关整站通配 styrigx.com/*（路由见 wrangler.toml）；
 * styrigx.com/curio/api/*、styrigx.com/daymark/api/*、styrigx.com/music/api/*、styrigx.com/book/api/* 是更具体的路由，归接口 Worker styrigx-atlas（space/workers/atlas；奇趣（音乐接口同一张表）、日刻各有自己的访问表），不进网关：
 *   - 页面、RSS、站点地图、index.json：公开，HTML 注入会话状态（valid / locked）+ private, no-store
 *   - /<站>/api/*（正常归接口 Worker，漏到网关时）：访问表默认 entry，没有 v6 会话 401 JSON、档不够 403
 *   - 静态资源后缀（js/css/字体/图片）直接回源，不验会话；/curio/、/daymark/ 下像图片的回答由 Pages 的 _worker.js 404
 * 写操作和私密内容（daymark 记句子、curio 改收藏 / 导入）由子站自己的接口 Worker
 * 经网关 JanusVerifier.admit 问账号 Worker 判 v6 会话的档。
 */
/** 子站所在的主机（主域名） */
const MAIN_HOST = 'styrigx.com';

/**
 * 主域名下的子站前缀：第一段路径 → 配置。新增子站加一项 + space/web/ 下的 content/<站>/、layouts/<站>/、assets/<站>/（space/scripts/check/check-worker-routes.mjs 的 SUBSITES 同步加）。
 */
export const SUBSITES = Object.freeze({
  blog: { site: 'blog' },
  curio: { site: 'curio' },
  daymark: { site: 'daymark' },
  /* music 搬家第 3 步（搬家设计稿 v1.1 3.1，2026-11-21）：音乐从奇趣搬出来成第四个子站（/music/、/music/zh/、/music/player/）；
     接口 /music/api/* 归 atlas（第 2 步登记的路由），漏到网关时和 /curio/api/* 一样按接口判（isApiPath） */
  music: { site: 'music' },
  /* 书库（设计稿 space-tasks「2026-11-28 书库并入 space 设计稿-v1.0」第 2 个 PR）：书库子站（/book/、/book/zh/、阅读器 /book/read/、上传 /book/admin/）；
     接口 /book/api/* 归 atlas（第 1 个 PR 登记的路由），漏到网关时同 /curio/api/* 按接口判（isApiPath） */
  book: { site: 'book' },
});

/* 不验会话的静态资源后缀（不含正文内容）。和原子站 middleware 白名单一致（图片后缀照旧，见代码方案待定 P3）。 */
const STATIC_EXT = new Set([
  'css', 'js', 'mjs', 'map',
  'woff', 'woff2', 'ttf', 'otf', 'eot',
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'ico',
]);

/* 不带正文的公开文件：博客的 manifest（浏览器不带 cookie 去取，挡了就是坏图标）。robots.txt / favicon.ico 在主域名根上，归主站。 */
const BLOG_MANIFEST = '/blog/manifest.json';

/**
 * 路径归一（只用来判断，不改回源地址）：百分号解码一次、反斜杠当斜杠、小写、连续斜杠并成一个、解析 . / .. 段。
 * /%62log/rss.xml、//blog/rss.xml、/BLOG/rss.xml、/blog%2Frss.xml、/css/..%2Fblog/rss.xml 都认成 /blog/rss.xml，
 * 不会漏到主站关口的公开后缀白名单（它对 .xml / .json 放行）或主站静态直通去回源拿全文 RSS（回源时 Pages 自己会解码）。
 * @param {string} pathname
 */
export function normPath(pathname) {
  let p = String(pathname || '');
  try { p = decodeURIComponent(p); } catch (e) { /* 解不开就按原样比 */ }
  p = p.replace(/\\/g, '/').toLowerCase().replace(/\/{2,}/g, '/');
  const out = [];
  const segs = p.split('/');
  for (let i = 1; i < segs.length; i++) {
    const seg = segs[i];
    if (seg === '.') { if (i === segs.length - 1) out.push(''); continue; }
    if (seg === '..') { out.pop(); if (i === segs.length - 1) out.push(''); continue; }
    out.push(seg);
  }
  return '/' + out.join('/');
}

/**
 * 子站路径是不是免会话的静态文件。只认「本来就规整」的路径：带百分号编码、反斜杠、多斜杠、. / .. 段的一律不算
 * （回源时 Pages 自己会解码，解码后指向哪个文件说不准，比如 rss.xml%3F.css），交给会话检查（fail closed）。
 * @param {string} pathname
 */
export function isStaticAsset(pathname) {
  const raw = String(pathname || '');
  if (/[%\\]/.test(raw)) return false;
  const p = normPath(raw);
  if (p !== raw.toLowerCase()) return false;
  if (p === BLOG_MANIFEST) return true;
  const dot = p.lastIndexOf('.');
  const slash = p.lastIndexOf('/');
  if (dot <= slash || dot < 0) return false;
  return STATIC_EXT.has(p.slice(dot + 1));
}

/**
 * 路径属于哪个子站（归一后的第一段）：/curio/xxx → curio。根上的文件和不认识的目录返回 null。
 * @param {string} pathname
 */
export function siteOf(pathname) {
  const seg = normPath(pathname).split('/')[1] || '';
  return Object.prototype.hasOwnProperty.call(SUBSITES, seg) ? SUBSITES[seg].site : null;
}

/**
 * 这个请求是不是子站：主域名 styrigx.com 且第一段在 SUBSITES。返回 { site } 或 null。
 * @param {URL} url
 */
export function subsiteOf(url) {
  if (!url || url.hostname !== MAIN_HOST) return null;
  const site = siteOf(url.pathname);
  return site ? { site } : null;
}

/**
 * 子站请求处理（只在 subsiteOf(url) 命中时调用；handler.js 已先把静态后缀直通回源，这里再判一次兜底）。
 * @param {Request} request
 * @param {Record<string, any>} env  已换好密钥字符串的 env
 * @param {(req: Request) => Promise<Response>} origin  回源函数
 */
export async function handleSubsite(request, env, origin) {
  const url = new URL(request.url);
  if (!subsiteOf(url)) return fail('common.not_found');
  /* 旧 /<站>/en/…（静态后缀也算：/blog/en/x.js 不直通回源）：和主站 /en/… 同一条规则，404 页取该站自己的 */
  const enPrefix = retiredEnSitePrefix(url.pathname);
  if (enPrefix === null && isStaticAsset(url.pathname)) return origin(request);
  if (enPrefix !== null) return notFoundPage(request, origin, enPrefix, await pageStateOf(env, request));
  return admit(request, () => origin(request), env);
}
