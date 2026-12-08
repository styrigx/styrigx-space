// space/workers/atlas/src/music/api/albums.js
// GET  /api/albums?limit=&cursor=   public：专辑和单曲（各带 kind）一页，pos、id 升序 → data [{id, kind, title, artist, artist_id, year, cover, tracks:[{id, no, title, duration, artist, artist_id}]}]，
//      page {next_cursor}；limit 默认 50、上限 200。只有元数据，没有任何音频地址 / R2 key / 令牌；
//      能管的（action manage = music-manage）曲目另带 size、type、has_lyrics（有没有歌词）。
// POST /api/albums   music-manage + 同源：body {title, artist?, year?, kind?} → 201 data 新记录（tracks 空）；超出上限 409 music.limit_reached（detail.limit albums / singles）。
import { ok, fail, methodNotAllowed } from '../../common/http.js';
import { visibility } from '../../common/visibility.js';
import { encodeCursor } from '../../common/page.js';
import { dbMissing, originDenied, readJson, pageParams, failOf } from './_rest.js';
import { listAlbums, parseAlbum, createAlbum, albumById } from './_store.js';

export async function onRequestGet(context) {
  const { env, request } = context;
  const missing = dbMissing(env);
  if (missing) return missing;
  const p = pageParams(request, ['number', 'number']);
  if (p.response) return p.response;
  const { canManage } = await visibility(context);
  const r = await listAlbums(env.D1_MUSIC, { limit: p.limit, after: p.after }, canManage);
  return ok(r.items, { page: { next_cursor: r.next ? encodeCursor(r.next) : null } });
}

export async function onRequestPost(context) {
  const { env, request } = context;
  const denied = originDenied(request) || dbMissing(env);
  if (denied) return denied;
  const { body, response } = await readJson(request);
  if (response) return response;
  const v = parseAlbum(body, false);
  if (v.error) return fail(v.error, v.detail);
  const r = await createAlbum(env.D1_MUSIC, v, Date.now());
  return failOf(r) || ok(await albumById(env.D1_MUSIC, r.id), { status: 201 });
}

export function onRequest() {
  return methodNotAllowed('GET, POST');
}
