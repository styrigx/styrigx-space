// space/workers/atlas/src/music/api/artists/[id]/merge.js
// POST /api/artists/<id>/merge   root（非 root 带一次性 sudo 票）+ 同源：body {into}（目标歌手 id）→ data 目标歌手（合并后的那一位）。
//   名下专辑 / 单曲记录 / 曲目都改到目标，原歌手删掉；目标没有头像就把原歌手的头像搬过去（R2 先复制，失败 503 common.unavailable reason storage，D1 没动）。
//   into 不合格 400 common.bad_params（field into）、和 id 相同（reason same_artist）；原歌手不在 404 common.not_found，目标不在同码 detail.field into。
import { ok, fail, methodNotAllowed } from '../../../../common/http.js';
import { createAuditsOp } from '../../../../curio/api/_auth.js';
import { pre, readJson, failOf, dropKeys } from '../../_rest.js';
import { parseMerge, mergeArtist, artistById } from '../../_store.js';

export async function onRequestPost(context) {
  const p = pre(context);
  if (p.response) return p.response;
  const { body, response } = await readJson(context.request);
  if (response) return response;
  const v = parseMerge(body, p.id);
  if (v.error) return fail(v.error, v.detail);
  const { env } = context;
  const r = await mergeArtist(env.D1_MUSIC, { id: p.id, into: v.into }, Date.now(), env.R2_MUSIC || null);
  const bad = failOf(r);
  if (bad) return bad;
  await dropKeys(env, r.removed);
  await createAuditsOp(context, 'merge curio artist ' + p.id + ' ' + v.into);
  return ok(await artistById(env.D1_MUSIC, v.into));
}

export function onRequest() {
  return methodNotAllowed('POST');
}
