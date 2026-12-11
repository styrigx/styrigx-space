/**
 * 前后台分离：顶栏重排（设计稿 v1.4 §十一第 11 条，Gray 2026-12-10 18:26 / 18:41、2026-12-11 16:59–17:12）。
 * - 浏览页不挂终端：没有 #sgx-term / #sgx-acct DOM、没有 >_ 与头像；Ctrl K / ⌘ K 无反应；旧入口 ?entry= / ?lock= / #acct / #sec 什么都不做。
 *   旧 /account/*、/security/*、/owner/ 地址 404 见 space/space-sub.spec.js。
 * - 管理页（/admin/、/zh/admin/）顶栏：NAVIGATE · >_ | AI · 头像；没有盾牌、调色板、音乐。
 * - 浏览页接口 401（会话已没）：三档身份当场降回访客（盾牌徽章、页面标记 locked）；403（身份不够）不降。
 * - AI 窗口与终端共用一套外框：360 / 412 / 宽手机 600 / 桌面 1280 与键盘态下 left / top / width / height 差 ≤ 1px。
 * 测试构建（锁屏禁用、没有网关）：/api/identity 用替身（helpers/account-term.cjs），页面标记自己注入。
 */
const { test } = require('@playwright/test');
const { blockExternalRequests, freezeTime, expect } = require('../helpers/helpers');
const A = require('../helpers/account-term.cjs');
const fx = require('../../../fixtures/status-summary.cjs');

/** page.route 后注册的先匹配：要自己替身接口的用例先 go(page, path, { blocked: true }) 之前自己调 blockExternalRequests，再注册替身
 * @param {import('@playwright/test').Page} page @param {string} path @param {{blocked?: boolean}} [o] */
async function go(page, path, o = {}) {
  if (!o.blocked) await blockExternalRequests(page);
  await freezeTime(page);
  await page.addInitScript((l) => { try { localStorage.setItem('sgx-lang', l); } catch (e) {} }, path.startsWith('/zh/') ? 'zh' : 'en');
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.sgx-topbar')).toBeVisible({ timeout: 15000 });
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-sgx-layout'));
}

test.describe('浏览页不挂终端', () => {
  for (const path of ['/zh/', '/zh/status/', '/blog/zh/', '/curio/zh/', '/daymark/zh/', '/music/zh/', '/games/zh/', '/book/zh/']) {
    test(`${path}：没有终端 / 账号卡 DOM、>_、头像；Ctrl K / ⌘ K 无反应`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await go(page, path);
      await expect(page.locator('#sgx-term, #sgx-acct, #sgx-term-in, .sgx-tb-term, .sgx-tb-av, .sgx-tb-ai, #sgx-nav [data-qp="term"]')).toHaveCount(0);
      await expect(page.locator('#site-nav .sgx-tb-ask')).toHaveCount(1);
      await expect(page.locator('#site-nav .sgx-tb-shield')).toHaveCount(1);
      await page.locator('body').click({ position: { x: 5, y: 300 } });
      for (const k of ['Control+k', 'Meta+k']) {
        await page.keyboard.press(k);
        await expect(page.locator('dialog[open]')).toHaveCount(0);
      }
    });
  }

  test('旧入口 ?entry=1 / ?entry=sudo / ?lock=1 / #acct=devices / #sec=keys：不开任何窗口、不跳页', async ({ page }) => {
    for (const p of ['/zh/?entry=1', '/zh/status/?entry=sudo', '/zh/status/?lock=1', '/zh/#acct=devices', '/zh/status/#sec=keys']) {
      await go(page, p);
      await page.waitForTimeout(300);
      await expect(page.locator('dialog[open]'), p).toHaveCount(0);
      const u = new URL(page.url());
      expect(u.pathname + u.search + u.hash, p).toBe(p);
    }
  });
});

