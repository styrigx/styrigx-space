/**
 * @fileoverview styrigx-ai 的错误码登记表（SGX-API-001 §4.6、§4.8；ADR-0009）：`ERRORS = { '<码>': <HTTP 状态> }`。
 * 本 Worker 返回的错误码都在这里；lib/http.js fail() 按它查状态码，调用方不传状态码。
 * common.* 与其他模块的登记表逐条一致（space/scripts/check/check-error-codes.mjs 核对），这一组不许单独改。
 * ai.* 是本域的业务码。标「只在 SSE」的几条只出现在 POST /ask 流开始以后的 `event: error`（data = { code, detail? }，SGX-API-001 §4.3），
 *   登记的状态是它们在语义上对应的 HTTP 状态（流已经回了 200，不会真的用到），只为满足一码一状态。
 * 新码先登记再用，GUI 文案表（space/web/data/common/frame/i18n/<语言>.yaml 的 errors 节）同 PR 补中英两份。
 * 叶子模块：不 import 任何东西。
 */
export const ERRORS = Object.freeze({
  /* 请求本身 */
  'common.bad_request': 400,
  'common.bad_params': 400,
  'common.bad_json': 400,
  'common.origin_denied': 403,
  'common.not_found': 404,
  'common.method_not_allowed': 405,
  'common.too_large': 413,
  'common.unsupported_type': 415,
  /* 鉴权 */
  'common.unauthorized': 401,
  'common.forbidden': 403,
  /* 限流与服务端 */
  'common.rate_limited': 429,
  'common.busy': 429,
  'common.internal': 500,
  'common.upstream': 502,
  'common.unavailable': 503,

  /* ai：开流之前 */
  'ai.bad_model': 400,            // model 不是登记里的 id（只有带账号结论头时 model 才生效）
  'ai.not_configured': 503,       // 选中自营模型但没绑 AI（/healthz 同）
  'ai.no_key': 503,               // 选中外部模型但钥匙没绑 / 读不到
  'ai.index_unavailable': 503,    // KV 索引和 Vectorize 都读不了（/healthz：一个站的索引都没有）
  /* ai：只在 SSE（上游模型的结局） */
  'ai.rate_limited': 429,         // 外部模型每分钟限额
  'ai.daily_limit': 429,          // 外部模型每日限额（换 Flash-Lite 后也 429）
  'ai.model_unavailable': 502,    // 模型不存在 / 不可用
  'ai.region': 502,               // 外部模型不支持所在地区
  'ai.timeout': 504,              // 首字一直不来
  'ai.empty': 502,                // 模型正常结束但没有正文
});
