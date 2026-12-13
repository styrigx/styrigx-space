/**
 * @fileoverview GET /api/models：可选模型列表（P4-2；A3 起由 GET /api/ai 改名，资源 models，SGX-API-002）→ styrigx-ai GET /models，
 * 回答原样转回（A3 起是信封 { ok, data: { default, models, can_choose } }）。
 * 门：权限变量 ai.models（父 ai.ask；v6.5.5 第 32 条）——关且不是 ai-manage 成员 → 404 common.not_found（从不出锁卡）；
 * 不计 AI 限流（只读 KV，不调模型）；同样写结论头（answers.js aiConclusionHeaders；can_choose 跟它走，和 POST /api/answers 的私密范围同一个结论）。
 * 网关这边的错误套信封：503 common.unavailable（没绑 AI_SERVICE）· 502 common.upstream（调 styrigx-ai 抛错）。
 */
import { switchGate } from '../admit/identity-admit.js';
import { fail, NO_STORE } from '../lib/http.js';
import { aiConclusionHeaders, AI_BASE } from './answers.js';

/** @param {{request: Request, env: any, data?: any}} context */
export async function onRequestGet(context) {
  const { request, env } = context;
  /* 变量 ai.models：关且不是 ai-manage 成员 → 404（v6.5.5 第 31 条） */
  if ((await switchGate(context)) !== 'ok') return fail('common.not_found');
  const svc = env && env.AI_SERVICE;
  if (!svc || typeof svc.fetch !== 'function') return fail('common.unavailable');
  const headers = await aiConclusionHeaders(request, env, new Headers());
  let res;
  try {
    res = await svc.fetch(new Request(AI_BASE + '/models', { method: 'GET', headers }));
  } catch (e) {
    console.error('[ai] models failed', e && /** @type {any} */ (e).name);
    return fail('common.upstream');
  }
  const out = new Headers(res.headers);
  out.set('Cache-Control', NO_STORE);
  return new Response(res.body, { status: res.status, headers: out });
}
