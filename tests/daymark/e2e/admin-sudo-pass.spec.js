// /admin 日刻删整个专题走 GUI 通行密钥单次票（v6.5.5 第 17 条；前后台分离 v1.4 §十二第 8、9 条，Gray 2026-12-14 04:56）。
// 共用件 common/js/frame/account/identity/sudo-pass.js（window.SgxSudoPass，管理页顶栏挂）。接口与通行密钥都用替身，不碰线上。
// - 非 root 的 sudoers：sudo-challenge → navigator.credentials.get → sudo-grant {command:{DELETE, path}} 领票 → DELETE 带 X-Sgx-Sudo 只发一次
// - 取消通行密钥：toast「已取消」，sudo-grant 与 DELETE 都不发；不退回密码、不唤终端
// - 不在 sudoers：不弹通行密钥、不发 DELETE，出外壳表 errors.common.forbidden「当前用户没有这个权限」
// （root 不领票的路径在 admin.spec.js「专题：…删整个专题（root 不领票）」）
const { test, expect } = require('@playwright/test');

test.use({ locale: 'zh-CN' });

const COLS = [{ id: 'cccccccccc01', name: '晨读', intro: '', use: true, quote_ids: [] }];

/** user = whoami 的 user；cancel = 通行密钥取消 */
async function mock(page, user, opts = {}) {
  const calls = { identity: [], api: [], creds: 0 };
  await page.addInitScript(({ cancel }) => {
    window.__sgxDaymarkApi = true;
    const buf = (n) => new Uint8Array([n, n, n]).buffer;
    window.__credGets = 0;
    Object.defineProperty(navigator.credentials, 'get', {
      configurable: true,
      value: async () => {
        window.__credGets++;
        if (cancel) throw new DOMException('cancelled', 'NotAllowedError');
        return { id: 'k1', rawId: buf(1), type: 'public-key', response: { authenticatorData: buf(2), clientDataJSON: buf(3), signature: buf(4), userHandle: null } };
      },
    });
  }, { cancel: !!opts.cancel });
  await page.route('**/avatar/**', (r) => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>' }));
  await page.route('**/api/identity', (r) => {
    const b = r.request().postDataJSON() || {};
    if (b.action === 'whoami') return r.fulfill({ json: { ok: true, data: { user } } });
    calls.identity.push(b);
    if (b.action === 'sudo-challenge') return r.fulfill({ json: { ok: true, data: { cid: 'cid-1', challenge: 'AQID', rpId: 'localhost' } } });
    if (b.action === 'sudo-grant') return r.fulfill({ json: { ok: true, data: { ticket: 'T-once' } } });
    return r.fallback();
  });
  await page.route(/\/admin\/daymark\/collections\/[0-9a-f]{12}\/$/, async (r) => {
    const u = new URL(r.request().url());
    const res = await page.request.get(u.origin + u.pathname.replace(/[0-9a-f]{12}\/$/, 'new/'));
    r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: await res.text() });
  });
  await page.route('**/daymark/api/**', (r) => {
    const req = r.request();
    const path = new URL(req.url()).pathname.replace('/daymark/api', '');
    if (req.method() === 'GET') return r.fulfill({ json: { ok: true, data: path === '/collections' ? COLS : [], page: { next_cursor: null } } });
    calls.api.push({ method: req.method(), path, sudo: req.headers()['x-sgx-sudo'] || '' });
    return r.fulfill({ json: { ok: true, data: {} } });
  });
  return calls;
}

async function deleteCollection(page) {
  await page.goto('/zh/admin/daymark/collections/cccccccccc01/');
  await expect(page.locator('#c-name')).toHaveValue('晨读');
  await page.locator('#edit-del').click();
  await page.locator('#confirm-ok').click();
}

test('非 root 的 sudoers：弹一次通行密钥 → sudo-grant 领票（绑 DELETE + 路径）→ DELETE 带 X-Sgx-Sudo 只发一次 → 回列表', async ({ page }) => {
  const calls = await mock(page, { name: 'styrigx', root: false, sudoers: true, groups: ['sudoers', 'console'] });
  await deleteCollection(page);
  await expect(page).toHaveURL(/\/zh\/admin\/daymark\/#collections$/);
  expect(calls.identity.map((b) => b.action)).toEqual(['sudo-challenge', 'sudo-grant']);
  expect(calls.identity[1]).toMatchObject({ command: { method: 'DELETE', path: '/daymark/api/collections/cccccccccc01' }, cid: 'cid-1', credential: { id: 'k1', type: 'public-key' } });
  /* credential.id = k1 只可能来自替身 navigator.credentials.get（跳回列表后页面计数清零，不在这里数） */
  expect(calls.api).toEqual([{ method: 'DELETE', path: '/collections/cccccccccc01', sudo: 'T-once' }]);
});

test('取消通行密钥：toast「已取消」，sudo-grant 与 DELETE 都不发；不唤终端、没有密码框', async ({ page }) => {
  const calls = await mock(page, { name: 'styrigx', root: false, sudoers: true, groups: ['sudoers', 'console'] }, { cancel: true });
  await deleteCollection(page);
  await expect(page.locator('#bk-toast')).toHaveText('已取消');
  expect(await page.evaluate(() => window.__credGets)).toBe(1);
  expect(calls.identity.map((b) => b.action)).toEqual(['sudo-challenge']);
  expect(calls.api).toEqual([]);
  await expect(page).toHaveURL(/\/collections\/cccccccccc01\/$/);
  await expect(page.locator('#sgx-term')).not.toHaveAttribute('open', '');
  await expect(page.locator('input[type="password"]:visible')).toHaveCount(0);
});

test('不在 sudoers：不弹通行密钥、不领票、不发 DELETE，出外壳表 errors.common.forbidden「当前用户没有这个权限」', async ({ page }) => {
  const calls = await mock(page, { name: 'keeper', root: false, sudoers: false, groups: ['console'] });
  await deleteCollection(page);
  await expect(page.locator('#bk-toast')).toHaveText('当前用户没有这个权限');
  expect(await page.evaluate(() => window.__credGets)).toBe(0);
  expect(calls.identity).toEqual([]);
  expect(calls.api).toEqual([]);
});
