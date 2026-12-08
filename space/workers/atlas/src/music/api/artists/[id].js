// space/workers/atlas/src/music/api/artists/[id].js
// PATCH  /api/artists/<id>   music-manage + 同源：body {name?, bio?, style?}（至少一项）→ data 这一位；改名名下专辑的显示名同一个 batch 跟着改；
//        重名 409 music.artist_exists（同名只能合并）；不在 404 common.not_found。
// DELETE /api/artists/<id>   root（非 root 带一次性 sudo 票）+ 同源 → data {id}；名下还有作品 409 music.artist_has_works（只能合并）；头像在 D1 提交之后从 R2 删。
import { ok, fail, methodNotAllowed } from '../../../common/http.js';
import { createAuditsOp } from '../../../curio/api/_auth.js';
import { pre, readJson, failOf, dropKeys } from '../_rest.js';
import { parseArtist, updateArtist, deleteArtist, artistById } from '../_store.js';

export async function onRequestPatch(context) {
  const p = pre(context);
  if (p.response) return p.response;
  const { body, response } = await readJson(context.request);
  if (response) return response;
  const v = parseArtist(body);
  if (v.error) return fail(v.error, v.detail);
  const db = context.env.D1_MUSIC;
  const r = await updateArtist(db, { id: p.id, fields: v.fields }, Date.now());
  return failOf(r) || ok(await artistById(db, p.id));
}

export async function onRequestDelete(context) {
  const p = pre(context);
  if (p.response) return p.response;
  const r = await deleteArtist(context.env.D1_MUSIC, { id: p.id });
  const bad = failOf(r);
  if (bad) return bad;
  await dropKeys(context.env, r.removed);
  await createAuditsOp(context, 'rm-bulk curio artist ' + p.id);
  return ok({ id: String(p.id) });
}

export function onRequest() {
  return methodNotAllowed('PATCH, DELETE');
}
