// space/workers/atlas/src/music/api/me.js
// GET /api/me   public：这位访客在音乐能做什么 → data {use, manage}（布尔；同奇趣、日刻、书库的 GET …/api/me）。
//   use = 能听（action private = music-use）；manage = 能上传、改、删（action manage = music-manage）。
//   两档分开问（公用 visibility，同一个请求每档最多问一次 v6）；没有身份两样都是 false，不回 401。
import { ok, methodNotAllowed } from '../../common/http.js';
import { visibility } from '../../common/visibility.js';

export async function onRequestGet(context) {
  const v = await visibility(context);
  return ok({ use: v.showPrivate, manage: v.canManage });
}

export function onRequest() {
  return methodNotAllowed('GET');
}
