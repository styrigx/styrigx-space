// 阅读器 /book/read/?id=：小 EPUB（foliate-js）和小 PDF（pdf.js，worker 在 /book/vendor/pdfjs/）都能打开、翻页；
// 有 book-manage 时（v6.5.5 D4：进度路由档 = book-manage；use 组已删）进度 PUT 到 /book/api/books/<id>/progress（真的 atlas 书库代码，进度落进内存库），访客只记在本地。
import { test, expect } from '@playwright/test';
import { backend, routeBook, seedBook } from './_harness.mjs';
import { tinyEpub, tinyPdf } from './_fixtures.mjs';

const ready = (page, fmt) => expect(page.locator(`#bo-rd[data-state="ready"][data-format="${fmt}"]`)).toBeAttached({ timeout: 20000 });

test('EPUB：访客打开公开书，书名进上栏和标签页；正文是 foliate 视图；目录列出两章；→ 翻页后进度变了且只记在本地', async ({ page }) => {
  const be = backend(null);
  const b = await seedBook(be, 1, { title: 'Tiny Book', format: 'epub', bytes: tinyEpub(), cover: false });
  await routeBook(page, be);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/book/read/?id=' + b.id);
  await ready(page, 'epub');
  await expect(page.locator('#bo-rd-title')).toHaveText('Tiny Book');
  await expect(page).toHaveTitle(/^Tiny Book \| Book$/);
  await expect(page.locator('#bo-rd-epub foliate-view')).toHaveCount(1);
  await expect(page.locator('#bo-rd-findbtn')).toBeVisible();
  await expect(page.locator('footer.sgx-foot')).toHaveCount(0);
  await page.locator('#bo-rd-tocbtn').click();
  await expect(page.locator('#bo-sheet .bo-toc-it')).toHaveText(['Chapter One', 'Chapter Two']);
  await page.keyboard.press('Escape');
  const before = await page.locator('#bo-rd-slider').inputValue();
  await page.locator('#bo-rd-next').click();
  await page.locator('#bo-rd-next').click();
  await expect.poll(() => page.locator('#bo-rd-slider').inputValue()).not.toBe(before);
  await expect.poll(() => page.evaluate((id) => localStorage.getItem('sgx-book-progress-' + id), b.id)).toContain('epubcfi(');
  expect(be.log.filter((l) => l.startsWith('PUT ') && l.includes('/progress'))).toEqual([]);
  expect(errors).toEqual([]);
  /* 返回链接 = 本语言书架 */
  await expect(page.locator('#bo-rd-back')).toHaveAttribute('href', '/book/');
});

test('PDF：两页，页码框 / 共 2 页；canvas 画出来；→ 到第 2 页；book-manage 读私密书，进度 {location: 页码, percent} 写进库', async ({ page }) => {
  const be = backend('keeper');
  const b = await seedBook(be, 2, { title: 'Tiny PDF', format: 'pdf', bytes: tinyPdf(), visibility: 'private', cover: false });
  await routeBook(page, be);
  await page.goto('/book/zh/read/?id=' + b.id);
  await ready(page, 'pdf');
  await expect(page.locator('#bo-rd-total')).toHaveText('/ 2');
  await expect(page.locator('#bo-rd-pdf .bo-pg')).toHaveCount(2);
  await expect.poll(() => page.locator('#bo-rd-pdf canvas').first().evaluate((c) => c.width)).toBeGreaterThan(0);
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#bo-rd-page')).toHaveValue('2');
  await expect(page.locator('#bo-rd-pct')).toHaveText('2 / 2');
  await expect.poll(() => be.db.raw.prepare('SELECT location, percent FROM book_progress WHERE book_id = ?').get(b.id), { timeout: 15000 }).toEqual({ location: '2', percent: 100 });
  expect(be.log.some((l) => l.startsWith('GET /book/api/books/' + b.id + '/file 200'))).toBe(true);
  await expect(page.locator('#bo-rd-back')).toHaveAttribute('href', '/book/zh/');
});

test('再打开时从上次的位置接着读（book-manage；接口进度比本地新）', async ({ page }) => {
  const be = backend('keeper');
  const b = await seedBook(be, 3, { title: 'Tiny PDF', format: 'pdf', bytes: tinyPdf(), cover: false });
  be.db.raw.prepare('INSERT INTO book_progress (book_id, location, percent, updated_at) VALUES (?, ?, ?, ?)').run(b.id, '2', 100, Date.now());
  await routeBook(page, be);
  await page.goto('/book/read/?id=' + b.id);
  await ready(page, 'pdf');
  await expect(page.locator('#bo-rd-page')).toHaveValue('2');
});

test('找不到 / 没给 id：显示错误和返回书库；访客读私密书 = 找不到', async ({ page }) => {
  const be = backend(null);
  const b = await seedBook(be, 4, { visibility: 'private', cover: false });
  await routeBook(page, be);
  await page.goto('/book/read/');
  await expect(page.locator('#bo-rd-err-msg')).toHaveText('Missing book id (?id=)');
  await page.goto('/book/read/?id=' + b.id);
  await expect(page.locator('#bo-rd-err-msg')).toHaveText('Book not found');
  await expect(page.locator('#bo-rd')).toHaveAttribute('data-state', 'error');
});
