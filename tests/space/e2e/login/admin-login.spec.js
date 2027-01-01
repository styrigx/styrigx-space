/**
 * 管理页 GUI 登录（管理页 GUI 登录设计稿 v1.1 §九；login 套件 SGX_TEST_SUITE=login，生产构建、锁屏启用）。
 * 网关替身注入 locked（没登录 / 过期 / 救援会话），后端都是 page.route 替身（helpers/admin-login.cjs）。取代锁屏终端时代的 visual/lock.spec.js（§七）。
 *  1 未登录 /zh/admin/、/admin/：登录卡在，顶栏只有站标与语言；>_、Ctrl K 无反应；页面无 nobody；没有 sgx-id 不问 whoami
 *  2 用户名密码登录成功 → 重载回原 URL（含 /zh/admin/daymark/ 深链），终端 styrigx@space:~$，su root 到 #
 *  3 错密码一句不分原因（清空密码、焦点回密码框）；限速文案；网络失败文案不同
 *  4 首登改密：must_change_password → 设新密码 → 成功进入
 *  5 autocomplete；程序化填充（触发 input）后登录按钮点亮
 *  6 Passkey：不要用户名（v6.5.4 第 6–8 条，§5.3），填了也不发；失败同一句、无专门提示（第 9 条）；不支持 WebAuthn 时小字提示（真实断言见 passkey 套件）
 *  7 救援：钥匙 → 救援形态、倒计时、终端自动打开、passwd styrigx 可走、非白名单被拒；刷新仍是救援形态（whoami 探测）；结束救援回登录卡
 *  8 会话过期：valid 页面接口 401 → 登录卡 + 「会话已过期」
 *  9 exit / lock 到无身份 → 终端关、登录卡出现
 *  独立登录页 /admin/login/（v1.2 §十二 PR-A，网关还没改）：访客看到登录卡、语言切换带 ?next=、「会话已过期」sessionStorage 一次性标记、救援形态、登录后重载得 valid
 *  另：浏览页访客不挂终端、不画登录卡；管理页 sgx:sudo 带 line（sudo 票）照旧预填；登录卡基线截图（手机 / 桌面（横卡）/ 宽屏 1440 横卡 / 救援形态）
 * （10 已登录非 webmaster → 404 是网关的事：tests/workers/janus/admin-gate.test.mjs 现有用例；11 三画幅在 admin-login-mobile.spec.js；宽屏横卡在 admin-login-wide.spec.js）
 */
const { test } = require('@playwright/test');
const { blockExternalRequests, freezeTime, expect } = require('../helpers/helpers');
const { SEL, STYRIGX, ROOT_VIA, RESCUE, json, gateway, identity, gotoLogin, termCmd, termMode } = require('../helpers/admin-login.cjs');

const ADMIN = /^\/(?:zh\/)?admin\//;
const zh = (page) => page.addInitScript(() => { try { localStorage.setItem('sgx-lang', 'zh'); } catch (e) {} });
const en = (page) => page.addInitScript(() => { try { localStorage.setItem('sgx-lang', 'en'); } catch (e) {} });
/** 日刻管理页的数据接口替身（valid 后会取数据） */
const daymarkApi = (page, status = 200) => page.route('**/daymark/api/**', (r) => r.fulfill(status === 200 ? json({ ok: true, data: [] }) : json({ ok: false, error: { code: 'common.unauthorized' } }, status)));
const pwOk = (b) => (b.user === 'styrigx' && b.password === 'right-pass' ? [200, { ok: true, user: STYRIGX() }] : [401, { ok: false, error: 'account.bad_credentials' }]);

