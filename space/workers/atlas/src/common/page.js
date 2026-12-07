/**
 * @fileoverview atlas 公用：list 接口的分页（SGX-API-001 §5）。limit 默认 50、上限 200；cursor 是不透明的 base64url 字符串，
 * 内容是「排序键 + id」（JSON 数组），只由服务端拼、服务端解析；不给 total（要总数的另开 …/count）。
 * 叶子模块：不 import 任何东西。
 */

export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 200;

/**
 * 读 ?limit=：没给 → DEFAULT_LIMIT；不是 1–MAX_LIMIT 的整数 → null（调用方回 common.bad_params，detail.field 'limit'）。
 * @param {URLSearchParams} sp @returns {number|null}
 */
export function limitOf(sp) {
  const raw = sp.get('limit');
  if (raw === null || raw === '') return DEFAULT_LIMIT;
  if (!/^\d{1,4}$/.test(raw)) return null;
  const n = Number(raw);
  return n >= 1 && n <= MAX_LIMIT ? n : null;
}

/** @param {string} s */
function toBase64Url(s) {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** @param {string} s @returns {string|null} */
function fromBase64Url(s) {
  if (!/^[A-Za-z0-9_-]{1,512}$/.test(s)) return null;
  try {
    const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
    const bin = atob(b64);
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch (e) {
    return null;
  }
}

/**
 * 「排序键 + id」→ 游标。
 * @param {ReadonlyArray<string|number|null>} key
 */
export function encodeCursor(key) {
  return toBase64Url(JSON.stringify(key));
}

/**
 * 游标 → 「排序键 + id」；没给 → undefined；坏的（不是 base64url、不是数组、长度或类型不对）→ null
 * （调用方回 common.bad_params，detail.field 'cursor'）。
 * @param {string|null} raw @param {ReadonlyArray<'number'|'string'>} shape 每一项的类型
 * @returns {Array<string|number>|null|undefined}
 */
export function decodeCursor(raw, shape) {
  if (raw === null || raw === '') return undefined;
  const s = fromBase64Url(raw);
  if (s === null) return null;
  let v;
  try { v = JSON.parse(s); } catch (e) { return null; }
  if (!Array.isArray(v) || v.length !== shape.length) return null;
  for (let i = 0; i < shape.length; i++) {
    if (shape[i] === 'number' ? !Number.isFinite(v[i]) : typeof v[i] !== 'string') return null;
  }
  return v;
}
