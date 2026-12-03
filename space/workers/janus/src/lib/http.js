/**
 * @fileoverview API 公共小工具：信封（ok / fail）、客户端 IP、同源校验、no-store、限速分桶。
 * 站点核心 src/ 用这一份；账号 Worker 自己一份 lib/http.js（SGX-API-001 §4.4：各模块各留一份，不抽共享库）。
 *
 * 信封（SGX-API-001 §4，A1 起本 Worker 自己产出的 JSON 响应一律走这里）：
 *   成功 ok(data, { page, headers, status }) → { ok: true, data, page? }（page 只在 list 接口给）
 *   失败 fail(code, detail, headers)         → { ok: false, error: { code, detail? } }，状态码按 src/errors.js 查，调用方不传
 * 429 和 503 必带 Retry-After：detail.retry_after_ms 有就按它（向上取整到秒），否则 RETRY_AFTER_DEFAULT 秒；调用方自己给的头不动。
 * 转发 / 透传上游的响应（账号转发、/api/ai 的 SSE 与 GET 模型列表、/api/find 与 /api/status 的上游回答）原样回，
 * 随上游所在批次（A2 account、A3 ai、A6 status）套信封。
 */
import { ERRORS } from '../errors.js';

/** /api/* 默认的缓存头（middleware 兜底加的也是这个） */
export const NO_STORE = 'private, no-store';

/** 429 / 503 没给 retry_after_ms 时 Retry-After 的秒数 */
export const RETRY_AFTER_DEFAULT = 60;

/**
 * JSON 响应的底层写法（ok / fail 都经它）。Content-Type: application/json；没给 Cache-Control 就是 private, no-store。
 * headers 可以是普通对象或 Headers（带 Set-Cookie 时传 Headers，原样保留多条 Set-Cookie）。
 * @param {number} status
 * @param {any} body
 * @param {HeadersInit} [headers]
 * @returns {Response}
 */
export function json(status, body, headers) {
  const h = headers instanceof Headers ? headers : new Headers(headers || undefined);
  if (!h.has('Content-Type')) h.set('Content-Type', 'application/json');
  if (!h.has('Cache-Control')) h.set('Cache-Control', NO_STORE);
  return new Response(JSON.stringify(body), { status, headers: h });
}

/**
 * 成功信封：{ ok: true, data, page? }。
 * @param {any} data 对象或数组
 * @param {{ page?: { next_cursor: string|null }, headers?: HeadersInit, status?: number }} [opts]
 * @returns {Response}
 */
export function ok(data, opts) {
  const o = opts || {};
  /** @type {{ ok: true, data: any, page?: any }} */
  const body = { ok: true, data: data === undefined ? null : data };
  if (o.page) body.page = o.page;
  return json(o.status || 200, body, o.headers);
}

/**
 * 失败信封：{ ok: false, error: { code, detail? } }。code 必须登记在 src/errors.js；没登记的按 common.internal 回并打一行日志（不让错码漏出去）。
 * detail 只放机器可读的补充（retry_after_ms、field…），不放句子。
 * @param {string} code
 * @param {Record<string, any>} [detail]
 * @param {HeadersInit} [headers]
 * @returns {Response}
 */
export function fail(code, detail, headers) {
  let c = code;
  if (!Object.prototype.hasOwnProperty.call(ERRORS, c)) {
    console.error('[sgx-http] unregistered error code: ' + String(code));
    c = 'common.internal';
  }
  const status = ERRORS[c];
  const h = headers instanceof Headers ? headers : new Headers(headers || undefined);
  if ((status === 429 || status === 503) && !h.has('Retry-After')) {
    const ms = detail && Number(detail.retry_after_ms);
    h.set('Retry-After', String(ms > 0 ? Math.ceil(ms / 1000) : RETRY_AFTER_DEFAULT));
  }
  /** @type {{ code: string, detail?: Record<string, any> }} */
  const error = { code: c };
  if (detail && Object.keys(detail).length) error.detail = detail;
  return json(status, { ok: false, error }, h);
}

/**
 * 账号 Worker（space/workers/account）旧错误码的登记表：A1 起本 Worker 不再用它（本 Worker 的码在 src/errors.js），
 * 只留给 tests/workers/janus/error-codes.test.mjs 核对账号 Worker 返回的旧码。A2（account 套信封、码移进 account/src/errors.js）时删掉，
 * 那个测试 A7 删。新码不要加在这里。
 */
