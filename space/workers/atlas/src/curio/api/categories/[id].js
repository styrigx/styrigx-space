// space/workers/atlas/src/curio/api/categories/[id].js
// curio-manage + 同源：
// PATCH  /api/categories/<id>  body {name?, use?（布尔，开关 PATCH {"use": true|false}，v1.4 §四）}（至少一项）→ data 改后的分类（带 use）；不存在 404 common.not_found。
// DELETE /api/categories/<id>  只删空分类 → data {id}；还有收藏 409 curio.category_not_empty（detail.links）；不存在 404。
import { ok, fail, methodNotAllowed } from '../../../common/http.js';
import { dbMissing, originDenied, readJson, idParam, failOf } from '../_rest.js';
import { parseCategory, updateCategory, deleteCategory, categoryOut } from '../_store.js';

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
  const v = parseCategory(body, true);
  if (v.error) return fail(v.error, v.detail);
  const r = await updateCategory(context.env.D1_FINDS, p.id, v.value);
  return failOf(r) || ok(categoryOut(r.row, true));
}

export async function onRequestDelete(context) {
  const p = pre(context);
  if (p.response) return p.response;
  const r = await deleteCategory(context.env.D1_FINDS, p.id);
  return failOf(r) || ok({ id: String(p.id) });
}

export function onRequest() {
  return methodNotAllowed('PATCH, DELETE');
}
