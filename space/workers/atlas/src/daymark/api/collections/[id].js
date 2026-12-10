// space/workers/atlas/src/daymark/api/collections/[id].js
// PATCH  /api/collections/<id>  daymark-manage + 同源：改 name / intro / use（布尔，开关这个专题）；给 quote_ids 就按它重设专题里的句子和顺序（移出、排序都走这里；不存在的句子 id 忽略）
//                               → data 改后的专题。专题之间的顺序走 POST /api/collections/reorder。
// DELETE /api/collections/<id>  root（非 root 带一次性 sudo 票）+ 同源：删专题（句子本身不删）→ data {id}；经 v6 会话进来的 root 留痕 rm-bulk。
// 错误：400 common.bad_params（detail.field，含 id）/ common.bad_request / common.bad_json；401；403 common.origin_denied / common.forbidden；
//       404 common.not_found；413 common.too_large。
import { ok, fail, methodNotAllowed } from '../../../common/http.js';
import { createAuditsOp } from '../_auth.js';
import { readJson, guardWrite, idParam } from '../_rest.js';
import { parseCollection } from '../_quotes.js';
import { oneCollection } from '../_store.js';

export async function onRequestPatch(context) {
  const denied = await guardWrite(context);
  if (denied) return denied;
  const { request, env } = context;
  const p0 = idParam(context);
  if (p0.response) return p0.response;
  const id = p0.id;
  const r = await readJson(request);
  if (r.response) return r.response;
  const p = parseCollection(r.body, true);
  if ('error' in p) return fail(p.error, p.detail);
  const exists = await env.D1_QUOTES.prepare('SELECT id FROM collections WHERE id = ?1').bind(id).first();
  if (!exists) return fail('common.not_found');
  const entries = Object.entries(p.fields);
  if (entries.length) {
    const args = entries.map(([, v]) => v);
    const sets = entries.map(([k], i) => k + ' = ?' + (i + 1));
    args.push(id);
    await env.D1_QUOTES.prepare('UPDATE collections SET ' + sets.join(', ') + ' WHERE id = ?' + args.length).bind(...args).run();
  }
  if (p.quote_ids) {
    const { results } = await env.D1_QUOTES.prepare('SELECT id FROM quotes').all();
    const exist = new Set((results || []).map((x) => x.id));
    const ids = p.quote_ids.filter((q) => exist.has(q));
    const stmts = [env.D1_QUOTES.prepare('DELETE FROM collection_quotes WHERE collection_id = ?1').bind(id)];
    ids.forEach((q, i) => stmts.push(env.D1_QUOTES.prepare('INSERT INTO collection_quotes (collection_id, quote_id, position) VALUES (?1, ?2, ?3)').bind(id, q, i)));
    await env.D1_QUOTES.batch(stmts);
  }
  return ok(await oneCollection(env.D1_QUOTES, id));
}

export async function onRequestDelete(context) {
  const denied = await guardWrite(context);
  if (denied) return denied;
  const { env } = context;
  const p0 = idParam(context);
  if (p0.response) return p0.response;
  const id = p0.id;
  const res = await env.D1_QUOTES.prepare('DELETE FROM collections WHERE id = ?1').bind(id).run();
  if (!res.meta || !res.meta.changes) return fail('common.not_found');
  await env.D1_QUOTES.prepare('DELETE FROM collection_quotes WHERE collection_id = ?1').bind(id).run();
  /* 经 v6 放进来的 root 删整个专题（结构删除）留痕 */
  await createAuditsOp(context, 'rm-bulk daymark collection ' + id);
  return ok({ id });
}

export function onRequest() {
  return methodNotAllowed('PATCH, DELETE');
}
