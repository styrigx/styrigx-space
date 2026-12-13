/**
 * v6 会话的门：请求带会话 cookie（sgx-session）时，经服务绑定 ACCOUNT_VERIFIER.admit() 问账号 Worker
 * 「这个会话能不能走这条路由」，只认 allowed === true。
 *
 * - 没有 sgx-session cookie → 不问，按访客处理。例外：挂了权限变量（switch）的路由（v6.5.5 第 36 条）访客也问——
 *   变量的值在账号库，访客能不能用由账号 Worker 的 permits 回答（switchConclusion / JanusVerifier.admit）。
 * - 判断不在网关：路由要哪一档、身份够不够，都在账号 Worker（access/route-access.js + access/groups.js permits）；网关只传方法和路径。
 * - 绑定没配 / RPC 抛错 / 回了看不懂的东西 → 不放行（fail closed）。
 *
 * 不 import 任何账号代码（规则 14）；只用字符串。切 Cookie 头只用 lib/cookies.js。
 */
import { readCookie, MAX_COOKIE_HEADER } from '../lib/cookies.js';

/** 新会话 cookie 名（同账号 Worker identity/session.js SESSION_COOKIE；单测核对两边一致） */
export const NEW_SESSION_COOKIE = 'sgx-session';

/**
 * 新会话能不能走这条路由。没 cookie → false（不问）。
 * @param {Record<string, any>} env @param {Request} request
 * @returns {Promise<boolean>}
 */
export async function newSessionAdmits(env, request) {
  if (!request || !readCookie(request, NEW_SESSION_COOKIE)) return false;
  const cookie = (request.headers.get('Cookie') || '').slice(0, MAX_COOKIE_HEADER);
  const v = env && env.ACCOUNT_VERIFIER;
  if (!v || typeof v.admit !== 'function') return false;
  try {
    const r = await v.admit(cookie, String(request.method || 'GET').toUpperCase(), new URL(request.url).pathname);
    return !!(r && typeof r === 'object' && r.allowed === true);
  } catch (e) {
    console.error('[sgx-auth] account admit rpc failed: ' + (e && /** @type {any} */ (e).name ? /** @type {any} */ (e).name : 'error'));
    return false;
  }
}

/* ---------------- 割接（v6 cutover）：网关自己的接口与子站接口 Worker 也认新会话 ---------------- */

/** RPC 里 action 的写法（同账号 Worker rpc/account-verifier.js ACTION_RE） */
const ACTION_RE = /^[a-z0-9.-]{1,32}$/;

/** 没有 v6 身份的结论（normalizeAdmit 的 fail-closed 默认） */
export const V6_DENIED = Object.freeze({ allowed: false, signedIn: false, uid: null, root: false });

/**
 * 账号 Worker 回的放行结论 → 网关 / 子站用的四项（白名单）：
 * - allowed：allowed === true 且有 uid（坏 cookie 走 public 档不算进门）；问了 action 的还要回答里带回同一个 action
 *   （账号 Worker 旧版本不认 action 时回的是路由档，不能当 action 的结论）
 * - signedIn：有一个 v6 身份（档不够时回 403 而不是 401 用）
 * - root：当前身份是 root（非救援），给审计用
 * @param {any} r @param {string} [action]
 */
export function normalizeAdmit(r, action) {
  if (!r || typeof r !== 'object') return V6_DENIED;
  const uid = Number.isInteger(r.uid) ? r.uid : null;
  const same = action ? r.action === action : !r.action;
  const allowed = r.allowed === true && uid !== null && same;
  return Object.freeze({ allowed, signedIn: uid !== null, uid, root: allowed && r.root === true && r.rescue !== true });
}

/**
 * 问账号 Worker：这个新会话能不能走这条路由（给了 action 就按那个 action 的档）。原样回账号 Worker 的结论；没绑定 / 出错 → null。
 * 子站接口 Worker 经 JanusVerifier.admit 转来，网关自己的接口（/api/audits）经 newSessionConclusion。
 * opts.anon（v6.5.5 第 36 条）：没有 sgx-session 也问（只给 switch 路由：访客能不能用由账号 Worker 判；cookie 头原样不带会话）。
 * @param {Record<string, any>} env @param {string} cookieHeader @param {string} method @param {string} pathname @param {string} [action]
 * @param {{anon?: boolean}} [opts]
 */