test.describe('管理页 GUI 登录（§九 1–9）', () => {
  test.beforeEach(async ({ page }) => {
    await blockExternalRequests(page);
  });

  test('1 未登录：登录卡在、正文隐藏；顶栏只有站标与语言；>_、Ctrl K、sgx:sudo 无反应；页面无 nobody；没有 sgx-id 不问 whoami', async ({ page }) => {
    await page.addInitScript(() => { try { if (!localStorage.getItem('sgx-lang')) localStorage.setItem('sgx-lang', 'zh'); } catch (e) {} });
    const st = await gateway(page, ADMIN);
    const calls = await identity(page, st);
    const check = async () => {
      await expect(page.locator(SEL.card)).toBeVisible({ timeout: 15000 });
      await expect(page.locator('html')).toHaveAttribute('data-sgx-lock-session', 'locked');
      await expect(page.locator('html')).toHaveAttribute('data-sgx-login', 'signin');
      await expect(page.locator('.admin-wrap')).toBeHidden();
      await expect(page.locator('#site-nav .sgx-tb-logo')).toBeVisible();
      await expect(page.locator('#site-nav .sgx-tb-lang')).toBeVisible();
      for (const s of ['.sgx-tb-grid', '.sgx-tb-term', '.sgx-tb-ask', '.sgx-tb-av', '.sgx-tb-sep']) await expect(page.locator('#site-nav ' + s)).toBeHidden();
      await page.keyboard.press('Control+k');
      await page.locator('#site-nav .sgx-tb-term').dispatchEvent('click');
      await page.evaluate(() => document.dispatchEvent(new CustomEvent('sgx:sudo')));
      await page.evaluate(() => document.dispatchEvent(new CustomEvent('sgx:sudo', { detail: { line: 'sudo who' } })));
      await page.waitForTimeout(200);
      await expect(page.locator(SEL.dlg)).not.toHaveAttribute('open', '');
      expect(await page.evaluate(() => document.body.innerText)).not.toMatch(/nobody/);
    };
    await gotoLogin(page, '/zh/admin/');
    await expect(page.locator('#sgx-login-h-signin')).toHaveText('登录');
    await expect(page.locator('#sgx-login .sgx-login-sub').first()).toHaveText('登录到 Styrigx 管理页。');
    await check();
    /* 语言切换去英文同一页（先存偏好，不被首帧语言跳转弹回） */
    await page.locator('#site-nav .sgx-tb-lang').click();
    await expect(page).toHaveURL(/\/admin\/$/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('#sgx-login-h-signin')).toHaveText('Sign in');
    await expect(page.locator('#sgx-login .sgx-login-sub').first()).toHaveText('Sign in to the Styrigx admin.');
    await check();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(/\/admin\/$/);
    expect(calls.filter((b) => b.action === 'whoami')).toEqual([]);
  });

  test('2 用户名密码登录 → 重载回原 URL（日刻深链）；终端 styrigx@space:~$，su root 到 root@space:~#', async ({ page }) => {
    await zh(page);
    await daymarkApi(page);
    const st = await gateway(page, ADMIN);
    const calls = await identity(page, st, {
      su: (b) => (b.user === 'root' ? [200, { ok: true, user: ROOT_VIA() }] : pwOk(b)),
      'su-challenge': [200, { ok: true, cid: 'c1', challenge: 'dGVzdA', rpId: 'localhost', allowCredentials: [] }],
    });
    const url = '/zh/admin/daymark/quotes/new/';
    await gotoLogin(page, url);
    await expect(page.locator('#dm-admin')).toBeHidden();
    await expect(page.locator(SEL.go)).toBeDisabled();
    await page.locator(SEL.user).fill('styrigx');
    await page.locator(SEL.pw).fill('right-pass');
    await expect(page.locator(SEL.go)).toBeEnabled();
    /* 眼睛：显示 / 隐藏密码 */
    await page.locator(SEL.eye).click();
    await expect(page.locator(SEL.pw)).toHaveAttribute('type', 'text');
    await expect(page.locator(SEL.eye)).toHaveAttribute('aria-pressed', 'true');
    await page.locator(SEL.eye).click();
    await expect(page.locator(SEL.pw)).toHaveAttribute('type', 'password');
    const reloaded = page.waitForEvent('load');
    await page.locator(SEL.go).click();
    await reloaded;
    await expect(page).toHaveURL((u) => u.pathname === url && !u.search);
    await expect(page.locator('html')).toHaveAttribute('data-sgx-lock-session', 'valid');
    await expect(page.locator(SEL.card)).toBeHidden();
    await expect(page.locator('#dm-admin')).toBeVisible();
    expect(calls.find((b) => b.action === 'su')).toEqual({ action: 'su', user: 'styrigx', password: 'right-pass' });
    await page.keyboard.press('Control+k');
    await expect(page.locator(SEL.dlg)).toHaveAttribute('open', '');
    await expect(page.locator(SEL.ps)).toHaveText('styrigx@space:~$', { timeout: 10000 });
    await termCmd(page, 'su root');
    await termMode(page, 'pick');
    await termCmd(page, '1');
    await termMode(page, 'pw');
    await termCmd(page, 'root-pass');
    await expect(page.locator(SEL.ps)).toHaveText('root@space:~#', { timeout: 10000 });
  });

  test('3 错密码：一句不分原因、清空密码、焦点回密码框；限速另一句；网络失败又一句', async ({ page }) => {
    await zh(page);
    const st = await gateway(page, ADMIN);
    let n = 0;
    let net = false;
    await identity(page, st, {
      su: () => (net ? 'abort' : ++n >= 3 ? [429, { ok: false, error: 'common.rate_limited' }] : [401, { ok: false, error: 'account.bad_credentials' }]),
    });
    await gotoLogin(page, '/zh/admin/');
    await page.locator(SEL.user).fill('nobody-here');
    await page.locator(SEL.pw).fill('x1');
    await page.locator(SEL.pw).press('Enter');
    await expect(page.locator(SEL.err)).toHaveText('用户名或密码不对');
    await expect(page.locator(SEL.pw)).toHaveValue('');
    await expect(page.locator(SEL.pw)).toBeFocused();
    await expect(page.locator(SEL.err)).toHaveAttribute('aria-live', 'polite');
    await page.locator(SEL.pw).fill('x2');
    await page.locator(SEL.go).click();
    await expect(page.locator(SEL.err)).toHaveText('用户名或密码不对');
    await page.locator(SEL.pw).fill('x3');
    await page.locator(SEL.go).click();
    await expect(page.locator(SEL.err)).toHaveText('试太多次了，请稍后再试');
    net = true;
    await page.locator(SEL.pw).fill('x4');
    await page.locator(SEL.go).click();
    await expect(page.locator(SEL.err)).toHaveText('暂时登录不了，请稍后再试');
    await expect(page.locator(SEL.pw)).toHaveValue('x4');
    await expect(page.locator('html')).toHaveAttribute('data-sgx-lock-session', 'locked');
  });

  test('4 首登改密：must_change_password → 设新密码（两次不一致 / 太弱在卡片里说）→ 成功进入', async ({ page }) => {
    await zh(page);
    const st = await gateway(page, ADMIN);
    const calls = await identity(page, st, {
      su: (b) => {
        if (b.new_password === undefined) return [403, { ok: false, error: 'account.must_change_password' }];
        if (b.new_password.length < 8) return [400, { ok: false, error: 'account.weak_password' }];
        return [200, { ok: true, user: STYRIGX() }];
      },
    });
    await gotoLogin(page, '/zh/admin/');
    await page.locator(SEL.user).fill('styrigx');
    await page.locator(SEL.pw).fill('Otp-Example-1');
    await page.locator(SEL.go).click();
    await expect(page.locator('html')).toHaveAttribute('data-sgx-login', 'newpw');
    await expect(page.locator('#sgx-login-h-newpw')).toHaveText('设新密码');
    await expect(page.locator(SEL.np1)).toHaveAttribute('autocomplete', 'new-password');
    await expect(page.locator(SEL.np2)).toHaveAttribute('autocomplete', 'new-password');
    await expect(page.locator('#sgx-login-np-user')).toHaveValue('styrigx');
    await page.locator(SEL.np1).fill('short1');
    await page.locator(SEL.np2).fill('short2');
    await page.locator(SEL.np2).press('Enter');
    await expect(page.locator(SEL.npErr)).toHaveText('两次输入的密码不一致');
    await page.locator(SEL.np2).fill('short1');
    await page.locator(SEL.np2).press('Enter');
    await expect(page.locator(SEL.npErr)).toHaveText('密码太弱：至少 8 位，不能是用户名或旧密码');
    await page.locator(SEL.np1).fill('a-much-better-pass');
    await page.locator(SEL.np2).fill('a-much-better-pass');
    const reloaded = page.waitForEvent('load');
    await page.locator(SEL.np2).press('Enter');
    await reloaded;
    await expect(page.locator('html')).toHaveAttribute('data-sgx-lock-session', 'valid');
    expect(calls.filter((b) => b.action === 'su').at(-1)).toEqual({ action: 'su', user: 'styrigx', password: 'Otp-Example-1', new_password: 'a-much-better-pass' });
  });

  test('5 填充：autocomplete 正确；程序化填充（触发 input）后登录按钮点亮', async ({ page }) => {
    await zh(page);
    const st = await gateway(page, ADMIN);
    await identity(page, st);
    await gotoLogin(page, '/zh/admin/');
    await expect(page.locator('form[data-login-form="signin"] ' + SEL.user)).toHaveAttribute('autocomplete', 'username');
    await expect(page.locator('form[data-login-form="signin"] ' + SEL.pw)).toHaveAttribute('autocomplete', 'current-password');
    await expect(page.locator(SEL.key)).toHaveAttribute('autocomplete', 'off');
    await expect(page.locator(SEL.go)).toBeDisabled();
    await page.evaluate(() => {
      const u = /** @type {HTMLInputElement} */ (document.getElementById('sgx-login-user'));
      const p = /** @type {HTMLInputElement} */ (document.getElementById('sgx-login-pw'));
      u.value = 'styrigx'; u.dispatchEvent(new Event('input', { bubbles: true }));
      p.value = 'filled-by-manager'; p.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await expect(page.locator(SEL.go)).toBeEnabled();
    /* 精确指针首帧聚焦用户名；Tab 顺序 用户名 → 密码 → 眼睛 → 登录 → Passkey → 救援 */
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator(SEL.user)).toBeFocused();
    await page.locator(SEL.user).fill('styrigx');
    await page.locator(SEL.pw).fill('p');
    await page.locator(SEL.user).focus();
    const order = [];
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press('Tab');
      order.push(await page.evaluate(() => { const a = document.activeElement; return a ? a.id || Array.from(a.attributes).map((x) => x.name).find((n) => n.startsWith('data-login')) || '' : ''; }));
    }
    expect(order).toEqual(['sgx-login-pw', 'data-login-eye', 'data-login-submit', 'data-login-passkey', 'data-login-to-rescue']);
  });

  test('6 Passkey：不要用户名（v6.5.4 第 6–8 条）——用户名空直接发 su-challenge，su 不带 user；填了用户名也不发；失败同一句、没有专门提示（第 9 条）；不支持 WebAuthn →「通行密钥不可用」；取消 →「已取消」', async ({ page }) => {
    await zh(page);
    const st = await gateway(page, ADMIN);
    const calls = await identity(page, st, {
      'su-challenge': [200, { ok: true, cid: 'c1', challenge: 'dGVzdA', rpId: 'localhost', allowCredentials: [] }],
      /* 替身：钥匙认不出 / 是 root 的钥匙，服务端都回同一句 bad_credentials */
      su: [401, { ok: false, error: 'account.bad_credentials' }],
    });
    await gotoLogin(page, '/zh/admin/');
    /* 假断言：有 userHandle 的可发现凭据（字段按 assertionToJSON 读的那几个） */
    await page.evaluate(() => {
      const buf = (s) => new TextEncoder().encode(s).buffer;
      /** @type {any} */ (navigator.credentials).get = () => Promise.resolve({ id: 'k1', rawId: buf('k1'), type: 'public-key', response: { authenticatorData: buf('a'), clientDataJSON: buf('c'), signature: buf('s'), userHandle: buf('h') } });
    });
    await expect(page.locator(SEL.user)).toHaveValue('');
    await page.locator(SEL.pk).click();
    await expect(page.locator(SEL.err)).toHaveText('用户名或密码不对');
    await expect(page.locator(SEL.pkNote)).toHaveText('', { timeout: 1000 });
    let sus = calls.filter((b) => b.action === 'su');
    expect(calls.filter((b) => b.action === 'su-challenge').length).toBe(1);
    expect(sus.length).toBe(1);
    expect(Object.keys(sus[0]).sort()).toEqual(['action', 'cid', 'credential']);
    expect(sus[0].credential.response.userHandle).toBeTruthy();
    await expect(page.locator(SEL.user)).not.toBeFocused();
    /* 填了用户名再点 Passkey：忽略，以钥匙为准（第 8 条）；密码框不因 Passkey 失败被清空 */
    await page.locator(SEL.user).fill('alice');
    await page.locator(SEL.pw).fill('typed-pass');
    await page.locator(SEL.pk).click();
    await expect.poll(() => calls.filter((b) => b.action === 'su').length).toBe(2);
    sus = calls.filter((b) => b.action === 'su');
    expect(sus[1].user).toBeUndefined();
    expect(sus[1].password).toBeUndefined();
    await expect(page.locator(SEL.err)).toHaveText('用户名或密码不对');
    await expect(page.locator(SEL.pw)).toHaveValue('typed-pass');
    /* 取消 */
    await page.evaluate(() => { navigator.credentials.get = () => Promise.reject(Object.assign(new Error('x'), { name: 'NotAllowedError' })); });
    await page.locator(SEL.pk).click();
    await expect(page.locator(SEL.pkNote)).toHaveText('已取消');
    expect(calls.filter((b) => b.action === 'su-challenge').length).toBe(3);
    expect(calls.filter((b) => b.action === 'su').length).toBe(2);
    /* 不支持 WebAuthn：不发请求 */
    await page.evaluate(() => { try { delete window.PublicKeyCredential; } catch (e) {} /** @type {any} */ (window).PublicKeyCredential = undefined; });
    await page.locator(SEL.pk).click();
    await expect(page.locator(SEL.pkNote)).toHaveText('通行密钥不可用');
    expect(calls.filter((b) => b.action === 'su-challenge').length).toBe(3);
  });

  test('7 救援：钥匙 → 救援形态（倒计时、终端自动打开 root@space:~#）；passwd styrigx 可走、非白名单被服务端拒；刷新仍是救援形态；结束救援回登录卡', async ({ page, context }) => {
    await zh(page);
    const st = await gateway(page, ADMIN);
    const calls = await identity(page, st, {
      rescue: (b) => (b.key === 'right-key' ? [200, { ok: true, user: RESCUE() }] : [401, { ok: false, error: 'account.bad_credentials' }]),
      'passwd-user': [200, { ok: true, password: 'Otp-Example-0123456789', passwordExpiresAt: Date.now() + 86400000, mustChange: true }],
      usermod: [403, { ok: false, error: 'account.permission_denied', need: 'root' }],
      exit: [200, { ok: true, user: null }],
    });
    await gotoLogin(page, '/zh/admin/');
    await page.locator(SEL.toRescue).click();
    await expect(page.locator('html')).toHaveAttribute('data-sgx-login', 'rescue');
    await expect(page.locator(SEL.key)).toBeFocused();
    await expect(page.locator(SEL.key)).toHaveAttribute('type', 'password');
    /* ‹ 返回登录 一步回去 */
    await page.locator(SEL.back).click();
    await expect(page.locator('html')).toHaveAttribute('data-sgx-login', 'signin');
    await page.locator(SEL.toRescue).click();
    await page.locator(SEL.key).fill('wrong-key');
    await page.locator(SEL.key).press('Enter');
    await expect(page.locator(SEL.rErr)).toHaveText('用户名或密码不对');
    await page.locator(SEL.key).fill('right-key');
    await page.locator(SEL.key).press('Enter');
    await expect(page.locator('html')).toHaveAttribute('data-sgx-login', 'rescued');
    await expect(page.locator('html')).toHaveAttribute('data-sgx-lock-session', 'locked');
    await expect(page.locator(SEL.left)).toHaveText(/^剩 1[45]:\d\d$/);
    await expect(page.locator('#sgx-login-h-rescued')).toHaveText('救援会话 · root');
    await expect(page.locator(SEL.dlg)).toHaveAttribute('open', '', { timeout: 8000 });
    await expect(page.locator(SEL.ps)).toHaveText('root@space:~#', { timeout: 8000 });
    /* 救援形态下 >_ 可见可用；管理页正文仍不显示 */
    await expect(page.locator('#site-nav .sgx-tb-term')).toBeVisible();
    await expect(page.locator('.admin-wrap')).toBeHidden();
    await termCmd(page, 'passwd styrigx');
    await expect(page.locator(SEL.out)).toContainText('Otp-Example-0123456789', { timeout: 8000 });
    /* useradd 已删（v6.5.5 第 38 条）：拿 usermod 当救援白名单外的命令 */
    await termCmd(page, 'usermod -aG music-manage styrigx');
    await expect(page.locator(SEL.out + ' .sgx-at-l--er').last()).toBeVisible();
    expect(calls.some((b) => b.action === 'usermod')).toBe(true);
    /* 关终端，再用 >_ 打开 */
    await page.keyboard.press('Escape');
    await expect(page.locator(SEL.dlg)).not.toHaveAttribute('open', '');
    await page.locator('#site-nav .sgx-tb-term').click();
    await expect(page.locator(SEL.dlg)).toHaveAttribute('open', '');
    await page.keyboard.press('Escape');
    /* 刷新：有 sgx-id 标记 → 问一次 whoami → 还是救援形态（终端自动打开一次） */
    await context.addCookies([{ name: 'sgx-id', value: '1', url: page.url() }]);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveAttribute('data-sgx-login', 'rescued', { timeout: 10000 });
    await expect(page.locator(SEL.dlg)).toHaveAttribute('open', '', { timeout: 8000 });
    await page.keyboard.press('Escape');
    await page.locator(SEL.endRescue).click();
    await expect(page.locator('html')).toHaveAttribute('data-sgx-login', 'signin');
    await expect(page.locator(SEL.dlg)).not.toHaveAttribute('open', '');
    expect(calls.some((b) => b.action === 'exit')).toBe(true);
  });

  test('7b 救援到期：倒计时到 0 → 关终端、回登录卡', async ({ page }) => {
    await zh(page);
    const st = await gateway(page, ADMIN);
    await identity(page, st, { rescue: [200, { ok: true, user: RESCUE(2500) }] });
    await gotoLogin(page, '/zh/admin/');
    await page.locator(SEL.toRescue).click();
    await page.locator(SEL.key).fill('k');
    await page.locator(SEL.key).press('Enter');
    await expect(page.locator('html')).toHaveAttribute('data-sgx-login', 'rescued');
    await expect(page.locator(SEL.dlg)).toHaveAttribute('open', '', { timeout: 8000 });
    await expect(page.locator('html')).toHaveAttribute('data-sgx-login', 'signin', { timeout: 8000 });
    await expect(page.locator(SEL.dlg)).not.toHaveAttribute('open', '');
  });

  test('8 会话在页面上过期：valid 的日刻管理页接口 401 → 切 locked、登录卡 +「会话已过期」；再登录重载回原页', async ({ page }) => {
    await zh(page);
    await daymarkApi(page, 401);
    const st = await gateway(page, ADMIN, { signedIn: true, user: STYRIGX() });
    await identity(page, st, { su: pwOk });
    await page.goto('/zh/admin/daymark/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveAttribute('data-sgx-lock-session', 'locked', { timeout: 10000 });
    await expect(page.locator(SEL.card)).toBeVisible();
    await expect(page.locator(SEL.expired)).toBeVisible();
    await expect(page.locator(SEL.expired)).toHaveText('会话已过期，请重新登录');
    await expect(page.locator('#dm-admin')).toBeHidden();
    await page.unroute('**/daymark/api/**');
    await daymarkApi(page);
    await page.locator(SEL.user).fill('styrigx');
    await page.locator(SEL.pw).fill('right-pass');
    const reloaded = page.waitForEvent('load');
    await page.locator(SEL.go).click();
    await reloaded;
    await expect(page).toHaveURL(/\/zh\/admin\/daymark\/$/);
    await expect(page.locator('html')).toHaveAttribute('data-sgx-lock-session', 'valid');
    await expect(page.locator(SEL.expired)).toBeHidden();
  });

  test('9 终端 lock / exit 到没有身份 → 终端关、登录卡出现（终端里不出现 nobody）', async ({ page }) => {
    await zh(page);
    await page.addInitScript(() => { try { document.cookie = 'sgx-id=1; Path=/'; } catch (e) {} });
    for (const cmd of ['lock', 'exit']) {
      const st = await gateway(page, ADMIN, { signedIn: true, user: STYRIGX() });
      await identity(page, st, { lock: [200, { ok: true }], exit: [200, { ok: true, user: null }] });
      await page.goto('/zh/admin/', { waitUntil: 'domcontentloaded' });
      await expect(page.locator('html')).toHaveAttribute('data-sgx-lock-session', 'valid');
      await page.keyboard.press('Control+k');
      await expect(page.locator(SEL.ps)).toHaveText('styrigx@space:~$', { timeout: 10000 });
      await termCmd(page, cmd);
      await expect(page.locator('html')).toHaveAttribute('data-sgx-lock-session', 'locked', { timeout: 8000 });
      await expect(page.locator(SEL.dlg)).not.toHaveAttribute('open', '');
      await expect(page.locator(SEL.card)).toBeVisible();
      await expect(page.locator(SEL.expired)).toBeHidden();
      await expect(page.locator('.admin-wrap')).toBeHidden();
      expect(await page.evaluate(() => document.body.innerText)).not.toMatch(/nobody/);
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await blockExternalRequests(page);
    }
  });
});

/* 独立登录页 /admin/login/（管理页 GUI 登录设计稿 v1.2 §十二 12.10 PR-A：只加页面与前端；网关还把它当普通 /admin 页——没有身份注入 locked、console 注入 valid、不 302） */
test.describe('独立登录页 /admin/login/（v1.2 §十二 PR-A）', () => {
  const NEXT = '?next=%2Fzh%2Fadmin%2Fdaymark%2F';
  test.beforeEach(async ({ page }) => {
    await blockExternalRequests(page);
  });

  test('访客：/zh/admin/login/ 就是登录卡（没有管理页正文）；顶栏只有站标与语言；语言切换带 ?next= 原样去英文登录页', async ({ page }) => {
    await page.addInitScript(() => { try { if (!localStorage.getItem('sgx-lang')) localStorage.setItem('sgx-lang', 'zh'); } catch (e) {} });
    const st = await gateway(page, ADMIN);
    const calls = await identity(page, st);
    await gotoLogin(page, '/zh/admin/login/' + NEXT);
    await expect(page).toHaveTitle(/^登录 \| /);
    await expect(page.locator('#sgx-login-h-signin')).toHaveText('登录');
    await expect(page.locator('html')).toHaveAttribute('data-sgx-lock-session', 'locked');
    await expect(page.locator('[data-sgx-admin-body]')).toHaveCount(0);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    await expect(page.locator('#site-nav .sgx-tb-logo')).toBeVisible();
    await expect(page.locator('#site-nav .sgx-tb-lang')).toBeVisible();
    for (const s of ['.sgx-tb-grid', '.sgx-tb-term', '.sgx-tb-ask', '.sgx-tb-av']) await expect(page.locator('#site-nav ' + s)).toBeHidden();
    expect(await page.locator('#site-nav .sgx-tb-lang').getAttribute('href')).toMatch(/\/admin\/login\/\?next=%2Fzh%2Fadmin%2Fdaymark%2F$/);
    for (const h of await page.locator('a[data-sgx-lang-set]').evaluateAll((as) => as.map((a) => a.getAttribute('href')))) expect(h).toMatch(/\?next=%2Fzh%2Fadmin%2Fdaymark%2F$/);
    await page.locator('#site-nav .sgx-tb-lang').click();
    await expect(page).toHaveURL((u) => u.pathname === '/admin/login/' && u.search === NEXT);
    await expect(page.locator('#sgx-login-h-signin')).toHaveText('Sign in');
    await expect(page.locator(SEL.card)).toBeVisible();
    expect(calls.filter((b) => b.action === 'whoami')).toEqual([]);
  });

  test('「会话已过期」一次性标记：sessionStorage sgx-login-expired=1 → 登录页首帧显示并清掉，刷新后不再显示；URL 不带标记', async ({ page }) => {
    await zh(page);
    const st = await gateway(page, ADMIN);
    await identity(page, st);
    await gotoLogin(page, '/zh/admin/login/' + NEXT);
    await expect(page.locator(SEL.expired)).toBeHidden();
    await page.evaluate(() => sessionStorage.setItem('sgx-login-expired', '1'));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator(SEL.card)).toBeVisible({ timeout: 15000 });
    await expect(page.locator(SEL.expired)).toBeVisible();
    await expect(page.locator(SEL.expired)).toHaveText('会话已过期，请重新登录');
    expect(await page.evaluate(() => sessionStorage.getItem('sgx-login-expired'))).toBeNull();
    expect(page.url()).not.toMatch(/expired/);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator(SEL.card)).toBeVisible({ timeout: 15000 });
    await expect(page.locator(SEL.expired)).toBeHidden();
  });

  test('救援会话打开登录页 → 救援形态（whoami 探测，同 §六）', async ({ page }) => {
    await zh(page);
    await page.addInitScript(() => { try { document.cookie = 'sgx-id=1; Path=/'; } catch (e) {} });
    const st = await gateway(page, ADMIN, { user: RESCUE() });
    await identity(page, st);
    await page.goto('/zh/admin/login/' + NEXT, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveAttribute('data-sgx-login', 'rescued', { timeout: 15000 });
    await expect(page.locator(SEL.left)).toBeVisible();
  });

  test('网关切换前（PR-A）：登录页上登录成功 → 重载，网关注入 valid，登录卡收起、管理页顶栏完整；地址不变（302 到 next 在 PR-B）', async ({ page }) => {
    await zh(page);
    const st = await gateway(page, ADMIN);
    await identity(page, st, { su: pwOk });
    await gotoLogin(page, '/zh/admin/login/' + NEXT);
    await page.locator(SEL.user).fill('styrigx');
    await page.locator(SEL.pw).fill('right-pass');
    const reloaded = page.waitForEvent('load');
    await page.locator(SEL.go).click();
    await reloaded;
    await expect(page.locator('html')).toHaveAttribute('data-sgx-lock-session', 'valid');
    await expect(page.locator(SEL.card)).toBeHidden();
    await expect(page.locator('#site-nav .sgx-tb-av')).toBeVisible();
    await expect(page.locator('#site-nav .sgx-tb-grid')).toBeVisible();
    expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe('/zh/admin/login/' + NEXT);
  });
});

