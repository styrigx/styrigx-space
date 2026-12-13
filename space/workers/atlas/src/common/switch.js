/**
 * @fileoverview atlas 公用：权限变量（switch）路由的门与 /me 的变量（v6.5 权限设计稿 v6.5.5 第 31、34、36、37 条，Gray 2026-12-13）。
 *
 * 判断仍只在账号 Worker 的 permits()；本文件不比组、不读变量的值，只认结论：
 * - switchGuard(context)：路由表行 access 'switch' 的守卫（各产品 GUARDS.switch）。经网关 JanusVerifier.admit（opts.switch，带不带会话都问）
 *   问账号 Worker「这个调用者能不能走这条路由」：不能 → 404 common.not_found（同不存在，从不出锁卡、不回 401 / 403，第 31 条）；
 *   能但变量关（只有成员才走得到这里）→ 记下 context.data.switchOff，handler 跑完由 withSwitchHeaders 把响应改成 `private, no-store`
 *   （第 34 条 (a)）。守卫在 handler 之前：先判变量，再查缓存（daymark today 的 caches.default 在 handler 里，变量关时不读不写），再过滤私密行。
 * - switchOff(context)：handler 里问「变量是不是关着」（today 据此跳过内部缓存）。
 * - switchesOf(context, product)：/me 用——经网关 JanusVerifier.switches 取「当前调用者能不能用」的全部变量，只留本产品的（D3）。
 * 绑定没有 / 出错 / 回答看不懂 → 一律当不能用（fail closed）。
 *
 * 叶子模块：只 import common/http.js。
 */
import { fail } from './http.js';

const COOKIE_MAX = 8192;

/** 没问到 / 看不懂：当不能用 */
export const SWITCH_DENIED = Object.freeze({ allowed: false, switchOn: false });

/**
 * 网关回答 → { allowed, switchOn }。回答必须带回 switch（变量名）且没带 action，否则当拒（不是变量的结论）。
 * allowed 不要求 uid：变量开时访客也能用。
 * @param {any} r
 */
export function normalizeSwitch(r) {
  if (!r || typeof r !== 'object' || typeof r.switch !== 'string' || !r.switch || (r.action !== undefined && r.action !== '')) return SWITCH_DENIED;
  return Object.freeze({ allowed: r.allowed === true, switchOn: r.switchOn === true });
}

/** @param {any} context */
function cookieOf(context) {
  return ((context.request && context.request.headers && context.request.headers.get('Cookie')) || '').slice(0, COOKIE_MAX);
}

/**
 * 这一请求的变量结论（每个请求最多问一次，放 context.data.sw）。
 * @param {any} context @returns {Promise<{allowed:boolean, switchOn:boolean}>}
 */
export function switchConclusion(context) {
  const d = context.data || (context.data = {});
  if (!d.sw) d.sw = askSwitch(context);
  return d.sw;
}

/** @param {any} context */
async function askSwitch(context) {
  const g = context.env && context.env.JANUS;
  if (!g || typeof g.admit !== 'function') return SWITCH_DENIED;
  try {
    const path = new URL(context.request.url).pathname;
    const method = String(context.request.method || 'GET').toUpperCase();
    return normalizeSwitch(await g.admit(cookieOf(context), method, path, { switch: true }));
  } catch (e) {
    console.error('[atlas-switch] admit failed: ' + (e && e.name ? e.name : 'error'));
    return SWITCH_DENIED;
  }
}

/**
 * access 'switch' 的守卫：能用 → null（变量关时记下 switchOff）；不能用 → 404 信封。
 * @param {any} context @returns {Promise<Response|null>}
 */
export async function switchGuard(context) {
  const v = await switchConclusion(context);
  if (!v.allowed) return fail('common.not_found');
  if (!v.switchOn) (context.data || (context.data = {})).switchOff = true;
  return null;
}

/** 这条变量路由此刻是不是关着（守卫放行了一位成员） @param {any} context */
export function switchOff(context) {
  return !!(context && context.data && context.data.switchOff === true);
}

/**
 * 变量关时成员拿到的响应一律 `Cache-Control: private, no-store`（第 34 条 (a)）；变量开或不是变量路由 → 原样。
 * @param {any} context @param {Response} res @returns {Response}
 */
export function withSwitchHeaders(context, res) {
  if (!res || !switchOff(context) || res.status === 101) return res;
  const out = new Response(res.body, res);
  out.headers.set('Cache-Control', 'private, no-store');
  return out;
}

/**
 * /me 的变量（D3）：本产品的「当前调用者能不能用」（成员恒为 true，访客 = 实际值）。键是完整变量名（`<产品>.<变量>`）。
 * 问不到 → names 全 false。
 * @param {any} context @param {ReadonlyArray<string>} names 本产品的变量名
 * @returns {Promise<Record<string, boolean>>}
 */
export async function switchesOf(context, names) {
  /** @type {Record<string, boolean>} */
  const out = {};
  for (const n of names) out[n] = false;
  const g = context.env && context.env.JANUS;
  if (!g || typeof g.switches !== 'function') return out;
  try {
    const r = await g.switches(cookieOf(context));
    const sw = r && typeof r === 'object' && r.switches && typeof r.switches === 'object' ? r.switches : {};
    for (const n of names) out[n] = sw[n] === true;
  } catch (e) {
    console.error('[atlas-switch] switches failed: ' + (e && e.name ? e.name : 'error'));
  }
  return out;
}

/** 各产品的变量名（同账号 Worker access/switch-defs.js；单测核对两边一致） */
export const PRODUCT_SWITCHES = Object.freeze({
  music: Object.freeze(['music.playlist', 'music.artists', 'music.listen']),
  book: Object.freeze(['book.catalog', 'book.cover', 'book.read']),
  curio: Object.freeze(['curio.links', 'curio.icon']),
  daymark: Object.freeze(['daymark.list', 'daymark.collections', 'daymark.days', 'daymark.today']),
});
