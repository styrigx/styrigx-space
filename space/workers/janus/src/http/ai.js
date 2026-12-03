/**
 * @fileoverview /api/ai：站内对话助手的门（P4-1，方案 5.3）。回答本身在 styrigx-ai（space/workers/ai），只经服务绑定 AI_SERVICE 进去。
 *
 * POST /api/ai { q, lang, history } → styrigx-ai POST /ask，SSE 原样流回（状态码、Content-Type、X-Styrigx-AI-Scope 不改）。
 * 顺序：
 *   1. 只接受同源 POST（lib/http.js isSameOrigin）→ 否则 403 common.origin_denied；别的方法 405 common.method_not_allowed（router 的 pickHandler）
 *   2. 要 v6 身份（ai 组，账号 Worker 判）→ 没有身份 401 common.unauthorized、不在组 403 common.forbidden；私密内容另看第 4 步
 *   3. AI 限流（limit/ai-limit.js）：每 IP 每分钟 6 次 → 429 common.rate_limited；全站总闸每分钟 60 次 → 429 common.busy（D1 出错也 busy）
 *   4. 私密范围（aiConclusionHeaders，2c）：按 v6 身份——问账号 Worker POST /api/ai 的 action private（ROUTE_ACCESS = webmaster，permits() 判），
 *      够就写 X-Styrigx-Account-Session: 1（admit/conclusion.js writeV6PrivateConclusion）；不够 / 没有 v6 会话 / 出错 → 不写 = 只给公开内容
 *      （v6 P4 起旧账号会话的回退删了，定稿 v5.2 §十三）
 *   5. 转给 AI_SERVICE：新建的请求只带 Content-Type 和结论头，不转 cookie、不转浏览器的任何别的头（浏览器伪造的
 *      X-Styrigx-Account-* 在 handler.js 第一步已剥掉，这里也不会带过去）；带上浏览器请求的 signal，断开时一起取消
 * 请求体最多 BODY_MAX 字节（超了 413 common.too_large；styrigx-ai 自己再校验 q / history）。
 * 网关这边的错误一律套信封（lib/http.js fail，SGX-API-001 §4）：403 common.origin_denied · 401 common.unauthorized · 429 common.rate_limited / common.busy ·
 *   413 common.too_large · 400 common.bad_request（读不出请求体）· 503 common.unavailable（没绑 AI_SERVICE）· 502 common.upstream（调 styrigx-ai 抛错）。
 * styrigx-ai 回的东西（SSE、模型列表、它自己的错误）原样转回，A3 由 ai 自己改成新信封与 SSE 的 error 事件。
 *
 * GET /api/ai（P4-2）：可选模型列表 → styrigx-ai GET /models，JSON 原样回（{ ok, default, models, canChoose }）。
 *   要进门（否则 401 common.unauthorized）；不计 AI 限流（只读 KV，不调模型）；同样写结论头（aiConclusionHeaders；canChoose 跟它走，和 POST 的私密范围同一个结论）。
 *   POST 的 body.model 由 styrigx-ai 只在有账号结论头时采纳（没有账号结论头一律默认模型）。
 */
import { v6Gate, v6AiPrivate } from '../admit/identity-admit.js';
import { stripAccountConclusion, writeV6PrivateConclusion } from '../admit/conclusion.js';
import { aiIpLimit, aiGlobalGate } from '../limit/ai-limit.js';
import { isSameOrigin, originDenied, fail, NO_STORE } from '../lib/http.js';

/**
 * 给 styrigx-ai 的结论头（2c）：私密范围先按 v6 身份判（ROUTE_ACCESS POST /api/ai 的 action private，经账号 Worker permits()），
 * 够 → 只写 X-Styrigx-Account-Session: 1；不够 / 没有 v6 会话 → 不写（剥掉同名头）= 只给公开内容。
 * @param {Request} request @param {any} env @param {Headers} headers
 * @returns {Promise<Headers>}
 */
export async function aiConclusionHeaders(request, env, headers) {
  if (await v6AiPrivate(env, request)) return writeV6PrivateConclusion(headers);
  return stripAccountConclusion(headers);
}

/** 服务绑定的地址：主机名只用来拼 URL，路径是 styrigx-ai 认的 */
const AI_BASE = 'https://styrigx-ai';
export const BODY_MAX = 16 * 1024;

/** @param {{request: Request, env: any, data?: any}} context */
export async function onRequestPost(context) {
  const { request, env } = context;
  if (request.method !== 'POST') return fail('common.method_not_allowed');
  if (!isSameOrigin(request)) return originDenied();
  /* v6 身份（ai 组）才能用；有 v6 身份但不在 ai 组 403 common.forbidden */
  const gate = await v6Gate(context);
  if (gate === 'forbidden') return fail('common.forbidden');
  if (gate !== 'ok') return fail('common.unauthorized');

  const ipLimited = await aiIpLimit(request, env);
  if (ipLimited) return ipLimited;

  let body;
  try { body = await request.arrayBuffer(); } catch (e) { return fail('common.bad_request'); }
  if (body.byteLength > BODY_MAX) return fail('common.too_large');

  const svc = env && env.AI_SERVICE;
  if (!svc || typeof svc.fetch !== 'function') return fail('common.unavailable');

  const busy = await aiGlobalGate(env);
  if (busy) return busy;

  const headers = await aiConclusionHeaders(request, env, new Headers({ 'Content-Type': 'application/json' }));
  let res;
  try {
    res = await svc.fetch(new Request(AI_BASE + '/ask', { method: 'POST', headers, body, signal: request.signal }));
  } catch (e) {
    console.error('[ai] service failed', e && /** @type {any} */ (e).name);
    return fail('common.upstream');
  }
  const out = new Headers(res.headers);
  out.set('Cache-Control', NO_STORE);
  return new Response(res.body, { status: res.status, headers: out });
}

/** @param {{request: Request, env: any, data?: any}} context */
export async function onRequestGet(context) {
  const { request, env } = context;
  /* v6 身份（ai 组）才能用；有 v6 身份但不在 ai 组 403 common.forbidden */
  const gate = await v6Gate(context);
  if (gate === 'forbidden') return fail('common.forbidden');
  if (gate !== 'ok') return fail('common.unauthorized');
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
