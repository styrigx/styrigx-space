/**
 * 管理页登录卡 · 宽屏横卡（登录卡宽屏横卡设计稿 v1.1 §三、§四、§五、§六；login 套件 SGX_TEST_SUITE=login，生产构建）。
 * 只按视口定：宽 ≥1024 且横屏且高 ≥560 才横卡，否则一律竖卡（不看 data-sgx-layout）。/zh/admin/ 与 /zh/admin/daymark/ 各跑
 * （v1.2 §十二 起两条入口都被网关替身送到独立登录页 ?next=，gotoLogin 断言落点后再量）：
 *  1 1280×800、1440×900、1024×768：横卡；卡宽 720–800（= clamp(720px, 62vw, 800px)）；左右栏 1 : 2（±2px）；高 ≥ 360（按内容）；
 *    中心在顶栏下沿到视口底的 35%–50%（#586 规则）；标题 / 副标题在左栏、表单在右栏
 *  2 980×1800 isMobile（手机「桌面模式」）、1023×800：竖卡，宽 400，单列
 *  3 1024×500（高度不足）、1024×1366 触屏（竖屏 iPad）：竖卡，宽 400，单列
 *  4 横卡下 Tab 顺序不变（用户名 → 密码 → 眼睛 → 登录 → Passkey → 救援）；newpw / rescue / rescued 三形态左栏标题跟着换，返回钮与内容在右栏
 *  5 横屏平板触屏 1366×1024 + 400px 假键盘：仍是横卡，卡片下沿 = 视口 − 键盘 − 12（#585 键盘几何），上沿不进顶栏
 * 去掉横卡 CSS 时 1、4、5 的横卡断言必红（卡片是 400 宽单列）。基线 login-desktop / login-wide-1440 在 admin-login.spec.js。
 */
const { test } = require('@playwright/test');
const { blockExternalRequests, expect } = require('../helpers/helpers');
const { SEL, STYRIGX, RESCUE, gateway, identity, gotoLogin } = require('../helpers/admin-login.cjs');

const ADMIN = /^\/(?:zh\/)?admin\//;
const URLS = ['/zh/admin/', '/zh/admin/daymark/'];

/** 粗指针（Playwright 的 hasTouch 不改 matchMedia('(pointer: …)')，同 admin-login-mobile.spec.js） */
const coarse = (page) => page.addInitScript(() => {
  const mm = window.matchMedia.bind(window);
  const noop = () => {};
  const fake = (q, m) => ({ matches: m, media: q, onchange: null, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop });
  window.matchMedia = (q) => (/pointer:\s*coarse/.test(q) ? fake(q, true) : /pointer:\s*fine/.test(q) ? fake(q, false) : mm(q));
});

/** 卡片几何：可见形态的 .sgx-login-brand / .sgx-login-body、网格列宽、中心在顶栏下方区域的比例 */
const measure = (page) => page.evaluate(() => {
  const c = document.querySelector('#sgx-login .sgx-login-card');
  const r = c.getBoundingClientRect();
  const cs = getComputedStyle(c);
  const view = c.querySelector('[data-login-view]:not([hidden])');
  const box = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.left, y: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height }; };
  const tb = document.querySelector('.sgx-topbar').getBoundingClientRect().bottom;
  const cols = cs.gridTemplateColumns === 'none' ? [] : cs.gridTemplateColumns.split(/\s+/).map(parseFloat);
  const mark = c.querySelector('.sgx-login-mark');
  return {
    display: cs.display, cols, w: r.width, h: r.height, x: r.left, right: r.right, top: r.top, bottom: r.bottom, vw: innerWidth, vh: innerHeight, tb,
    frac: ((r.top + r.height / 2) - tb) / (innerHeight - tb),
    view: view && view.getAttribute('data-login-view'),
    brand: box(view && view.querySelector('.sgx-login-brand')), body: box(view && view.querySelector('.sgx-login-body')),
    h1: view && view.querySelector('.sgx-login-h').textContent, h1Box: box(view && view.querySelector('.sgx-login-h')),
    mark: mark ? getComputedStyle(mark).display : 'missing',
  };
});

