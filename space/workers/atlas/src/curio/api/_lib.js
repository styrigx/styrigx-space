// space/workers/atlas/src/curio/api/_lib.js
// 共享工具：同源 / 同站检查（奇趣、音乐、游戏、书库的写接口与导出用）。下划线开头：不是接口。

/** 写操作必须同源：Origin 头的 host 等于请求 host（styrigx.com；按请求 host 比） */
export function isSameOrigin(request) {
  const origin = request.headers.get('Origin') || '';
  if (!origin) return false;
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch (e) {
    return false;
  }
}

/**
 * 同站读请求：浏览器对同源 GET（fetch 或直接点链接下载）通常不带 Origin，只带 Sec-Fetch-Site。
 * 有 Origin 就按 Origin 判；没有就要求 Sec-Fetch-Site: same-origin。两样都没有（脚本直接调）一律拒绝。
 */
export function isSameSite(request) {
  if (request.headers.get('Origin')) return isSameOrigin(request);
  return request.headers.get('Sec-Fetch-Site') === 'same-origin';
}
