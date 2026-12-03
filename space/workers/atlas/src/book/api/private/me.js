// space/workers/atlas/src/book/api/private/me.js
// GET /api/private/me   书库的 use 档：过了守卫就 → {role:'owner'}（前端据此判断能不能读私密书、记进度）。
import { json } from '../_lib.js';
import { methodNotAllowed } from '../../../curio/api/_lib.js';

export function onRequestGet() {
  return json({ role: 'owner' });
}

export function onRequest() {
  return methodNotAllowed('GET');
}
