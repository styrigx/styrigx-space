// space/workers/atlas/src/games/api/games/[id].js
// games-manage + 同源：
// PATCH  /api/games/<id>   body {title?, platform?, edition?, status?, rating?, review?, private?}（至少一项）→ data 改后的这一条；
//        字段不对 400 common.bad_params（detail.field）；不存在 404 common.not_found。
// DELETE /api/games/<id>   → data {id}；它的封面在 D1 提交之后从 R2 删（删失败只记日志）；不存在 404。
import { ok, fail, methodNotAllowed } from '../../../common/http.js';
import { pre, readJson, failOf, dropKeys } from '../_rest.js';
import { parseGame, updateGame, deleteGame, gameOut } from '../_store.js';

export async function onRequestPatch(context) {
  const p = pre(context);
  if (p.response) return p.response;
  const { body, response } = await readJson(context.request);
  if (response) return response;
  const v = parseGame(body, true);
  if (v.error) return fail(v.error, v.detail);
  const r = await updateGame(context.env.D1_GAMES, p.id, v.fields);
  return failOf(r) || ok(gameOut(r.row));
}

export async function onRequestDelete(context) {
  const p = pre(context);
  if (p.response) return p.response;
  const r = await deleteGame(context.env.D1_GAMES, p.id);
  const bad = failOf(r);
  if (bad) return bad;
  await dropKeys(context.env, r.removed);
  return ok({ id: String(p.id) });
}

export function onRequest() {
  return methodNotAllowed('PATCH, DELETE');
}
