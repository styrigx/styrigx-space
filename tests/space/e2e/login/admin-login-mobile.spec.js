/**
 * 管理页 GUI 登录 · 三画幅（管理页 GUI 登录设计稿 v1.1 §三、§九第 11 条；login 套件，生产构建）。取代锁屏终端时代的 lock-mobile.spec.js（§七）。
 * - 412×915 触屏、1024×1366 触屏（竖屏平板，竖卡）：卡片约 400px 定宽居中、在视口里、手机留页边距；1280×800 是横卡（720–800 宽，admin-login-wide.spec.js）
 * - 触屏首帧不自动聚焦、不弹键盘；精确指针聚焦用户名
 * - 触屏输入框字号 ≥ 16px（聚焦不放大页面）；html touch-action = manipulation（不触发双击放大）
 * - 手机：卡片在顶栏下方区域垂直居中略偏上（终端触屏附加键设计稿 v1.2 §十一之二第 2 条）
 * - 平板 / 桌面：登录卡按内容高、在顶栏下方区域竖直居中略偏上（同手机；不再撑满区块 / 贴着正文顶）
 * v1.2 §十二 起 /zh/admin/、/zh/admin/daymark/ 都被网关替身送到独立登录页再量（gotoLogin 断言落在登录页；12.12「断言跳转后再量几何」），两条入口量的是同一张登录页
 * - 软键盘（假的 VirtualKeyboard，同稿第 1 条，与终端窗口同一条几何）：聚焦锁滚动，卡片下沿停在 min(键盘上沿, 可视区底) − 12px、上沿不进顶栏；
 *   键盘很高时压缩、卡片自己滚；可视区缩小跟可视区底；收起 / 失焦复位。e2e 只做回归，键盘体验以真机为准
 */
const { test } = require('@playwright/test');
const { blockExternalRequests, expect } = require('../helpers/helpers');
const { SEL, gateway, identity, gotoLogin } = require('../helpers/admin-login.cjs');

