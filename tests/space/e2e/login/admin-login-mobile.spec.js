/**
 * 管理页 GUI 登录 · 三画幅（管理页 GUI 登录设计稿 v1.1 §三、§九第 11 条；login 套件，生产构建）。取代锁屏终端时代的 lock-mobile.spec.js（§七）。
 * - 412×915 触屏、1024×1366 触屏、1280×800：卡片约 400px 定宽居中、在视口里、手机留页边距
 * - 触屏首帧不自动聚焦、不弹键盘；精确指针聚焦用户名
 * - 触屏输入框字号 ≥ 16px（聚焦不放大页面）；html touch-action = manipulation（不触发双击放大）
 * - 软键盘弹起（假的 VirtualKeyboard）：卡片上移，下沿停在键盘上方 12px（同终端几何）；收起复位
 */
const { test } = require('@playwright/test');
const { blockExternalRequests, expect } = require('../helpers/helpers');
const { SEL, gateway, identity, gotoLogin } = require('../helpers/admin-login.cjs');

const ADMIN = /^\/(?:zh\/)?admin\//;
const FRAMES = [
  { name: '412×915 触屏', vp: { width: 412, height: 915 }, touch: true },
  { name: '1024×1366 触屏', vp: { width: 1024, height: 1366 }, touch: true },
  { name: '1280×800', vp: { width: 1280, height: 800 }, touch: false },
];

for (const f of FRAMES) {
  test.describe(f.name, () => {
    test.use({ viewport: f.vp, isMobile: f.touch && f.vp.width < 600, hasTouch: f.touch });

    test.beforeEach(async ({ page }) => {
      await blockExternalRequests(page);
      await page.addInitScript(() => { try { localStorage.setItem('sgx-lang', 'zh'); } catch (e) {} });
      if (f.touch) {
        /* 触屏（粗指针）：Playwright 的 hasTouch 不改 matchMedia('(pointer: …)')，这里按真机改 */
        await page.addInitScript(() => {
          const mm = window.matchMedia.bind(window);
          const noop = () => {};
          const fake = (q, m) => ({ matches: m, media: q, onchange: null, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop });
          window.matchMedia = (q) => (/pointer:\s*coarse/.test(q) ? fake(q, true) : /pointer:\s*fine/.test(q) ? fake(q, false) : mm(q));
        });
      }
      const st = await gateway(page, ADMIN);
      await identity(page, st);
    });

    test('卡片布局：约 400px 定宽、在视口里居中、留页边距；首帧聚焦按指针', async ({ page }) => {
      for (const url of ['/zh/admin/', '/zh/admin/daymark/']) {
        await gotoLogin(page, url);
        const r = await page.locator('#sgx-login .sgx-login-card').boundingBox();
        const vw = f.vp.width;
        expect(r.width).toBeLessThanOrEqual(400.5);
        expect(r.x).toBeGreaterThanOrEqual(12);
        expect(r.x + r.width).toBeLessThanOrEqual(vw - 12);
        expect(Math.abs(r.x + r.width / 2 - vw / 2)).toBeLessThan(2);
        expect(r.y).toBeGreaterThan(48);
        expect(r.y + r.height).toBeLessThanOrEqual(f.vp.height);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
        if (f.touch) {
          await page.waitForTimeout(300);
          expect(await page.evaluate(() => !!document.activeElement && document.activeElement.tagName === 'INPUT')).toBe(false);
        } else await expect(page.locator(SEL.user)).toBeFocused();
      }
    });

    if (!f.touch) return;

    test('触屏：输入框字号 ≥ 16px，不触发双击放大', async ({ page }) => {
      await gotoLogin(page, '/zh/admin/');
      expect(await page.evaluate(() => getComputedStyle(document.documentElement).touchAction)).toBe('manipulation');
      const sizes = await page.evaluate(() => Array.from(document.querySelectorAll('#sgx-login input:not([readonly])'))
        .map((el) => parseFloat(getComputedStyle(el).fontSize)));
      expect(sizes.length).toBeGreaterThanOrEqual(3);
      for (const s of sizes) expect(s).toBeGreaterThanOrEqual(16);
    });

    test('软键盘弹起：卡片上移，下沿停在键盘上方 12px；收起复位', async ({ page }) => {
      /* 假的 VirtualKeyboard API（ui/vk.js 优先用它） */
      await page.addInitScript(() => {
        const vk = new EventTarget();
        Object.defineProperty(vk, 'overlaysContent', { value: false, writable: true });
        /** @type {any} */ (vk).boundingRect = { height: 0, y: 0, top: 0 };
        Object.defineProperty(navigator, 'virtualKeyboard', { value: vk, configurable: true });
        /** @type {any} */ (window).__kb = (h) => {
          /** @type {any} */ (vk).boundingRect = { height: h, y: innerHeight - h, top: innerHeight - h };
          vk.dispatchEvent(new Event('geometrychange'));
        };
      });
      await gotoLogin(page, '/zh/admin/');
      /* 键盘刚好盖住卡片下沿 40px：卡片要上移 40 + 12 */
      const r0 = await page.locator('#sgx-login .sgx-login-card').boundingBox();
      const kb = Math.round(f.vp.height - (r0.y + r0.height) + 40);
      await page.locator(SEL.pw).focus();
      await page.evaluate((h) => /** @type {any} */ (window).__kb(h), kb);
      await expect.poll(async () => {
        const r = await page.locator('#sgx-login .sgx-login-card').boundingBox();
        return Math.round(f.vp.height - kb - (r.y + r.height));
      }, { timeout: 5000 }).toBe(12);
      await page.evaluate(() => /** @type {any} */ (window).__kb(0));
      await page.locator(SEL.pw).blur();
      await expect.poll(async () => page.evaluate(() => getComputedStyle(document.querySelector('#sgx-login .sgx-login-card')).getPropertyValue('--sgx-login-lift').trim())).toBe('0px');
    });
  });
}
