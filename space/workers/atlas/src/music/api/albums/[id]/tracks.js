// space/workers/atlas/src/music/api/albums/[id]/tracks.js
// POST /api/albums/<id>/tracks?no=K&title=…&duration=S   music-manage + 同源：body = 音频本身（浏览器直传，不分片）→ 201 data 新曲目（带 album_id）。
//   上限：单文件 95 MB（MUSIC_LIMITS.trackBytes；Workers 请求体上限 100 MB），要带 Content-Length（没有 411 music.length_required）；超了 413 common.too_large。
//   类型看 Content-Type（AUDIO_TYPES 白名单，回放原样带回 + nosniff），不认识 415 common.unsupported_type。
//   no / duration / title 不合格 400 common.bad_params（detail.field）；记录不在 404 common.not_found；
//   满了 409 music.limit_reached（detail.limit：tracks = 专辑 200 首，single = 单曲已有 1 首）；R2 写失败 503 common.unavailable（reason storage）。
//   R2_MUSIC：music/<专辑>/<曲序>-<时间>.<扩展名>；R2 写完、D1 写失败当场删掉刚写的文件（不留孤儿；音乐 v1.18 M1）。
import { ok, fail, methodNotAllowed } from '../../../../common/http.js';
import { pre, failOf, dropOrphan } from '../../_rest.js';
import { MUSIC_LIMITS, AUDIO_TYPES, STORAGE, trackKey, limitOf, trackById } from '../../_store.js';

/** @param {URLSearchParams} sp @param {string} name @param {number} min @param {number} max */
function intParam(sp, name, min, max) {
  const v = sp.get(name);
  if (v === null || v === '') return 0;
  if (!/^\d+$/.test(v)) return null;
  const n = Number(v);
  return n >= min && n <= max ? n : null;
}

export async function onRequestPost(context) {
  const p = pre(context, 'r2');
  if (p.response) return p.response;
  const { request, env } = context;
  const sp = new URL(request.url).searchParams;
  const no = intParam(sp, 'no', 0, 999);
  if (no === null) return fail('common.bad_params', { field: 'no' });
  const duration = intParam(sp, 'duration', 0, 24 * 3600);
  if (duration === null) return fail('common.bad_params', { field: 'duration' });
  const title = String(sp.get('title') || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MUSIC_LIMITS.short);
  if (!title) return fail('common.bad_params', { field: 'title' });
  /* 要知道长度（R2 流式写入要定长，也好在读之前就拒掉超限的） */
  const lenHdr = request.headers.get('Content-Length');
  const len = lenHdr === null ? NaN : Number(lenHdr);
  if (!Number.isFinite(len) || len <= 0) return fail('music.length_required');
  if (len > MUSIC_LIMITS.trackBytes) return fail('common.too_large');
  const type = String(request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  const ext = AUDIO_TYPES[type];
  if (!ext) return fail('common.unsupported_type');
  const db = env.D1_MUSIC;
  const album = await db.prepare('SELECT a.id, a.kind, (SELECT COUNT(*) FROM music_tracks WHERE album_id = a.id) AS n FROM music_albums a WHERE a.id = ?1').bind(p.id).first();
  if (!album) return fail('common.not_found');
  if (album.kind === 'single' && album.n >= 1) return failOf(limitOf('single'));
  if (album.n >= MUSIC_LIMITS.tracks) return failOf(limitOf('tracks'));
  const now = Date.now();
  const key = trackKey(p.id, no, ext, now);
  try {
    await env.R2_MUSIC.put(key, request.body, { httpMetadata: { contentType: type } });
  } catch (e) {
    return failOf(STORAGE);
  }
  let r;
  try {
    r = await db.prepare('INSERT INTO music_tracks (album_id, no, title, duration, r2_key, type, size, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)')
      .bind(p.id, no, title, duration, key, type, len, now).run();
  } catch (e) {
    await dropOrphan(env.R2_MUSIC, key);
    throw e;
  }
  return ok(await trackById(db, r.meta && r.meta.last_row_id), { status: 201 });
}

export function onRequest() {
  return methodNotAllowed('POST');
}