export async function askAdmit(env, cookieHeader, method, pathname, action, opts) {
  const v = env && env.ACCOUNT_VERIFIER;
  if (!v || typeof v.admit !== 'function') return null;
  if (action !== undefined && (typeof action !== 'string' || !ACTION_RE.test(action))) return null;
  const cookie = typeof cookieHeader === 'string' ? cookieHeader.slice(0, MAX_COOKIE_HEADER) : '';
  if (!/(?:^|;\s*)sgx-session=[^;]+/.test(cookie) && !(opts && opts.anon === true && action === undefined)) return null;
  try {
    const m = typeof method === 'string' ? method.toUpperCase().slice(0, 10) : '';
    const p = typeof pathname === 'string' ? pathname.slice(0, 2048) : '';
    return await (action ? v.admit(cookie, m, p, { action }) : v.admit(cookie, m, p));
  } catch (e) {
    console.error('[sgx-auth] account admit rpc failed: ' + (e && /** @type {any} */ (e).name ? /** @type {any} */ (e).name : 'error'));
    return null;
  }
}

/**
 * 网关自己的接口用：这个请求的新会话结论（normalizeAdmit 的四项）。没 cookie → V6_DENIED（不问）。
 * @param {Record<string, any>} env @param {Request} request @param {string} [action]
 */
export async function newSessionConclusion(env, request, action) {
  if (!request || !readCookie(request, NEW_SESSION_COOKIE)) return V6_DENIED;
  const r = await askAdmit(env, request.headers.get('Cookie') || '', String(request.method || 'GET'), new URL(request.url).pathname, action);
  return normalizeAdmit(r, action);
}

/* ---------------- v6.5.5：权限变量（switch）路由的门 ---------------- */

/** switch 路由没问到 / 看不懂时的结论（fail closed：当关、当访客） */
export const SWITCH_DENIED = Object.freeze({ allowed: false, signedIn: false, uid: null, root: false, switchOn: false });

/**
 * 账号 Worker 对 switch 路由的回答 → { allowed, signedIn, uid, root, switchOn }（白名单）。
 * allowed 只看 allowed === true（访客没有 uid 也能 allowed：变量开时谁都能用）；回答必须带回 switch（字符串）且没带 action，
 * 否则当拒（账号 Worker 旧版本 / 路由不是 switch 路由，不能当变量的结论）。switchOn = 变量的实际值（成员在变量关时也 allowed，调用方据此标 no-store）。
 * @param {any} r
 */
export function normalizeSwitch(r) {
  if (!r || typeof r !== 'object' || typeof r.switch !== 'string' || !r.switch || (r.action !== undefined && r.action !== '')) return SWITCH_DENIED;
  const uid = Number.isInteger(r.uid) ? r.uid : null;
  return Object.freeze({ allowed: r.allowed === true, signedIn: uid !== null, uid, root: r.allowed === true && r.root === true && r.rescue !== true, switchOn: r.switchOn === true });
}

/**
 * switch 路由的结论（v6.5.5 第 31、36 条）：带不带会话都问账号 Worker（访客的回答也在那边）。没绑定 / 出错 → SWITCH_DENIED。
 * @param {Record<string, any>} env @param {Request} request
 */
export async function switchConclusion(env, request) {
  if (!request) return SWITCH_DENIED;
  const r = await askAdmit(env, request.headers.get('Cookie') || '', String(request.method || 'GET'), new URL(request.url).pathname, undefined, { anon: true });
  return normalizeSwitch(r);
}

/**
 * 网关自己的 switch 路由（/api/status、/api/answers、/api/models）的门：关口（gate.js admit）问过就用 context.data.sw，没有（非生产关口不验、
 * 单测直接调接口）就自己问一次。'ok' 放行；'not_found' = 变量关且不是成员（访客 404，从不出锁卡、不回 401 / 403，第 31 条）。
 * @param {{ request: Request, env: any, data?: any }} context
 * @returns {Promise<'ok'|'not_found'>}
 */
export async function switchGate(context) {
  const d = context && context.data;
  let v = d && d.sw && typeof d.sw === 'object' && typeof d.sw.allowed === 'boolean' ? d.sw : null;
  if (!v) {
    v = await switchConclusion(context.env, context.request);
    if (d) d.sw = v;
  }
  return v.allowed ? 'ok' : 'not_found';
}

