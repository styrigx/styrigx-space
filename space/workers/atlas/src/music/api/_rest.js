// space/workers/atlas/src/music/api/_rest.js
// 音乐接口共用（API 契约 A4 music）：读 JSON body、路径里的 id、list 的 limit / cursor、同源写、库 / 桶没绑、写完删 R2。下划线开头：不是接口（路由表见 ../routes.js）。
// 响应一律信封（atlas 公用 common/http.js 的 ok / fail，码登记在 src/errors.js）；封面、头像、音频不套信封，开始写 body 之前出的错照样回失败信封。
import { fail } from '../../common/http.js';
import { limitOf, decodeCursor } from '../../common/page.js';
import { isSameOrigin } from '../../curio/api/_lib.js';
import { posInt } from './_store.js';

const MAX_BODY = 65536; // 歌词最长 60000 字

/** D1 没绑（need 给了 'r2' 时 R2 也要绑）→ 503 common.unavailable；绑了 → null @param {any} env @param {'r2'} [need] */
export function dbMissing(env, need) {
  return env && env.D1_MUSIC && (need !== 'r2' || env.R2_MUSIC) ? null : fail('common.unavailable');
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
  const v = context && context.params ? String(context.params.id || '') : '';
  return /^\d+$/.test(v) ? posInt(v) : 0;
}

/** 同源、库、id 三道（写接口）→ { id } 或 { response } @param {any} context @param {'r2'} [need] */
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

/** D1 提交成功之后删 R2 里的音频 / 封面 / 头像（删失败只记日志） @param {any} env @param {string[]} keys */
export async function dropKeys(env, keys) {
  for (const key of keys || []) {
    try { if (env.R2_MUSIC) await env.R2_MUSIC.delete(key); } catch (e) { console.error('[music] r2 delete failed'); }
  }
}

/** R2 写进去了、D1 却没写成：当场删掉，不留没人认的文件（音乐 v1.18 十 M1；错误照旧往上抛 → 500 common.internal） @param {any} r2 @param {string} key */
export async function dropOrphan(r2, key) {
  try { await r2.delete(key); } catch (e) { console.error('[music] orphan delete failed'); }
}
