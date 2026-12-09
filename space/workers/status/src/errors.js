/**
 * @fileoverview styrigx-status 的错误码登记表（SGX-API-001 §4.6–§4.8；ADR-0009）：`ERRORS = { '<码>': <HTTP 状态> }`。
 * 本 Worker 只回 common.*（GET /summary：404、405、503 库不可用、500 入口兜底），不开 status.* 码。
 * common.* 与其他模块的登记表逐条一致（space/scripts/check/check-error-codes.mjs 核对），这一组不许单独改。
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
});
