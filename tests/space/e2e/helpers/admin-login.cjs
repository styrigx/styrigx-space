/**
 * 管理页 GUI 登录 e2e 小工具（管理页 GUI 登录设计稿 v1.1；v1.2 §十二 独立登录页；login 套件 SGX_TEST_SUITE=login，生产构建）。
 * 取代锁屏终端时代的 lock-term.cjs（未登录骨架唤终端、预填 su ，随锁屏终端退役，§七）。
 *
 * 本地静态服务器没有网关：gateway() 用 page.route 照网关 adminPage 回答管理页的文档请求（v1.2 §十二 12.3、12.12）——
 * state.signedIn 为真（GUI 登录成功、替身 su 回 ok 时置上；exit / lock 到没有身份时清掉）：登录页 302 到 safeAdminNext(next)，其余注入 valid；
 * 否则（没登录 / 过期 / 救援会话）：登录页注入 locked，其余 /admin 页 302 到同语言登录页 ?next=<原 pathname + 查询串>。
 * safeAdminNext / adminLoginPath 动态 import 网关同一份（space/workers/janus/src/lib/admin-next.js），两边不分叉。不在 /admin 下的路径照旧只注入标记。
 * identity() 是 POST /api/identity 的替身：whoami 按 state 回身份；su / rescue / exit / lock 等按 handlers 回（旧形状写，这里套信封）。
 * 登录卡 DOM：#sgx-login（[data-login-view] 四个形态，<html data-sgx-login>）；终端 DOM 同 account-term.cjs（#sgx-term）。
 */
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { expect } = require('@playwright/test');

const REPO = path.resolve(__dirname, '../../../..');
/** 网关的登录地址与 next 校验（同一份代码） @type {Promise<any>} */
const adminNext = import(pathToFileURL(path.join(REPO, 'space/workers/janus/src/lib/admin-next.js')).href);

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
 * 网关 adminPage（12.3）对一个文档请求要不要 302、302 到哪（替身用；身份只分「有 console 身份」与「没有身份」，有身份不在 console 的 404 在网关单测）。
 * @param {URL} u @param {string} method @param {boolean} signedIn 有 console 身份 @returns {Promise<string>} 站内目标；'' = 不跳
 */
async function adminRedirect(u, method, signedIn) {
  const N = await adminNext;
  if (method !== 'GET' && method !== 'HEAD') return '';
  if (!/^\/(?:zh\/)?admin(?:\/|$)/.test(u.pathname)) return '';
  const zh = /^\/zh(?:\/|$)/.test(u.pathname);
  const login = /^\/(?:zh\/)?admin\/login\/?$/.test(u.pathname);
  if (signedIn && login) return N.safeAdminNext(u.searchParams.get('next'), zh);
  if (!signedIn && !login) return N.adminLoginPath(zh) + '?next=' + encodeURIComponent(u.pathname + u.search);
  return '';
}

/**
 * 替身版的 302。网关回 302；替身不能照抄：Playwright 不拦 route.fulfill 出来的 3xx 的后续请求（实测：跟跳到的登录页不再经过 route，拿不到标记），
 * 所以回一张只做 location.replace(目标 + 原片段) 的小页——同样替换当前历史记录、不多一条，后续导航照常经过 route。
 * 片段：真 302 由浏览器把原 URL 的片段带过去（12.6），这里手工接上 location.hash，只保证替身行为一致，不验浏览器本身（留给真机清单）。
 * @param {import('@playwright/test').Route} route @param {string} to
 */
function fulfillRedirect(route, to) {
  return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', headers: { 'cache-control': 'private, no-store', 'x-sgx-test-gateway': '302 ' + to }, body: '<!DOCTYPE html><meta charset="utf-8"><script>location.replace(' + JSON.stringify(to) + ' + location.hash)</script>' });
}

/**
 * 网关替身：这些路径的文档请求照 adminPage（12.3）回答——/admin 下按 state 302 或注入 valid / locked，别的路径只注入标记。
 * @param {import('@playwright/test').Page} page @param {RegExp} paths @param {{ signedIn?: boolean }} [state]
 */
async function gateway(page, paths, state = {}) {
  await page.route((u) => paths.test(u.pathname), async (route) => {
    const req = route.request();
    if (req.resourceType() !== 'document') return route.fallback();
    const to = await adminRedirect(new URL(req.url()), req.method(), !!state.signedIn);
    if (to) return fulfillRedirect(route, to);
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
 * 登录卡（页面标记 locked）：打开 url（没登录时 /admin 页被替身 302 到登录页），等登录卡出来。
 * @param {import('@playwright/test').Page} page @param {string} url
 */
async function gotoLogin(page, url) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL((u) => /^\/(?:zh\/)?admin\/login\/$/.test(u.pathname), { timeout: 15000 });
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

module.exports = { SEL, STYRIGX, ROOT_VIA, RESCUE, json, envelope, gateway, adminRedirect, fulfillRedirect, identity, gotoLogin, termCmd, termMode };
