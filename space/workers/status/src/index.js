/**
 * @fileoverview styrigx-status 入口（2026-10-22）。
 *   scheduled：
 *     "* * * * *"   每分钟一轮检查（src/monitor.js runOnce）
 *     "41 * * * *"  每小时一次读 Cloudflare 用量（src/usage.js runUsage；没配 SGX_CF_USAGE_TOKEN 就什么都不做），
 *                   同一轮经服务绑定叫 atlas、ai 的每小时任务（src/hourly.js，2026-11-10；它们不再自带 Cron）；
 *                   03:00 CST（UTC 19 点）那一轮跑每日任务（src/daily.js；不另加 Cron；v6.5.5 起只剩提醒汇总补发）
 *   fetch：只接网关服务绑定转来的 GET /summary（没有公开地址，见 wrangler.toml；资源词 summary，单例）。信封（SGX-API-001 §4；src/lib/http.js）：
 *     → 200 { ok:true, data:{ now, today, all_up, sites: [...], incidents: [...], usage, usage_reason, quota, quota_reason } }
 *       （前几项见 monitor.js summary；quota / quota_reason = 今天的免费额度操作次数，src/quota.js readQuota，
 *        按需查、5 分钟缓存，失败只是 quota = null + 原因，不影响其余部分；usage_reason、quota_reason 是软失败，不登码）
 *     404 common.not_found 别的路径 · 405 common.method_not_allowed（Allow: GET）· 503 common.unavailable 库不可用 · 500 common.internal 入口兜底
 */
import { runOnce, summary, aggregate } from './monitor.js';
import { runUsage, USAGE_CRON } from './usage.js';
import { readQuota } from './quota.js';
import { runHourlyJobs } from './hourly.js';
import { runDailyJobs } from './daily.js';
import { ok, fail } from './lib/http.js';

export default {
  /** @param {Request} request @param {any} env */
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      if (url.pathname !== '/summary') return fail('common.not_found');
      if (request.method !== 'GET') return fail('common.method_not_allowed', undefined, { Allow: 'GET' });
      const now = Date.now();
      /** @type {any} */
      let body;
      try {
        body = await summary(env.D1_UPTIME_MONITOR, now, env);
      } catch (e) {
        console.error('[status] summary failed', e && /** @type {any} */ (e).message);
        return fail('common.unavailable');
      }
      /* 额度是另一套数据：readQuota 永不抛错；万一抛了也只当「暂时拿不到」，站点数据照给 */
      const q = await readQuota(env.D1_CLOUDFLARE_USAGE, env, now).catch(() => ({ quota: null, quota_reason: 'api-error' }));
      return ok(Object.assign(body, q));
    } catch (e) {
      console.error('[status] fetch failed', e && /** @type {any} */ (e).message);
      return fail('common.internal');
    }
  },

  /** @param {{scheduledTime:number, cron?:string}} event @param {any} env @param {{waitUntil:(p:Promise<any>)=>void}} ctx */
  async scheduled(event, env, ctx) {
    /* 41 分两条 Cron 都会触发、各是一次调用：用量那次只收用量，检查那次照常检查 */
    if (event.cron === USAGE_CRON) {
      const at = event.scheduledTime || Date.now();
      ctx.waitUntil(Promise.all([
        runUsage(env, at).catch((e) => {
          console.error('[status] usage failed', e && /** @type {any} */ (e).message);
        }),
        runHourlyJobs(env, at).catch((e) => {
          console.error('[status] hourly failed', e && /** @type {any} */ (e).message);
        }),
        runDailyJobs(env, at).catch((e) => {
          console.error('[status] daily failed', e && /** @type {any} */ (e).message);
        }),
        aggregate(env.D1_UPTIME_MONITOR, at).catch((e) => {
          console.error('[status] aggregate failed', e && /** @type {any} */ (e).message);
        }),
      ]));
      return;
    }
    ctx.waitUntil(
      runOnce(env, event.scheduledTime || Date.now()).catch((e) => {
        console.error('[status] run failed', e && /** @type {any} */ (e).message);
      }),
    );
  },
};
