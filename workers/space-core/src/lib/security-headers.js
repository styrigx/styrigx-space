/**
 * @fileoverview 安全响应头（纵深防御）的唯一定义处。
 *
 * 谁在用：
 * - 网关（src/app.js）：主站 styrigx.com 经过网关的每个响应（页面、302、/api/*）→ applyMainSiteHeaders
 *   子站（styrigx.com/blog/、/curio/、/daymark/，按路径前缀）经过网关的响应 → applySubsiteHeaders（低风险的一组，见下）
 *   子站静态资源直通回源 → applySubsiteStaticHeaders（只补 HSTS、nosniff）
 * - 账号 Worker、分享短链 Worker（styrigx.com 上更具体的路由）→ applyMainSiteHeaders
 * - 网关对书库阅读器路径（BOOK_READER_PATTERNS）→ applyBookReaderHeaders（见下「例外」）
 * - Pages 静态文件：space/web/static/_headers 里 @gen-security-headers 那一段由 space/scripts/gen/gen-csp.mjs 按本文件生成（--check 防漂移）
 * - Pages 的 space/web/static/_worker.js（*.pages.dev → 301）不能 import，自己抄了一份常量，单测核对和这里一致
 *
 * 强制的 CSP（Content-Security-Policy）只放「不可能弄坏脚本」的指令：
 *   frame-ancestors 'none'（防点击劫持）、object-src 'none'、base-uri 'self'、form-action 'self'。
 *   全站唯一的 <form> 是聊天输入框（JS 接管提交，没有 action，退化提交也是同源），su / 通行密钥都不走表单提交。
 *   主站和其他子站的强制策略里绝不出现 script-src / style-src / default-src 等：一旦写错，终端、通行密钥脚本被拦，谁都登录不了
 *   （唯一例外是书库阅读器的 script-src，见下）。
 * script-src / style-src / connect-src / img-src 等先放 Content-Security-Policy-Report-Only：不拦，违规报到 /api/csp-report
 *   （report-uri 给旧浏览器，report-to + Reporting-Endpoints 给新的；网关 core/csp-report.js 只记日志、回 204、不存任何东西，2026-11-09）。
 *   内联脚本的 sha256 由 space/scripts/gen/gen-csp.mjs 从生产构建（hugo --minify -s space/web）算出，写进 csp-hashes.js；CI 里 --check。
 *   style-src 暂时 'unsafe-inline'：模板里有几十个 style="" 属性、首屏主题色 <style> 是脚本动态插的，不在这次改。
 * 子站内容（网关代理的 /blog/、/curio/、/daymark/ 页面）不套主站的完整 CSP：三块内容的脚本、外链各不相同，要各自审计后再加。
 *   子站只加不可能弄坏页面的一组（C9）：HSTS、nosniff、Referrer-Policy、X-Frame-Options: DENY，
 *   以及只含 frame-ancestors / object-src / base-uri 的强制 CSP（不含 form-action：curio 表单由 JS 接管，未逐一确认）。
 *   子站自己已经发了的头一律不覆盖（HSTS 除外，网关统一定值）。本仓库里没有任何 iframe 嵌子站的用法。
 * 例外：书库阅读器 /book/read/、/book/zh/read/（BOOK_READER_PATTERNS，设计稿 space-tasks「2026-12-01 书库阅读器 CSP 设计稿」）
 *   用自己的一套 bookReaderHeaderList()，网关 applyBookReaderHeaders 一律覆盖，_headers 里由 gen-csp.mjs 生成同值的特例规则：
 *   强制 CSP = 上面 4 条 + script-src 'self' <全站内联脚本哈希>（不含 blob:、unsafe-inline、unsafe-eval）。
 *   为什么破「强制里不放 script-src」的例：foliate-js 把 EPUB 章节渲染进 blob: iframe，sandbox 写死 allow-same-origin allow-scripts，
 *   不剥 <script>；blob: 文档继承页面的 CSP，页面强制的 script-src 是挡住书里脚本的唯一一道闸。阅读器自己的首屏内联脚本全部在哈希里
 *   （gen-csp 从构建产物取并集、CI --check），第三方库都是同源文件，pdf.js 关了 isEvalSupported；书库 e2e 在这套头下打开 EPUB / PDF 守着。
 *   其余指令（style / img / font / media / connect / frame / worker…）放阅读器自己的 Report-Only（不继承主站那条），观察后再定是否强制。
 *
 * HSTS：max-age=31536000，不带 includeSubDomains、不 preload。
 *   styrigx.com 的子域名不全由本仓库管（DNS 记录在 Cloudflare 后台），没法从仓库确认它们都只走 HTTPS；
 *   includeSubDomains 一旦发出去一年内收不回来。
 */
