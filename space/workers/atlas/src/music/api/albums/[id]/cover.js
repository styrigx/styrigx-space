// space/workers/atlas/src/music/api/albums/[id]/cover.js
// GET /api/albums/<id>/cover   public：专辑 / 单曲的封面（albums/<id> 的单数子资源，同奇趣 links/<id>/icon）；成功回图片、不套信封。
//   出错回失败信封：坏 id 400 common.bad_params，记录不在 / 没封面 404 common.not_found（单曲没封面前端退回歌手头像），没绑 D1 / R2 503 common.unavailable。
//   Content-Type（6.5b）：R2 自带的 contentType → key 扩展名（jpg / png / webp）→ webp（_store.js coverTypeOf）。
//   缓存同照片（curio/api/_image.js）：private, no-cache + ETag（由 R2 key 算，换封面换 key）+ Vary: Cookie。
// PUT /api/albums/<id>/cover   music-manage + 同源：body = 图片本身（浏览器先裁方、缩、转 jpeg；后端收 jpeg / png / webp，看头几个字节）→ data 这一条专辑；
//   超过 3 MB 413 common.too_large；不是这三种 415 common.unsupported_type；记录不在 404 common.not_found；R2 写失败 503 common.unavailable（reason storage）。
//   R2_MUSIC：music/<专辑>/cover-<时间>.<扩展名>；D1 写失败当场删新的（不留孤儿）；换封面在 D1 写成功之后删旧的。
import { ok, fail, methodNotAllowed } from '../../../../common/http.js';
import { etagMatches, etagOf, imageResponse, notModified, sniffImage } from '../../../../curio/api/_image.js';
import { dbMissing, idParam, pre, failOf, dropOrphan } from '../../_rest.js';
import { coverTypeOf, COVER_EXT, MUSIC_LIMITS, STORAGE, albumById } from '../../_store.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const id = idParam(context);
  if (!id) return fail('common.bad_params', { field: 'id' });
  const missing = dbMissing(env, 'r2');
  if (missing) return missing;
  const row = await env.D1_MUSIC.prepare('SELECT cover FROM music_albums WHERE id = ?1').bind(id).first();
  if (!row || !row.cover) return fail('common.not_found');
  const etag = await etagOf(row.cover);
  if (etagMatches(request, etag)) return notModified(etag);
  const obj = await env.R2_MUSIC.get(row.cover);
  if (!obj) return fail('common.not_found');
  return imageResponse(obj.body, coverTypeOf(obj, row.cover, 'image/webp'), etag);
}

export async function onRequestPut(context) {
  const p = pre(context, 'r2');
  if (p.response) return p.response;
  const { request, env } = context;
  const max = MUSIC_LIMITS.coverBytes;
  const len = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(len) && len > max) return fail('common.too_large');
  const db = env.D1_MUSIC;
  const album = await db.prepare('SELECT id, cover FROM music_albums WHERE id = ?1').bind(p.id).first();
  if (!album) return fail('common.not_found');
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > max) return fail('common.too_large');
  const type = sniffImage(bytes);
  if (!COVER_EXT[type]) return fail('common.unsupported_type');
  const now = Date.now();
  const key = `music/${p.id}/cover-${now}.${COVER_EXT[type]}`;
  try { await env.R2_MUSIC.put(key, bytes, { httpMetadata: { contentType: type } }); } catch (e) { return failOf(STORAGE); }
  try {
    await db.prepare('UPDATE music_albums SET cover = ?1, updated_at = ?2 WHERE id = ?3').bind(key, now, p.id).run();
  } catch (e) {
    await dropOrphan(env.R2_MUSIC, key);
    throw e;
  }
  if (album.cover) { try { await env.R2_MUSIC.delete(album.cover); } catch (e) { console.error('[music] old cover delete failed'); } }
  return ok(await albumById(db, p.id));
}

export function onRequest() {
  return methodNotAllowed('GET, PUT');
}
