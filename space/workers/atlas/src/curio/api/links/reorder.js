// space/workers/atlas/src/curio/api/links/reorder.js
// POST /api/links/reorder   curio-manage + 同源：body {category_id, ids}（这个分类里全部收藏的新顺序）→ data {category_id, ids}；
//      对不上 409 curio.order_mismatch。
import { ok, fail, methodNotAllowed } from '../../../common/http.js';
import { dbMissing, originDenied, readJson, failOf } from '../_rest.js';
import { parseReorder, reorderLinks } from '../_store.js';

export async function onRequestPost(context) {
  const denied = originDenied(context.request) || dbMissing(context.env);
  if (denied) return denied;
  const { body, response } = await readJson(context.request);
  if (response) return response;
  const v = parseReorder(body, true);
  if (v.error) return fail(v.error, v.detail);
  const r = await reorderLinks(context.env.D1_FINDS, v.value.cat, v.value.ids);
  return failOf(r) || ok({ category_id: String(v.value.cat), ids: v.value.ids.map(String) });
}

export function onRequest() {
  return methodNotAllowed('POST');
}
