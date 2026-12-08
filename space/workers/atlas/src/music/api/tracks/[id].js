// space/workers/atlas/src/music/api/tracks/[id].js
// PATCH  /api/tracks/<id>   music-manage + 同源：body {title?, no?, lrc?, artist?, album_id?, year?}（至少一项；校验见 _store.js parseTrack，写见 updateTrack）
//        → data 这一首（manage 形状 + album_id）。album_id = 专辑 id 移过去；null = 移出变单曲（回的 album_id 是新单曲，前端自己重拉列表）。
//        不合规矩的移动 / 年份 400 common.bad_params（detail.reason：same_album、target_single、already_single、year_not_single）；
//        目标专辑不在 404 common.not_found（detail.field album_id）；满了 409 music.limit_reached；复制封面失败 503 common.unavailable（reason storage，D1 没动）。
// DELETE /api/tracks/<id>   music-manage + 同源 → data {id}；删的是单曲唯一一首 → 空单曲记录连同封面一起删。音频、封面在 D1 提交之后从 R2 删。
import { ok, fail, methodNotAllowed } from '../../../common/http.js';
import { pre, readJson, failOf, dropKeys } from '../_rest.js';
import { parseTrack, updateTrack, deleteTrack, trackById } from '../_store.js';

export async function onRequestPatch(context) {
  const p = pre(context);
  if (p.response) return p.response;
  const { body, response } = await readJson(context.request);
  if (response) return response;
  const v = parseTrack(body);
  if (v.error) return fail(v.error, v.detail);
  const { env } = context;
  const r = await updateTrack(env.D1_MUSIC, { id: p.id, fields: v.fields }, Date.now(), env.R2_MUSIC || null);
  const bad = failOf(r);
  if (bad) return bad;
  await dropKeys(env, r.removed);
  return ok(await trackById(env.D1_MUSIC, p.id));
}

export async function onRequestDelete(context) {
  const p = pre(context);
  if (p.response) return p.response;
  const r = await deleteTrack(context.env.D1_MUSIC, { id: p.id });
  const bad = failOf(r);
  if (bad) return bad;
  await dropKeys(context.env, r.removed);
  return ok({ id: String(p.id) });
}

export function onRequest() {
  return methodNotAllowed('PATCH, DELETE');
}
