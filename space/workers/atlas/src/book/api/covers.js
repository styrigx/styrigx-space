// space/workers/atlas/src/book/api/covers.js
// POST /api/covers   书库的 manage 档（app.js 守卫）+ 同源（非同源 403 common.origin_denied）：上传一张封面。
// body 是 webp 本身（看前 12 字节 RIFF....WEBP，不是 → 415 common.unsupported_type）。键由服务端生成：book/covers/<uuid>.webp。
// 成功 → data {key}；调用方再把这个键写进书目（PATCH /api/books/<id> 的 cover_key，或 POST /api/uploads/<id>/complete 的 cover_key）。
import { ok, fail, COVER_PREFIX, COVER_KEY_RE, storageEnabled, storageDisabledResponse, methodNotAllowed } from './_lib.js';
import { isSameOrigin } from '../../curio/api/_lib.js';

function isWebp(buf) {
  if (buf.byteLength < 12) return false;
  const b = new Uint8Array(buf.slice(0, 12));
  return (
    b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && // RIFF
    b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50 // WEBP
  );
}

export async function onRequestPost(context) {
  if (!isSameOrigin(context.request)) return fail('common.origin_denied');
  const { request, env } = context;
  if (!storageEnabled(env)) return storageDisabledResponse();
  const buf = await request.arrayBuffer();
  if (!isWebp(buf)) return fail('common.unsupported_type', { expected: 'image/webp' });
  const key = `${COVER_PREFIX}${crypto.randomUUID()}.webp`;
  if (!COVER_KEY_RE.test(key)) return fail('common.internal');
  await env.R2_BOOKS.put(key, buf, { httpMetadata: { contentType: 'image/webp' } });
  return ok({ key });
}

export function onRequest() {
  return methodNotAllowed('POST');
}
