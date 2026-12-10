/**
 * 盾牌 + 终端里的身份命令（v5 S5 终端合一：盾牌窗口 #sgx-sec 删了；v6 P4（定稿 v5.2 §六、§七、§十三 P4）起只有 v6 身份）。
 * - 盾牌 = 身份徽章四档（P4-3，定稿 v5.5 §七）；点击（前后台分离 v1.2 §六，Gray 2026-12-10 18:26）：站长与 root 进 /admin/（中文 /zh/admin/），访客打开终端预填 su 、普通用户预填 exit（不替人回车）；旧地址 #sec[=层] 只打开终端；
 *   Ctrl 点盾牌照旧按链接走（/#sec）。旧的「退出进站会话 [y/N]」随旧会话删了。
 * - 已登录：提示符 styrigx@space:~$；man 列 lock / passkey / device，不列 share（分享短链整套删除，定稿 §二）
 * - lock：POST /api/identity lock（清空身份栈、删服务端会话行）→ 回访客 nobody@space；lock passwd / passkey / --all 落到用法行
 * - 头像 = whoami（定稿 v5.5 §七）：访客预填 su ；站长与 root 开账号页；普通用户头像只作装饰、不可点
 * 测试构建（锁屏禁用、没有网关）：/api/identity 用替身（helpers/account-term.cjs mockAccount）。
 */
const { test } = require('@playwright/test');
const { blockExternalRequests, expect } = require('../helpers/helpers');
const A = require('../helpers/account-term.cjs');

/**
 * @param {import('@playwright/test').Page} page
 * @param {{user?: any, hash?: string, handlers?: Record<string, any>}} [o] user：v6 身份（默认 styrigx；null = 访客）
 */
