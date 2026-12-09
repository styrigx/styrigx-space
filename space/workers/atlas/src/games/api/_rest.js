// space/workers/atlas/src/games/api/_rest.js
// 游戏接口共用（API 契约 A4 games）：库 / 桶没绑、同源写、读 JSON body、路径里的 id、list 的 limit / cursor、写结果转信封、删 R2 封面。
// 下划线开头：不是接口（路由表见 ../routes.js）。响应一律信封（atlas 公用 common/http.js 的 ok / fail，码登记在 src/errors.js）；
// 封面图不套信封，开始写 body 之前出的错照样回失败信封。
import { fail } from '../../common/http.js';
import { limitOf, decodeCursor } from '../../common/page.js';
import { isSameOrigin } from '../../curio/api/_lib.js';
import { posInt } from './_store.js';

const MAX_BODY = 65536; // reorder 一次带全部游戏的 id（最多 2000 个）

/** D1 没绑（need 给了 'r2' 时 R2_PHOTOS 也要绑）→ 503 common.unavailable；绑了 → null @param {any} env @param {'r2'} [need] */
export function dbMissing(env, need) {
  return env && env.D1_GAMES && (need !== 'r2' || env.R2_PHOTOS) ? null : fail('common.unavailable');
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

/** 路径里的 :id（十进制正整数）；不合法 → 0 @param {any} context */
export function idParam(context) {
  const v = context && context.params ? String(context.params.id || '') : '';
  return /^\d{1,10}$/.test(v) ? posInt(v) : 0;
}

/** 同源、库（need 'r2' 时连桶）、id 三道（写接口）→ { id } 或 { response } @param {any} context @param {'r2'} [need] */
export function pre(context, need) {
  const denied = originDenied(context.request) || dbMissing(context.env, need);
  if (denied) return { response: denied };
  const id = idParam(context);
  return id ? { id } : { response: fail('common.bad_params', { field: 'id' }) };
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

/** D1 提交成功之后删 R2 里的封面（删失败只记日志；兜底清扫见 curio/photo-sweep.js） @param {any} env @param {string[]} keys */
export async function dropKeys(env, keys) {
  for (const key of keys || []) {
    try { if (env.R2_PHOTOS) await env.R2_PHOTOS.delete(key); } catch (e) { console.error('[games] r2 delete failed'); }
  }
}
