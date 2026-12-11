/**
 * AI 窗口的打开（前后台分离设计稿 v1.4 §十一第 11 条，Gray 2026-12-11 16:59–17:09）：右下角 AI 浮钮 .sgx-tb-ai 删了，顶栏 AI 按钮 .sgx-tb-ask（原 tb-chat 图标、普通顶栏按钮）打开；
 * 展开动画由「从右下浮钮展开」改为从顶部轻落 / 淡入（translateY(-12px) + 透明 → 原位），删 aiOrigin（没有 transform-origin 跟浮钮、没有 scale）；
 * 减弱动效 = 只短淡入淡出、不位移；打开不弹键盘：触屏不把焦点放进输入框，细指针放进去；关窗焦点回 AI 按钮。
 */
const { test } = require('@playwright/test');
const { blockExternalRequests, freezeTime, expect } = require('../helpers/helpers');

async function go(page, path) {
  await blockExternalRequests(page);
  await freezeTime(page);
  if (path.indexOf('/zh/') === 0) await page.addInitScript(() => { try { localStorage.setItem('sgx-lang', 'zh'); } catch (e) {} });
  await page.route('**/api/{answers,models}', (r) => r.fulfill({ status: 401, contentType: 'application/json', body: '{"ok":false,"error":{"code":"common.unauthorized"}}' }));
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.sgx-topbar')).toBeVisible({ timeout: 15000 });
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-sgx-layout'));
}
const btn = (page) => page.locator('#site-nav .sgx-tb-ask');
const ai = (page) => page.locator('#sgx-ai');
/** 点 AI 按钮，同一帧里读窗口卡片的起始状态（过渡开始前） */
async function clickAndProbe(page) {
  await page.evaluate(() => {
    const d = document.getElementById('sgx-ai');
    /** @type {any} */ (window).__aiProbe = null;
    const mo = new MutationObserver(() => {
      if (!d.hasAttribute('open') || /** @type {any} */ (window).__aiProbe) return;
      const sh = /** @type {HTMLElement} */ (d.querySelector('.sgx-qp-sheet'));
      const cs = getComputedStyle(sh);
      /** @type {any} */ (window).__aiProbe = { transform: cs.transform, origin: cs.transformOrigin, props: cs.transitionProperty };
      mo.disconnect();
    });
    mo.observe(d, { attributes: true });
  });
  await btn(page).click();
  await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).__aiProbe)).not.toBeNull();
  return page.evaluate(() => /** @type {any} */ (window).__aiProbe);
}
const idle = (page) => page.waitForFunction(() => document.getElementById('sgx-ai').getAnimations({ subtree: true }).every((a) => a.playState !== 'running' || (a.effect && a.effect.getTiming().iterations === Infinity)));

test.describe('AI 窗口从顶部轻落（§十一第 11 条）', () => {
  test('右下角 AI 浮钮没有了；顶栏 AI 按钮是普通顶栏按钮（同尺寸），打开 #sgx-ai', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await go(page, '/zh/status/');
    await expect(page.locator('.sgx-tb-ai')).toHaveCount(0);
    await expect(btn(page)).toHaveClass(/sgx-tb-btn/);
    await expect(btn(page)).toHaveAttribute('aria-controls', 'sgx-ai');
    const [a, b] = await Promise.all([btn(page).boundingBox(), page.locator('#site-nav .sgx-tb-grid').boundingBox()]);
    expect(Math.round(a.width)).toBe(Math.round(b.width));
    expect(Math.round(a.height)).toBe(Math.round(b.height));
    await btn(page).click();
    await expect(ai(page)).toHaveAttribute('data-state', 'open');
    await expect(btn(page)).toHaveAttribute('aria-expanded', 'true');
  });

  test('手机：打开过程从顶部轻落（起始 translateY 向上、没有 scale），落定后原位；Esc 关、焦点回 AI 按钮', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await go(page, '/zh/status/');
    const p = await clickAndProbe(page);
    const m = /matrix\(([^)]+)\)/.exec(p.transform);
    expect(m, '起始有位移').not.toBeNull();
    const [sx, , , sy, , ty] = m[1].split(',').map(Number);
    expect(sx).toBe(1);
    expect(sy).toBe(1);
    expect(ty).toBeLessThan(0);
    expect(p.props).toContain('transform');
    expect(p.props).toContain('opacity');
    await expect(ai(page)).toHaveAttribute('data-state', 'open');
    await idle(page);
    expect(await ai(page).locator('.sgx-qp-sheet').evaluate((el) => getComputedStyle(el).transform + ' ' + getComputedStyle(el).opacity)).toBe('none 1');
    await page.keyboard.press('Escape');
    await expect(ai(page)).toBeHidden();
    await expect(btn(page)).toBeFocused();
    await expect(btn(page)).toHaveAttribute('aria-expanded', 'false');
  });

  test('减弱动效：不位移（transform 一直是 none），只短淡入淡出；开合照常、焦点回 AI 按钮', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await go(page, '/zh/status/');
    const p = await clickAndProbe(page);
    expect(p.transform).toBe('none');
    expect(p.props).not.toContain('transform');
    expect(p.props).toContain('opacity');
    await expect(ai(page)).toHaveAttribute('data-state', 'open');
    await idle(page);
    expect(await ai(page).locator('.sgx-qp-sheet').evaluate((el) => getComputedStyle(el).transform + ' ' + getComputedStyle(el).opacity)).toBe('none 1');
    await page.keyboard.press('Escape');
    await expect(ai(page)).toBeHidden();
    await expect(btn(page)).toBeFocused();
  });
});
