// space/workers/atlas/src/curio/api/links.js
// GET  /api/links?limit=&cursor=   变量 curio.links：收藏列表（按分类 id、pos、id 升序）→ data [{id, category_id, url, name, desc, icon, created_at, updated_at}]，
//      page {next_cursor}。limit 默认 50、上限 200。curio-manage 成员（action manage，v1.4 §四、§十二）：全部收藏，每条另带 use，响应 private, no-store + Vary: Cookie；
//      访客：只回对外可见的（自己 use 开、且所属分类 use 开；_store.js visibleLinkSql），没有 use 这个键，也标 Vary: Cookie。
// POST /api/links   curio-manage + 同源：body {category_id, url, name, desc?, icon?, use?（布尔，不给 = 关）} → data 新收藏（带 use）；
//      分类不存在 404 common.not_found（detail.field）；网址已收藏 409 curio.duplicate_url（detail.id）；超出 5000 条 409 curio.limit_reached。
import { ok, fail, methodNotAllowed } from '../../common/http.js';
import { canManage } from '../../common/visibility.js';
import { encodeCursor } from '../../common/page.js';
import { dbMissing, originDenied, readJson, pageParams, failOf } from './_rest.js';
import { listLinks, parseLink, createLink, linkOut, FULL_HEADERS, VISITOR_HEADERS } from './_store.js';

export async function onRequestGet(context) {
  const { env, request } = context;
  const missing = dbMissing(env);
  if (missing) return missing;
  const p = pageParams(request, ['number', 'number', 'number']);
  if (p.response) return p.response;
  const full = await canManage(context);
  const r = await listLinks(env.D1_FINDS, full, p.limit, p.after);
  return ok(r.items, { page: { next_cursor: r.next ? encodeCursor(r.next) : null }, headers: full ? FULL_HEADERS : VISITOR_HEADERS });
}

export async function onRequestPost(context) {
  const { env, request } = context;
  const denied = originDenied(request) || dbMissing(env);
  if (denied) return denied;
  const { body, response } = await readJson(request);
  if (response) return response;
  const v = parseLink(body, false);
  if (v.error) return fail(v.error, v.detail);
  const r = await createLink(env.D1_FINDS, v.value);
  return failOf(r) || ok(linkOut(r.row, true));
}

export function onRequest() {
  return methodNotAllowed('GET, POST');
}
