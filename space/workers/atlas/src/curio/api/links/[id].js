// space/workers/atlas/src/curio/api/links/[id].js
// curio-manage + 同源：
// PATCH  /api/links/<id>  body {category_id?, url?, name?, desc?, icon?, use?（布尔）}（至少一项，只改给了的；换分类排到新分类最后）→ data 改后的收藏（带 use）；
//        不存在 404 common.not_found；网址和别的收藏重复 409 curio.duplicate_url。
// DELETE /api/links/<id>  → data {id}；不存在 404。
import { ok, fail, methodNotAllowed } from '../../../common/http.js';
import { dbMissing, originDenied, readJson, idParam, failOf } from '../_rest.js';
import { parseLink, updateLink, deleteLink, linkOut } from '../_store.js';

/** 同源、库、id 三道 → { id } 或 { response } @param {any} context */
function pre(context) {
  const denied = originDenied(context.request) || dbMissing(context.env);
  if (denied) return { response: denied };
  const id = idParam(context);
  return id ? { id } : { response: fail('common.bad_params', { field: 'id' }) };
}

export async function onRequestPatch(context) {
  const p = pre(context);
  if (p.response) return p.response;
  const { body, response } = await readJson(context.request);
  if (response) return response;
  const v = parseLink(body, true);
  if (v.error) return fail(v.error, v.detail);
  const r = await updateLink(context.env.D1_FINDS, p.id, v.value);
  return failOf(r) || ok(linkOut(r.row, true));
}

export async function onRequestDelete(context) {
  const p = pre(context);
  if (p.response) return p.response;
  const r = await deleteLink(context.env.D1_FINDS, p.id);
  return failOf(r) || ok({ id: String(p.id) });
}

export function onRequest() {
  return methodNotAllowed('PATCH, DELETE');
}