const ADMIN = /^\/(?:zh\/)?admin\//;
const FRAMES = [
  { name: '412×915 触屏', vp: { width: 412, height: 915 }, touch: true },
  { name: '1024×1366 触屏', vp: { width: 1024, height: 1366 }, touch: true },
  /* 1280×800 是宽屏横卡（登录卡宽屏横卡设计稿 v1.1：宽 ≥1024 且横屏且高 ≥560）；横卡的尺寸 / 栏比 / 形态在 admin-login-wide.spec.js */
  { name: '1280×800', vp: { width: 1280, height: 800 }, touch: false, wide: true },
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

    test('卡片布局：竖卡约 400px 定宽（横卡 720–800）、在视口里居中、留页边距；首帧聚焦按指针', async ({ page }) => {
      for (const url of ['/zh/admin/', '/zh/admin/daymark/']) {
        await gotoLogin(page, url);
        const r = await page.locator('#sgx-login .sgx-login-card').boundingBox();
        const vw = f.vp.width;
        if (f.wide) {
          expect(r.width).toBeGreaterThanOrEqual(719.5);
          expect(r.width).toBeLessThanOrEqual(800.5);
        } else expect(r.width).toBeLessThanOrEqual(400.5);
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

    if (f.vp.width >= 600) {
      test('平板 / 桌面：/admin/ 与日刻管理页登录卡按内容高（不撑满区块）、在顶栏下方区域竖直居中略偏上（同手机）', async ({ page }) => {
        /* 曾经：日刻管理页的登录区块是 <body> 里 flex:1 撑满的一块，因 align-items: stretch 把卡片拉成全高长条；/admin/ 的卡片在 <main> 里，
           平板 / 桌面贴着正文顶（#586 一并修）。v1.2 §十二 起两条入口都落到独立登录页（卡片在 <main> 里），这里守住同一条规则。
           - 卡片高 = 内容高（两页同高）
           - 区块撑满顶栏与页脚之间（区块 → 外层逐层撑到父元素内容框底，最外层底 = 页脚外边距顶），卡片在区块内容框里竖直居中
           - 卡片中心落在顶栏下沿到视口底这一段的 35%–50%（同手机，略偏上） */
        const card = (page) => page.evaluate(() => {
          const c = document.querySelector('#sgx-login .sgx-login-card');
          const r = c.getBoundingClientRect();
          const cs = getComputedStyle(c);
          let bottom = r.top + parseFloat(cs.borderTopWidth) + parseFloat(cs.paddingTop);
          for (const k of c.children) {
            if (getComputedStyle(k).display === 'none') continue;
            bottom = Math.max(bottom, k.getBoundingClientRect().bottom + parseFloat(getComputedStyle(k).marginBottom));
          }
          const gap = r.bottom - bottom - parseFloat(cs.paddingBottom) - parseFloat(cs.borderBottomWidth);
          const sec = document.getElementById('sgx-login');
          const sr = sec.getBoundingClientRect();
          const ss = getComputedStyle(sec);
          const centre = (r.top - (sr.top + parseFloat(ss.paddingTop))) - ((sr.bottom - parseFloat(ss.paddingBottom)) - r.bottom);
          let fill = 0;
          let e = sec;
          while (e.parentElement !== document.body) {
            const p = e.parentElement;
            fill = Math.max(fill, Math.abs(e.getBoundingClientRect().bottom - (p.getBoundingClientRect().bottom - parseFloat(getComputedStyle(p).paddingBottom))));
            e = p;
          }
          const foot = document.querySelector('body > footer');
          fill = Math.max(fill, Math.abs(e.getBoundingClientRect().bottom - (foot ? foot.getBoundingClientRect().top - parseFloat(getComputedStyle(foot).marginTop) : innerHeight)));
          return { h: r.height, cy: r.top + r.height / 2, gap, centre, fill, tb: document.querySelector('.sgx-topbar').getBoundingClientRect().bottom, vh: innerHeight };
        });
        const got = {};
        for (const url of ['/zh/admin/', '/zh/admin/daymark/']) {
          await gotoLogin(page, url);
          const g = (got[url] = await card(page));
          /* 横卡是网格（左右栏 + 上下留白行、最小 360），卡高 = 内容高这条只对竖卡；横卡的高在 admin-login-wide.spec.js */
          if (!f.wide) expect(Math.abs(g.gap), url + ' 卡片高 = 内容高').toBeLessThan(2);
          expect(g.fill, url + ' 区块撑满顶栏与页脚之间').toBeLessThan(2);
          expect(Math.abs(g.centre), url + ' 卡片在区块里竖直居中').toBeLessThan(2);
          const frac = (g.cy - g.tb) / (g.vh - g.tb);
          expect(frac, url + ' 卡片中心在顶栏下方区域 35%–50%').toBeGreaterThanOrEqual(0.35);
          expect(frac, url + ' 卡片中心在顶栏下方区域 35%–50%').toBeLessThanOrEqual(0.5);
        }
        expect(Math.abs(got['/zh/admin/daymark/'].h - got['/zh/admin/'].h)).toBeLessThan(2);
      });
    }

    if (!f.touch) return;

    test('触屏：输入框字号 ≥ 16px，不触发双击放大', async ({ page }) => {
      await gotoLogin(page, '/zh/admin/');
      expect(await page.evaluate(() => getComputedStyle(document.documentElement).touchAction)).toBe('manipulation');
      const sizes = await page.evaluate(() => Array.from(document.querySelectorAll('#sgx-login input:not([readonly])'))
        .map((el) => parseFloat(getComputedStyle(el).fontSize)));
      expect(sizes.length).toBeGreaterThanOrEqual(3);
      for (const s of sizes) expect(s).toBeGreaterThanOrEqual(16);
    });

    if (f.vp.width < 600) {
      test('手机：卡片在顶栏下方区域垂直居中略偏上（中心落在该区域 35%–50%）', async ({ page }) => {
        /* 终端触屏附加键设计稿 v1.2 §十一之二第 2 条（同 Komari）；平板与桌面定宽居中不变 */
        for (const url of ['/zh/admin/', '/zh/admin/daymark/']) {
          await gotoLogin(page, url);
          const g = await page.evaluate(() => {
            const c = document.querySelector('#sgx-login .sgx-login-card').getBoundingClientRect();
            return { tb: document.querySelector('.sgx-topbar').getBoundingClientRect().bottom, vh: innerHeight, cy: c.top + c.height / 2 };
          });
          const frac = (g.cy - g.tb) / (g.vh - g.tb);
          expect(frac, url).toBeGreaterThanOrEqual(0.35);
          expect(frac, url).toBeLessThanOrEqual(0.5);
        }
      });
    }

    /* 软键盘（终端触屏附加键设计稿 v1.2 §十一之二第 1 条：与终端窗口同一条键盘几何，term/view/kb-geometry.js）：
       聚焦起锁住页面滚动（<html data-sgx-kb-lock>）；卡片下沿停在 min(键盘上沿, 可视区底) − 12px，上沿不进顶栏；抬不够压缩上方留白、卡片自己滚；收起 / 失焦全部恢复。
       假的 VirtualKeyboard API（ui/vk.js 优先用它）；e2e 只做回归，键盘体验以真机为准 */
    const fakeVk = (page) => page.addInitScript(() => {
      const vk = new EventTarget();
      Object.defineProperty(vk, 'overlaysContent', { value: false, writable: true });
      /** @type {any} */ (vk).boundingRect = { height: 0, y: 0, top: 0 };
      Object.defineProperty(navigator, 'virtualKeyboard', { value: vk, configurable: true });
      /** @type {any} */ (window).__kb = (h) => {
        /** @type {any} */ (vk).boundingRect = { height: h, y: innerHeight - h, top: innerHeight - h };
        vk.dispatchEvent(new Event('geometrychange'));
      };
    });
    const geo = (page) => page.evaluate(() => {
      const c = document.querySelector('#sgx-login .sgx-login-card').getBoundingClientRect();
      const a = document.activeElement && document.activeElement.getBoundingClientRect();
      return { vh: innerHeight, top: c.top, bottom: c.bottom, tb: document.querySelector('.sgx-topbar').getBoundingClientRect().bottom,
        lock: document.documentElement.hasAttribute('data-sgx-kb-lock'), sy: scrollY, aTop: a ? a.top : -1, aBottom: a ? a.bottom : -1 };
    });

    test('软键盘弹起：卡片下沿 = 视口高 − 键盘 − 12、上沿不进顶栏；聚焦时锁滚动（data-sgx-kb-lock），失焦清掉、复位', async ({ page }) => {
      await fakeVk(page);
      await gotoLogin(page, '/zh/admin/');
      const r0 = await page.locator('#sgx-login .sgx-login-card').boundingBox();
      /* 键盘刚好盖住卡片下沿 40px */
      const kb = Math.round(f.vp.height - (r0.y + r0.height) + 40);
      await page.locator(SEL.pw).focus();
      await expect(page.locator('html')).toHaveAttribute('data-sgx-kb-lock', '');
      await page.evaluate((h) => /** @type {any} */ (window).__kb(h), kb);
      await expect.poll(async () => { const g = await geo(page); return Math.round(g.vh - kb - 12 - g.bottom); }, { timeout: 5000 }).toBe(0);
      const g = await geo(page);
      expect(g.top).toBeGreaterThanOrEqual(g.tb);
      expect(g.lock).toBe(true);
      expect(g.sy).toBe(0);
      expect(g.aBottom).toBeLessThanOrEqual(g.bottom);
      /* 焦点在卡片里换输入框：不解锁 */
      await page.locator(SEL.user).focus();
      expect((await geo(page)).lock).toBe(true);
      /* 收起 + 失焦：全部恢复 */
      await page.evaluate(() => /** @type {any} */ (window).__kb(0));
      await page.evaluate(() => { const a = /** @type {HTMLElement|null} */ (document.activeElement); if (a && a.blur) a.blur(); });
      await expect(page.locator('html')).not.toHaveAttribute('data-sgx-kb-lock', '');
      await expect(page.locator('#sgx-login')).not.toHaveAttribute('data-kb', '');
      await expect.poll(async () => Math.round((await page.locator('#sgx-login .sgx-login-card').boundingBox()).y - r0.y)).toBe(0);
    });

    test('软键盘很高：卡片上沿停在顶栏下方、下沿仍在键盘上方 12px，卡片自己滚、聚焦的输入框露出来；页面不滚', async ({ page }) => {
      await fakeVk(page);
      await gotoLogin(page, '/zh/admin/');
      const r0 = await page.locator('#sgx-login .sgx-login-card').boundingBox();
      const tb = await page.evaluate(() => document.querySelector('.sgx-topbar').getBoundingClientRect().bottom);
      /* 键盘上沿到顶栏下沿只剩卡片高度的一半多一点 */
      const kb = Math.round(f.vp.height - tb - r0.height * 0.6);
      await page.locator(SEL.pw).focus();
      await page.evaluate((h) => /** @type {any} */ (window).__kb(h), kb);
      await expect.poll(async () => { const g = await geo(page); return Math.round(g.vh - kb - 12 - g.bottom); }, { timeout: 5000 }).toBe(0);
      const g = await geo(page);
      expect(g.top).toBeGreaterThanOrEqual(g.tb);
      expect(g.bottom - g.top).toBeLessThan(r0.height - 1);
      expect(await page.evaluate(() => { const c = document.querySelector('#sgx-login .sgx-login-card'); return c.scrollHeight > c.clientHeight; })).toBe(true);
      expect(g.aTop).toBeGreaterThanOrEqual(g.top - 1);
      expect(g.aBottom).toBeLessThanOrEqual(g.bottom + 1);
      expect(g.sy).toBe(0);
      expect(g.lock).toBe(true);
      await page.evaluate(() => /** @type {any} */ (window).__kb(0));
      await page.evaluate(() => { const a = /** @type {HTMLElement|null} */ (document.activeElement); if (a && a.blur) a.blur(); });
      await expect(page.locator('html')).not.toHaveAttribute('data-sgx-kb-lock', '');
    });

    test('可视区比键盘上沿还小（只发 visualViewport resize）：卡片下沿跟着可视区底 − 12', async ({ page }) => {
      await fakeVk(page);
      await gotoLogin(page, '/zh/admin/');
      const r0 = await page.locator('#sgx-login .sgx-login-card').boundingBox();
      const kb = Math.round(f.vp.height - (r0.y + r0.height) + 20);
      await page.locator(SEL.pw).focus();
      await page.evaluate((h) => /** @type {any} */ (window).__kb(h), kb);
      await expect(page.locator('#sgx-login')).toHaveAttribute('data-kb', '');
      const shrink = kb + 60;
      await page.evaluate((s) => {
        const vv = window.visualViewport;
        Object.defineProperty(vv, 'height', { configurable: true, get: () => window.innerHeight - s });
        vv.dispatchEvent(new Event('resize'));
      }, shrink);
      await expect.poll(async () => { const g = await geo(page); return Math.round(g.vh - shrink - 12 - g.bottom); }, { timeout: 5000 }).toBe(0);
      const g = await geo(page);
      expect(g.top).toBeGreaterThanOrEqual(g.tb);
      expect(g.sy).toBe(0);
    });
  });
}

/* #585 重开（Gray 2026-12-12 20:04 三星真机录屏）：
   1) 「桌面版网页」：布局宽 980、页面缩到 visualViewport.scale≈0.37。VirtualKeyboard 的 boundingRect 是 DIP（Chromium 只除浏览器缩放、不除页面缩放），
      以前原样当 CSS px 用，键盘只算到实际的 37%，下沿锚定的卡片整张落在键盘后面（录屏 4.1s 卡片消失）；ui/vk.js 现在除以 scale。
   2) 键盘高度短暂报 0 又回来（推断：Samsung Pass 建议条 / 键盘重排）：不切回流内、不失焦，卡片不来回跳（录屏 2.0–3.1s）。
   3) 键盘弹着时不再逐个 scroll 事件 scrollTo 钉回（推断：和三星「滚到焦点」轮流写滚动位置 → 来回跳、双重影，录屏 11.3–12.3s）；收尾滚回一次。
   e2e 只证明几何算对了；重影是否消失只能真机逐帧验收 */
test.describe('#585 重开：桌面版网页（980 布局宽、scale 0.367）与键盘抖动', () => {
  const S = 0.367;
  const DESK = { width: 980, height: Math.round(780 / S) };
  const touchInit = (page, scale) => page.addInitScript((s) => {
    try { localStorage.setItem('sgx-lang', 'zh'); } catch (e) {}
    const mm = window.matchMedia.bind(window);
    const noop = () => {};
    const fake = (q, m) => ({ matches: m, media: q, onchange: null, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop });
    window.matchMedia = (q) => (/pointer:\s*coarse/.test(q) ? fake(q, true) : /pointer:\s*fine/.test(q) ? fake(q, false) : mm(q));
    if (s !== 1) Object.defineProperty(window.visualViewport, 'scale', { configurable: true, get: () => s });
    const vk = new EventTarget();
    Object.defineProperty(vk, 'overlaysContent', { value: false, writable: true });
    /** @type {any} */ (vk).boundingRect = { height: 0, y: 0, top: 0 };
    Object.defineProperty(navigator, 'virtualKeyboard', { value: vk, configurable: true });
    /* h 是 DIP（真机 boundingRect 的单位），overlaysContent 时可视区不缩 */
    /** @type {any} */ (window).__kb = (h) => {
      /** @type {any} */ (vk).boundingRect = { height: h, y: innerHeight - h, top: innerHeight - h };
      vk.dispatchEvent(new Event('geometrychange'));
    };
  }, scale);
  const card = (page) => page.evaluate(() => {
    const c = document.querySelector('#sgx-login .sgx-login-card').getBoundingClientRect();
    return { vh: innerHeight, top: c.top, bottom: c.bottom, kb: document.querySelector('#sgx-login').hasAttribute('data-kb'), sy: scrollY,
      focused: !!(document.activeElement && document.activeElement.id === 'sgx-login-user') };
  });

  test.describe('桌面版网页', () => {
    test.use({ viewport: DESK, isMobile: false, hasTouch: true });
    test('键盘 300 DIP = 817 CSS px：卡片整张在键盘上沿上方 12px，不落到键盘后面', async ({ page }) => {
      await blockExternalRequests(page);
      await touchInit(page, S);
      const st = await gateway(page, ADMIN);
      await identity(page, st);
      await gotoLogin(page, '/zh/admin/');
      await page.locator(SEL.user).focus();
      const dip = 300;
      await page.evaluate((h) => /** @type {any} */ (window).__kb(h), dip);
      await expect(page.locator('#sgx-login')).toHaveAttribute('data-kb', '');
      const kbTop = DESK.height - dip / S;
      await expect.poll(async () => Math.round(kbTop - 12 - (await card(page)).bottom), { timeout: 5000 }).toBeLessThanOrEqual(1);
      const g = await card(page);
      expect(Math.abs(kbTop - 12 - g.bottom)).toBeLessThanOrEqual(1);
      expect(g.top).toBeGreaterThan(0);
      expect(g.bottom).toBeLessThan(kbTop);
      expect(g.sy).toBe(0);
    });
  });

  test.describe('手机网页 412×915', () => {
    test.use({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true });
    test('键盘高度短暂报 0 又回来：不切回流内、不失焦；持续报 0 才收起、交出焦点', async ({ page }) => {
      await blockExternalRequests(page);
      await touchInit(page, 1);
      const st = await gateway(page, ADMIN);
      await identity(page, st);
      await gotoLogin(page, '/zh/admin/');
      await page.locator(SEL.user).focus();
      await page.evaluate(() => /** @type {any} */ (window).__kb(320));
      await expect(page.locator('#sgx-login')).toHaveAttribute('data-kb', '');
      const b0 = (await card(page)).bottom;
      /* 0 → 40ms 后回来（同一帧序列里读几何：一次也不该回到流内） */
      const seen = await page.evaluate(() => new Promise((res) => {
        const root = document.querySelector('#sgx-login');
        let dropped = false;
        const mo = new MutationObserver(() => { if (!root.hasAttribute('data-kb')) dropped = true; });
        mo.observe(root, { attributes: true, attributeFilter: ['data-kb'] });
        /** @type {any} */ (window).__kb(0);
        setTimeout(() => { /** @type {any} */ (window).__kb(320); setTimeout(() => { mo.disconnect(); res(dropped); }, 300); }, 40);
      }));
      expect(seen).toBe(false);
      const g = await card(page);
      expect(g.kb).toBe(true);
      expect(g.focused).toBe(true);
      expect(Math.round(g.bottom - b0)).toBe(0);
      /* 真收起：交出焦点、复位 */
      await page.evaluate(() => /** @type {any} */ (window).__kb(0));
      await expect(page.locator('#sgx-login')).not.toHaveAttribute('data-kb', '', { timeout: 3000 });
      expect((await card(page)).focused).toBe(false);
      await expect(page.locator('html')).not.toHaveAttribute('data-sgx-kb-lock', '');
    });

    test('键盘弹着时页面被滚动（浏览器滚到焦点）：不逐帧 scrollTo 钉回；卡片 fixed 不动；收尾滚回聚焦前的位置', async ({ page }) => {
      await blockExternalRequests(page);
      await touchInit(page, 1);
      const st = await gateway(page, ADMIN);
      await identity(page, st);
      await gotoLogin(page, '/zh/admin/');
      /* 页面要能滚：正文底部垫高 */
      await page.evaluate(() => { const d = document.createElement('div'); d.style.height = '1200px'; document.body.appendChild(d); });
      await page.locator(SEL.user).focus();
      await page.evaluate(() => /** @type {any} */ (window).__kb(320));
      await expect(page.locator('#sgx-login')).toHaveAttribute('data-kb', '');
      const b0 = (await card(page)).bottom;
      const calls = await page.evaluate(() => new Promise((res) => {
        let n = 0;
        const orig = window.scrollTo.bind(window);
        /** @type {any} */ (window).scrollTo = (...a) => { n++; return orig(...a); };
        document.documentElement.scrollTop = 200;
        setTimeout(() => res(n), 300);
      }));
      expect(calls).toBe(0);
      expect(Math.round((await card(page)).bottom - b0)).toBe(0);
      await page.evaluate(() => { const a = /** @type {HTMLElement|null} */ (document.activeElement); if (a && a.blur) a.blur(); });
      await expect(page.locator('html')).not.toHaveAttribute('data-sgx-kb-lock', '');
      await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
    });
  });
});
