/**
 * @fileoverview styrigx-proxy 的 HTTP 小工具（和业务无关）。各 Worker 各自一份 lib/http.js（SGX-API-001 §4.4）。
 * 公网 /s/ 的出错走信封 fail()；/、/healthz 和规则集路径是纯文本 text()（规则集是文件命名空间，出错是上游原样透传）。
 */
import { ERRORS } from '../errors.js';

/** 429 / 503 没给 Retry-After 时的秒数 */
export const RETRY_AFTER_DEFAULT = 60;

/**
 * 纯文本响应（健康检查、404 / 405 / 502）：不缓存。
 * @param {string} body
 * @param {number} [status]
 * @param {Record<string, string>} [extra]
 */
export const text = (body, status = 200, extra = {}) =>
  new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...extra } });

/**
 * 失败信封：{ ok: false, error: { code, detail? } }，不缓存。code 必须登记在 src/errors.js；没登记的按 common.internal 回并打一行日志。
 * 429 / 503 必带 Retry-After（调用方给了就不动）。
 * @param {string} code
 * @param {Record<string, any>} [detail]
 * @param {Record<string, string>} [extra]
 */
export function fail(code, detail, extra = {}) {
  let c = code;
  if (!Object.prototype.hasOwnProperty.call(ERRORS, c)) {
    console.error('[proxy] unregistered error code: ' + String(code));
    c = 'common.internal';
  }
  const status = ERRORS[/** @type {keyof typeof ERRORS} */ (c)];
  /** @type {Record<string, string>} */
  const headers = { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra };
  if ((status === 429 || status === 503) && !Object.keys(headers).some((k) => k.toLowerCase() === 'retry-after')) headers['retry-after'] = String(RETRY_AFTER_DEFAULT);
  /** @type {{ code: string, detail?: Record<string, any> }} */
  const error = { code: c };
  if (detail && Object.keys(detail).length) error.detail = detail;
  return new Response(JSON.stringify({ ok: false, error }), { status, headers });
}

/** 订阅下载的路径前缀（出错套信封的范围） @param {string} pathname */
export const isSubPath = (pathname) => pathname.startsWith('/s/');