export const ERROR_CODES = Object.freeze({
  /* 请求本身 */
  method: [405],
  body: [400],
  params: [400],
  action: [400],
  origin: [403],
  /* 会话 / 票 */
  session: [401],
  unauthorized: [401],
  challenge: [403],
  /* 凭证 */
  auth: [401],
  verify: [403], /* 通行密钥签名没过（passkey add） */
  exists: [403],
  cooldown: [429],
  /* 账号设备 */
  name: [400],
  current: [400],
  'not-found': [404],
  /* 账号 Worker 头像 */
  'bad-form': [400],
  missing: [400],
  'too-large': [413],
  'bad-type': [415],
  target: [400],
  /* v6 身份命令（P2，/api/identity） */
  permission: [403], /* 档不够（带 need：要哪一档） */
  'exit-first': [409], /* 普通用户态不能 su 到另一个普通用户，先 exit */
  'already-root': [409],
  identity: [409], /* 凭据命令带的身份（as）和服务端认定的对不上（root 层失效），不执行 */
  'must-change': [403], /* 一次性密码首登：带 newPassword 再来一次 */
  weak: [400], /* 新密码不合格（≥ 8 位、不等于用户名 / 旧密码） */
  'root-creds': [403], /* sudo / passwd <名> 不能动 root 的凭据，只能在 su root 或救援会话里 passwd */
  expiry: [400],
  temporary: [400], /* 临时用户不能进 wheel / sudoers / 写组 */
  group: [400],
  protected: [403], /* userdel / usermod 不能动 root、styrigx（带 target） */
  'last-member': [409], /* 减掉最后一个 wheel / sudoers 成员：带 force 再来一次 */
  /* 服务端 / 配置 */
  server: [500, 503],
  config: [500, 503],
  internal: [500],
  upstream: [503],
});

/**
 * 客户端 IP（限速分桶用）：只认 Cloudflare 填的 CF-Connecting-IP；没有就是 'unknown'。
 * 不认 X-Forwarded-For（客户端可以伪造）。
 * @param {Request} request
 * @returns {string}
 */
export function clientIp(request) {
  return (request && request.headers && request.headers.get('CF-Connecting-IP')) || 'unknown';
}

/**
 * 写操作的 CSRF 防护：Origin 必须存在、可解析，且 host 与请求一致。
 * 缺失或解析失败一律视为不同源。
 * @param {Request} request
 * @returns {boolean}
 */
export function isSameOrigin(request) {
  const origin = request.headers.get('Origin') || '';
  if (!origin) return false;
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch (e) {
    return false;
  }
}

/** 不同源时统一返回的 403 */
export function originDenied() {
  return fail('common.origin_denied');
}

/**
 * /api/* 响应兜底加 Cache-Control: private, no-store（接口自己设过的不动）。
 * Response 的 headers 可能是只读的（如 next() 透传的响应），那就复制一份再改。
 * @param {Response} res
 * @returns {Response}
 */
export function withNoStore(res) {
  if (!res || res.headers.has('Cache-Control')) return res;
  try {
    res.headers.set('Cache-Control', NO_STORE);
    return res;
  } catch (e) {
    const copy = new Response(res.body, res);
    copy.headers.set('Cache-Control', NO_STORE);
    return copy;
  }
}

/**
 * 限速用的客户端分桶：IPv4 按单个地址；IPv6 按 /64（一台机器通常能随意换同一 /64 里的地址）。
 * IPv4 映射地址（::ffff:a.b.c.d）按其中的 IPv4。解析不了的原样返回。
 * @param {string} ip
 * @returns {string}
 */
export function ipBucket(ip) {
  const s = String(ip || '').trim().toLowerCase();
  if (s.indexOf(':') < 0) return s;
  const v4 = s.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (v4) return v4[1];
  const halves = s.split('::');
  if (halves.length > 2) return s;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  if (tail.length && tail[tail.length - 1].indexOf('.') >= 0) tail.splice(-1, 1, '0', '0'); /* 末尾内嵌 IPv4：只占位，/64 用不到 */
  const fill = 8 - head.length - tail.length;
  if (fill < 0 || (halves.length === 1 && fill !== 0)) return s;
  const parts = head.concat(new Array(halves.length === 2 ? fill : 0).fill('0'), tail);
  const out = [];
  for (let i = 0; i < 4; i++) {
    if (!/^[0-9a-f]{1,4}$/.test(parts[i])) return s;
    out.push(parseInt(parts[i], 16).toString(16));
  }
  return out.join(':') + '::/64';
}
