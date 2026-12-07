/**
 * @fileoverview atlas 公用：时间输出（SGX-API-001 §6.1）。存储一律 UTC 毫秒整数，输出一律 ISO 8601 UTC 带毫秒（…T12:34:56.789Z）。
 * 叶子模块：不 import 任何东西。
 */

/**
 * 毫秒整数 → ISO 字符串；null / undefined / 不是有限数 → null。
 * @param {any} ms @returns {string|null}
 */
export function isoOf(ms) {
  if (ms === null || ms === undefined || ms === '') return null;
  const n = Number(ms);
  return Number.isFinite(n) ? new Date(n).toISOString() : null;
}