/** 横卡断言（§三、§四） */
const expectWide = (g, label) => {
  expect(g.display, label + ' 横卡是两栏网格').toBe('grid');
  const want = Math.min(800, Math.max(720, g.vw * 0.62));
  expect(g.w, label + ' 卡宽 720–800').toBeGreaterThanOrEqual(719.5);
  expect(g.w, label + ' 卡宽 720–800').toBeLessThanOrEqual(800.5);
  expect(Math.abs(g.w - want), label + ' 卡宽 = clamp(720px, 62vw, 800px)').toBeLessThan(1);
  expect(g.cols.length, label + ' 两栏').toBe(2);
  expect(Math.abs(g.cols[1] - 2 * g.cols[0]), label + ' 左右栏 1 : 2').toBeLessThanOrEqual(2);
  expect(Math.abs(g.brand.w - g.cols[0]), label + ' 标题块占左栏').toBeLessThanOrEqual(2);
  expect(g.brand.r, label + ' 标题块在左、表单在右').toBeLessThanOrEqual(g.body.x + 1);
  expect(g.body.x - g.x, label + ' 表单在右栏').toBeGreaterThanOrEqual(g.cols[0]);
  expect(g.h, label + ' 卡高 ≥ 360').toBeGreaterThanOrEqual(360);
  expect(g.mark, label + ' 横卡显示文字站标').toBe('block');
};

/** 竖卡断言（现状：400 定宽、单列，标题在表单上方） */
const expectTall = (g, label) => {
  expect(g.display, label + ' 竖卡不是网格').not.toBe('grid');
  expect(Math.abs(g.w - 400), label + ' 竖卡宽 400').toBeLessThan(0.6);
  expect(Math.abs(g.brand.x - g.body.x), label + ' 单列：标题与表单左对齐').toBeLessThan(1);
  expect(g.brand.b, label + ' 单列：标题在表单上方').toBeLessThanOrEqual(g.body.y + 1);
  expect(g.mark, label + ' 竖卡不显示卡内站标').toBe('none');
};

const WIDE = [
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
];
const TALL = [
  { name: '980×1800 手机桌面模式', vp: { width: 980, height: 1800 }, mobile: true },
  { name: '1023×800', vp: { width: 1023, height: 800 } },
  { name: '1024×500 高度不足', vp: { width: 1024, height: 500 } },
  { name: '1024×1366 竖屏平板', vp: { width: 1024, height: 1366 }, touch: true },
];

for (const vp of WIDE) {
  test.describe(`横卡 ${vp.width}×${vp.height}`, () => {
    test.use({ viewport: vp });
    test.beforeEach(async ({ page }) => {
      await blockExternalRequests(page);
      await page.addInitScript(() => { try { localStorage.setItem('sgx-lang', 'zh'); } catch (e) {} });
      const st = await gateway(page, ADMIN);
      await identity(page, st);
    });

    test('横卡：宽 720–800、左右 1 : 2、高 ≥ 360、中心 35%–50%；/admin/ 与日刻管理页一致', async ({ page }) => {
      const got = {};
      for (const url of URLS) {
        await gotoLogin(page, url);
        const g = (got[url] = await measure(page));
        expectWide(g, url);
        expect(g.frac, url + ' 卡片中心在顶栏下方区域 35%–50%').toBeGreaterThanOrEqual(0.35);
        expect(g.frac, url + ' 卡片中心在顶栏下方区域 35%–50%').toBeLessThanOrEqual(0.5);
        expect(Math.abs(g.x + g.w / 2 - g.vw / 2), url + ' 水平居中').toBeLessThan(2);
        expect(g.bottom, url + ' 在视口里').toBeLessThanOrEqual(g.vh);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      }
      expect(Math.abs(got['/zh/admin/daymark/'].h - got['/zh/admin/'].h)).toBeLessThan(2);
      expect(Math.abs(got['/zh/admin/daymark/'].w - got['/zh/admin/'].w)).toBeLessThan(1);
    });
  });
}

