/**
 * 盾牌（浏览页）+ 管理页终端里的身份命令（前后台分离设计稿 v1.4 §十一第 11 条，Gray 2026-12-11 16:59–17:12）。
 * - 浏览页盾牌 = 普通链接，去主站 /admin/（中文 /zh/admin/），不开窗、不开终端；只显示三档徽章（访客 guest / 站长 webmaster / root），不分流。
 * - 三档身份只在页面标记 data-sgx-lock-session=valid 时问一次轻量 whoami；没标记、locked、whoami 失败、普通 / 临时会话一律访客。
 *   v6.5.5：顶栏按 whoami 的 switches 藏入口，locked 也问一次（同一个请求，身份与变量合用）；没标记不问。
 *   旧四档的 user 图形（.sgx-sh-u）删了。
 * - 管理页（/zh/admin/）：>_ 打开终端；已登录提示符 styrigx@space:~$；man 列 lock / passkey / device，不列 share；
 *   lock：POST /api/identity lock → 跳同语言登录页 ?next=（#614，管理页GUI登录设计稿 v1.2 §十二）；lock passwd / passkey / --all 落到用法行。头像角标 站长 $、root #。
 * 测试构建（锁屏禁用、没有网关）：/api/identity 用替身（helpers/account-term.cjs mockAccount），页面标记自己注入。
 */
const { test } = require('@playwright/test');
const { blockExternalRequests, expect } = require('../helpers/helpers');
const A = require('../helpers/account-term.cjs');

/**
 * 浏览页（默认 /zh/status/）：user = v6 身份（null = 访客）；mark = 网关注入的页面标记（不写 = 没标记）。
 * @param {import('@playwright/test').Page} page
 * @param {{user?: any, mark?: 'valid'|'locked', path?: string, whoami?: (r: any) => Promise<void>}} [o]
 */
async function go(page, o = {}) {
  await blockExternalRequests(page);
  const path = o.path || '/zh/status/';
  await page.addInitScript((l) => { try { localStorage.setItem('sgx-lang', l); } catch (e) {} }, path.startsWith('/zh/') ? 'zh' : 'en');
  const asks = [];
  const calls = await A.mockAccount(page, { user: o.user === undefined ? A.V6_USER('styrigx') : o.user, mark: false });
  /* 记下 whoami（后注册的 route 先跑：记一笔再交给 mockAccount 的替身；o.whoami 可以自己回） */
  await page.route(/\/api\/identity\/?(\?.*)?$/, async (r) => {
    if (((r.request().postDataJSON() || {}).action) === 'whoami') { asks.push(1); if (o.whoami) return o.whoami(r); }
    return r.fallback();
  });
  if (o.mark) await A.markPage(page, path, o.mark);
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.sgx-topbar')).toBeVisible({ timeout: 15000 });
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-sgx-layout'));
  return { calls, asks };
}
const sh = (page) => page.locator('#site-nav .sgx-tb-shield');
const term = (page) => page.locator('#sgx-term');
const tIn = (page) => page.locator('#sgx-term-in');
const tOut = (page) => page.locator('#sgx-term [data-term-out]');
const ps = (page) => page.locator('#sgx-term [data-term-ps]');
/** @param {import('@playwright/test').Page} page @param {string} text */
async function type(page, text) {
  await expect(tIn(page)).toBeEditable();
  await tIn(page).fill(text);
  await tIn(page).press('Enter');
}

