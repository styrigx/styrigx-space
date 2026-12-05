/**
 * @fileoverview styrigx-ai 的 HTTP 小工具：信封（ok / fail，SGX-API-001 §4）、SSE 响应头、SSE 事件编码。
 * 各模块各留一份（SGX-API-001 §4.4，不抽共享库）；错误码查本 Worker 的 src/errors.js。
 */
import { ERRORS } from '../errors.js';

export const NO_STORE = 'private, no-store';

/** 429 / 503 没给 retry_after_ms 时 Retry-After 的秒数（同 janus、account） */
export const RETRY_AFTER_DEFAULT = 60;

/**
 * JSON 响应的底层写法（ok / fail 都经它）。
 * @param {number} status
 * @param {any} body
 * @param {HeadersInit} [headers]
 */
export function json(status, body, headers) {
  const h = headers instanceof Headers ? headers : new Headers(headers || undefined);
  if (!h.has('Content-Type')) h.set('Content-Type', 'application/json; charset=utf-8');
  if (!h.has('Cache-Control')) h.set('Cache-Control', NO_STORE);
  if (!h.has('X-Content-Type-Options')) h.set('X-Content-Type-Options', 'nosniff');
  return new Response(JSON.stringify(body), { status, headers: h });
}

/**
 * 成功信封（SGX-API-001 §4.1）：{ ok: true, data, page? }。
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
 * 错误对象 { code, detail? }：失败信封的 error 和 SSE `event: error` 的 data 都是它（SGX-API-001 §4.2、§4.3）。
 * 没登记的码按 common.internal 回并打一行日志。
 * @param {string} code @param {Record<string, any>} [detail]
 * @returns {{ code: string, detail?: Record<string, any> }}
 */
export function errorOf(code, detail) {
  let c = code;
  if (!Object.prototype.hasOwnProperty.call(ERRORS, c)) {
    console.error('[ai-http] unregistered error code: ' + String(code));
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
 * @param {string} code
 * @param {Record<string, any>} [detail]
 * @param {HeadersInit} [headers]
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

/** SSE 响应头（不缓存、不嗅探；X-Accel-Buffering 让中间层别攒包） */
export const SSE_HEADERS = Object.freeze({
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': NO_STORE,
  'X-Content-Type-Options': 'nosniff',
  'X-Accel-Buffering': 'no',
});

const enc = new TextEncoder();

/**
 * 一条 SSE 事件：`event: <名字>\ndata: <JSON>\n\n`。
 * @param {string} event @param {any} data
 * @returns {Uint8Array}
 */
export function sseEvent(event, data) {
  return enc.encode('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n');
}

/**
 * 逐个吐出上游 SSE 的 data 字段（多行 data 用 \n 拼起来）。兼容 \n / \r\n 分隔。
 * 收的是 reader（不是流本身）：调用方留着它，浏览器断开时 reader.cancel() 一起断上游。
 * @param {ReadableStreamDefaultReader<Uint8Array>} reader
 * @returns {AsyncGenerator<string>}
 */
export async function* sseData(reader) {
  const dec = new TextDecoder();
  let buf = '';
  /** @param {string} block */
  const dataOf = (block) => {
    const lines = block.split(/\r?\n/).filter((l) => l.startsWith('data:'));
    if (!lines.length) return null;
    return lines.map((l) => l.slice(5).replace(/^ /, '')).join('\n');
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let m;
      while ((m = /\r?\n\r?\n/.exec(buf))) {
        const block = buf.slice(0, m.index);
        buf = buf.slice(m.index + m[0].length);
        const d = dataOf(block);
        if (d != null) yield d;
      }
    }
    buf += dec.decode();
    const d = dataOf(buf);
    if (d != null && d.trim()) yield d;
  } finally {
    try { reader.releaseLock(); } catch (e) {}
  }
}
