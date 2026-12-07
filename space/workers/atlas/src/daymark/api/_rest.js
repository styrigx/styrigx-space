// space/workers/atlas/src/daymark/api/_rest.js
// 日刻接口共用（API 契约 A4 daymark）：读 JSON body（限大小）、写操作门槛（同源 + 按路由表的档问 v6）、路径里的 :id、list 的 limit / cursor。
// 下划线开头：不是接口（路由表见 ../routes.js）。响应一律信封（atlas 公用 common/http.js 的 ok / fail，码登记在 src/errors.js）。
import { fail } from '../../common/http.js';
import { limitOf, decodeCursor } from '../../common/page.js';
import { requireScope } from './_auth.js';
import { ID_RE } from './_quotes.js';

const MAX_BODY = 65536; // 专题改句子一次带全部句子 id（最多 2000 × 15 字节）

/** 写操作必须同源：Origin 头的 host 等于请求 host @param {Request} request */
export function isSameOrigin(request) {
  const origin = request.headers.get('Origin') || '';
  if (!origin) return false;
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch (e) {
    return false;
  }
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

/**
 * 写操作：先看同源（非同源 403 common.origin_denied），再按路由表的档问 v6（没有身份 401 common.unauthorized、档不够 403 common.forbidden）；通过返回 null。
 * @param {any} context
 */
export async function guardWrite(context) {
  if (!isSameOrigin(context.request)) return fail('common.origin_denied');
  const { response } = await requireScope(context);
  return response;
}

/** 路径里的 :id（12 位十六进制）→ { id } 或 { response }（400 common.bad_params，detail.field id） @param {any} context */
export function idParam(context) {
  const id = context && context.params ? String(context.params.id || '') : '';
  return ID_RE.test(id) ? { id } : { response: fail('common.bad_params', { field: 'id' }) };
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
