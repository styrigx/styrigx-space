// space/workers/atlas/src/games/api/games/reorder.js
// POST /api/games/reorder   games-manage + 同源：body {ids}（全部游戏的新顺序，字符串 id）→ data {ids}；
//      ids 不合格 400 common.bad_params（detail.field ids）；和现有的对不上（多了、少了）409 games.order_mismatch。
import { ok, fail, methodNotAllowed } from '../../../common/http.js';
import { dbMissing, originDenied, readJson, failOf } from '../_rest.js';
import { parseReorder, reorderGames } from '../_store.js';

export async function onRequestPost(context) {
  const denied = originDenied(context.request) || dbMissing(context.env);
  if (denied) return denied;
  const { body, response } = await readJson(context.request);
  if (response) return response;
  const v = parseReorder(body);
  if (v.error) return fail(v.error, v.detail);
  const r = await reorderGames(context.env.D1_GAMES, v.ids);
  return failOf(r) || ok(r.row);
}

export function onRequest() {
  return methodNotAllowed('POST');
}
