// space/workers/atlas/src/daymark/api/me.js
// GET /api/me   public：这位访客在日刻能做什么 → data {use, manage}（布尔；同书库、奇趣的 GET /api/me）。
//   use = 能看私密句子与随手一笔（action private = daymark-use）；manage = 能增删改、排序、设为今日（action manage = daymark-manage）。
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
