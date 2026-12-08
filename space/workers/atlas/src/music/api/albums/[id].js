// space/workers/atlas/src/music/api/albums/[id].js
// PATCH  /api/albums/<id>   music-manage + 同源：body {title?, artist?, year?, kind?}（至少一项）→ data 改后的这一条（带曲目）；不在 404 common.not_found；
//        改 kind：专辑 → 单曲只在 ≤ 1 首时可以（409 music.single_has_tracks），按目标那边的上限算（409 music.limit_reached）。
// DELETE /api/albums/<id>   root（非 root 带一次性 sudo 票）+ 同源：连曲目一起删 = 结构删除 → data {id}；音频、封面在 D1 提交之后从 R2 删（删失败只记日志）。
import { ok, fail, methodNotAllowed } from '../../../common/http.js';
import { createAuditsOp } from '../../../curio/api/_auth.js';
import { pre, readJson, failOf, dropKeys } from '../_rest.js';
import { parseAlbum, updateAlbum, deleteAlbum, albumById } from '../_store.js';

export async function onRequestPatch(context) {
  const p = pre(context);
  if (p.response) return p.response;
  const { body, response } = await readJson(context.request);
  if (response) return response;
  const v = parseAlbum(body, true);
  if (v.error) return fail(v.error, v.detail);
  const db = context.env.D1_MUSIC;
  const r = await updateAlbum(db, { id: p.id, fields: v.fields }, Date.now());
  return failOf(r) || ok(await albumById(db, p.id));
}

export async function onRequestDelete(context) {
  const p = pre(context);
  if (p.response) return p.response;
  const r = await deleteAlbum(context.env.D1_MUSIC, { id: p.id });
  const bad = failOf(r);
  if (bad) return bad;
  await dropKeys(context.env, r.removed);
  await createAuditsOp(context, 'rm-bulk curio album ' + p.id);
  return ok({ id: String(p.id) });
}

export function onRequest() {
  return methodNotAllowed('PATCH, DELETE');
}