import { INLINE_SCRIPT_HASHES } from './csp-hashes.js';

export const HSTS = 'max-age=31536000';
export const REFERRER_POLICY = 'strict-origin-when-cross-origin';
export const X_FRAME_OPTIONS = 'DENY';
export const NOSNIFF = 'nosniff';
/* 只关掉本站从来不用的能力。navigator.geolocation（天气定位）、WebAuthn（publickey-credentials-*）、剪贴板、分享保持默认（同源可用），
   不写进来，避免将来改错把通行密钥关掉。 */
export const PERMISSIONS_POLICY = 'camera=(), microphone=(), payment=(), usb=(), serial=(), hid=(), midi=(), display-capture=()';

/** 强制执行的 CSP：不含任何 script / style / default 指令（单测检查；书库阅读器另见 CSP_BOOK_READER_ENFORCED） */
export const CSP_ENFORCED = "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'";

/** 主站页面会连的外部地址（connect-src）：天气（open-meteo 预报 + 城市解析）。日刻 · 今日一句合并 PR3 起同源（/daymark/api/today），不再列 */
export const CONNECT_EXTERNAL = [
  'https://api.open-meteo.com',
  'https://geocoding-api.open-meteo.com',
];

/** Report-Only CSP 的报告地址（网关 workers/space-core/src/core/csp-report.js 接，只记日志）；同源相对路径，预览站报给自己 */
export const CSP_REPORT_PATH = '/api/csp-report';
/** Reporting-Endpoints 里的端点名（report-to 指令引用它） */
export const CSP_REPORT_GROUP = 'csp-endpoint';
export const REPORTING_ENDPOINTS = CSP_REPORT_GROUP + '="' + CSP_REPORT_PATH + '"';

/** script-src：同源文件 + 全站会执行的内联脚本哈希（csp-hashes.js，gen-csp 从构建产物取并集）；不含 blob:、unsafe-* */
export const SCRIPT_SRC = "script-src 'self' " + INLINE_SCRIPT_HASHES.map((h) => "'" + h + "'").join(' ');

/** 只报告、不拦截的完整 CSP（主站） */
export const CSP_REPORT_ONLY = [
  "default-src 'self'",
  SCRIPT_SRC,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  'connect-src ' + ["'self'"].concat(CONNECT_EXTERNAL).join(' '),
  "frame-src 'none'",
  "worker-src 'none'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  'report-uri ' + CSP_REPORT_PATH,
  'report-to ' + CSP_REPORT_GROUP,
].join('; ');

/**
 * 主站的全部安全头（名字 → 值）。顺序即 _headers 里的顺序。
 * @returns {Array<[string, string]>}
 */
export function mainSiteHeaderList() {
  return [
    ['Strict-Transport-Security', HSTS],
    ['X-Content-Type-Options', NOSNIFF],
    ['X-Frame-Options', X_FRAME_OPTIONS],
    ['Referrer-Policy', REFERRER_POLICY],
    ['Permissions-Policy', PERMISSIONS_POLICY],
    ['Content-Security-Policy', CSP_ENFORCED],
    ['Content-Security-Policy-Report-Only', CSP_REPORT_ONLY],
    ['Reporting-Endpoints', REPORTING_ENDPOINTS],
  ];
}

/**
 * 书库阅读器的路径（_headers 模式写法；构建产物里只有这两处阅读器页，/book/en/… 已退役）。
 * 网关按 isBookReaderPath 判，_headers 由 gen-csp.mjs 按这张表各生成一条规则。
 */
export const BOOK_READER_PATTERNS = Object.freeze(['/book/read/*', '/book/zh/read/*']);

/** 书库阅读器的强制 CSP：主站 4 条 + script-src（EPUB 章节 blob: iframe 继承它，挡住书里的脚本；见文件头「例外」） */
export const CSP_BOOK_READER_ENFORCED = CSP_ENFORCED + '; ' + SCRIPT_SRC;

/** 书库阅读器的 Report-Only CSP（不继承主站那条）：foliate 的章节 blob: iframe、样式、字体、图片、pdf.js 同源 worker 都按实际用法放行，先只报告 */
export const CSP_BOOK_READER_REPORT_ONLY = [
  "default-src 'self'",
  SCRIPT_SRC,
  "style-src 'self' 'unsafe-inline' blob:",
  "img-src 'self' data: blob:",
  "font-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "connect-src 'self'",
  'frame-src blob:',
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  'report-uri ' + CSP_REPORT_PATH,
  'report-to ' + CSP_REPORT_GROUP,
].join('; ');

