/**
 * @fileoverview /api/status：站点监测数据（2026-10-22），给主站监测页和首页长条模块用。
 *
 * 网关只做门：v6 身份在 status 组（账号 Worker 判；没身份 401、不在组 403），再通过服务绑定 STATUS 转给 styrigx-status Worker。
 * styrigx-status 没有公开地址，只能从这里进。
 *
 *   GET /api/status
 *   → styrigx-status GET /summary 的信封和状态码原样转（网关不缓存）：
 *     200 { ok:true, data:{ now, today, all_up, sites: [...], incidents: [...], usage, usage_reason, quota, quota_reason } }
 *     （字段见 space/workers/status/src/monitor.js summary、src/usage.js、src/quota.js）；上游的错（如 503 common.unavailable 库不可用）同样原样转
 *   网关自己的错误套信封（lib/http.js fail）：
 *   401 common.unauthorized 没会话 · 403 common.forbidden（v6 身份不在 status 组，2b）· 503 common.unavailable 没绑 STATUS · 502 common.upstream 调用抛错
 * v6 P4 起旧进站会话删除，只认 v6 会话（admit/identity-admit.js v6Gate）。
 */
import { v6Gate } from '../admit/identity-admit.js';
import { fail, NO_STORE } from '../lib/http.js';

/** @param {{request: Request, env: any, data?: any}} context */
export async function onRequestGet(context) {
  const { env } = context;
  /* v6 身份（status 组）才能看；有 v6 身份但不在 status 组 403 common.forbidden */
  const gate = await v6Gate(context);
  if (gate === 'forbidden') return fail('common.forbidden');
  if (gate !== 'ok') return fail('common.unauthorized');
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
