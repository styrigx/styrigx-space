/**
 * 管理页终端测试小工具（前后台分离设计稿 v1.4 §十一第 11 条：终端只挂在管理页 /admin/、/zh/admin/；浏览页不挂终端，旧 ?entry= / ?lock= 删了）。
 * DOM 是管理页终端：<dialog id="sgx-term"> 里的 [data-term-out]（输出区）、form[data-term-form][data-mode]（输入行状态）、#sgx-term-in（输入框）、
 * [data-term-ps]（提示符）、[data-term-pmu]（密码管理器隐藏用户名）、[data-term-hint]（输入行下面的注释 + 触屏 ^C）。
 * - gotoLockTerm(page, url)：打开管理页（默认 /zh/admin/），页面标记换成 locked（= 网关给没登录的人回的骨架），
 *   admin-gate 发 sgx:sudo → 终端打开、预填 su （不替人回车）；等终端出来；
 * - lockCmd(page, text)：在输入行输入一行并回车（命令、密码、恢复钥匙、编号都走它）；
 * - lockMode(page, mode)：等输入行进入某个状态（cmd / pick / pw / rkey / newpw / newpw2 / pkname / busy / done）；
 * - lockPick(page, key)：点选项按钮 [data-term-pick]；
 * - lastLine / badLine：终端最后一行输出 / 最后一行出错。
 */
const { expect } = require('@playwright/test');

/** 管理页入口（中文）：没登录的骨架唤起终端、预填 su  */
const ENTRY_URL = '/zh/admin/';
const SEL = Object.freeze({
  dlg: '#sgx-term',
  in: '#sgx-term-in',
  out: '#sgx-term [data-term-out]',
  form: '#sgx-term [data-term-form]',
  ps: '#sgx-term [data-term-ps]',
  pmu: '#sgx-term [data-term-pmu]',
  hint: '#sgx-term [data-term-hint]',
  title: '#sgx-term [data-term-title]',
});

/**
 * 页面标记改成 locked（网关对没登录的人回骨架时注入的那个；本地静态服务器没有网关，预览站有网关也照样盖成 locked）
 * @param {import('@playwright/test').Page} page @param {string} path
 */
async function markLocked(page, path) {
  await page.route((u) => u.pathname === path, async (route) => {
    const res = await route.fetch();
    const html = (await res.text()).replace(/<html([^>]*)>/, (m, a) => '<html' + a.replace(/\sdata-sgx-lock-session="[^"]*"/, '') + ' data-sgx-lock-session="locked">');
    await route.fulfill({ response: res, body: html, headers: { ...res.headers(), 'content-type': 'text/html; charset=utf-8' } });
  });
}

/** @param {import('@playwright/test').Page} page @param {string} [url] */
async function gotoLockTerm(page, url = ENTRY_URL) {
  const path = new URL(url, 'http://x').pathname;
  await markLocked(page, path);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await expect(page.locator(SEL.dlg)).toHaveAttribute('open', '', { timeout: 15000 });
  await expect(page.locator(SEL.in)).toBeVisible({ timeout: 15000 });
}

/** @param {import('@playwright/test').Page} page @param {string} text */
async function lockCmd(page, text) {
  const input = page.locator(SEL.in);
  await expect(input).toBeEditable({ timeout: 8000 });
  await input.fill(text);
  await input.press('Enter');
}

/** @param {import('@playwright/test').Page} page @param {string} mode */
async function lockMode(page, mode, timeout = 8000) {
  await expect(page.locator(SEL.form)).toHaveAttribute('data-mode', mode, { timeout });
}

/** @param {import('@playwright/test').Page} page @param {string} key */
async function lockPick(page, key) {
  await page.locator(SEL.out + ' [data-term-pick="' + key + '"]').last().click();
}

/** 出错行：钥匙层打的（.sgx-at-l--er）和命令表打的（.sgx-term-err） @param {import('@playwright/test').Page} page */
const badLine = (page) => page.locator(SEL.out + ' .sgx-at-l--er, ' + SEL.out + ' .sgx-term-err').last();
/** @param {import('@playwright/test').Page} page */
const lastLine = (page) => page.locator(SEL.out + ' > div').last();

module.exports = { ENTRY_URL, markLocked, SEL, gotoLockTerm, lockCmd, lockMode, lockPick, badLine, lastLine };
