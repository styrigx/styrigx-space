// space/workers/atlas/src/curio/api/categories.js
// GET  /api/categories?limit=&cursor=   变量 curio.links：分类列表（pos、id 升序）→ data [{id, name:{zh,en}, created_at}]，page {next_cursor}。limit 默认 50、上限 200。
//      curio-manage 成员（action manage，前后台分离 v1.4 §四、§十二）：全部分类，每个另带 use，响应 private, no-store + Vary: Cookie；
//      访客：只回对外可见的分类（自己 use 开、且至少一条对外可见的收藏；_store.js visibleCatSql），响应没有 use 这个键，也标 Vary: Cookie。
// POST /api/categories   curio-manage + 同源：body {name:{zh,en}, use?（布尔，不给 = 关）} → data 新分类（带 use）；超出 200 个 409 curio.limit_reached。
import { ok, fail, methodNotAllowed } from '../../common/http.js';
import { canManage } from '../../common/visibility.js';
import { encodeCursor } from '../../common/page.js';
import { dbMissing, originDenied, readJson, pageParams, failOf } from './_rest.js';
import { listCategories, parseCategory, createCategory, categoryOut, FULL_HEADERS, VISITOR_HEADERS } from './_store.js';

export async function onRequestGet(context) {
  const { env, request } = context;
  const missing = dbMissing(env);
  if (missing) return missing;
  const p = pageParams(request, ['number', 'number']);
  if (p.response) return p.response;
  const full = await canManage(context);
  const r = await listCategories(env.D1_FINDS, full, p.limit, p.after);
  return ok(r.items, { page: { next_cursor: r.next ? encodeCursor(r.next) : null }, headers: full ? FULL_HEADERS : VISITOR_HEADERS });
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
  return failOf(r) || ok(categoryOut(r.row, true));
}

export function onRequest() {
  return methodNotAllowed('GET, POST');
}
