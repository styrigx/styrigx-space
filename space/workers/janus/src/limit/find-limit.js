/**
 * @fileoverview /api/find 的按 IP 限流（v5 S4）：关键词搜索谁都能用（访客也能），所以单独一个闸。
 *
 * Workers Rate Limiting 绑定 FIND_LIMITER（wrangler.toml [[ratelimits]]，自己的 namespace，不和 AI_LIMITER 共用：
 *   共用会让搜索挤占 AI 的配额）。按 CF-Connecting-IP 计数，计数在边缘，不占存储、不收费。
 * 超了 → 429 common.rate_limited + Retry-After，detail.retry_after_ms（前端按状态 / 码显示自己的本地化文案；信封里不放句子，SGX-API-001 §4.2）。
 * 绑定缺失（本地、单测、Pages 预览）或调用出错 → 放行，打一行日志：它是防刷的闸，不是安全门（只读、只回公开元数据，KV 读有 60 秒缓存）。
 */
import { fail, clientIp } from '../lib/http.js';

/** 和 wrangler.toml 里 FIND_LIMITER 的 simple.period 一致（秒） */
export const FIND_PERIOD = 60;

/**
 * 超了回 429 响应，否则 null。
 * @param {Request} request @param {any} env
 * @returns {Promise<Response|null>}
 */
export async function findLimit(request, env) {
  const limiter = env && env.FIND_LIMITER;
  if (!limiter || typeof limiter.limit !== 'function') {
    console.log('[sgx-find-limit] no FIND_LIMITER binding, pass');
    return null;
  }
  let ok = true;
  try {
    const r = await limiter.limit({ key: clientIp(request) });
    ok = !(r && r.success === false);
  } catch (e) {
    console.log('[sgx-find-limit] limiter error, pass: ' + (e && /** @type {any} */ (e).message));
    return null;
  }
  if (ok) return null;
  return fail('common.rate_limited', { retry_after_ms: FIND_PERIOD * 1000 }, { 'Retry-After': String(FIND_PERIOD) });
}