test.describe('浏览页盾牌（三档徽章、普通链接）', () => {
  test('没有登录标记：访客徽章、不发 whoami；盾牌是去 /zh/admin/ 的普通链接，点了跟链接走（不开终端、不开窗）', async ({ page }) => {
    const { asks } = await go(page, { user: A.V6_USER('root') });
    await expect(sh(page)).toHaveAttribute('data-sgx-tier', 'guest');
    await expect(sh(page)).toHaveAttribute('href', '/zh/admin/');
    expect(await sh(page).evaluate((el) => el.tagName)).toBe('A');
    await expect(sh(page)).not.toHaveAttribute('aria-haspopup', /.*/);
    await page.waitForTimeout(300);
    expect(asks.length).toBe(0);
    await sh(page).click();
    await page.waitForURL(/\/zh\/admin\/$/);
  });

  test('英文页盾牌去 /admin/', async ({ page }) => {
    await go(page, { path: '/status/', user: null });
    await expect(sh(page)).toHaveAttribute('href', '/admin/');
  });

  test('标记 locked（访客、救援会话）：访客徽章（盾牌不用 whoami 的身份）；只为权限变量问一次 whoami（v6.5.5 第 35 条：访客也要按变量藏入口）', async ({ page }) => {
    const { asks } = await go(page, { user: A.V6_USER('root'), mark: 'locked' });
    await expect(sh(page)).toHaveAttribute('data-sgx-tier', 'guest');
    await page.waitForTimeout(300);
    expect(asks.length).toBe(1);
    await expect(sh(page)).toHaveAttribute('data-sgx-tier', 'guest');
  });

  for (const [who, tier] of [['styrigx', 'webmaster'], ['root', 'root'], ['alice', 'guest']]) {
    test('标记 valid + whoami ' + who + '：徽章 ' + tier + '（普通 / 临时会话按访客显示），只问一次 whoami', async ({ page }) => {
      const { asks, calls } = await go(page, { user: A.V6_USER(who), mark: 'valid' });
      await expect.poll(() => asks.length).toBe(1);
      await expect(sh(page)).toHaveAttribute('data-sgx-tier', tier);
      await page.waitForTimeout(300);
      expect(asks.length).toBe(1);
      expect(calls.length).toBe(0);
      await expect(term(page)).toHaveCount(0);
    });
  }

  test('标记 valid + whoami 失败（500）：访客徽章，链接照常能点', async ({ page }) => {
    const { asks } = await go(page, { user: A.V6_USER('root'), mark: 'valid', whoami: (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"ok":false,"error":{"code":"common.internal"}}' }) });
    await expect.poll(() => asks.length).toBe(1);
    await expect(sh(page)).toHaveAttribute('data-sgx-tier', 'guest');
    await sh(page).click();
    await page.waitForURL(/\/zh\/admin\/$/);
  });

  test('徽章三档的图形：访客空盾；站长打勾（主题色）；root 实心盾上留勾（主题色，勾用底色）；旧 user 档小人图形删了', async ({ page }) => {
    await go(page, { user: null });
    await expect(sh(page).locator('.sgx-sh-u')).toHaveCount(0);
    const look = () => sh(page).evaluate((el) => {
      const cs = (/** @type {string} */ q) => getComputedStyle(/** @type {Element} */ (el.querySelector(q)));
      return { ok: cs('.sgx-sh-ok').display, fill: cs('.sgx-sh-b').fill, color: getComputedStyle(el).color,
        };
    });
    /* .sgx-tb-btn 的 color 有 .15s 过渡：切档后立刻读 computed color 会读到过渡中间值，量颜色前关掉过渡 */
    await sh(page).evaluate((el) => { /** @type {HTMLElement} */ (el).style.transition = 'none'; });
    /** @type {Record<string, string>} */
    const color = {};
    for (const [t, ok, solid] of [['guest', false, false], ['webmaster', true, false], ['root', true, true]]) {
      await sh(page).evaluate((el, v) => el.setAttribute('data-sgx-tier', v), t);
      const l = await look();
      expect(l.ok === 'none', t).toBe(!ok);
      expect(l.fill !== 'none', t).toBe(solid);
      color[t] = l.color;
    }
    /* 站长与 root 用主题色，访客不用 */
    expect(color.webmaster).toBe(color.root);
    expect(color.webmaster).not.toBe(color.guest);
  });
});

test.describe('管理页终端里的身份命令（/zh/admin/）', () => {
  test.beforeEach(async ({ page }) => { await A.zh(page); });

  test('已登录：顶栏 >_ 打开终端（不预填），提示符 styrigx@space:~$；man 列 lock / passkey / device，不列 share', async ({ page }) => {
    await A.mockAccount(page, { user: A.V6_USER('styrigx') });
    await A.goPage(page);
    await expect(page.locator('#site-nav .sgx-tb-shield')).toHaveCount(0);
    await A.openTerm(page);
    await expect(ps(page)).toHaveText('styrigx@space:~$');
    await expect(tIn(page)).toHaveValue('');
    await type(page, 'man');
    const body = page.locator('#sgx-term [data-term-man-body]');
    await expect(body).toBeVisible();
    const lines = await body.locator('.sgx-term-ln').allTextContents();
    const names = lines.filter((l) => / — /.test(l)).map((l) => l.split(' — ')[0].trim());
    for (const n of ['lock', 'passkey', 'device']) expect(names).toContain(n);
    expect(names).not.toContain('share');
  });

  test('lock：POST /api/identity lock 一次 → 跳同语言登录页 /zh/admin/login/?next=/zh/admin/（不带「会话已过期」标记）', async ({ page }) => {
    /* #614（管理页GUI登录设计稿 v1.2 §十二 12.5、12.11）起：有网关标记的管理页切到 locked → topbar/admin.js toLogin → location.replace(登录页?next=)；
       mockAccount 默认给每页打 valid 标记，所以这里会跳。旧断言「回 nobody、不跳页」只是跳转前抢到了提示符（PR 上偶然过、main 上跳转先到就红）。
       sgx-login-expired：登录页首帧会读掉这个一次性标记，落地后读 sessionStorage 证明不了「没写过」——盯 setItem（exposeFunction 跨导航有效）。 */
    /** @type {string[]} */
    const flagged = [];
    await page.exposeFunction('__sgxExpiredSet', (/** @type {string} */ v) => { flagged.push(v); });
    await page.addInitScript(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) {
        try { if (this === window.sessionStorage && k === 'sgx-login-expired') /** @type {any} */ (window).__sgxExpiredSet(String(v)); } catch (e) {}
        return set.call(this, k, v);
      };
    });
    const calls = await A.mockAccount(page, { user: A.V6_USER('styrigx'), handlers: { 'identity/lock': [200, { ok: true, user: null }] } });
    await A.goPage(page);
    await A.openTerm(page);
    await expect(ps(page)).toHaveText('styrigx@space:~$');
    await type(page, 'lock');
    await page.waitForURL((u) => u.pathname === '/zh/admin/login/' && u.searchParams.get('next') === '/zh/admin/' && !/expired/.test(u.search), { timeout: 10000 });
    expect(new URL(page.url()).search).toBe('?next=%2Fzh%2Fadmin%2F');
    expect(calls.filter((c) => c.action === 'identity/lock')).toHaveLength(1);
    expect(flagged).toEqual([]);
    expect(await page.evaluate(() => sessionStorage.getItem('sgx-login-expired'))).toBeNull();
  });

  test('旧的 lock passwd / lock passkey / lock --all 删了：落到用法行，不发请求', async ({ page }) => {
    const calls = await A.mockAccount(page, { user: A.V6_USER('styrigx') });
    await A.goPage(page);
    await A.openTerm(page);
    for (const l of ['lock passwd', 'lock passkey add', 'lock --all']) {
      await type(page, l);
      await expect(tOut(page)).toContainText('用法：lock');
      await expect(tOut(page)).not.toContainText('已移除');
    }
    expect(calls.length).toBe(0);
  });

  for (const [who, mark] of [['styrigx', '$'], ['root', '#']]) {
    test('头像角标：' + who + ' = 「' + mark + '」；点头像开账号卡片（不开终端）', async ({ page }) => {
      await A.mockAccount(page, { user: A.V6_USER(who) });
      await A.markPage(page, '/zh/admin/', 'valid');
      await A.goPage(page);
      await expect(page.locator('#site-nav .sgx-tb-av .sgx-tb-av-mark')).toHaveText(mark);
      await A.openCard(page);
      await expect(term(page)).not.toHaveAttribute('open', '');
    });
  }
});
