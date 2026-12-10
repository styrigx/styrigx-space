// space/workers/atlas/src/daymark/api/me.js
// GET /api/me   public：这位访客是不是日刻的 webmaster → data {manage}（布尔；前后台分离 v1.1 §四、§十一第 8 条）。
//   manage = 浏览页显示「未公开」标记、能进 /admin（action manage = daymark-manage）；没有身份是 false，不回 401。
import { ok, methodNotAllowed } from '../../common/http.js';
import { canManage } from '../../common/visibility.js';
import { FULL_HEADERS } from './_store.js';

export async function onRequestGet(context) {
  return ok({ manage: await canManage(context) }, { headers: FULL_HEADERS });
}

export function onRequest() {
  return methodNotAllowed('GET');
}
