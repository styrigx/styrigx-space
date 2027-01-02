// 书架 /book/ 与上传页 /book/admin/ 的权限两档（接口是真的 atlas 书库代码，见 _harness.mjs）：
// - 空书架：访客只有一句提示，没有上传入口；有 book-manage 的多一条「上传第一本书」。
// - 访客只看到公开书，详情里只有「开始阅读」，没有任何管理项；上传页只显示提示、没有选文件区。
// - book-manage：详情里改公开 / 放进书单直接写库；删除要在确认框里再点一次。
import { test, expect } from '@playwright/test';
import { backend, routeBook, seedBook, UUID } from './_harness.mjs';

test('空书架（访客）：提示书架是空的；没有上传 / 补封面命令、没有「在读」tab 和阅读状态 chips', async ({ page }) => {
  const be = backend(null);
  await routeBook(page, be);
  await page.goto('/book/');
  await expect(page.locator('#bo-empty')).toBeVisible();
  await expect(page.locator('#bo-empty-text')).toHaveText('The shelf is empty.');
  await expect(page.locator('#bo-empty-cta')).toBeHidden();
  await expect(page.locator('#bo-upload')).toBeHidden();
  await expect(page.locator('#bo-backfill')).toBeHidden();
  await expect(page.locator('[data-bo-group="reading"]')).toBeHidden();
  await expect(page.locator('[data-bo-status="unread"]')).toBeHidden();
  await expect(page.locator('#bo-grid')).toBeHidden();
  await expect(page.locator('#bo-loading')).toBeHidden();
});

test('空书架（book-manage）：多出上传 / 补封面命令和「上传第一本书」，链到本语言的上传页', async ({ page }) => {
  const be = backend('keeper');
  await routeBook(page, be);
  await page.goto('/book/zh/');
  await expect(page.locator('#bo-empty')).toBeVisible();
  await expect(page.locator('#bo-empty-cta')).toBeVisible();
  await expect(page.locator('#bo-empty-cta')).toHaveAttribute('href', '/book/zh/admin/');
  await expect(page.locator('#bo-upload')).toBeVisible();
  await expect(page.locator('#bo-backfill')).toBeVisible();
});

test('访客：只看到公开书；详情只有「开始阅读」（链到阅读器 ?id=），没有公开开关、换封面、编辑、删除；上传页没有选文件区', async ({ page }) => {
  const be = backend(null);
  const pub = await seedBook(be, 1, { title: 'Public Book', author: 'Ann', visibility: 'public', cover: false });
  await seedBook(be, 2, { title: 'Secret Book', visibility: 'private', cover: false });
  await routeBook(page, be);
  await page.goto('/book/');
  await expect(page.locator('#bo-grid [data-bo-book]')).toHaveCount(1);
  await expect(page.locator('#bo-grid')).toContainText('Public Book');
  await expect(page.locator('#bo-grid')).not.toContainText('Secret Book');
  await expect(page.locator('[data-bo-n="all"]')).toHaveText('1');
  await page.locator('#bo-grid [data-bo-book]').first().click();
  const dlg = page.locator('#bo-detail');
  await expect(dlg).toBeVisible();
  await expect(dlg.locator('.bo-detail-t')).toHaveText('Public Book');
  await expect(dlg.locator('a.bo-go')).toHaveAttribute('href', '/book/read/?id=' + pub.id);
  await expect(dlg.locator('[data-bo-f]')).toHaveCount(0);
  await expect(dlg.locator('[data-bo-act]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dlg).toBeHidden();

  await page.goto('/book/admin/');
  await expect(page.locator('#bo-auth')).toBeVisible();
  /* 管理页 GUI 登录设计稿 v1.2 §十二 12.14 第 6 条：#bo-auth 带去登录页的链接，不带 next */
  await expect(page.locator('#bo-auth a[data-bo-login]')).toHaveAttribute('href', '/admin/login/');
  await expect(page.locator('#bo-up')).toBeHidden();
  await expect(page.locator('[data-bo-drop]')).toBeHidden();
  expect(be.log.some((l) => l.startsWith('GET /book/api/books/count 401'))).toBe(true);
});

test('筛选：grep 按书名 / 作者就地过滤，格式 chip、书单 tab；没有结果时显示提示', async ({ page }) => {
  const be = backend(null);
  await seedBook(be, 1, { title: 'Dune', author: 'Frank Herbert', format: 'epub', cover: false });
  await seedBook(be, 2, { title: 'Manual', author: 'ACME', format: 'pdf', in_shelf: true, cover: false });
  await routeBook(page, be);
  await page.goto('/book/');
  await expect(page.locator('#bo-grid [data-bo-book]')).toHaveCount(2);
  await page.locator('#bo-grep').click();
  await page.locator('#bo-q').fill('herbert');
  await expect(page.locator('#bo-grid [data-bo-book]')).toHaveCount(1);
  await page.locator('#bo-q').fill('nothing-here');
  await expect(page.locator('#bo-noresult')).toBeVisible();
  await page.locator('#bo-q').fill('');
  await page.locator('#bo-q').press('Escape');
  await expect(page.locator('#bo-grid [data-bo-book]')).toHaveCount(2);
  await page.locator('[data-bo-format="pdf"]').click();
  await expect(page.locator('#bo-grid')).toContainText('Manual');
  await expect(page.locator('#bo-grid [data-bo-book]')).toHaveCount(1);
  await page.locator('[data-bo-format="pdf"]').click();
  await page.locator('[data-bo-group="shelf"]').click();
  await expect(page.locator('#bo-grid [data-bo-book]')).toHaveCount(1);
  await expect(page.locator('[data-bo-n="shelf"]')).toHaveText('1');
  await page.locator('[data-bo-layout="list"]').click();
  await expect(page.locator('#bo-grid')).toHaveAttribute('data-layout', 'list');
});

test('book-manage：详情里打开「公开给访客」「放进书单」直接写库；删除先弹确认框，取消不删、确认才删', async ({ page }) => {
  const be = backend('keeper');
  const b = await seedBook(be, 1, { title: 'Owned', visibility: 'private', cover: false });
  await routeBook(page, be);
  await page.goto('/book/');
  await page.locator('#bo-grid [data-bo-book]').first().click();
  const dlg = page.locator('#bo-detail');
  await dlg.locator('label.bo-sw', { has: page.locator('[data-bo-f="vis"]') }).click();
  await expect.poll(() => be.db.raw.prepare('SELECT visibility FROM book_items WHERE id = ?').get(b.id).visibility).toBe('public');
  await dlg.locator('label.bo-sw', { has: page.locator('[data-bo-f="shelf"]') }).click();
  await expect.poll(() => be.db.raw.prepare('SELECT in_shelf FROM book_items WHERE id = ?').get(b.id).in_shelf).toBe(1);

  await dlg.locator('[data-bo-act="del"]').click();
  await expect(page.locator('#bo-confirm')).toBeVisible();
  await page.locator('#bo-confirm [data-bo-close]').click();
  await expect(page.locator('#bo-confirm')).toBeHidden();
  expect(be.db.raw.prepare('SELECT COUNT(*) AS n FROM book_items').get().n).toBe(1);
  await dlg.locator('[data-bo-act="del"]').click();
  await page.locator('#bo-confirm-ok').click();
  await expect.poll(() => be.db.raw.prepare('SELECT COUNT(*) AS n FROM book_items').get().n).toBe(0);
  await expect(page.locator('#bo-empty')).toBeVisible();
  await expect(page.locator('#bo-toast')).toHaveText('Book deleted.');
  expect(UUID(1)).toBe(b.id);
});