test.describe('管理页 sudo 票与浏览页访客', () => {
  test.beforeEach(async ({ page }) => {
    await blockExternalRequests(page);
    await zh(page);
  });

  test('管理页（已登录）sgx:sudo 带 line（sudo 票）：终端预填那一条（不替人回车、不跳地址）', async ({ page }) => {
    await page.addInitScript(() => { try { document.cookie = 'sgx-id=1; Path=/'; } catch (e) {} });
    const st = await gateway(page, ADMIN, { signedIn: true, user: STYRIGX() });
    await identity(page, st);
    await page.goto('/zh/admin/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#site-nav .sgx-tb-term')).toBeVisible({ timeout: 15000 });
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('sgx:sudo', { detail: { line: 'sudo daymark collection rm 1' } })));
    await expect(page.locator(SEL.in)).toHaveValue('sudo daymark collection rm 1', { timeout: 8000 });
    await termMode(page, 'cmd');
    expect(new URL(page.url()).pathname).toBe('/zh/admin/');
  });

  test('浏览页访客不画登录卡、不挂终端；sgx:sudo 什么都不做', async ({ page }) => {
    await gateway(page, /^\/zh\/status\/$/);
    await page.goto('/zh/status/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveAttribute('data-sgx-lock-session', 'locked');
    await expect(page.locator('#site-nav .sgx-topbar')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('#status')).toBeVisible();
    await expect(page.locator(SEL.card)).toHaveCount(0);
    await expect(page.locator(SEL.dlg)).toHaveCount(0);
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('sgx:sudo')));
    await page.waitForTimeout(200);
    await expect(page.locator(SEL.dlg)).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe('/zh/status/');
  });
});

