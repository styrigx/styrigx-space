// space/workers/atlas/src/music/api/artists/[id]/avatar.js
// GET /api/artists/<id>/avatar   public：歌手头像（artists/<id> 的单数子资源，M4）；成功回图片、不套信封，同封面的缓存规则。
//   出错回失败信封：坏 id 400 common.bad_params，歌手不在 / 没头像 404 common.not_found（前端退回默认图标），没绑 D1 / R2 503 common.unavailable。
// PUT /api/artists/<id>/avatar   music-manage + 同源：body = 头像图片（浏览器裁方、≤ 1000、jpeg；后端收 jpeg / png / webp）→ data 这一位歌手。
//   超过 3 MB 413 common.too_large；不是这三种 415 common.unsupported_type；歌手不在 404 common.not_found；R2 写失败 503 common.unavailable（reason storage）。
//   R2 key music/artist/<id>/avatar-<时间>.<扩展名>；换头像删旧的（D1 写成功之后）；D1 写失败当场删新的。
import { ok, fail, methodNotAllowed } from '../../../../common/http.js';
import { etagMatches, etagOf, imageResponse, notModified, sniffImage } from '../../../../curio/api/_image.js';
import { dbMissing, idParam, pre, failOf, dropOrphan } from '../../_rest.js';
import { coverTypeOf, COVER_EXT, MUSIC_LIMITS, STORAGE, avatarKey, artistById } from '../../_store.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const id = idParam(context);
  if (!id) return fail('common.bad_params', { field: 'id' });
  const missing = dbMissing(env, 'r2');
  if (missing) return missing;
  const row = await env.D1_MUSIC.prepare('SELECT avatar FROM music_artists WHERE id = ?1').bind(id).first();
  if (!row || !row.avatar) return fail('common.not_found');
  const etag = await etagOf(row.avatar);
  if (etagMatches(request, etag)) return notModified(etag);
  const obj = await env.R2_MUSIC.get(row.avatar);
  if (!obj) return fail('common.not_found');
  return imageResponse(obj.body, coverTypeOf(obj, row.avatar, 'image/jpeg'), etag);
}

export async function onRequestPut(context) {
  const p = pre(context, 'r2');
  if (p.response) return p.response;
  const { request, env } = context;
  const max = MUSIC_LIMITS.coverBytes;
  const len = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(len) && len > max) return fail('common.too_large');
  const db = env.D1_MUSIC;
  const artist = await db.prepare('SELECT id, avatar FROM music_artists WHERE id = ?1').bind(p.id).first();
  if (!artist) return fail('common.not_found');
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > max) return fail('common.too_large');
  const type = sniffImage(bytes);
  if (!COVER_EXT[type]) return fail('common.unsupported_type');
  const now = Date.now();
  const key = avatarKey(p.id, now, COVER_EXT[type]);
  try { await env.R2_MUSIC.put(key, bytes, { httpMetadata: { contentType: type } }); } catch (e) { return failOf(STORAGE); }
  try {
    await db.prepare('UPDATE music_artists SET avatar = ?1, updated_at = ?2 WHERE id = ?3').bind(key, now, p.id).run();
  } catch (e) {
    await dropOrphan(env.R2_MUSIC, key);
    throw e;
  }
  if (artist.avatar) { try { await env.R2_MUSIC.delete(artist.avatar); } catch (e) { console.error('[music] old avatar delete failed'); } }
  return ok(await artistById(db, p.id));
}

export function onRequest() {
  return methodNotAllowed('GET, PUT');
}
