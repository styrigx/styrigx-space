/**
 * @fileoverview 管理页登录地址与 next 校验（管理页 GUI 登录设计稿 v1.2 §十二 12.3、12.4）：纯函数，不 import 任何东西。
 * 网关 gate.js adminPage 用它拼 302 的 Location；e2e 的网关替身（tests/space/e2e/helpers/admin-login.cjs）动态 import 同一份，两边不分叉。
 * next 只在网关校验这一处（12.4「网关唯一实现」）：前端不解析 next。
 */

/** 同语言登录页（中文前缀 /zh/admin/，12.1 第 1 条） @param {boolean} zh @returns {string} */
export function adminLoginPath(zh) {
  return zh ? '/zh/admin/login/' : '/admin/login/';
}

/** 不合格时回落的默认页 @param {boolean} zh @returns {string} */
export function adminHome(zh) {
  return zh ? '/zh/admin/' : '/admin/';
}

/* 12.4 第 4 条：路径整串匹配；段只许 unreserved 字符（没有 %，编码绕法一起挡掉），大小写精确 */
const NEXT_PATH_RE = /^\/(?:zh\/)?admin(?:\/[A-Za-z0-9._~-]+)*\/?$/;
/* 12.4 第 6 条：登录页本身 */
const LOGIN_SELF = new Set(['/admin/login', '/admin/login/', '/zh/admin/login', '/zh/admin/login/']);
/* 12.4 第 1 条 */
const NEXT_MAX = 2048;

/**
 * safeAdminNext（12.4）：raw = URLSearchParams.get('next')（已解过一次码）。任一条不满足就回 adminHome(zh)。
 * 1 非空、长度 ≤ 2048；2 全是可打印 ASCII（0x21–0x7E）；3 不含 \ 与 #、不以 // 开头；
 * 4 按第一个 ? 分路径与查询，路径整串匹配 NEXT_PATH_RE；5 路径里没有 . / .. 段；6 不是登录页本身；7 查询串原样保留。
 * 合格就原样当 Location：第 4 条保证以单个 / 开头、是站内路径（不会被当成协议相对地址或绝对 URL）。
 * next 的语言和登录页不一致时照样放行（都在本站 /admin 下），语言只决定回落到哪个默认页。
 * @param {string|null|undefined} raw @param {boolean} zh @returns {string}
 */
export function safeAdminNext(raw, zh) {
  const fallback = adminHome(zh);
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > NEXT_MAX) return fallback;
  if (!/^[\x21-\x7e]+$/.test(raw)) return fallback;
  if (raw.indexOf('\\') >= 0 || raw.indexOf('#') >= 0 || raw.startsWith('//')) return fallback;
  const q = raw.indexOf('?');
  const path = q < 0 ? raw : raw.slice(0, q);
  if (!NEXT_PATH_RE.test(path)) return fallback;
  if (path.split('/').some((s) => s === '.' || s === '..')) return fallback;
  if (LOGIN_SELF.has(path)) return fallback;
  return raw;
}
