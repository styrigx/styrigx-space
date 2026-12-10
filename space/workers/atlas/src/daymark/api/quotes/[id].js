// space/workers/atlas/src/daymark/api/quotes/[id].js
// daymark-manage + 同源：
// PATCH  /api/quotes/<id>  只改给了的字段（至少一项；use 给布尔 = 开关这一句；collections 给了就按它重设归属：新加的排到专题末尾）→ data 改后的这一句（带 use、note、collections）。
// DELETE /api/quotes/<id>  删一句（连同它在百味专题里的位置）→ data {id}。
// 错误：400 common.bad_params（detail.field，含 id）/ common.bad_request / common.bad_json；401；403 common.origin_denied / common.forbidden；
//       404 common.not_found；413 common.too_large。
import { ok, fail, methodNotAllowed } from '../../../common/http.js';
import { readJson, guardWrite, idParam } from '../_rest.js';
import { parseQuote } from '../_quotes.js';
import { setCollections, fullQuote } from '../_store.js';

export async function onRequestPatch(context) {
  const denied = await guardWrite(context);
  if (denied) return denied;
  const { request, env } = context;
  const p0 = idParam(context);
  if (p0.response) return p0.response;
  const id = p0.id;
  const r = await readJson(request);
  if (r.response) return r.response;
  const p = parseQuote(r.body, true);
  if ('error' in p) return fail(p.error, p.detail);
  const sets = [];
  const args = [];
  for (const [k, v] of Object.entries(p.fields)) {
    args.push(k === 'tags' ? JSON.stringify(v) : v);
    sets.push(k + ' = ?' + args.length);
  }
  args.push(Date.now());
  sets.push('updated_at = ?' + args.length);
  args.push(id);
  const res = await env.D1_QUOTES.prepare('UPDATE quotes SET ' + sets.join(', ') + ' WHERE id = ?' + args.length).bind(...args).run();
  if (!res.meta || !res.meta.changes) return fail('common.not_found');
  if (p.collections) await setCollections(env.D1_QUOTES, id, p.collections);
  return ok(await fullQuote(env.D1_QUOTES, id));
}

export async function onRequestDelete(context) {
  const denied = await guardWrite(context);
  if (denied) return denied;
  const { env } = context;
  const p0 = idParam(context);
  if (p0.response) return p0.response;
  /* 句子和它的专题归属在同一个 batch（一个事务）里删，不会留下孤儿归属行 */
  const [res] = await env.D1_QUOTES.batch([
    env.D1_QUOTES.prepare('DELETE FROM quotes WHERE id = ?1').bind(p0.id),
    env.D1_QUOTES.prepare('DELETE FROM collection_quotes WHERE quote_id = ?1').bind(p0.id),
  ]);
  if (!res || !res.meta || !res.meta.changes) return fail('common.not_found');
  return ok({ id: p0.id });
}

export function onRequest() {
  return methodNotAllowed('PATCH, DELETE');
}