for (const f of TALL) {
  test.describe(`竖卡 ${f.name}`, () => {
    test.use({ viewport: f.vp, isMobile: !!f.mobile, hasTouch: !!(f.mobile || f.touch) });
    test.beforeEach(async ({ page }) => {
      await blockExternalRequests(page);
      await page.addInitScript(() => { try { localStorage.setItem('sgx-lang', 'zh'); } catch (e) {} });
      if (f.mobile || f.touch) await coarse(page);
      const st = await gateway(page, ADMIN);
      await identity(page, st);
    });

    test('竖卡：宽 400、单列（不满足 宽 ≥1024 且横屏且高 ≥560）', async ({ page }) => {
      for (const url of URLS) {
        await gotoLogin(page, url);
        const g = await measure(page);
        expect(g.vw, url + ' 布局视口宽').toBe(f.vp.width);
        expectTall(g, url);
      }
    });
  });
}

test.describe('横卡 1280×800：Tab 顺序与四个形态', () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test.beforeEach(async ({ page }) => {
    await blockExternalRequests(page);
    await page.addInitScript(() => { try { localStorage.setItem('sgx-lang', 'zh'); } catch (e) {} });
  });

  test('Tab 顺序不变：用户名 → 密码 → 眼睛 → 登录 → Passkey → 救援', async ({ page }) => {
    const st = await gateway(page, ADMIN);
    await identity(page, st);
    for (const url of URLS) {
      await gotoLogin(page, url);
      expectWide(await measure(page), url);
      await page.locator(SEL.user).fill('styrigx');
      await page.locator(SEL.pw).fill('x');
      await expect(page.locator(SEL.go)).toBeEnabled();
      await page.locator(SEL.user).focus();
      const seen = [];
      for (let i = 0; i < 5; i++) {
        await page.keyboard.press('Tab');
        seen.push(await page.evaluate(() => {
          const a = document.activeElement;
          if (!a) return '';
          return a.id || ['data-login-eye', 'data-login-submit', 'data-login-passkey', 'data-login-to-rescue'].find((k) => a.hasAttribute(k)) || a.tagName;
        }));
      }
      expect(seen, url).toEqual(['sgx-login-pw', 'data-login-eye', 'data-login-submit', 'data-login-passkey', 'data-login-to-rescue']);
    }
  });

  test('signin / rescue / newpw：左栏标题跟着形态换，返回钮与表单在右栏', async ({ page }) => {
    const st = await gateway(page, ADMIN);
    await identity(page, st, {
      su: (b) => (b.new_password === undefined ? [403, { ok: false, error: 'account.must_change_password' }] : [200, { ok: true, user: STYRIGX() }]),
    });
    await gotoLogin(page, '/zh/admin/');
    let g = await measure(page);
    expectWide(g, 'signin');
    expect(g.h1).toBe('登录');
    expect(g.h1Box.r).toBeLessThanOrEqual(g.x + g.cols[0] + 1);

    await page.locator(SEL.toRescue).click();
    await expect(page.locator('html')).toHaveAttribute('data-sgx-login', 'rescue');
    g = await measure(page);
    expectWide(g, 'rescue');
    expect(g.view).toBe('rescue');
    expect(g.h1).toBe(await page.locator('#sgx-login-h-rescue').textContent());
    expect(g.h1).not.toBe('登录');
    expect(g.h1Box.r).toBeLessThanOrEqual(g.x + g.cols[0] + 1);
    const back = await page.locator(SEL.back).boundingBox();
    expect(back.x, '返回钮在右栏').toBeGreaterThanOrEqual(g.x + g.cols[0]);
    expect(back.y + back.height, '返回钮在右栏顶（表单上方）').toBeLessThanOrEqual(g.body.y + 1);
    await expect(page.locator(SEL.key)).toBeFocused();
    await page.locator(SEL.back).click();
    await expect(page.locator('html')).toHaveAttribute('data-sgx-login', 'signin');

    await page.locator(SEL.user).fill('styrigx');
    await page.locator(SEL.pw).fill('Otp-Example-1');
    await page.locator(SEL.go).click();
    await expect(page.locator('html')).toHaveAttribute('data-sgx-login', 'newpw');
    g = await measure(page);
    expectWide(g, 'newpw');
    expect(g.h1).toBe('设新密码');
    expect(g.h1Box.r).toBeLessThanOrEqual(g.x + g.cols[0] + 1);
    for (const sel of [SEL.np1, SEL.np2]) expect((await page.locator(sel).boundingBox()).x).toBeGreaterThanOrEqual(g.x + g.cols[0]);
    /* 错误提示把卡片撑高，不挤字段（§八第 5 条） */
    await page.locator(SEL.np1).fill('short1');
    await page.locator(SEL.np2).fill('short2');
    await page.locator(SEL.np2).press('Enter');
    await expect(page.locator(SEL.npErr)).toHaveText('两次输入的密码不一致');
    const g2 = await measure(page);
    expectWide(g2, 'newpw + 错误');
    expect(g2.h).toBeGreaterThanOrEqual(g.h);
  });

  test('rescued：左栏是救援会话标题，倒计时与按钮在右栏', async ({ page }) => {
    const st = await gateway(page, ADMIN);
    await identity(page, st, { rescue: () => [200, { ok: true, user: RESCUE() }] });
    await gotoLogin(page, '/zh/admin/daymark/');
    await page.locator(SEL.toRescue).click();
    await page.locator(SEL.key).fill('k');
    await page.locator(SEL.key).press('Enter');
    await expect(page.locator('html')).toHaveAttribute('data-sgx-login', 'rescued');
    await expect(page.locator(SEL.dlg)).toHaveAttribute('open', '', { timeout: 8000 });
    await page.keyboard.press('Escape');
    await expect(page.locator(SEL.dlg)).not.toHaveAttribute('open', '');
    const g = await measure(page);
    expectWide(g, 'rescued');
    expect(g.view).toBe('rescued');
    expect(g.h1).toBe(await page.locator('#sgx-login-h-rescued').textContent());
    expect(g.h1Box.r).toBeLessThanOrEqual(g.x + g.cols[0] + 1);
    for (const sel of [SEL.left, SEL.openTerm, SEL.endRescue]) {
      const b = await page.locator(sel).boundingBox();
      expect(b.x, sel + ' 在右栏').toBeGreaterThanOrEqual(g.x + g.cols[0]);
    }
  });
});

