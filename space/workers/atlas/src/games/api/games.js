// space/workers/atlas/src/games/api/games.js
// GET  /api/games?limit=&cursor=   public：游戏一页（pos、id 升序）→ data [{id, title, platform, edition, status, rating, review, cover, private}]，page {next_cursor}。
//      看不到私密的（没有 games-use）：私密游戏不给。limit 默认 50、上限 200。
// POST /api/games   games-manage + 同源：body {title, platform?, edition?, status?, rating?, review?, private?} → 201 data 新游戏（排在最后）；
//      字段不对 400 common.bad_params（detail.field）；满 2000 个 409 games.limit_reached。
import { ok, fail, methodNotAllowed } from '../../common/http.js';
import { canSeePrivate } from '../../common/visibility.js';
import { encodeCursor } from '../../common/page.js';
import { dbMissing, originDenied, readJson, pageParams, failOf } from './_rest.js';
import { listGames, parseGame, createGame, gameOut } from './_store.js';

export async function onRequestGet(context) {
  const { env, request } = context;
  const missing = dbMissing(env);
  if (missing) return missing;
  const p = pageParams(request, ['number', 'number']);
  if (p.response) return p.response;
  const r = await listGames(env.D1_GAMES, await canSeePrivate(context), p.limit, p.after);
  return ok(r.items, { page: { next_cursor: r.next ? encodeCursor(r.next) : null } });
}

export async function onRequestPost(context) {
  const { env, request } = context;
  const denied = originDenied(request) || dbMissing(env);
  if (denied) return denied;
  const { body, response } = await readJson(request);
  if (response) return response;
  const v = parseGame(body, false);
  if (v.error) return fail(v.error, v.detail);
  const r = await createGame(env.D1_GAMES, v.fields);
  return failOf(r) || ok(gameOut(r.row), { status: 201 });
}

export function onRequest() {
  return methodNotAllowed('GET, POST');
}
