/**
 * @fileoverview /api/status：站点监测数据（2026-10-22），给主站监测页和首页长条模块用。
 *
 * 网关只做门：权限变量 status.summary（v6.5.5 第 32 条，账号 Worker permits 判：开 = 谁都能看；关 = 只有 status-manage 成员，
 * 访客 404、从不出锁卡），再通过服务绑定 STATUS 转给 styrigx-status Worker。响应一律 no-store（变量关时成员拿到的也是 no-store，第 34 条 (a)）。
 * styrigx-status 没有公开地址，只能从这里进。
 *
 *   GET /api/status
 *   → styrigx-status GET /summary 的信封和状态码原样转（网关不缓存）：
 *     200 { ok:true, data:{ now, today, all_up, sites: [...], incidents: [...], usage, usage_reason, quota, quota_reason } }
 *     （字段见 space/workers/status/src/monitor.js summary、src/usage.js、src/quota.js）；上游的错（如 503 common.unavailable 库不可用）同样原样转
 *   网关自己的错误套信封（lib/http.js fail）：
 *   404 common.not_found 变量关且不是 status-manage 成员 · 503 common.unavailable 没绑 STATUS · 502 common.upstream 调用抛错
 * 门在 admit/identity-admit.js switchGate（关口问过就用它的结论）。
 */
import { switchGate } from '../admit/identity-admit.js';
import { fail, NO_STORE } from '../lib/http.js';

/** @param {{request: Request, env: any, data?: any}} context */
export async function onRequestGet(context) {
  const { env } = context;
  /* 变量 status.summary：关且不是 status-manage 成员 → 404（v6.5.5 第 31 条） */
  if ((await switchGate(context)) !== 'ok') return fail('common.not_found');
  const svc = env && env.STATUS;
  if (!svc || typeof svc.fetch !== 'function') return fail('common.unavailable');
  try {
    const res = await svc.fetch(new Request('https://styrigx-status/summary', { method: 'GET' }));
    /** @type {Record<string, string>} */
    const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': NO_STORE };
    const ra = res.headers.get('Retry-After');
    if (ra) headers['Retry-After'] = ra;
    return new Response(await res.text(), { status: res.status, headers });
  } catch (e) {
    console.error('[status] upstream failed', e && /** @type {any} */ (e).name);
    return fail('common.upstream');
  }
}