test.describe('管理页顶栏', () => {
  for (const path of ['/zh/admin/', '/admin/']) {
    test(`${path}：NAVIGATE · >_ | AI · 头像；没有盾牌、调色板、音乐；有终端与账号卡`, async ({ page }) => {
      await go(page, path);
      expect(await page.locator('.sgx-tb-acts > *').evaluateAll((els) => els.map((e) => e.className.split(' ').filter((c) => c !== 'sgx-tb-btn' && c !== 'is-busy')[0]))).toEqual(['sgx-tb-lang', 'sgx-tb-grid', 'sgx-tb-term', 'sgx-tb-sep', 'sgx-tb-ask', 'sgx-tb-av']);
      /* 语言切换只在登录卡（页面标记 locked）时显示（管理页 GUI 登录设计稿 v1.1 §三）；这里没有标记，不显示 */
      await expect(page.locator('#site-nav .sgx-tb-lang')).toBeHidden();
      await expect(page.locator('#site-nav .sgx-tb-shield, #site-nav .sgx-tb-quick, #site-nav .sgx-tb-music, #sgx-qp')).toHaveCount(0);
      await expect(page.locator('#sgx-term')).toHaveCount(1);
      await expect(page.locator('#sgx-acct')).toHaveCount(1);
      await expect(page.locator('#site-nav')).toHaveAttribute('data-sgx-admin', '');
    });
  }
});

test.describe('浏览页 401 降访客、403 不降', () => {
  /** 已登录（root，标记 valid）的状态页，/api/status 回 status @param {import('@playwright/test').Page} page @param {number} status */
  async function signedIn(page, status) {
    /* 先挡外网（兜底的全匹配路由），再注册替身：Playwright 后注册的路由先匹配，兜底放后面会把 /api/status 与页面标记放给静态服务器 */
    await blockExternalRequests(page);
    await A.mockAccount(page, { user: A.V6_USER('root') });
    await page.route('**/api/status', (r) => r.fulfill(status === 200
      ? { status: 200, contentType: 'application/json', body: JSON.stringify(fx.envelope(fx.normal())) }
      : { status, contentType: 'application/json', body: JSON.stringify({ ok: false, error: { code: status === 401 ? 'common.unauthorized' : 'common.forbidden' } }) }));
    await go(page, '/zh/status/', { blocked: true });
  }

  test('401（会话已没）：盾牌当场降回访客、页面标记 valid → locked，锁卡「登录后可用」；不弹终端', async ({ page }) => {
    await signedIn(page, 401);
    await expect(page.locator('#st-root')).toHaveAttribute('data-state', 'locked');
    await expect(page.locator('#st-locked .st-msg-title')).toHaveText('Permission denied — 登录后可用');
    await expect(page.locator('html')).toHaveAttribute('data-sgx-lock-session', 'locked');
    await expect(page.locator('#site-nav .sgx-tb-shield')).toHaveAttribute('data-sgx-tier', 'guest');
    await expect(page.locator('#sgx-term, dialog[open]')).toHaveCount(0);
  });

  test('403（身份不够）：不降——盾牌仍是 root、页面标记仍是 valid，锁卡「当前身份无权限」', async ({ page }) => {
    await signedIn(page, 403);
    await expect(page.locator('#st-root')).toHaveAttribute('data-state', 'locked');
    await expect(page.locator('#st-locked .st-msg-title')).toHaveText('Permission denied — 当前身份无权限');
    await expect(page.locator('#site-nav .sgx-tb-shield')).toHaveAttribute('data-sgx-tier', 'root');
    await expect(page.locator('html')).toHaveAttribute('data-sgx-lock-session', 'valid');
  });

  test('对照：200 时盾牌是 root（whoami 回答后）', async ({ page }) => {
    await signedIn(page, 200);
    await expect(page.locator('#st-root')).toHaveAttribute('data-state', 'ready');
    await expect(page.locator('#site-nav .sgx-tb-shield')).toHaveAttribute('data-sgx-tier', 'root');
  });
});

