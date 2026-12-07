/**
 * @fileoverview atlas 公用：HTTP 信封（SGX-API-001 §4）。ok / fail 给五个产品的接口用（A4 按产品分批接上：book 起）。
 * 各模块各留一份 http 小工具（SGX-API-001 §4.4，不抽跨 Worker 的共享库）；atlas 是一个模块，这一份放在 common/，五个产品共用。
 * 错误码查本 Worker 的 src/errors.js；fail 按登记表给状态码，调用方不传状态码。
 * 不套信封的（文件、图片、Range）只在开始写 body 之前出错时用 fail（§4.3）。
 */
import { ERRORS } from '../errors.js';

export const NO_STORE = 'private, no-store';

/** 429 / 503 没给 retry_after_ms 时 Retry-After 的秒数（同 janus、account、ai） */
export const RETRY_AFTER_DEFAULT = 60;

/**
 * JSON 响应的底层写法（ok / fail 都经它）：默认不缓存、不嗅探。
 * @param {number} status @param {any} body @param {HeadersInit} [headers]
 */
export function json(status, body, headers) {
  const h = headers instanceof Headers ? headers : new Headers(headers || undefined);
  if (!h.has('Content-Type')) h.set('Content-Type', 'application/json; charset=utf-8');
  if (!h.has('Cache-Control')) h.set('Cache-Control', NO_STORE);
  if (!h.has('X-Content-Type-Options')) h.set('X-Content-Type-Options', 'nosniff');
  return new Response(JSON.stringify(body), { status, headers: h });
}

/**
 * 成功信封（SGX-API-001 §4.1）：{ ok: true, data, page? }；page 只在 list 接口给。
 * @param {any} data
 * @param {{ page?: { next_cursor: string|null }, headers?: HeadersInit, status?: number }} [opts]
 */
export function ok(data, opts) {
  const o = opts || {};
  /** @type {{ ok: true, data: any, page?: any }} */
  const body = { ok: true, data: data === undefined ? null : data };
  if (o.page) body.page = o.page;
  return json(o.status || 200, body, o.headers);
}

/**
 * 错误对象 { code, detail? }（SGX-API-001 §4.2）。没登记的码按 common.internal 回并打一行日志。
 * @param {string} code @param {Record<string, any>} [detail]
 * @returns {{ code: string, detail?: Record<string, any> }}
 */
export function errorOf(code, detail) {
  let c = code;
  if (!Object.prototype.hasOwnProperty.call(ERRORS, c)) {
    console.error('[atlas-http] unregistered error code: ' + String(code));
    c = 'common.internal';
  }
  /** @type {{ code: string, detail?: Record<string, any> }} */
  const error = { code: c };
  if (detail && Object.keys(detail).length) error.detail = detail;
  return error;
}

/**
 * 失败信封（SGX-API-001 §4.2）：{ ok: false, error: { code, detail? } }，状态码按 src/errors.js 查。
 * 429 和 503 必带 Retry-After（detail.retry_after_ms 有就按它，否则 RETRY_AFTER_DEFAULT 秒）。
 * @param {string} code @param {Record<string, any>} [detail] @param {HeadersInit} [headers]
 */
export function fail(code, detail, headers) {
  const error = errorOf(code, detail);
  const status = ERRORS[error.code];
  const h = headers instanceof Headers ? headers : new Headers(headers || undefined);
  if ((status === 429 || status === 503) && !h.has('Retry-After')) {
    const ms = detail && Number(detail.retry_after_ms);
    h.set('Retry-After', String(ms > 0 ? Math.ceil(ms / 1000) : RETRY_AFTER_DEFAULT));
  }
  return json(status, { ok: false, error }, h);
}

/** 405：带 Allow 头 @param {string} allow 如 'GET, PUT' */
export function methodNotAllowed(allow) {
  return fail('common.method_not_allowed', undefined, { Allow: allow });
}
