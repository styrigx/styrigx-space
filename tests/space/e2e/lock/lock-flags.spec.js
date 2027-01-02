/**
 * 2.8.0：legacy-lock-screen 已彻底删除，只剩 lock-gate 一个开关。没有锁屏界面：没登录的人打开管理页被网关送到独立登录页（页面标记 locked），
 * 登录页就是 GUI 登录卡（管理页 GUI 登录设计稿 v1.1 §三、v1.2 §十二 12.3；锁屏终端随之退役，§七）。
 * - SGX_TEST_FLAGS=gate-off  → 构建：LOCK_GATE=false（守卫不跑：不绑自动回锁）
 * - 默认构建（LOCK_GATE=true）→ /zh/admin/ 落到 /zh/admin/login/ 显示登录卡，不开终端
 * CI 里各用一次对应构建来跑；其他构建下跳过。
 */
const { test, expect } = require('@playwright/test');
const { flushRequests, armNavProbe, nextFrames } = require('../helpers/helpers');
const { SEL, gateway, identity, gotoLogin } = require('../helpers/admin-login.cjs');

const flagsMode = process.env.SGX_TEST_FLAGS; // 'gate-off' | undefined

test.describe('lock feature flag (lock-gate)', () => {
  test('lock-gate on (default build): /zh/admin/ lands on the sign-in page (locked) with the GUI sign-in card, no terminal, no lock screen', async ({ page }) => {
    test.skip(flagsMode === 'gate-off', '默认构建：LOCK_GATE=true');

    const st = await gateway(page, /^\/zh\/admin\/(?:login\/)?$/);
    await identity(page, st);
    await gotoLogin(page, '/zh/admin/');
    await expect(page).toHaveURL((u) => u.pathname === '/zh/admin/login/' && u.search === '?next=%2Fzh%2Fadmin%2F');
    await expect(page.locator(SEL.dlg)).not.toHaveAttribute('open', '');
    await expect(page.locator('#sgx-entry')).toHaveCount(0);
  });

  test('lock-gate off: no lock screen, valid page does not auto-relock on focus', async ({ page }) => {
    test.skip(flagsMode !== 'gate-off', '需要构建：SGX_TEST_LOCK_GATE=0');

    await page.route('**/api/lock-session-check*', async (route) => { await route.fulfill({ status: 401, contentType: 'application/json', body: '{"ok":false}' }); });
    await page.route((u) => u.pathname === '/status/', async (route) => {
      const res = await route.fetch();
      const html = (await res.text()).replace(/<html(\s|>)/, '<html data-sgx-lock-session="valid"$1');
      await route.fulfill({ response: res, body: html, headers: { ...res.headers(), 'content-type': 'text/html; charset=utf-8' } });
    });
    await page.goto('/status/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#site-nav .sgx-topbar')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('#sgx-entry, #sgx-entry-cover')).toHaveCount(0);
    let navigated = false;
    page.on('framenavigated', () => { navigated = true; });
    /** @type {Promise<unknown>[]} */
    const identityAsks = [];
    page.on('request', (r) => { if (new URL(r.url()).pathname === '/api/identity') identityAsks.push(r.response().then((res) => res && res.finished()).catch(() => null)); });
    const navs = await armNavProbe(page);
    await page.evaluate(() => window.dispatchEvent(new FocusEvent('focus')));
    /* 自动回锁要么同步重载（没有登录标记），要么先问 /api/identity、回来再重载：
       请求冲刷屏障后，focus 之后发出的问身份请求都已记下；等它们都回来、页面处理完（两帧），再看这份文档上没发起过导航 */
    await flushRequests(page);
    await Promise.all(identityAsks);
    await nextFrames(page, 2);
    expect(await navs()).toEqual([]);
    expect(navigated).toBe(false);
  });
});
