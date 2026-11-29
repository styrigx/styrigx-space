// 上传页 /book/admin/ 的断点续传（book-manage，接口是真的 atlas-core 书库代码 + 内存 D1 / R2，见 _harness.mjs）：
// 页面脚本运行前设 window.__sgxBookUpload = { chunk: 1024, retryBase: 0 }（1 KB 一片、不等退避），一本约 5 KB 的书切成 6 片。
// 第 3 片一直断网 → 同一片重试用完后卡片停在「Stopped at part 2 of 6」、按钮变「续传」；网络恢复后点续传，只从第 3 片接着传（不重新 init、不重传前两片），
// 传完书进库、文件按序拼回。EPUB、PDF 各一本（本地解析走 /book/vendor/ 下的 foliate-js / pdf.js）。
import { test, expect } from '@playwright/test';
import { backend, routeBook, rows } from './_harness.mjs';
import { tinyEpub, tinyPdf } from './_fixtures.mjs';

for (const [name, make, format, mime, title] of [
  ['tiny.epub', tinyEpub, 'epub', 'application/epub+zip', 'Tiny Book'],
  ['tiny.pdf', tinyPdf, 'pdf', 'application/pdf', 'Tiny PDF'],
]) {
  test(`${format}：第 3 片断网 → 停在第 2 片、可续传；恢复后续传只补后面的片，书进库`, async ({ page }) => {
    const be = backend('keeper');
    let down = true;
    be.fault = (u) => down && u.pathname === '/book/api/admin/upload/part' && u.searchParams.get('partNumber') === '3';
    await routeBook(page, be);
    await page.addInitScript(() => { /** @type {any} */ (window).__sgxBookUpload = { chunk: 1024, retryBase: 0 }; });
    await page.goto('/book/admin/');
    await expect(page.locator('#bo-up')).toBeVisible();
    await expect(page.locator('#bo-auth')).toBeHidden();

    const bytes = make();
    const parts = Math.ceil(bytes.length / 1024);
    await page.locator('[data-bo-file]').setInputFiles({ name, mimeType: mime, buffer: Buffer.from(bytes) });
    const card = page.locator('.bo-q').first();
    await expect(card).toHaveAttribute('data-status', 'ready', { timeout: 20000 });
    /* 本地解析出的书名 / 作者填进表单 */
    await expect(card.locator('[data-f="title"]')).toHaveValue(title);
    await expect(card.locator('[data-f="author"]')).toHaveValue('Test Author');
    await card.locator('[data-qact="upload"]').click();

    await expect(card).toHaveAttribute('data-status', 'error');
    await expect(card.locator('[data-st]')).toHaveText(`Stopped at part 2 of ${parts}`);
    await expect(card.locator('[data-qact="upload"]')).toContainText('Resume');
    const tries = be.log.filter((l) => l.startsWith('POST /book/api/admin/upload/part#3'));
    expect(tries.length).toBe(5);
    expect(tries.every((l) => l.endsWith(' net'))).toBe(true);
    expect(rows(be)).toEqual([]);

    down = false;
    const mark = be.log.length;
    await card.locator('[data-qact="upload"]').click();
    await expect.poll(() => rows(be).length, { timeout: 20000 }).toBe(1);
    const after = be.log.slice(mark);
    expect(after.filter((l) => l.includes('/upload/init'))).toEqual([]);
    expect(after.filter((l) => l.includes('/upload/part')).map((l) => l.split(' ')[1].split('#')[1])).toEqual(Array.from({ length: parts - 2 }, (_, i) => String(i + 3)));
    expect(after.some((l) => l.startsWith('POST /book/api/admin/upload/complete 200'))).toBe(true);
    const [row] = rows(be);
    expect({ title: row.title, author: row.author, format: row.format, size: row.size, visibility: row.visibility }).toEqual({ title, author: 'Test Author', format, size: bytes.length, visibility: 'private' });
    const key = be.db.raw.prepare('SELECT r2_key FROM book_items WHERE id = ?').get(row.id).r2_key;
    expect(Buffer.from(be.r2.m.get(key).bytes).equals(Buffer.from(bytes))).toBe(true);
    if (format === 'pdf') expect(row.cover_key).toBe('book/covers/' + row.id + '.webp');
    expect(be.db.raw.prepare('SELECT COUNT(*) AS n FROM book_upload_sessions').get().n).toBe(0);
  });
}
