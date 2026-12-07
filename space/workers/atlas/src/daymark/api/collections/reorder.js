// space/workers/atlas/src/daymark/api/collections/reorder.js
// POST /api/collections/reorder   daymark-manage + 同源：专题之间的新顺序。body {ids}：全部专题的 id，按新顺序，一个不多一个不少
//                                 → data {ids}（写进去的顺序）。对不上（多了、少了、重复）409 daymark.order_mismatch。
// 错误：400 common.bad_params（detail.field ids）/ common.bad_request / common.bad_json；401；403 common.origin_denied / common.forbidden；
//       409 daymark.order_mismatch；413 common.too_large。
import { ok, fail, methodNotAllowed } from '../../../common/http.js';
import { readJson, guardWrite } from '../_rest.js';
import { ID_RE, LIMITS } from '../_quotes.js';

export async function onRequestPost(context) {
  const denied = await guardWrite(context);
  if (denied) return denied;
  const { request, env } = context;
  const r = await readJson(request);
  if (r.response) return r.response;
  const b = r.body;
  if (!b || typeof b !== 'object' || Array.isArray(b)) return fail('common.bad_request');
  const ids = b.ids;
  if (!Array.isArray(ids) || ids.length > LIMITS.collections || !ids.every((x) => typeof x === 'string' && ID_RE.test(x))) {
    return fail('common.bad_params', { field: 'ids' });
  }
  const { results } = await env.D1_QUOTES.prepare('SELECT id FROM collections').all();
  const have = new Set((results || []).map((x) => x.id));
  if (new Set(ids).size !== ids.length || ids.length !== have.size || !ids.every((x) => have.has(x))) return fail('daymark.order_mismatch');
  if (ids.length) await env.D1_QUOTES.batch(ids.map((id, i) => env.D1_QUOTES.prepare('UPDATE collections SET sort = ?1 WHERE id = ?2').bind(i, id)));
  return ok({ ids });
}

export function onRequest() {
  return methodNotAllowed('POST');
}