/* ---- AI 与终端共用外框（Gray 17:09）：在管理页量（两者都在），只比外框 ---- */
async function fakeTouchKeyboard(page) {
  await page.addInitScript(() => {
    const vk = new EventTarget();
    vk.overlaysContent = false;
    vk.boundingRect = { height: 0 };
    Object.defineProperty(navigator, 'virtualKeyboard', { value: vk, configurable: true });
    window.__kb = (h) => { vk.boundingRect = { height: h }; vk.dispatchEvent(new Event('geometrychange')); };
    const mm = window.matchMedia.bind(window);
    const noop = () => {};
    window.matchMedia = (q) => (/pointer:\s*coarse/.test(q) ? { matches: true, media: q, onchange: null, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop } : mm(q));
  });
}
const AI_BOX = '#sgx-ai .sgx-qp-sheet';
const TERM_BOX = '#sgx-term .sgx-term';
/** @param {import('@playwright/test').Page} page @param {string} sel */
const rect = (page, sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height, bottom: r.bottom }; }, sel);
const settledBoth = (page) => page.waitForFunction(() => ['sgx-ai', 'sgx-term'].every((id) => { const d = document.getElementById(id); return !d || d.getAnimations({ subtree: true }).every((a) => a.playState !== 'running' || (a.effect && a.effect.getTiming().iterations === Infinity)); }));
/** @param {any} a @param {any} b @param {string} label */
function same(a, b, label) {
  for (const k of ['left', 'top', 'width', 'height']) expect(Math.abs(a[k] - b[k]), `${label} ${k}：AI ${a[k]} / 终端 ${b[k]}`).toBeLessThanOrEqual(1);
}
async function openAi(page) {
  await page.locator('#site-nav .sgx-tb-ask').click();
  await expect(page.locator('#sgx-ai')).toHaveAttribute('data-state', 'open');
}
async function openTerm(page) {
  await page.locator('#site-nav .sgx-tb-term').click();
  await expect(page.locator('#sgx-term')).toHaveAttribute('data-state', 'open');
}

test.describe('AI 窗口与终端外框一致（≤ 1px）', () => {
  for (const [w, h] of [[360, 780], [412, 915], [600, 960], [1280, 800]]) {
    test(`${w}×${h}`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await go(page, '/zh/admin/');
      await openAi(page);
      await settledBoth(page);
      const a = await rect(page, AI_BOX);
      await page.keyboard.press('Escape');
      await expect(page.locator('#sgx-ai')).toBeHidden();
      await openTerm(page);
      await settledBoth(page);
      const t = await rect(page, TERM_BOX);
      same(a, t, `${w}×${h}`);
      if (w >= 720) {
        expect(Math.abs(t.width - Math.min(1040, w * 0.86)), '桌面 min(1040px, 86vw)').toBeLessThanOrEqual(1);
        expect(Math.abs(t.height - h * 0.72), '桌面 72vh').toBeLessThanOrEqual(1);
      } else {
        expect(t.width, '手机最宽 560').toBeLessThanOrEqual(560 + 1);
        expect(Math.abs(t.left + t.width / 2 - w / 2), '居中').toBeLessThanOrEqual(1);
      }
    });
  }

  test('412 键盘打开（假 VirtualKeyboard + 粗指针）：两张卡下沿都停在键盘上方 12px，外框一致', async ({ page }) => {
    await fakeTouchKeyboard(page);
    await page.setViewportSize({ width: 412, height: 915 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await go(page, '/zh/admin/');
    const KB = 360;
    await openAi(page);
    await page.locator('#sgx-ai [data-ai-in]').click();
    await page.evaluate((h) => window.__kb(h), KB);
    await expect(page.locator('#sgx-ai')).toHaveAttribute('data-kb', '');
    await settledBoth(page);
    const a = await rect(page, AI_BOX);
    await page.evaluate(() => window.__kb(0));
    await page.keyboard.press('Escape');
    await expect(page.locator('#sgx-ai')).toBeHidden();
    await openTerm(page);
    await page.locator('#sgx-term-in').click();
    await page.evaluate((h) => window.__kb(h), KB);
    await expect(page.locator('#sgx-term')).toHaveAttribute('data-kb', '');
    await settledBoth(page);
    const t = await rect(page, TERM_BOX);
    expect(Math.abs(a.bottom - (915 - KB - 12)), `AI 下沿 ${a.bottom}`).toBeLessThanOrEqual(1);
    expect(Math.abs(t.bottom - (915 - KB - 12)), `终端下沿 ${t.bottom}`).toBeLessThanOrEqual(1);
    same(a, t, '键盘态');
  });
});
