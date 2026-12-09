// space/workers/atlas/src/games/api/me.js
// GET /api/me   public：这位访客在游戏能做什么 → data {use, manage}（布尔；同书库、奇趣、日刻、音乐的 GET …/api/me）。
//   use = 能看私密游戏（action private = games-use）；manage = 能增改删、排序、换封面（action manage = games-manage）。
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
