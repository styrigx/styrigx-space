/**
 * @fileoverview atlas 公用：路由表路径匹配（SGX-API-001 §3：`/<资源>/<id>[/<子资源或动作>]`）。
 * 表里的路径参数写 `:名`，每个参数精确一段（不含 /、不为空）；字面路径优先（`/api/books/count` 不会被当成 `/api/books/:id`），
 * 同账号 Worker access/route-access.js 的匹配规则。结尾一个 / 当同一条；不合并斜杠。
 * 叶子模块：不 import 任何东西。
 */

/** 结尾一个 / 当同一条 @param {string} p */
export function trimSlash(p) {
  return p.length > 1 && p.endsWith('/') ? p.slice(0, -1) : p;
}

/**
 * 实际路径套一条表路径 → 参数（段已 decodeURIComponent）；对不上 / 段解码失败 → null。
 * @param {string} pattern @param {string} path
 * @returns {Record<string, string>|null}
 */
export function paramsOf(pattern, path) {
  const a = pattern.split('/');
  const b = trimSlash(String(path || '')).split('/');
  if (a.length !== b.length) return null;
  /** @type {Record<string, string>} */
  const out = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(':')) {
      if (!b[i]) return null;
      try { out[a[i].slice(1)] = decodeURIComponent(b[i]); } catch (e) { return null; }
    } else if (a[i] !== b[i]) return null;
  }
  return out;
}

/**
 * 一组表路径 → 匹配函数：path → { pattern, params } 或 null。字面路径先查，再按给定顺序逐段套带参数的。
 * @param {Iterable<string>} patterns
 * @returns {(path: string) => ({ pattern: string, params: Record<string, string> } | null)}
 */
export function makeMatcher(patterns) {
  const list = [...new Set(patterns)];
  const exact = new Set(list.filter((p) => p.indexOf('/:') === -1));
  const withParams = list.filter((p) => p.indexOf('/:') !== -1);
  return (path) => {
    const p = trimSlash(String(path || ''));
    if (exact.has(p)) return { pattern: p, params: {} };
    for (const pattern of withParams) {
      const params = paramsOf(pattern, p);
      if (params) return { pattern, params };
    }
    return null;
  };
}
