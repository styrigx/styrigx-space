// space/workers/atlas/src/book/api/private/cover.js
// GET /api/private/cover?key=   书库的 use 档：按 key 取封面（只校验格式 book/covers/<uuid>.webp，不看可见性）→ image/webp。
import { err, serveR2File, COVER_KEY_RE } from '../_lib.js';
import { methodNotAllowed, NO_STORE } from '../../../curio/api/_lib.js';

export function onRequestGet(context) {
  const { request, env } = context;
  const key = new URL(request.url).searchParams.get('key');
  if (!key || !COVER_KEY_RE.test(key)) return err('invalid-key', 400);
  return serveR2File(env, key, 'image/webp', request.headers.get('Range'), NO_STORE);
}

export function onRequest() {
  return methodNotAllowed('GET');
}
