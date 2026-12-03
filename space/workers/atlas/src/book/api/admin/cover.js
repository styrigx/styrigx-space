// space/workers/atlas/src/book/api/admin/cover.js
// POST /api/admin/cover?key=   书库的 manage 档（app.js 守卫）+ 同源（非同源 403 origin）：上传封面。key 须是 book/covers/<uuid>.webp；
// body 是 webp 本身（看前 12 字节 RIFF....WEBP，不是 → 400 invalid-webp）。成功 → {key}。
import { json, err, COVER_KEY_RE, storageEnabled, storageDisabledResponse } from '../_lib.js';
import { methodNotAllowed, isSameOrigin } from '../../../curio/api/_lib.js';

function isWebp(buf) {
  if (buf.byteLength < 12) return false;
  const b = new Uint8Array(buf.slice(0, 12));
  return (
    b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && // RIFF
    b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50 // WEBP
  );
}

export async function onRequestPost(context) {
  if (!isSameOrigin(context.request)) return err('origin', 403);
  const { request, env } = context;
  if (!storageEnabled(env)) return storageDisabledResponse();
  const key = new URL(request.url).searchParams.get('key');
  if (!key || !COVER_KEY_RE.test(key)) return err('invalid-key', 400);
  const buf = await request.arrayBuffer();
  if (!isWebp(buf)) return err('invalid-webp', 400);
  await env.R2_BOOKS.put(key, buf, { httpMetadata: { contentType: 'image/webp' } });
  return json({ key });
}

export function onRequest() {
  return methodNotAllowed('POST');
}
