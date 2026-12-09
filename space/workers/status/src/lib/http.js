/**
 * @fileoverview styrigx-status 的 HTTP 小工具（和业务无关）。各 Worker 各自一份 lib/http.js（SGX-API-001 §4.4）。
 * 信封：成功 ok(data) → { ok: true, data }；失败 fail(code, detail, headers) → { ok: false, error: { code, detail? } }，
 * 状态码按 src/errors.js 查，调用方不传。一律 private, no-store。
 */
import { ERRORS } from '../errors.js';

/** 缓存头：只经网关服务绑定读，不缓存 */
export const NO_STORE = 'private, no-store';

/** 429 / 503 没给 Retry-After 时的秒数 */
export const RETRY_AFTER_DEFAULT = 60;

/**
 * @param {number} status @param {any} body @param {Record<string, string>} [extra]
 * @returns {Response}
 */
function json(status, body, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': NO_STORE, ...extra },
  });
}

/**
 * 成功信封：{ ok: true, data }。
 * @param {any} data
 * @returns {Response}
 */
export function ok(data) {
  return json(200, { ok: true, data: data === undefined ? null : data });
}

/**
 * 失败信封：{ ok: false, error: { code, detail? } }。code 必须登记在 src/errors.js；没登记的按 common.internal 回并打一行日志。
 * 429 / 503 必带 Retry-After（调用方给了就不动）。
 * @param {string} code
 * @param {Record<string, any>} [detail]
 * @param {Record<string, string>} [extra]
 * @returns {Response}
 */
export function fail(code, detail, extra = {}) {
  let c = code;
  if (!Object.prototype.hasOwnProperty.call(ERRORS, c)) {
    console.error('[status] unregistered error code: ' + String(code));
    c = 'common.internal';
  }
  const status = ERRORS[/** @type {keyof typeof ERRORS} */ (c)];
  /** @type {Record<string, string>} */
  const headers = { ...extra };
  if ((status === 429 || status === 503) && !Object.keys(headers).some((k) => k.toLowerCase() === 'retry-after')) headers['Retry-After'] = String(RETRY_AFTER_DEFAULT);
  /** @type {{ code: string, detail?: Record<string, any> }} */
  const error = { code: c };
  if (detail && Object.keys(detail).length) error.detail = detail;
  return json(status, { ok: false, error }, headers);
}
