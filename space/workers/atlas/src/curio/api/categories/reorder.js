// space/workers/atlas/src/curio/api/categories/reorder.js
// POST /api/categories/reorder   curio-manage + 同源：body {ids}（全部分类的新顺序）→ data {ids}；对不上 409 curio.order_mismatch。
import { ok, fail, methodNotAllowed } from '../../../common/http.js';
import { dbMissing, originDenied, readJson, failOf } from '../_rest.js';
import { parseReorder, reorderCategories } from '../_store.js';

export async function onRequestPost(context) {
  const denied = originDenied(context.request) || dbMissing(context.env);
  if (denied) return denied;
  const { body, response } = await readJson(context.request);
  if (response) return response;
  const v = parseReorder(body, false);
  if (v.error) return fail(v.error, v.detail);
  const r = await reorderCategories(context.env.D1_FINDS, v.value.ids);
  return failOf(r) || ok({ ids: v.value.ids.map(String) });
}

export function onRequest() {
  return methodNotAllowed('POST');
}
