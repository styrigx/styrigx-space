// 阅读器 CSP（设计稿 space-tasks「2026-12-01 书库阅读器 CSP 设计稿」3.3）：/book/read/ 强制 script-src 'self' + 全站内联脚本哈希。
// 头怎么来：_harness.mjs 的 routeBook 按部署产物 space/web/public/_headers 给阅读器文档响应补头（serve-static.mjs 自己不加头），
// 每个用例先断言文档响应里真的有这条强制 script-src，没生效就直接红，不会空跑。网关同路径的头与 _headers 逐字相同由单测 security-headers.test.mjs 守。
// a. EPUB、PDF 打开后，阅读器页面自己（不算 blob: 章节文档）没有 CSP 违规；
// b. 章节里带内联 <script> 的 EPUB：正文照常在 blob: iframe 里显示，脚本不执行（章节和父页面上都没有标记）；
//    对照组不补头时同一本书的脚本会执行，证明拦下它的是 CSP，而不是别的原因。
// c. 原有 EPUB / PDF 用例（reader.spec.mjs、book-visual.spec.mjs）同样经 routeBook，跑在这套头下。
import { test, expect } from '@playwright/test';
import { backend, routeBook, seedBook, pagesHeaders } from './_harness.mjs';
import { tinyEpub, tinyPdf } from './_fixtures.mjs';

const ready = (page, fmt) => expect(page.locator(`#bo-rd[data-state="ready"][data-format="${fmt}"]`)).toBeAttached({ timeout: 20000 });

/** 只在顶层文档记 securitypolicyviolation（blob: 章节文档的违规发在它自己的 document 上，本来就收不到） @param {import('@playwright/test').Page} page */
async function recordViolations(page) {
  await page.addInitScript(() => {
    if (window !== window.top) return;
    /** @type {any[]} */
    const list = [];
    Object.defineProperty(window, '__sgxCspViolations', { value: list });
    document.addEventListener('securitypolicyviolation', (e) => {
      list.push({ doc: e.documentURI, blocked: e.blockedURI, dir: e.effectiveDirective, disp: e.disposition, sample: e.sample });
    });
  });
}

/**
 * 页面自己的违规。测试站点是 http://localhost，页面里写死的 https://styrigx.com/…（头像等）在这里跨域，会触发 Report-Only 的 img-src / connect-src 报告；
 * 线上同源（'self'），不算。强制（enforce）的违规一条都不放过。
 * @param {import('@playwright/test').Page} page
 */
async function pageViolations(page) {
  const all = await page.evaluate(() => /** @type {any} */ (window).__sgxCspViolations || []);
  return all.filter((v) => !String(v.doc).startsWith('blob:') && !(v.disp === 'report' && String(v.blocked).startsWith('https://styrigx.com/')));
}

/** 文档响应里的强制 CSP 必须是 _headers 给阅读器的那条（含 script-src） @param {import('@playwright/test').Response|null} res @param {string} pathname */
function assertReaderCsp(res, pathname) {
  expect(res).not.toBeNull();
  const want = pagesHeaders(pathname)['content-security-policy'];
  expect(want).toMatch(/; script-src 'self' 'sha256-/);
  expect(want).not.toMatch(/blob:|unsafe-inline|unsafe-eval/);
  expect(res.headers()['content-security-policy']).toBe(want);
}

/** blob: 章节文档里有没有这段正文，以及章节自己 <html> 上的标记 @param {import('@playwright/test').Page} page @param {string} text */
async function chapter(page, text) {
  for (const f of page.frames()) {
    if (!f.url().startsWith('blob:')) continue;
    const r = await f.evaluate((t) => ({
      has: !!document.body && document.body.textContent.includes(t),
      mark: document.documentElement.getAttribute('data-epub-script'),
    }), text).catch(() => null);
    if (r && r.has) return r;
  }
  return null;
}

test('EPUB：阅读器在强制 script-src 下正常打开，页面自身零 CSP 违规；章节里的内联脚本不执行，正文照常显示', async ({ page }) => {
  const be = backend(null);
  const b = await seedBook(be, 21, { title: 'Script Book', format: 'epub', bytes: tinyEpub({ title: 'Script Book', script: true }), cover: false });
  await routeBook(page, be);
  await recordViolations(page);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const res = await page.goto('/book/read/?id=' + b.id);
  assertReaderCsp(res, '/book/read/');
  await ready(page, 'epub');
  await expect(page.locator('#bo-rd-title')).toHaveText('Script Book');
  await expect.poll(() => chapter(page, 'Lantern 1.'), { timeout: 20000 }).toEqual({ has: true, mark: null });
  await expect(page.locator('html')).not.toHaveAttribute('data-epub-script', /./);
  expect(await pageViolations(page)).toEqual([]);
  expect(errors).toEqual([]);
});

test('PDF（中文阅读器路径）：强制 script-src 下 pdf.js（同源 worker）照常画出来，页面自身零 CSP 违规', async ({ page }) => {
  const be = backend(null);
  const b = await seedBook(be, 22, { title: 'Tiny PDF', format: 'pdf', bytes: tinyPdf(), cover: false });
  await routeBook(page, be);
  await recordViolations(page);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const res = await page.goto('/book/zh/read/?id=' + b.id);
  assertReaderCsp(res, '/book/zh/read/');
  await ready(page, 'pdf');
  await expect(page.locator('#bo-rd-pdf .bo-pg')).toHaveCount(2);
  await expect.poll(() => page.locator('#bo-rd-pdf canvas').first().evaluate((c) => c.width)).toBeGreaterThan(0);
  expect(await pageViolations(page)).toEqual([]);
  expect(errors).toEqual([]);
});

test('对照组：不补头时同一本书的章节脚本会执行（证明上面拦下它的是 CSP）', async ({ page }) => {
  const be = backend(null);
  const b = await seedBook(be, 23, { title: 'Script Book', format: 'epub', bytes: tinyEpub({ title: 'Script Book', script: true }), cover: false });
  await routeBook(page, be, { headers: false });
  const res = await page.goto('/book/read/?id=' + b.id);
  expect(res && res.headers()['content-security-policy']).toBeUndefined();
  await ready(page, 'epub');
  await expect.poll(() => chapter(page, 'Lantern 1.'), { timeout: 20000 }).toEqual({ has: true, mark: 'ran' });
  await expect(page.locator('html')).toHaveAttribute('data-epub-script', 'ran');
});