/* 基线（§九「基线」：登录卡手机 / 桌面各一张、救援形态一张；宽屏横卡设计稿 v1.1 §六 起桌面是横卡、另加宽屏 1440 一张；由 update-snapshots.yml 机器人拍）。CI「Login baseline screenshot」那一步按名字跑这几条 */
test.describe('登录卡基线', () => {
  const shot = async (page, name, vp, touch) => {
    await page.setViewportSize(vp);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await freezeTime(page);
    await page.addStyleTag({ content: 'html{font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans CJK SC","Noto Sans CJK",sans-serif !important}' }).catch(() => {});
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(() => { const a = /** @type {HTMLElement|null} */ (document.activeElement); if (a && a.blur) a.blur(); });
    /* 页脚「build <sha>」每次构建都不同（生产构建才有）、页脚时钟：遮罩 */
    await expect(page).toHaveScreenshot(name, { animations: 'disabled', caret: 'hide', mask: [page.locator('.sgx-foot-build')] });
  };
  test.beforeEach(async ({ page }) => {
    await blockExternalRequests(page);
    await zh(page);
    await freezeTime(page);
  });

  test('login card phone baseline screenshot', async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 915 });
    const st = await gateway(page, ADMIN);
    await identity(page, st);
    await gotoLogin(page, '/zh/admin/');
    await shot(page, 'login-phone.png', { width: 412, height: 915 });
  });

  test('login card desktop baseline screenshot', async ({ page }) => {
    /* 桌面卡片按内容高、在顶栏与页脚之间竖直居中略偏上（同手机，#586 起）；1280×800 是横卡（登录卡宽屏横卡设计稿 v1.1：宽 ≥1024 且横屏且高 ≥560） */
    await en(page);
    const st = await gateway(page, ADMIN);
    await identity(page, st);
    await page.setViewportSize({ width: 1280, height: 800 });
    await gotoLogin(page, '/admin/');
    await shot(page, 'login-desktop.png', { width: 1280, height: 800 });
  });

  test('login card wide 1440 baseline screenshot', async ({ page }) => {
    /* 宽屏横卡（登录卡宽屏横卡设计稿 v1.1 §六）：1440×900 卡宽到顶 800、左栏站标 + 标题 + 副标题、右栏表单 */
    const st = await gateway(page, ADMIN);
    await identity(page, st);
    await page.setViewportSize({ width: 1440, height: 900 });
    await gotoLogin(page, '/zh/admin/');
    await shot(page, 'login-wide-1440.png', { width: 1440, height: 900 });
  });

  test('rescue card baseline screenshot', async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 915 });
    const st = await gateway(page, ADMIN);
    let t0 = 0;
    /* 页面时间冻住了（freezeTime）：到期时间按页面的「现在」算，倒计时稳定在 15:00 */
    await identity(page, st, { rescue: () => [200, { ok: true, user: Object.assign(RESCUE(), { layerExpiresAt: t0 + 15 * 60 * 1000 }) }] });
    await gotoLogin(page, '/zh/admin/');
    t0 = await page.evaluate(() => Date.now());
    await page.locator(SEL.toRescue).click();
    await page.locator(SEL.key).fill('k');
    await page.locator(SEL.key).press('Enter');
    await expect(page.locator('html')).toHaveAttribute('data-sgx-login', 'rescued');
    await expect(page.locator(SEL.dlg)).toHaveAttribute('open', '', { timeout: 8000 });
    await page.keyboard.press('Escape');
    await expect(page.locator(SEL.dlg)).not.toHaveAttribute('open', '');
    await expect(page.locator(SEL.left)).toHaveText('剩 15:00');
    await shot(page, 'login-rescue.png', { width: 412, height: 915 });
  });
});