/**
 * 网关自己的接口用（/api/status、/api/answers、/api/models）：这个请求的 v6 结论（路由档）。关口（gate.js admit）问过就放在 context.data.v6，直接用；
 * 没有（非生产关口不验、单测直接调接口）就自己问一次。
 * @param {{ request: Request, env: any, data?: any }} context
 */
export async function v6ConclusionOf(context) {
  const d = context && context.data;
  if (d && d.v6 && typeof d.v6 === 'object' && typeof d.v6.allowed === 'boolean') return d.v6;
  const v = await newSessionConclusion(context.env, context.request);
  if (d) d.v6 = v;
  return v;
}

/**
 * 网关自己的接口的门（v6 P4 起只认 v6 会话）：v6 会话的路由档够 → 'ok'；有 v6 身份但档不够 → 'forbidden'；没有 → 'unauthorized'。
 * 判断不在网关（账号 Worker 的 ROUTE_ACCESS + permits），这里只认结论。
 * @param {{ request: Request, env: any, data?: any }} context
 * @returns {Promise<'ok'|'forbidden'|'unauthorized'>}
 */
export async function v6Gate(context) {
  const v = await v6ConclusionOf(context);
  if (v.allowed) return 'ok';
  return v.signedIn ? 'forbidden' : 'unauthorized';
}

/* ---------------- 2c：AI 回答的私密范围按 v6 身份 ---------------- */

/**
 * AI 私密范围问的路由 + action（ROUTE_ACCESS POST /api/answers 的 actions.private）。GET /api/models（模型列表的 can_choose）也问这一条：
 * styrigx-ai 用同一个结论头决定私密召回和能不能切模型，两边得一致。判断只在账号 Worker 的 ROUTE_ACCESS + permits()。
 */
export const AI_PRIVATE = Object.freeze({ method: 'POST', path: '/api/answers', action: 'private' });

/**
 * 这个请求的 v6 身份能不能看 AI 的私密召回（AI_PRIVATE 放行，回答带回同一个 action）。没 sgx-session 不问；出错 / 看不懂 → false。
 * @param {Record<string, any>} env @param {Request} request
 * @returns {Promise<boolean>}
 */
export async function v6AiPrivate(env, request) {
  if (!request || !readCookie(request, NEW_SESSION_COOKIE)) return false;
  const r = await askAdmit(env, request.headers.get('Cookie') || '', AI_PRIVATE.method, AI_PRIVATE.path, AI_PRIVATE.action);
  return normalizeAdmit(r, AI_PRIVATE.action).allowed;
}

/* ---------------- 2b：页面状态（data-sgx-lock-session）也认 v6 新会话 ---------------- */

/**
 * 页面状态判 v6 时问的路由：「本人」的代表（v6.5.4 第 5c 条，Gray 2026-12-12 21:56：PAGE_PROBE 只查本人，从不查组）。
 * POST /api/identity 的 action who 在账号路由表里是 selfActions（第 26 条：有已登录身份就放），不在救援白名单 → 救援会话不算登录，同改前。
 * 改前是 GET /api/prefs（user 档的代表）；它改挂 site-manage（第 27 条）以后，不在 site-manage 的 styrigx 会被当成没登录，所以换掉。
 * 用一条真实路由 + action 而不是另立一档：判断仍只在账号 Worker 的 ROUTE_ACCESS + permits()，网关只传方法、路径和 action。
 * 单测核对它在账号路由表里是本人、不是救援可用、不挂任何组。
 */
export const PAGE_PROBE = Object.freeze({ method: 'POST', path: '/api/identity', action: 'who' });

/**
 * 这个请求有没有一个有效的 v6 身份（页面该画 valid）：带 sgx-session、账号 Worker 判 PAGE_PROBE 放行（有 uid）。
 * 过期 / epoch 不等 / 用户禁用 / 坏令牌 → 账号 Worker 回没有 uid → false；救援会话 → 不在白名单拒 → false。没 cookie 不问；出错 → false。
 * @param {Record<string, any>} env @param {Request} request
 * @returns {Promise<boolean>}
 */
export async function newSessionSignedIn(env, request) {
  if (!request || !readCookie(request, NEW_SESSION_COOKIE)) return false;
  const r = await askAdmit(env, request.headers.get('Cookie') || '', PAGE_PROBE.method, PAGE_PROBE.path, PAGE_PROBE.action);
  return normalizeAdmit(r, PAGE_PROBE.action).allowed;
}

