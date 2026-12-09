// space/workers/atlas/src/games/api/games/[id]/cover.js
// 游戏封面（games/<id> 的单数子资源，一款一张）。图在 R2 R2_PHOTOS 的 photos/game/<id>-<时间>.<webp|jpg|png>，key 记在 D1 games.cover。
// GET    /api/games/<id>/cover   public：成功回图片、不套信封。私密游戏的封面没有 games-use 看不到（公用 privateNotFound，按命中的路由行 product 'games' 问）
//        = 404 common.not_found，同不存在、没封面；坏 id 400 common.bad_params；没绑 D1 / R2 503 common.unavailable。
//        缓存（curio/api/_image.js）：private, no-cache + ETag（由 R2 key 算，换封面换 key）+ Vary: Cookie；304 排在可见性之后。
// PUT    /api/games/<id>/cover   games-manage + 同源：body = 图片本身（webp / jpeg / png，看头几个字节），≤ 3 MB → data 这一条游戏（cover: true）；
//        超过 3 MB 413 common.too_large；不是这三种 415 common.unsupported_type；不存在 404；R2 写失败 503 common.unavailable（detail.reason storage）。
//        先写新的、再改 D1（D1 写失败当场删新的）、最后删旧的。
// DELETE /api/games/<id>/cover   games-manage + 同源：删封面、清空 games.cover → data 这一条游戏（cover: false）；不存在 404。
import { ok, fail, methodNotAllowed } from '../../../../common/http.js';
import { privateNotFound } from '../../../../common/visibility.js';
import { etagMatches, etagOf, imageResponse, notModified, sniffImage } from '../../../../curio/api/_image.js';
import { dbMissing, idParam, pre, failOf, dropKeys } from '../../_rest.js';
import { COVER_EXT, GAME_LIMITS, STORAGE, gameById, gameOut } from '../../_store.js';

const notFound = () => fail('common.not_found');

export async function onRequestGet(context) {
  const { request, env } = context;
  const id = idParam(context);
  if (!id) return fail('common.bad_params', { field: 'id' });
  const missing = dbMissing(env, 'r2');
  if (missing) return missing;
  const row = await env.D1_GAMES.prepare('SELECT cover, private FROM games WHERE id = ?1').bind(id).first();
  if (!row || !row.cover) return notFound();
  const hidden = await privateNotFound(context, !!row.private, notFound);
  if (hidden) return hidden;
  /* 会话和可见性（上一行）都过了才看缓存 */
  const etag = await etagOf(row.cover);
  if (etagMatches(request, etag)) return notModified(etag);
  const obj = await env.R2_PHOTOS.get(row.cover);
  if (!obj) return notFound();
  const type = (obj.httpMetadata && obj.httpMetadata.contentType) || 'image/webp';
  return imageResponse(obj.body, type, etag);
}

export async function onRequestPut(context) {
  const p = pre(context, 'r2');
  if (p.response) return p.response;
  const { request, env } = context;
  const max = GAME_LIMITS.coverBytes;
  const len = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(len) && len > max) return fail('common.too_large');
  const db = env.D1_GAMES;
  const game = await db.prepare('SELECT id, cover FROM games WHERE id = ?1').bind(p.id).first();
  if (!game) return notFound();
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > max) return fail('common.too_large');
  const type = sniffImage(bytes);
  if (!type || !COVER_EXT[type]) return fail('common.unsupported_type');
  const now = Date.now();
  const key = `photos/game/${p.id}-${now}.${COVER_EXT[type]}`;
  try { await env.R2_PHOTOS.put(key, bytes, { httpMetadata: { contentType: type } }); } catch (e) { return failOf(STORAGE); }
  try {
    await db.prepare('UPDATE games SET cover = ?1, updated_at = ?2 WHERE id = ?3').bind(key, now, p.id).run();
  } catch (e) {
    await dropKeys(env, [key]);
    throw e;
  }
  if (game.cover) await dropKeys(env, [game.cover]);
  return ok(gameOut(await gameById(db, p.id)));
}

export async function onRequestDelete(context) {
  const p = pre(context, 'r2');
  if (p.response) return p.response;
  const db = context.env.D1_GAMES;
  const game = await db.prepare('SELECT id, cover FROM games WHERE id = ?1').bind(p.id).first();
  if (!game) return notFound();
  await db.prepare("UPDATE games SET cover = '', updated_at = ?1 WHERE id = ?2").bind(Date.now(), p.id).run();
  if (game.cover) await dropKeys(context.env, [game.cover]);
  return ok(gameOut(await gameById(db, p.id)));
}

export function onRequest() {
  return methodNotAllowed('GET, PUT, DELETE');
}
