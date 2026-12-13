// space/workers/atlas/src/music/api/tracks/[id]/audio.js
// GET / HEAD /api/tracks/<id>/audio?t=<令牌>   播放短链（<audio src>，tracks/<id> 的单数子资源）：变量 music.listen（app.js switch 守卫；关时非成员 404，v6.5.5 第 31 条）
//   + 令牌有效（_store.js trackForToken：存在、没过期、曲目属于令牌那张专辑）。成功回音频、不套信封。
//   出错（开始写 body 之前）回失败信封：令牌格式不对 / 不存在 / 过期 / 曲目不对 → 403 music.token_invalid（不分原因）；音频不在 R2 404 common.not_found；
//   没绑 D1 / R2 503 common.unavailable。
// 支持单段 Range（拖进度）：bytes=a-b / a- / -n → 206 + Content-Range；没有 Range → 200 整个文件；Range 不合法 → 416（空 body + Content-Range，不套信封，SGX-API-001 §4.3）。
// 缓存头只在这里定（STREAM_HEADERS）：Cache-Control: private, no-store + CDN-Cache-Control: no-store（浏览器、边缘都不留，令牌过期 / 回锁后不能再放）；Accept-Ranges: bytes；类型按上传时的 Content-Type + nosniff。
import { fail, methodNotAllowed } from '../../../../common/http.js';
import { dbMissing, idParam } from '../../_rest.js';
import { trackForToken, parseRange } from '../../_store.js';

/** 每个回答（200 / 206 / 416 / HEAD）都带的头：不缓存（浏览器和边缘）、按字节取、类型不猜 */
const STREAM_HEADERS = Object.freeze({ 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store', 'CDN-Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });

async function serve(context, head) {
  const { request, env } = context;
  const missing = dbMissing(env, 'r2');
  if (missing) return missing;
  const id = idParam(context);
  const t = id ? await trackForToken(env.D1_MUSIC, new URL(request.url).searchParams.get('t') || '', id, Date.now()) : null;
  if (!t || !t.key) return fail('music.token_invalid');
  let size = Number(t.size) || 0;
  if (!size) {
    const h = await env.R2_MUSIC.head(t.key);
    if (!h) return fail('common.not_found');
    size = h.size;
  }
  const base = { ...STREAM_HEADERS, 'Content-Type': t.type || 'application/octet-stream' };
  const range = parseRange(request.headers.get('Range'), size);
  if (range === 'invalid') return new Response(null, { status: 416, headers: { ...base, 'Content-Range': 'bytes */' + size } });
  if (head) return new Response(null, { status: range ? 206 : 200, headers: { ...base, 'Content-Length': String(range ? range.length : size), ...(range ? { 'Content-Range': `bytes ${range.offset}-${range.offset + range.length - 1}/${size}` } : {}) } });
  const obj = range ? await env.R2_MUSIC.get(t.key, { range: { offset: range.offset, length: range.length } }) : await env.R2_MUSIC.get(t.key);
  if (!obj) return fail('common.not_found');
  if (!range) return new Response(obj.body, { status: 200, headers: { ...base, 'Content-Length': String(size) } });
  return new Response(obj.body, {
    status: 206,
    headers: { ...base, 'Content-Length': String(range.length), 'Content-Range': `bytes ${range.offset}-${range.offset + range.length - 1}/${size}` },
  });
}

export function onRequestGet(context) { return serve(context, false); }
export function onRequestHead(context) { return serve(context, true); }

export function onRequest() {
  return methodNotAllowed('GET, HEAD');
}