/* ---------------- /admin：console 组的页面守卫（v6.5.4 第 5、5b 条） ---------------- */

/**
 * /admin 守卫问的路由（v6.5.4 第 5b 条，Gray 2026-12-12 21:56）：GET /api/console——账号路由表里唯一一条 console 档的路由，不标救援。
 * 进控制台只看 console 组（第 5 条：不按 manage 组、不按 webmaster 档）；root 由 permits 第 2 步放行，救援会话第 1 步拒。
 * admit 只收方法和路径、不收档位，所以拿这条专门的路由当代表；只问权限，不执行这条路由。
 * 单测核对它在账号路由表里是 console 档、不是救援可用，且 console 档只有这一条。
 */
export const ADMIN_PROBE = Object.freeze({ method: 'GET', path: '/api/console' });

/**
 * 这个请求的 v6 身份能不能进 /admin（ADMIN_PROBE 放行 = 在 console 组，或 root）。没 sgx-session 不问；出错 / 看不懂 → false。
 * @param {Record<string, any>} env @param {Request} request
 * @returns {Promise<boolean>}
 */
export async function newSessionAdmin(env, request) {
  if (!request || !readCookie(request, NEW_SESSION_COOKIE)) return false;
  const r = await askAdmit(env, request.headers.get('Cookie') || '', ADMIN_PROBE.method, ADMIN_PROBE.path);
  return normalizeAdmit(r).allowed;
}

/* ---------------- D-3 a′：一次性 sudo 票核销（atlas → JanusVerifier.admitSudoTickets → 这里 → 账号 Worker） ---------------- */

/** 票的写法（同账号 Worker identity/sudo-ticket.js SUDO_TICKET_RE） */
const SUDO_TICKET_RE = /^[A-Za-z0-9_-]{43}$/;

/**
 * 把票交给账号 Worker 核销（AccountVerifier.admitSudoTickets）。原样回账号 Worker 的结论；没绑定 / 票或参数不合法 / 出错 → null。
 * 票只透传，不进日志（出错也只记错误名）。
 * @param {Record<string, any>} env @param {string} cookieHeader @param {string} ticket @param {string} method @param {string} pathname
 */
export async function askAdmitSudoTickets(env, cookieHeader, ticket, method, pathname) {
  const v = env && env.ACCOUNT_VERIFIER;
  if (!v || typeof v.admitSudoTickets !== 'function') return null;
  if (typeof ticket !== 'string' || !SUDO_TICKET_RE.test(ticket)) return null;
  const cookie = typeof cookieHeader === 'string' ? cookieHeader.slice(0, MAX_COOKIE_HEADER) : '';
  if (!/(?:^|;\s*)sgx-session=[^;]+/.test(cookie)) return null;
  try {
    const m = typeof method === 'string' ? method.toUpperCase().slice(0, 10) : '';
    const p = typeof pathname === 'string' ? pathname.slice(0, 2048) : '';
    return await v.admitSudoTickets(cookie, ticket, m, p);
  } catch (e) {
    console.error('[sgx-auth] account admitSudoTickets rpc failed: ' + (e && /** @type {any} */ (e).name ? /** @type {any} */ (e).name : 'error'));
    return null;
  }
}

/** 别的 Worker 能记的 root 特权操作命令字（同账号 Worker REMOTE_AUDIT_COMMANDS） */
const AUDIT_RE = /^(?:rm-bulk|import|export)(?:\s[\x20-\x7e]{0,190})?$/;

/**
 * root 的特权内容操作留痕：经 ACCOUNT_VERIFIER.createAudits 写账号侧身份审计（账号 Worker 重新判会话，只认真 root）。尽力而为，从不抛错。
 * @param {Record<string, any>} env @param {string} cookieHeader @param {string} command @param {string} address 客户端 IP
 * @returns {Promise<boolean>}
 */
export async function createAudits(env, cookieHeader, command, address) {
  const v = env && env.ACCOUNT_VERIFIER;
  if (!v || typeof v.createAudits !== 'function') return false;
  if (typeof command !== 'string' || !AUDIT_RE.test(command)) return false;
  try {
    const cookie = typeof cookieHeader === 'string' ? cookieHeader.slice(0, MAX_COOKIE_HEADER) : '';
    return (await v.createAudits(cookie, command, typeof address === 'string' ? address.slice(0, 64) : '')) === true;
  } catch (e) {
    return false;
  }
}
