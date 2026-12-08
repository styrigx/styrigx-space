// space/workers/atlas/src/music/api/artists.js
// GET /api/artists?limit=&cursor=   public：歌手表一页（M4），name、id 升序 → data [{id, name, avatar: 有没有头像, bio, style}]，page {next_cursor}；
//     limit 默认 50、上限 200。全量（含名下没有作品的：歌手页要能看到、合并 / 删掉它们）。
import { ok, methodNotAllowed } from '../../common/http.js';
import { encodeCursor } from '../../common/page.js';
import { dbMissing, pageParams } from './_rest.js';
import { listArtists } from './_store.js';

export async function onRequestGet(context) {
  const { env, request } = context;
  const missing = dbMissing(env);
  if (missing) return missing;
  const p = pageParams(request, ['string', 'number']);
  if (p.response) return p.response;
  const r = await listArtists(env.D1_MUSIC, { limit: p.limit, after: p.after });
  return ok(r.items, { page: { next_cursor: r.next ? encodeCursor(r.next) : null } });
}

export function onRequest() {
  return methodNotAllowed('GET');
}
