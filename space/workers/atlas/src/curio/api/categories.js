// space/workers/atlas/src/curio/api/categories.js
// GET  /api/categories?limit=&cursor=   public：分类列表（pos、id 升序）→ data [{id, name:{zh,en}, private, created_at}]，page {next_cursor}。
//      看不到私密的（不是 curio-manage 成员）：私密分类、没有可见收藏的分类都不给。limit 默认 50、上限 200。
// POST /api/categories   curio-manage + 同源：body {name:{zh,en}, private?} → data 新分类；超出 200 个 409 curio.limit_reached。
import { ok, fail, methodNotAllowed } from '../../common/http.js';
import { canSeePrivate } from '../../common/visibility.js';
import { encodeCursor } from '../../common/page.js';
import { dbMissing, originDenied, readJson, pageParams, failOf } from './_rest.js';
import { listCategories, parseCategory, createCategory, categoryOut } from './_store.js';

export async function onRequestGet(context) {
  const { env, request } = context;
  const missing = dbMissing(env);
  if (missing) return missing;
  const p = pageParams(request, ['number', 'number']);
  if (p.response) return p.response;
  const r = await listCategories(env.D1_FINDS, await canSeePrivate(context), p.limit, p.after);
  return ok(r.items, { page: { next_cursor: r.next ? encodeCursor(r.next) : null } });
}

export async function onRequestPost(context) {
  const { env, request } = context;
  const denied = originDenied(request);
  if (denied) return denied;
  const missing = dbMissing(env);
  if (missing) return missing;
  const { body, response } = await readJson(request);
  if (response) return response;
  const v = parseCategory(body, false);
  if (v.error) return fail(v.error, v.detail);
  const r = await createCategory(env.D1_FINDS, v.value);
  return failOf(r) || ok(categoryOut(r.row));
}

export function onRequest() {
  return methodNotAllowed('GET, POST');
}
