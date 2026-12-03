// space/workers/atlas/src/book/api/status.js
// GET /api/status   public：→ {storage_enabled}（R2_BOOKS 绑没绑上；前端据此显示「上传暂未开放」）。
import { json, storageEnabled } from './_lib.js';
import { methodNotAllowed } from '../../curio/api/_lib.js';

export function onRequestGet(context) {
  return json({ storage_enabled: storageEnabled(context.env) });
}

export function onRequest() {
  return methodNotAllowed('GET');
}
