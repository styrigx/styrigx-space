/**
 * @fileoverview /api/status：站点监测数据（2026-10-22），给主站监测页和首页长条模块用。
 *
 * 网关只做门：v6 身份在 status 组（账号 Worker 判；没身份 401、不在组 403），再通过服务绑定 STATUS 转给 styrigx-status Worker。
 * styrigx-status 没有公开地址，只能从这里进。
 *
 *   GET /api/status
 *   → 200 { ok, now, today, all_up, sites: [...], incidents: [...], usage, usage_reason, quota, quota_reason }
 *     （字段见 space/workers/status/src/monitor.js summary、src/usage.js、src/quota.js；原样转发，网关不缓存）
 *   成功的回答是 styrigx-status /summary 的原样（A6 由 status 自己套信封）；网关自己的错误 A1 起套信封（lib/http.js fail）：
 *   401 common.unauthorized 没会话 · 403 common.forbidden（v6 身份不在 status 组，2b）· 503 common.unavailable 没绑 STATUS · 502 common.upstream 调用抛错
 *   （上游回了非 200：照旧 503 + 上游原文，A6 一并改）
 * v6 P4 起旧进站会话删除，只认 v6 会话（admit/identity-admit.js v6Gate）。
 */
import { v6Gate } from '../admit/identity-admit.js';
import { fail, NO_STORE } from '../lib/http.js';


/** @param {number} status @param {any} body */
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
    const body = await res.text();
    return new Response(body, {
      status: res.status === 200 ? 200 : 503,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': NO_STORE },
    });
  } catch (e) {
    console.error('[status] upstream failed', e && /** @type {any} */ (e).name);
    return fail('common.upstream');
  }
}