test.describe('横屏平板 1366×1024 触屏 + 400px 键盘', () => {
  test.use({ viewport: { width: 1366, height: 1024 }, hasTouch: true });
  test.beforeEach(async ({ page }) => {
    await blockExternalRequests(page);
    await page.addInitScript(() => { try { localStorage.setItem('sgx-lang', 'zh'); } catch (e) {} });
    await coarse(page);
    /* 假的 VirtualKeyboard（同 admin-login-mobile.spec.js） */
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
    const st = await gateway(page, ADMIN);
    await identity(page, st);
  });

  test('键盘弹起：仍是横卡，卡片下沿 = 视口 − 键盘 − 12，上沿不进顶栏；收起复位', async ({ page }) => {
    const KB = 400;
    for (const url of URLS) {
      await gotoLogin(page, url);
      const g0 = await measure(page);
      expectWide(g0, url);
      await page.locator(SEL.pw).focus();
      await expect(page.locator('html')).toHaveAttribute('data-sgx-kb-lock', '');
      await page.evaluate((h) => /** @type {any} */ (window).__kb(h), KB);
      await expect(page.locator('#sgx-login')).toHaveAttribute('data-kb', '');
      await expect.poll(async () => { const g = await measure(page); return Math.round(g.vh - KB - 12 - g.bottom); }, { timeout: 5000 }).toBe(0);
      const g = await measure(page);
      expectWide(g, url + ' 键盘弹起');
      expect(Math.abs(g.h - g0.h), url + ' 600px 放得下横卡，不压缩').toBeLessThan(1);
      expect(g.top).toBeGreaterThanOrEqual(g.tb);
      expect(Math.abs(g.x + g.w / 2 - g.vw / 2), url + ' 水平居中').toBeLessThan(2);
      await page.evaluate(() => /** @type {any} */ (window).__kb(0));
      await page.evaluate(() => { const a = /** @type {HTMLElement|null} */ (document.activeElement); if (a && a.blur) a.blur(); });
      await expect(page.locator('#sgx-login')).not.toHaveAttribute('data-kb', '');
      await expect.poll(async () => Math.round((await measure(page)).top - g0.top)).toBe(0);
    }
  });
});
