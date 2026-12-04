/**
 * 设备与代理订阅管理接口（http/devices.js、http/proxy.js）共用的请求处理：v6 结论、同源、读 body、客户端地址、兜底 500。
 *
 * v6 P4（定稿 v5.2 §十三）起旧进站会话的身份头（X-Styrigx-Space-*）删除，身份只看 v6 会话（context.auth.v6()）；网关只写客户端上下文头：
 * - X-Styrigx-Client-Address：审计 IP 前缀（没有 → 'unknown'）
 * 这些头只能由网关写：本 Worker 只经命名入口 AccountService 收请求（rpc/account-service.js），默认 fetch 一律 404。
 * 方法由路由表分到各处理函数（router.js），这里不再判方法。
 */
import { isSameOrigin, originDenied, fail } from '../lib/http.js';
import { readClientContext } from '../lib/gateway.js';
import { ROOT_UID } from '../access/groups.js';

/** 客户端 IP（网关写的 X-Styrigx-Client-Address）；没有 → 'unknown' @param {any} request */
export function clientAddress(request) {
  return readClientContext(request && request.headers).address || 'unknown';
}

/**
 * 写请求（POST / PATCH / DELETE）：同源；有 body 就读 JSON 对象（DELETE 和不带参数的动作可以没有 body）。
 * @param {Request} request
 * @returns {Promise<{ok:true, body:Record<string, any>}|{ok:false, response:Response}>}
 */
export async function readWrite(request) {
  if (!isSameOrigin(request)) return { ok: false, response: originDenied() };
  let text = '';
  try { text = await request.text(); } catch (e) { return { ok: false, response: fail('common.bad_json') }; }
  if (!text) return { ok: true, body: {} };
  let body;
  try { body = JSON.parse(text); } catch (e) { return { ok: false, response: fail('common.bad_json') }; }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, response: fail('common.bad_json') };
  return { ok: true, body };
}

/**
 * 包一层：处理函数抛错 → 500 common.internal。
 * @param {(context:any) => Promise<Response>} fn
 */
export function guarded(fn) {
  return async function (/** @type {any} */ context) {
    try {
      return await fn(context);
    } catch (e) {
      return fail('common.internal');
    }
  };
}

/**
 * 这个请求的 v6 结论：有 v6 会话且路由档够（auth.v6() 判过）→ 结论；否则 null（调用方 401）。
 * @param {any} context @returns {Promise<any|null>}
 */
export async function v6Admitted(context) {
  const a = context && context.auth;
  if (!a || !a.hasV6 || typeof a.v6 !== 'function') return null;
  const v = await a.v6();
  return v && v.allowed === true && Number.isInteger(v.uid) ? v : null;
}

/**
 * 进门：v6 结论（没有 → 401）；写请求再过同源、读 body。
 * @param {any} context @param {boolean} write
 * @returns {Promise<{ok:true, v:any, body:Record<string, any>}|{ok:false, response:Response}>}
 */
export async function enter(context, write) {
  const v = await v6Admitted(context);
  if (!v) return { ok: false, response: fail('common.unauthorized') }; /* 同 gate.js identityDenial：没有够档的 v6 会话一律 401 */
  if (!write) return { ok: true, v, body: {} };
  const rw = await readWrite(context.request);
  if (!rw.ok) return rw;
  return { ok: true, v, body: rw.body };
}

/** v6 结论 → 审计里记谁（sudo 借来的 root 记真正执行的人） @param {any} v */
export function auditActor(v) {
  const sudo = v.sudo === true && Number.isInteger(v.sudoBy);
  return { uid: sudo ? v.sudoBy : (Number.isInteger(v.uid) ? v.uid : ROOT_UID), suffix: sudo ? ' via sudo' : '' };
}
