// space/workers/atlas/src/curio/api/_rest.js
// 奇趣接口共用（API 契约 A4 curio）：读 JSON body、路径里的 id、list 的 limit / cursor、同源写、库没绑。下划线开头：不是接口（路由表见 ../routes.js）。
// 响应一律信封（atlas 公用 common/http.js 的 ok / fail，码登记在 src/errors.js）；图标、导出文件不套信封，开始写 body 之前出的错照样回失败信封。
import { fail } from '../../common/http.js';
import { limitOf, decodeCursor } from '../../common/page.js';
import { isSameOrigin } from './_lib.js';
import { posInt } from './_store.js';

const MAX_BODY = 65536; // reorder 一次带一个分类的全部收藏 id

/** D1 没绑 → 503 common.unavailable；绑了 → null @param {any} env */
export function dbMissing(env) {
  return env && env.D1_FINDS ? null : fail('common.unavailable');
}

/** 写要同源：非同源 → 403 common.origin_denied；同源 → null @param {Request} request */
export function originDenied(request) {
  return isSameOrigin(request) ? null : fail('common.origin_denied');
}

/** @returns {Promise<{response: Response} | {body: any, response?: undefined}>} */
export async function readJson(request) {
  const raw = await request.text();
  if (raw.length > MAX_BODY) return { response: fail('common.too_large') };
  try {
    return { body: JSON.parse(raw) };
  } catch (e) {
    return { response: fail('common.bad_json') };
  }
}

/** 路径里的 :id（正整数）；不合法 → 0 @param {any} context */
export function idParam(context) {
  return posInt(context && context.params ? context.params.id : '');
}

/**
 * list 的 limit / cursor（SGX-API-001 §5）→ { limit, after } 或 { response }（400 common.bad_params，detail.field）。
 * @param {Request} request @param {ReadonlyArray<'number'|'string'>} shape cursor 每一项的类型
 */
export function pageParams(request, shape) {
  const sp = new URL(request.url).searchParams;
  const limit = limitOf(sp);
  if (limit === null) return { response: fail('common.bad_params', { field: 'limit' }) };
  const after = decodeCursor(sp.get('cursor'), shape);
  if (after === null) return { response: fail('common.bad_params', { field: 'cursor' }) };
  return { limit, after };
}

/** 写函数的结果 → 错误响应（{error, detail?}）或 null @param {any} r */
export function failOf(r) {
  return r && r.error ? fail(r.error, r.detail) : null;
}