async function go(page, o = {}) {
  await blockExternalRequests(page);
  await page.addInitScript(() => { try { localStorage.setItem('sgx-lang', 'zh'); } catch (e) {} });
  const calls = await A.mockAccount(page, { user: o.user === undefined ? A.V6_USER('styrigx') : o.user, handlers: o.handlers });
  await page.goto('/zh/status/' + (o.hash || ''), { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.sgx-topbar')).toBeVisible({ timeout: 15000 });
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-sgx-layout'));
  return calls;
}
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

test.describe('盾牌 + 身份命令（v6，在全站终端里）', () => {
  test('已登录：顶栏 >_ 打开终端（不预填），提示符 styrigx@space:~$；man 列 lock / passkey / device，不列 share；没有盾牌窗口了', async ({ page }) => {
    await go(page);
    await expect(page.locator('#sgx-sec')).toHaveCount(0);
    await page.locator('#site-nav .sgx-tb-term').click();
    await expect(term(page)).toHaveAttribute('open', '');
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

  /* 盾牌点击（前后台分离 v1.2 §六，Gray 2026-12-10 18:26）：站长与 root 进主站 /admin/（中文页 /zh/admin/），不开终端；普通用户打开终端预填「exit」（不替人回车、不问 [y/N]、不发别的请求） */
  for (const [who, tier] of [['styrigx', 'webmaster'], ['root', 'root']]) {
    test('已登录（' + who + '）：盾牌徽章 ' + tier + '，点了进 /zh/admin/（不开终端、不预填 su root / exit）', async ({ page }) => {
      const calls = await go(page, { user: A.V6_USER(who) });
      const sh = page.locator('.sgx-tb-shield');
      await expect(sh).toHaveAttribute('data-sgx-tier', tier);
      await expect(sh).toHaveAttribute('data-sgx-admin', '/zh/admin/');
      await sh.click();
      await page.waitForURL(/\/zh\/admin\/$/);
      expect(calls.filter((c) => c.action !== 'identity/whoami')).toHaveLength(0);
    });
  }
  test('已登录（alice，普通用户）：盾牌徽章 user，点了打开终端、预填「exit」（不替人回车、不问 [y/N]）', async ({ page }) => {
    const calls = await go(page, { user: A.V6_USER('alice') });
    const sh = page.locator('.sgx-tb-shield');
    await expect(sh).toHaveAttribute('data-sgx-tier', 'user');
    await sh.click();
    await expect(term(page)).toHaveAttribute('open', '');
    await expect(tIn(page)).toHaveValue('exit');
    await expect(tOut(page)).not.toContainText('[y/N]');
    expect(calls.length).toBe(0);
    expect(new URL(page.url()).pathname).toBe('/zh/status/');
  });

  test('徽章四档的图形（现有盾形换部件）：访客空盾、普通用户小人、站长打勾（主题色）、root 实心盾上留勾（主题色，勾用底色）', async ({ page }) => {
    await go(page, { user: A.V6_USER('styrigx') });
    const sh = page.locator('.sgx-tb-shield');
    await expect(sh).toHaveAttribute('data-sgx-tier', 'webmaster');
    const look = () => sh.evaluate((el) => {
      const cs = (/** @type {string} */ q) => getComputedStyle(/** @type {Element} */ (el.querySelector(q)));
      return { ok: cs('.sgx-sh-ok').display, u: cs('.sgx-sh-u').display, fill: cs('.sgx-sh-b').fill, color: getComputedStyle(el).color,
        primary: getComputedStyle(document.documentElement).getPropertyValue('--sgx-primary').trim() };
    });
    const o = await look();
    expect(o.ok).not.toBe('none');
    expect(o.u).toBe('none');
    expect(o.fill).toBe('none');
    for (const [t, ok, u, solid] of [['guest', false, false, false], ['user', false, true, false], ['root', true, false, true]]) {
      await sh.evaluate((el, v) => el.setAttribute('data-sgx-tier', v), t);
      const l = await look();
      expect(l.ok === 'none', t).toBe(!ok);
      expect(l.u === 'none', t).toBe(!u);
      expect(l.fill !== 'none', t).toBe(solid);
    }
  });

  test('访客：点盾牌打开终端、预填 su （不替人回车）', async ({ page }) => {
    const calls = await go(page, { user: null });
    await page.locator('.sgx-tb-shield').click();
    await expect(term(page)).toHaveAttribute('open', '');
    await expect(tIn(page)).toHaveValue('su ');
    await expect(ps(page)).toHaveText('nobody@space:~$');
    expect(calls.length).toBe(0);
    expect(new URL(page.url()).pathname).toBe('/zh/status/');
  });

  test('lock：POST /api/identity lock → 回访客（nobody@space），不跳页', async ({ page }) => {
    const calls = await go(page, { handlers: { 'identity/lock': [200, { ok: true, user: null }] } });
    await page.locator('#site-nav .sgx-tb-term').click();
    await expect(ps(page)).toHaveText('styrigx@space:~$');
    await type(page, 'lock');
    await expect(ps(page)).toHaveText('nobody@space:~$');
    expect(calls.filter((c) => c.action === 'identity/lock')).toHaveLength(1);
    expect(new URL(page.url()).pathname).toBe('/zh/status/');
  });

  test('旧的 lock passwd / lock passkey / lock --all 删了：落到用法行，不发请求', async ({ page }) => {
    const calls = await go(page);
    await page.locator('#site-nav .sgx-tb-term').click();
    for (const l of ['lock passwd', 'lock passkey add', 'lock --all']) {
      await type(page, l);
      await expect(tOut(page)).toContainText('用法：lock');
      await expect(tOut(page)).not.toContainText('已移除');
    }
    expect(calls.length).toBe(0);
  });

  test('旧地址 #sec=keys（/security/lock/ 301 过来）：打开终端，hash 去掉', async ({ page }) => {
    await go(page, { hash: '#sec=keys' });
    await expect(term(page)).toHaveAttribute('open', '');
    expect(new URL(page.url()).hash).toBe('');
  });

  test('Ctrl 点盾牌不开终端（照旧按链接走：/#sec）', async ({ page, context }) => {
    await go(page);
    const pop = context.waitForEvent('page');
    await page.locator('.sgx-tb-shield').click({ modifiers: ['Control'] });
    const np = await pop;
    await np.waitForLoadState('domcontentloaded');
    const u = new URL(np.url());
    expect(u.pathname + u.hash).toMatch(/^\/zh\/(#sec)?$/);
    await expect(term(page)).not.toHaveAttribute('open', '');
  });

  test('头像 = whoami（R-33）：网关标了 locked（访客）= 弹登录小展示卡（不开终端、不跳页），点「登录」才开终端预填 su ；v6 root = 开账号卡片', async ({ page }) => {
    await go(page, { user: null });
    /* 测试构建没有网关：自己给页面打上网关的标记（后注册的 route 优先），再取一次 */
    await page.route('**/zh/status/', async (r) => {
      const res = await r.fetch();
      const body = (await res.text()).replace(/<html /, '<html data-sgx-lock-session="locked" ');
      await r.fulfill({ response: res, body });
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveAttribute('data-sgx-lock-session', 'locked');
    await page.waitForFunction(() => document.documentElement.hasAttribute('data-sgx-layout'));
    const av = page.locator('.sgx-tb-av');
    await expect(av).not.toHaveAttribute('aria-disabled', 'true');
    const card = page.locator('#sgx-acct');
    await expect.poll(async () => {
      await av.click();
      const st2 = await card.getAttribute('data-acct-state');
      if (st2 !== 'guest') await page.keyboard.press('Escape');
      return st2;
    }, { timeout: 10000 }).toBe('guest');
    await expect(card).toHaveAttribute('data-state', 'open');
    await expect(term(page)).not.toHaveAttribute('open', '');
    await expect(card.locator('.sgx-pop-edit')).toHaveCount(0);
    await card.locator('.sgx-pop-list [data-at-run]').click();
    await expect(term(page)).toHaveAttribute('open', '');
    await expect(tIn(page)).toHaveValue('su ');
    expect(new URL(page.url()).pathname).toBe('/zh/status/');
    /* v6 root：点头像开账号卡片，不开终端、不预填 */
    await go(page, { user: A.V6_USER('root') });
    await page.route('**/zh/status/', async (r) => {
      const res = await r.fetch();
      const body = (await res.text()).replace(/<html /, '<html data-sgx-lock-session="valid" ');
      await r.fulfill({ response: res, body });
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.documentElement.hasAttribute('data-sgx-layout'));
    await expect.poll(async () => {
      await page.locator('.sgx-tb-av').click();
      const st2 = await page.locator('#sgx-acct').getAttribute('data-acct-state');
      if (st2 !== 'in') await page.keyboard.press('Escape');
      return st2;
    }, { timeout: 10000 }).toBe('in');
    await expect(page.locator('#sgx-acct')).toHaveAttribute('data-state', 'open');
    await expect(term(page)).not.toHaveAttribute('open', '');
    expect(new URL(page.url()).pathname).toBe('/zh/status/');
  });

  test('头像（R-33）：普通用户显示站点头像，点了弹小展示卡——自己的用户名、✓ 已登录，只一行 lock，没有编辑 / 个人资料 / 设备', async ({ page }) => {
    await go(page, { user: A.V6_USER('alice') });
    const av = page.locator('.sgx-tb-av');
    await expect(page.locator('.sgx-tb-shield')).toHaveAttribute('data-sgx-tier', 'user');
    await expect(av).not.toHaveAttribute('aria-disabled', 'true');
    await expect(av.locator('img')).not.toHaveAttribute('src', /\/avatar\/u\d+-/);
    const card = page.locator('#sgx-acct');
    await expect.poll(async () => {
      await av.click();
      const st2 = await card.getAttribute('data-acct-state');
      if (st2 !== 'user') await page.keyboard.press('Escape');
      return st2;
    }, { timeout: 10000 }).toBe('user');
    await expect(card.locator('.sgx-at')).toHaveAttribute('data-at-layer', 'user');
    await expect(card.locator('.sgx-pop-who b')).toHaveText('alice');
    await expect(card.locator('.sgx-pop-who small')).toContainText('已登录');
    await expect(card.locator('.sgx-pop-edit')).toHaveCount(0);
    await expect(card.locator('[data-at-run]')).toHaveCount(1);
    await expect(card.locator('[data-at-run]')).toHaveAttribute('data-at-run', 'lock');
    await expect(term(page)).not.toHaveAttribute('open', '');
    await card.locator('[data-at-run]').click();
    await expect(term(page)).toHaveAttribute('open', '');
    await expect(tIn(page)).toHaveValue('lock');
    expect(new URL(page.url()).pathname).toBe('/zh/status/');
  });
});
