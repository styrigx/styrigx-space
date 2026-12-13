// space/workers/atlas/src/curio/api/links.js
// GET  /api/links?limit=&cursor=   public：收藏列表（按分类 id、pos、id 升序）→ data [{id, category_id, url, name, desc, icon, private, created_at, updated_at}]，
//      page {next_cursor}。看不到私密的（不是 curio-manage 成员）：私密收藏、私密分类里的收藏都不给。limit 默认 50、上限 200。
// POST /api/links   curio-manage + 同源：body {category_id, url, name, desc?, icon?, private?} → data 新收藏；
//      分类不存在 404 common.not_found（detail.field）；网址已收藏 409 curio.duplicate_url（detail.id）；超出 5000 条 409 curio.limit_reached。
import { ok, fail, methodNotAllowed } from '../../common/http.js';
import { canSeePrivate } from '../../common/visibility.js';
import { encodeCursor } from '../../common/page.js';
import { dbMissing, originDenied, readJson, pageParams, failOf } from './_rest.js';
import { listLinks, parseLink, createLink, linkOut } from './_store.js';

export async function onRequestGet(context) {
  const { env, request } = context;
  const missing = dbMissing(env);
  if (missing) return missing;
  const p = pageParams(request, ['number', 'number', 'number']);
  if (p.response) return p.response;
  const r = await listLinks(env.D1_FINDS, await canSeePrivate(context), p.limit, p.after);
  return ok(r.items, { page: { next_cursor: r.next ? encodeCursor(r.next) : null } });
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
  return failOf(r) || ok(linkOut(r.row));
}

export function onRequest() {
  return methodNotAllowed('GET, POST');
}
