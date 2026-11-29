// 书库视觉回归：书架（有书、排版封面）、空书架（book-manage）、上传页、阅读器（EPUB）× 手机 412 / 桌面 1440（默认调色板 terra）。
// 截图开关 SHOTS：基线目录 book-visual.spec.mjs-snapshots/ 存在，或 SGX_SHOTS=1（update-snapshots.yml 生成基线时）才比对截图；
// 没有基线时只跑同一用例里的布局断言（不横向溢出、关键块可见），CI 保持绿色，不放假基线。
import { test, expect } from '@playwright/test';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { backend, routeBook, seedBook } from './_harness.mjs';
import { tinyEpub } from './_fixtures.mjs';

const SNAP_DIR = fileURLToPath(new URL('./book-visual.spec.mjs-snapshots', import.meta.url));
const SHOTS = process.env.SGX_SHOTS === '1' || existsSync(SNAP_DIR);

/** 页脚时钟、构建号、会话时长会变：截图时遮住 @param {import('@playwright/test').Page} page */
const masks = (page) => [page.locator('.sgx-foot-clock'), page.locator('.sgx-foot-ses'), page.locator('.sgx-foot-st'), page.locator('.sgx-tb-av')];

/** 不横向溢出 @param {import('@playwright/test').Page} page */
async function noOverflow(page) {
  const [sw, iw] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(sw).toBeLessThanOrEqual(iw);
}

/** @param {import('@playwright/test').Page} page @param {string} name */
async function shot(page, name) {
  if (!SHOTS) return;
  await page.evaluate(() => document.fonts.ready);
  await expect(page).toHaveScreenshot(name + '.png', { mask: masks(page), fullPage: false });
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { try { localStorage.setItem('sgx-lang', location.pathname.startsWith('/book/zh/') ? 'zh' : 'en'); } catch (e) { /* 忽略 */ } });
});

test('书架（访客，8 本公开书：最近添加条 + 网格）', async ({ page }) => {
  const be = backend(null);
  const names = ['Dune', '三体', 'The Left Hand of Darkness', 'Solaris', '银河帝国：基地', 'Neuromancer', 'Hyperion', '看不见的城市'];
  for (let i = 0; i < names.length; i++) await seedBook(be, i + 1, { title: names[i], author: i % 2 ? 'Author ' + i : '', format: i % 3 ? 'epub' : 'pdf', cover: false });
  await routeBook(page, be);
  await page.goto('/book/');
  await expect(page.locator('#bo-grid [data-bo-book]')).toHaveCount(8);
  await expect(page.locator('#bo-strip')).toBeVisible();
  await expect(page.locator('#bo-strip-h')).toHaveText('Recently added');
  await noOverflow(page);
  await shot(page, 'shelf');
});

test('空书架（book-manage，中文）', async ({ page }) => {
  const be = backend('keeper');
  await routeBook(page, be);
  await page.goto('/book/zh/');
  await expect(page.locator('#bo-empty')).toBeVisible();
  await noOverflow(page);
  await shot(page, 'shelf-empty-zh');
});

test('上传页（book-manage）', async ({ page }) => {
  const be = backend('keeper');
  await routeBook(page, be);
  await page.goto('/book/admin/');
  await expect(page.locator('[data-bo-drop]')).toBeVisible();
  await noOverflow(page);
  await shot(page, 'admin');
});

test('阅读器（EPUB）', async ({ page }) => {
  const be = backend(null);
  const b = await seedBook(be, 1, { title: 'Tiny Book', format: 'epub', bytes: tinyEpub(), cover: false });
  await routeBook(page, be);
  await page.goto('/book/read/?id=' + b.id);
  await expect(page.locator('#bo-rd[data-state="ready"]')).toBeAttached({ timeout: 20000 });
  await expect(page.locator('.bo-rd-top')).toBeVisible();
  await expect(page.locator('.bo-rd-bottom')).toBeVisible();
  await noOverflow(page);
  /* 上下栏都在视口里，正文区有高度 */
  const box = await page.locator('#bo-rd-stage').boundingBox();
  expect(box && box.height).toBeGreaterThan(200);
  await page.waitForTimeout(300);
  await shot(page, 'reader-epub');
});
