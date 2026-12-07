// space/workers/atlas/src/book/api/me.js
// GET /api/me   public：这位访客在书库能做什么 → data {use, manage}（布尔）。
//   use = 能看私密书、记进度（action private = book-use）；manage = 能上传和管理（action manage = book-manage）。
//   两档分开问（公用 visibility，同一个请求每档最多问一次 v6）；没有身份两样都是 false，不回 401。
import { ok, methodNotAllowed } from './_lib.js';
import { visibility } from '../../common/visibility.js';

export async function onRequestGet(context) {
  const v = await visibility(context);
  return ok({ use: v.showPrivate, manage: v.canManage });
}

export function onRequest() {
  return methodNotAllowed('GET');
}
