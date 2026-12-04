/**
 * @fileoverview 发 JSON 请求（回 { s, j }）+ 服务端错误码 → 文案。账号终端（account/api.js、account/identity/api.js）共用。
 * 2026-11-08 按 NAMING-V2 §2.8 改名：原 auth/account-api.js；账号接口地址 ACCOUNT_API 搬进 account/api.js（后端名只在那一处）。
 *
 * API 契约 A2（SGX-API-001 §4）：账号 Worker 的 JSON 一律是信封——成功 { ok: true, data, page? }，失败 { ok: false, error: { code, detail? } }。
 * 信封只在这里拆（unwrap）：成功 → { ok: true, ...data }（data 不是对象时放在 data 字段），失败 → { ok: false, error: '<码>', ...detail }。
 * 面板按登记过的码（common.* / account.* / proxy.*）分支，读 detail 里的字段（need、user、group、as…）照旧读顶层。
 */

/**
 * 信封 → 面板读的形状（见文件头）；不是信封的原样回。
 * @param {any} j
 * @returns {any}
 */
export function unwrap(j) {
  if (!j || typeof j !== 'object') return j;
  if (j.ok === true && Object.prototype.hasOwnProperty.call(j, 'data')) {
    const d = j.data;
    const body = d && typeof d === 'object' && !Array.isArray(d) ? d : (d === undefined || d === null ? {} : { data: d });
    return Object.assign({ ok: true }, body, j.page ? { page: j.page } : {});
  }
  if (j.ok === false && j.error && typeof j.error === 'object') {
    const detail = j.error.detail && typeof j.error.detail === 'object' ? j.error.detail : undefined;
    return Object.assign({}, detail || {}, { ok: false, error: String(j.error.code || '') });
  }
  return j;
}

/**
 * @param {string} method @param {string} url @param {object|undefined} [body] 没有 → 不带 body
 * @returns {Promise<{s:number, j:any}>} j 已拆信封（unwrap）；拿不到 JSON → j = null
 */
export function requestJSON(method, url, body) {
  /** @type {RequestInit} */
  const init = { method: method, credentials: 'same-origin' };
  if (body !== undefined) {
    init.headers = { 'Content-Type': 'application/json' };
    init.body = JSON.stringify(body);
  }
  return fetch(url, init).then(function (r) {
    return r.json().then(function (j) { return { s: r.status, j: unwrap(j) }; }, function () { return { s: r.status, j: null }; });
  });
}

/**
 * @param {string} url
 * @param {object} body
 * @returns {Promise<{s:number, j:any}>}
 */
export function postJSON(url, body) {
  return requestJSON('POST', url, body);
}

/** 登记过的错误码 → common.* 文案键 */
const ERR_KEYS = {
  'account.bad_credentials': 'errWrongPw',
  'account.challenge_expired': 'errVerify',
  'account.passkey_unverified': 'errVerify',
  'common.rate_limited': 'errLocked',
  'common.unavailable': 'errConfig',
  'common.internal': 'errServer',
  'common.upstream': 'errServer',
  'common.not_found': 'errNotFound',
  'common.unauthorized': 'sessExp',
  'account.current_device': 'devCurrent',
};

/**
 * 服务端错误码 → 文案
 * @param {function(string): string} t
 * @param {string} [code]
 * @param {number} [status]
 */
export function errText(t, code, status) {
  if (code && Object.prototype.hasOwnProperty.call(ERR_KEYS, code)) return t(/** @type {any} */ (ERR_KEYS)[code]);
  if (status === 429) return t('errLocked');
  return t('errUnknown');
}
