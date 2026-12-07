// space/workers/atlas/src/book/api/status.js
// GET /api/status   public：→ data {storage_enabled}（R2_BOOKS 绑没绑上；前端据此显示「上传暂未开放」）。
import { ok, storageEnabled, methodNotAllowed } from './_lib.js';

export function onRequestGet(context) {
  return ok({ storage_enabled: storageEnabled(context.env) });
}

export function onRequest() {
  return methodNotAllowed('GET');
}