/**
 * 书库阅读器的全部安全头：和主站同名同序，只换两条 CSP。
 * @returns {Array<[string, string]>}
 */
export function bookReaderHeaderList() {
  return mainSiteHeaderList().map(([k, v]) => {
    if (k === 'Content-Security-Policy') return [k, CSP_BOOK_READER_ENFORCED];
    if (k === 'Content-Security-Policy-Report-Only') return [k, CSP_BOOK_READER_REPORT_ONLY];
    return [k, v];
  });
}

/**
 * 路径是不是书库阅读器（按 BOOK_READER_PATTERNS 的前缀判；网关传归一后的路径，编码 / 大小写绕法也落到这套更严的头）。
 * @param {string} pathname
 */
export function isBookReaderPath(pathname) {
  return BOOK_READER_PATTERNS.some((p) => pathname.startsWith(p.slice(0, -1)));
}

/* 已经自己定过、比默认更严的头不覆盖：分享短链 /s/<码> 用 Referrer-Policy: no-referrer（码不能出现在 Referer 里） */
const KEEP_IF_PRESENT = new Set(['referrer-policy']);

/**
 * 复制一份响应再改头（Response.redirect() / fetch 回来的响应头是只读的）。
 * @param {Response} res
 */
function mutable(res) {
  return new Response(res.body, res);
}

/**
 * 给主站响应加安全头（页面、跳转、接口都加；CSP 对 JSON / 图片 / 空 body 的跳转没有副作用）。
 * @param {Response} res
 * @returns {Response}
 */
export function applyMainSiteHeaders(res) {
  if (!res) return res;
  const out = mutable(res);
  for (const [k, v] of mainSiteHeaderList()) {
    if (KEEP_IF_PRESENT.has(k.toLowerCase()) && out.headers.has(k)) continue;
    out.headers.set(k, v);
  }
  return out;
}

/**
 * 书库阅读器的响应：bookReaderHeaderList() 一律覆盖（不是「子站没发才补」：Pages 回的是同值，覆盖保证网关这一层也是这套）。
 * @param {Response} res
 * @returns {Response}
 */
export function applyBookReaderHeaders(res) {
  if (!res) return res;
  const out = mutable(res);
  for (const [k, v] of bookReaderHeaderList()) out.headers.set(k, v);
  return out;
}

/** 子站的强制 CSP：只有防嵌入、禁插件、锁 base 三条，不含 script / style / default / form-action（单测检查） */
export const CSP_SUBSITE_ENFORCED = "frame-ancestors 'none'; object-src 'none'; base-uri 'self'";

/**
 * 子站经过网关的响应要补的头（名字 → 值）。HSTS 之外都是「子站没发才补」。
 * 不含 Permissions-Policy、Report-Only CSP：子站内容各自审计后再定（见文件头）。
 * @returns {Array<[string, string]>}
 */
export function subsiteHeaderList() {
  return [
    ['Strict-Transport-Security', HSTS],
    ['X-Content-Type-Options', NOSNIFF],
    ['X-Frame-Options', X_FRAME_OPTIONS],
    ['Referrer-Policy', REFERRER_POLICY],
    ['Content-Security-Policy', CSP_SUBSITE_ENFORCED],
  ];
}

/**
 * 子站（网关代理的 styrigx.com/blog/、/curio/、/daymark/）响应：HSTS 统一设定（不带 includeSubDomains）；
 * 其余几项只在子站自己没发时补上，不覆盖子站已有的值（子站已有任何 CSP 时也不再补）。
 * @param {Response} res
 * @returns {Response}
 */
export function applySubsiteHeaders(res) {
  if (!res) return res;
  const out = mutable(res);
  for (const [k, v] of subsiteHeaderList()) {
    if (k === 'Strict-Transport-Security') { out.headers.set(k, v); continue; }
    if (!out.headers.has(k)) out.headers.set(k, v);
  }
  return out;
}

/**
 * 子站静态资源（原样回源、不验会话的那条路径）：只补 HSTS 和 nosniff，都是没有才补，其余原样。
 * @param {Response} res
 * @returns {Response}
 */
export function applySubsiteStaticHeaders(res) {
  if (!res) return res;
  const out = mutable(res);
  if (!out.headers.has('Strict-Transport-Security')) out.headers.set('Strict-Transport-Security', HSTS);
  if (!out.headers.has('X-Content-Type-Options')) out.headers.set('X-Content-Type-Options', NOSNIFF);
  return out;
}
