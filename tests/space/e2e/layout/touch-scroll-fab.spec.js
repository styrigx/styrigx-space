/**
 * 触屏滚动 + 右下角浮钮让位（2026-11-08 PR-A；前后台分离设计稿 v1.4 §十一第 11 条起 AI 浮钮删除，博客回到顶部挪到原浮钮基准位，照旧让页脚）：
 * - 手机从终端窗（旷野三窗 / 主页可输入终端）起划，页面照样往下滚（.sgx-term-body 纵向不再 overscroll-behavior: contain）；
 *   模态抽屉（Ctrl K）纵向仍收住，见 input.css。
 * - 滚到底时回到顶部不压 tmux 页脚（状态栏 + rss · github · x 那一行）：mountFootLift 把页脚露出的高度写到 --sgx-foot-lift，浮钮停在页脚上沿之上。
 * 手势用 CDP Input.dispatchTouchEvent 一帧一帧发（headless shell 里 synthesizeScrollGesture 的 touch 手势不滚页面），走的是浏览器真实的触摸滚动链。
 */
const { test } = require('@playwright/test');
const { blockExternalRequests, freezeTime, nextFrames, scrolledTo, expect } = require('../helpers/helpers');
const fxStatus = require('../../../fixtures/status-summary.cjs');

test.use({ viewport: { width: 412, height: 860 }, isMobile: true, hasTouch: true, colorScheme: 'dark' });

async function go(page, path, setup) {
  await blockExternalRequests(page);
  await freezeTime(page);
  /* 页面自己的 mock 要在 blockExternalRequests 之后注册（后注册的路由优先） */
  if (setup) await setup();
  if (path.indexOf('/zh/') === 0) await page.addInitScript(() => { try { localStorage.setItem('sgx-lang', 'zh'); } catch (e) {} });
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.sgx-topbar')).toBeVisible({ timeout: 15000 });
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-sgx-layout'));
}

/** 在 (x, y) 按下，往上拖 dy（手指上划 = 页面往下滚），12 帧，松手 */
async function swipeUp(page, x, y, dy) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let i = 1; i <= 12; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - (dy * i) / 12 }] });
    await nextFrames(page, 1);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

/** 把选择器命中的第 n 个终端窗挪到视口上部，返回窗里一个起划点（视口坐标） */
async function startPoint(page, sel, n) {
  const p = await page.evaluate(([s, i]) => {
    const el = document.querySelectorAll(s)[i];
    const r0 = el.getBoundingClientRect();
    /* 留出至少 200px 还能往下滚的余量（窗靠近页底时就不把它挪到顶上，起划点落在窗里偏下的位置） */
    const max = document.documentElement.scrollHeight - window.innerHeight;
    window.scrollTo(0, Math.max(0, Math.min(window.scrollY + r0.top - 140, max - 200)));
    const r = el.getBoundingClientRect();
    const top = Math.max(r.top, 80);
    const bot = Math.min(r.bottom, window.innerHeight - 120);
    return { x: Math.round(r.left + r.width / 2), y: Math.round(top + Math.min((bot - top) / 2, 120)) };
  }, [sel, n]);
  await nextFrames(page, 2);
  /* 起划点确实落在这个终端窗里 */
  const inside = await page.evaluate(([s, i, x, y]) => {
    const hit = document.elementFromPoint(x, y);
    return !!hit && document.querySelectorAll(s)[i].contains(hit);
  }, [sel, n, p.x, p.y]);
  expect(inside, `${sel}[${n}] 起划点在窗内`).toBe(true);
  return p;
}

test.describe('触屏：从终端窗起划滚页面', () => {
  test('状态页终端窗（2026-11-12 起；原旷野 status 窗）：在窗里上划，页面 scrollY 增加', async ({ page }) => {
    /* 只剩 status 一窗后，状态没数据时页面不够一屏多：/api/status 用 fixture（同 space-status / visual），窗里有 unit 和可用率条，页面能滚 */
    await go(page, '/status/', () => page.route('**/api/status', (route) => route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify(fxStatus.envelope(fxStatus.withUsage(fxStatus.normal(), fxStatus.usage()))) })));
    await expect(page.locator('#st-units > li').first()).toBeVisible();
    const sel = '.trm-win .sgx-term-body';
    const n = await page.locator(sel).count();
    expect(n).toBeGreaterThanOrEqual(1);
    for (let i = 0; i < n; i++) {
      const p = await startPoint(page, sel, i);
      const y0 = await page.evaluate(() => window.scrollY);
      await swipeUp(page, p.x, p.y, 220);
      await expect.poll(() => page.evaluate(() => window.scrollY), { message: `窗 ${i} 上划后页面要滚` }).toBeGreaterThan(y0 + 60);
    }
  });

  test('主页首屏 about 卡（v5 S7，原可输入终端的位置）：上划直接滚页面', async ({ page }) => {
    await go(page, '/');
    const sel = '#about .sgx-term-body';
    await expect(page.locator(sel)).toBeVisible();
    const p = await startPoint(page, sel, 0);
    const y0 = await page.evaluate(() => window.scrollY);
    await swipeUp(page, p.x, p.y, 220);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(y0 + 60);
  });
});

const ARTICLE = '/blog/zh/post/2026-10-11-agent-collaboration-whitepaper-v2/';
const TOP = '[data-scroll-top-button]';

test.describe('回到顶部（原 AI 浮钮基准位）给页脚让位', () => {
  test('滚到底：回到顶部不压页脚状态栏和链接行（博客文章页）', async ({ page }) => {
    await go(page, ARTICLE);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await scrolledTo(page);
    await nextFrames(page, 3);
    await expect.poll(() => page.locator(TOP).evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
    const g = await page.evaluate((sel) => {
      const fab = document.querySelector(sel).getBoundingClientRect();
      const foot = document.querySelector('.sgx-foot').getBoundingClientRect();
      const bar = document.querySelector('.sgx-foot-bar').getBoundingClientRect();
      const links = document.querySelector('.sgx-foot-links').getBoundingClientRect();
      return { fabB: fab.bottom, footT: foot.top, barT: bar.top, linksT: links.top, vh: window.innerHeight };
    }, TOP);
    expect(g.footT, '页脚已滚进视口').toBeLessThan(g.vh);
    expect(g.fabB, '回到顶部下沿在页脚上沿之上').toBeLessThanOrEqual(g.footT + 0.5);
    expect(g.fabB).toBeLessThanOrEqual(g.barT + 0.5);
    expect(g.fabB).toBeLessThanOrEqual(g.linksT + 0.5);
  });

  test('页脚不在视口时回到顶部在基准位置（离底 28px、右 16px，手机）；没有 AI 浮钮', async ({ page }) => {
    await go(page, ARTICLE);
    await page.evaluate(() => window.scrollTo(0, 600));
    await scrolledTo(page, 600);
    await nextFrames(page, 3);
    const g = await page.locator(TOP).evaluate((el) => { const cs = getComputedStyle(el); return { b: parseFloat(cs.bottom), r: parseFloat(cs.right), lift: cs.getPropertyValue('--sgx-foot-lift').trim() }; });
    expect(g.lift === '' || g.lift === '0px').toBe(true);
    expect(Math.abs(g.b - 28)).toBeLessThanOrEqual(1);
    expect(Math.abs(g.r - 16)).toBeLessThanOrEqual(1);
    await expect(page.locator('.sgx-tb-ai')).toHaveCount(0);
  });
});
