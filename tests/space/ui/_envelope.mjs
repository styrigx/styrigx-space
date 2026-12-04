/**
 * 测试替身用：把旧形状的回答写成 API 契约的信封（SGX-API-001 §4；A2 起账号 Worker 一律回信封）。
 * { ok: true, ...data } → { ok: true, data }；{ ok: false, error: '<码>', ...detail } → { ok: false, error: { code, detail? } }。
 * 已经是信封的原样回。
 * @param {any} j
 */
export function envelope(j) {
  if (!j || typeof j !== 'object' || typeof j.ok !== 'boolean') return j;
  if (j.ok === true) {
    if (Object.prototype.hasOwnProperty.call(j, 'data')) return j;
    const { ok, ...data } = j;
    return { ok: true, data };
  }
  if (j.error && typeof j.error === 'object') return j;
  const { ok, error, ...detail } = j;
  const e = { code: String(error || 'common.internal') };
  if (Object.keys(detail).length) e.detail = detail;
  return { ok: false, error: e };
}
