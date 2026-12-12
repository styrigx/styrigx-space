/**
 * 管理页 GUI 登录 e2e 小工具（管理页 GUI 登录设计稿 v1.1；login 套件 SGX_TEST_SUITE=login，生产构建）。
 * 取代锁屏终端时代的 lock-term.cjs（未登录骨架唤终端、预填 su ，随锁屏终端退役，§七）。
 *
 * 本地静态服务器没有网关：gateway() 用 page.route 替网关给管理页 HTML 注入页面标记——
 * state.signedIn 为真（GUI 登录成功、替身 su 回 ok 时置上）注入 valid，否则 locked（= 网关给没登录 / 过期 / 救援会话回的骨架）。
 * identity() 是 POST /api/identity 的替身：whoami 按 state 回身份；su / rescue / exit / lock 等按 handlers 回（旧形状写，这里套信封）。
 * 登录卡 DOM：#sgx-login（[data-login-view] 四个形态，<html data-sgx-login>）；终端 DOM 同 account-term.cjs（#sgx-term）。
 */
const { expect } = require('@playwright/test');

const SEL = Object.freeze({
  card: '#sgx-login',
  user: '#sgx-login-user',
  pw: '#sgx-login-pw',
  eye: '#sgx-login [data-login-eye]',
  go: '#sgx-login [data-login-submit]',
  err: '#sgx-login [data-login-err="signin"]',
  pk: '#sgx-login [data-login-passkey]',
  pkNote: '#sgx-login [data-login-pknote]',
  toRescue: '#sgx-login [data-login-to-rescue]',
  back: '#sgx-login [data-login-back]',
  key: '#sgx-login-key',
  rErr: '#sgx-login [data-login-err="rescue"]',
  np1: '#sgx-login-np1',
  np2: '#sgx-login-np2',
  npErr: '#sgx-login [data-login-err="newpw"]',
  left: '#sgx-login [data-login-left]',
  openTerm: '#sgx-login [data-login-open-term]',
  endRescue: '#sgx-login [data-login-end-rescue]',
  expired: '#sgx-login [data-login-expired]',
  dlg: '#sgx-term',
  in: '#sgx-term-in',
  out: '#sgx-term [data-term-out]',
  form: '#sgx-term [data-term-form]',
  ps: '#sgx-term [data-term-ps]',
});

/** 站长（webmaster）/ 救援会话的 whoami 视图（同 space/workers/account/src/http/identity.js view()） */
const STYRIGX = () => ({ uid: 1000, name: 'styrigx', groups: ['console', 'sudoers', 'wheel'], root: false, rescue: false, via: '', path: 'styrigx', webmaster: true, wheel: true, sudoers: true, layerExpiresAt: Date.now() + 30 * 86400000, idleMs: 0 });
const ROOT_VIA = () => ({ uid: 0, name: 'root', groups: [], root: true, rescue: false, via: 'styrigx', path: 'root via styrigx', webmaster: false, wheel: false, sudoers: false, layerExpiresAt: Date.now() + 3600000, idleMs: 0 });
const RESCUE = (ms = 15 * 60 * 1000) => ({ uid: 0, name: 'root', groups: [], root: true, rescue: true, via: '', path: 'root (rescue)', webmaster: false, wheel: false, sudoers: false, layerExpiresAt: Date.now() + ms, idleMs: 0 });

const json = (o, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(o) });
/** 旧形状 { ok, ...data } / { ok:false, error:'码', ...detail } → 信封 */
function envelope(j) {
  if (!j || typeof j !== 'object') return j;
  if (j.ok === true) { const { ok, ...data } = j; return { ok: true, data }; }
  const { ok, error, ...detail } = j;
  return { ok: false, error: Object.keys(detail).length ? { code: error, detail } : { code: error } };
}

/**
 * 网关替身：这些路径的 HTML 按 state 注入 valid / locked。
 * @param {import('@playwright/test').Page} page @param {RegExp} paths @param {{ signedIn?: boolean }} [state]
 */
async function gateway(page, paths, state = {}) {
  await page.route((u) => paths.test(u.pathname), async (route) => {
    if (route.request().resourceType() !== 'document') return route.fallback();
    const res = await route.fetch();
    const mark = state.signedIn ? 'valid' : 'locked';
    const html = (await res.text()).replace(/<html([^>]*)>/, (m, a) => '<html' + a.replace(/\sdata-sgx-lock-session="[^"]*"/, '') + ' data-sgx-lock-session="' + mark + '">');
    await route.fulfill({ response: res, body: html, headers: { ...res.headers(), 'content-type': 'text/html; charset=utf-8' } });
  });
  return state;
}

/**
 * POST /api/identity 替身。state.user：whoami 回的身份（null = 没有会话）。handlers[action] = [status, 旧形状] 或 (body) => 同样；
 * su 成功（ok + user 不是救援）时 state.signedIn = true（下一次整页加载网关注入 valid）。回 calls（发出去的请求体）。
 * @param {import('@playwright/test').Page} page @param {any} state @param {Record<string, any>} [handlers]
 */
async function identity(page, state, handlers = {}) {
  const calls = [];
  await page.route(/\/api\/identity\/?(\?.*)?$/, async (route) => {
    let body = {};
    try { body = JSON.parse(route.request().postData() || '{}'); } catch (e) {}
    calls.push(body);
    if (body.action === 'whoami' && !handlers.whoami) return route.fulfill(json({ ok: true, data: { user: state.user || null } }));
    const h = handlers[body.action];
    if (h === 'abort') return route.abort('failed');
    if (!h) return route.fulfill(json(envelope({ ok: false, error: 'common.bad_params', field: 'action' }), 400));
    const r = typeof h === 'function' ? h(body) : h;
    if (r === 'abort') return route.abort('failed');
    const j = r[1];
    if (j && j.ok && j.user !== undefined) {
      state.user = j.user;
      if (j.user && !j.user.rescue && body.action === 'su') state.signedIn = true;
    }
    if (body.action === 'exit' || body.action === 'lock') { if (j && j.ok) { state.user = j.user || null; if (!state.user) state.signedIn = false; } }
    return route.fulfill(json(envelope(j), r[0]));
  });
  return calls;
}

/**
 * 管理页的登录卡（页面标记 locked）：打开 url，等登录卡出来。
 * @param {import('@playwright/test').Page} page @param {string} url
 */
async function gotoLogin(page, url) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await expect(page.locator(SEL.card)).toBeVisible({ timeout: 15000 });
  await expect(page.locator('html')).toHaveAttribute('data-sgx-login', 'signin');
}

/** 在终端输入一行并回车 @param {import('@playwright/test').Page} page @param {string} text */
async function termCmd(page, text) {
  const input = page.locator(SEL.in);
  await expect(input).toBeEditable({ timeout: 8000 });
  await input.fill(text);
  await input.press('Enter');
}

/** 等终端输入行进入某个状态 @param {import('@playwright/test').Page} page @param {string} mode */
async function termMode(page, mode, timeout = 8000) {
  await expect(page.locator(SEL.form)).toHaveAttribute('data-mode', mode, { timeout });
}

module.exports = { SEL, STYRIGX, ROOT_VIA, RESCUE, json, envelope, gateway, identity, gotoLogin, termCmd, termMode };
