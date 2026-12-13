// space/workers/atlas/src/music/api/albums/[id]/play.js
// POST /api/albums/<id>/play   变量 music.listen（关 = 只有 music-manage，v6.5.5 第 32 条）+ 同源（没有 body）：签这张专辑的播放令牌 → data {expires_at, ttl_ms, tracks:[{id, no, title, duration, lrc, src}]}。
//   expires_at：令牌到期（ISO，SGX-API-001 §6.1）；ttl_ms：有效期毫秒数（前端按自己的时钟算续签，不拿服务端时间比）。
//   src = /music/api/tracks/<曲目>/audio?t=<令牌>；令牌是随机 32 字节（不是 HMAC，不要 secret），存 D1 music_tokens，10 分钟有效，
//   期间同一条地址可多次 Range 请求（拖进度）。lrc：歌词正文（没有就是空串）。记录不在 404 common.not_found。
import { ok, fail, methodNotAllowed } from '../../../../common/http.js';
import { isoOf } from '../../../../common/time.js';
import { pre } from '../../_rest.js';
import { issueToken, TOKEN_TTL_MS } from '../../_store.js';

export async function onRequestPost(context) {
  const p = pre(context);
  if (p.response) return p.response;
  const db = context.env.D1_MUSIC;
  const t = await issueToken(db, p.id, Date.now());
  if (!t) return fail('common.not_found');
  const rows = await db.prepare('SELECT id, no, title, duration, lrc FROM music_tracks WHERE album_id = ?1 ORDER BY no, id').bind(p.id).all();
  const tracks = (rows.results || []).map((r) => ({
    id: String(r.id), no: r.no, title: r.title, duration: r.duration, lrc: r.lrc || '',
    src: '/music/api/tracks/' + r.id + '/audio?t=' + t.token,
  }));
  return ok({ expires_at: isoOf(t.expires), ttl_ms: TOKEN_TTL_MS, tracks });
}

export function onRequest() {
  return methodNotAllowed('POST');
}
