// /admin 奇趣（前后台分离 v1.4 §六；§十二 U2 定案，Gray 2026-12-14 04:56）：接口和通行密钥用 page.route / 替身，不碰线上。
// - 列表 /zh/admin/curio/：「分类 / 收藏」两个标签（第 1 条）；分类行 名称 · 条数 · 状态 · use 开关 · 上移 / 下移（reorder 全量 ids）
// - 收藏标签：按分类分组（组头 = 分类名 + 状态），chips 筛选（第 6 条）；行 = 名字 · 域名 · 状态（被分组隐藏时只显示整句「被分组隐藏，打开分组后生效」，第 3 条）· use 开关
// - 开关点了立刻 PATCH {use}，失败回弹 + toast
// - 分类编辑页：中英文名 · use（新建默认关，第 2 条）；组内收藏上移 / 下移（第 7 条，links/reorder {category_id, ids}）；还有收藏时删除不可点（第 4 条：只删空分类）
// - 收藏编辑页：原编辑浮层整页 + use（新建默认关）；当场新建分类；删除要确认
// - 导入 / 导出（第 8–10 条）：root 直接发（不领票）；非 root 的 sudoers 弹一次通行密钥领单次票，带 X-Sgx-Sudo 只发一次；取消什么都不发；导入默认未公开，勾「导入为公开」才 ?use=1
// - 没登录：网关替身（tests/space/e2e/helpers/admin-login.cjs gateway()，照 janus adminPage）把人送到同语言登录页 ?next=，不取数据、不开终端（管理页 GUI 登录设计稿 v1.2 §十二 12.14 第 8 条）
// 测试构建（data-sgx-test-no-api）里 admin.js 默认不取数据：先设 window.__sgxCurioApi = true。
const { test, expect } = require('@playwright/test');
const { gateway } = require('../../space/e2e/helpers/admin-login.cjs');

test.use({ locale: 'zh-CN' });

const E = { zh: '', en: '' };
const CATS = [
  { id: '1', name: { zh: '工具', en: 'Tools' }, use: true },
  { id: '2', name: { zh: '草稿', en: 'Drafts' }, use: false },
];
const LINKS = [
  { id: '11', category_id: '1', url: 'https://example.com/a', name: { zh: '示例', en: '' }, desc: { zh: '一段简介', en: '' }, icon: '', use: true },
  { id: '12', category_id: '1', url: 'https://hidden.org/', name: { zh: '藏起来', en: '' }, desc: E, icon: '', use: false },
  { id: '13', category_id: '2', url: 'https://foo.dev/', name: { zh: '草稿里的', en: '' }, desc: E, icon: '', use: true },
];
const ROOT = { name: 'root', root: true, sudoers: false };
const SUDOER = { name: 'styrigx', root: false, sudoers: true, groups: ['sudoers', 'console', 'curio-manage'] };

/** 假接口；user = whoami 的 user；fail = 让某个写请求失败的路径片段；cancel = 通行密钥取消 */
async function mock(page, opts = {}) {
  const calls = [];
  const identity = [];
  await page.addInitScript(({ cancel }) => {
    window.__sgxCurioApi = true;
    const buf = (n) => new Uint8Array([n, n]).buffer;
    Object.defineProperty(navigator.credentials, 'get', {
      configurable: true,
      value: async () => {
        if (cancel) throw new DOMException('cancelled', 'NotAllowedError');
        return { id: 'k1', rawId: buf(1), type: 'public-key', response: { authenticatorData: buf(2), clientDataJSON: buf(3), signature: buf(4), userHandle: null } };
      },
    });
  }, { cancel: !!opts.cancel });
  await page.route('**/avatar/**', (r) => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>' }));
  await page.route('**/api/identity', (r) => {
    const b = r.request().postDataJSON() || {};
    if (b.action === 'whoami') return r.fulfill({ json: { ok: true, data: { user: opts.user || ROOT } } });
    identity.push(b);
    if (b.action === 'sudo-challenge') return r.fulfill({ json: { ok: true, data: { cid: 'cid-1', challenge: 'AQID' } } });
    if (b.action === 'sudo-grant') return r.fulfill({ json: { ok: true, data: { ticket: 'T-once' } } });
    return r.fallback();
  });
  /* 带 id 的编辑页地址（线上 _redirects 200 改写到 new/）：回 new/ 的页面 */
  await page.route(/\/admin\/curio\/(categories|links)\/[1-9][0-9]*\/$/, async (r) => {
    const u = new URL(r.request().url());
    const res = await page.request.get(u.origin + u.pathname.replace(/[0-9]+\/$/, 'new/'));
    r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: await res.text() });
  });
  await page.route('**/curio/api/**', async (r) => {
    const req = r.request();
    const u = new URL(req.url());
    const path = u.pathname.replace('/curio/api', '');
    const sudo = req.headers()['x-sgx-sudo'] || '';
    if (req.method() === 'GET' && path === '/links/export') {
      calls.push({ method: 'GET', path, search: u.search, sudo });
      return r.fulfill({ status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Disposition': 'attachment; filename="curio-bookmarks.html"' }, body: '<!DOCTYPE NETSCAPE-Bookmark-file-1>' });
    }
    if (req.method() === 'GET') {
      const data = path === '/categories' ? CATS : path === '/links' ? LINKS : null;
      return r.fulfill({ json: { ok: true, data, page: { next_cursor: null } } });
    }
    const raw = req.postData();
    let body = null;
    try { body = raw ? JSON.parse(raw) : null; } catch (e) { body = raw; }
    calls.push({ method: req.method(), path, search: u.search, body, sudo });
    if (opts.fail && path.includes(opts.fail)) return r.fulfill({ status: opts.status || 500, json: { ok: false, error: { code: opts.code || 'test.unknown' } } });
    if (path === '/links/import') return r.fulfill({ json: { ok: true, data: { found: 3, added: 2, skipped: 1, invalid: 0, categories_added: 1 } } });
    if (path === '/categories' && req.method() === 'POST') return r.fulfill({ status: 201, json: { ok: true, data: { id: '9', name: body.name, use: !!body.use } } });
    return r.fulfill({ json: { ok: true, data: body && typeof body === 'object' ? body : {} } });
  });
  return { calls, identity };
}

test('列表：「分类 / 收藏」两个标签；分类行 名称 · 条数 · 状态 · 开关；收藏按分类分组，被分组隐藏时状态只显示整句', async ({ page }) => {
  await mock(page);
  await page.goto('/zh/admin/curio/');
  await expect(page.locator('[data-adm-tab]')).toHaveText(['分类', '收藏']);
  await expect(page.locator('#adm-categories .cu-adm-title')).toHaveText(['工具', '草稿']);
  await expect(page.locator('#adm-categories .cu-adm-n')).toHaveText(['2 条', '1 条']);
  await expect(page.locator('#adm-categories .cu-adm-st')).toHaveText(['公开', '未公开']);
  await expect(page.locator('#adm-categories .cu-adm-title').first()).toHaveAttribute('href', '/zh/admin/curio/categories/1/');
  await expect(page.locator('#adm-pane-categories .sgx-cmd')).toHaveAttribute('href', '/zh/admin/curio/categories/new/');
  await page.locator('[data-adm-tab="links"]').click();
  await expect(page).toHaveURL(/#links$/);
  await expect(page.locator('#adm-links .cu-adm-group-h > span:first-child')).toHaveText(['工具', '草稿']);
  await expect(page.locator('#adm-links .cu-adm-group-h .cu-adm-st')).toHaveText(['公开', '未公开']);
  await expect(page.locator('#adm-links .cu-adm-title')).toHaveText(['示例 · example.com', '藏起来 · hidden.org', '草稿里的 · foo.dev']);
  await expect(page.locator('#adm-links .cu-adm-row .cu-adm-st')).toHaveText(['公开', '未公开', '被分组隐藏，打开分组后生效']);
  await expect(page.locator('#adm-links .cu-adm-row').nth(2).locator('.cu-adm-st, em')).toHaveCount(1); /* 不另标短状态 */
  await expect(page.locator('#adm-links input[data-use]').nth(2)).toBeEnabled();
  await expect(page.locator('#adm-links')).not.toContainText('一段简介'); /* 列表不渲染正文 */
  await expect(page.locator('#adm-links .cu-adm-title').first()).toHaveAttribute('href', '/zh/admin/curio/links/11/');
  /* chips 筛选：未公开分类只放锁图标（aria = 未公开） */
  await expect(page.locator('#adm-chips [data-chip="2"] .cu-chip-lock')).toHaveAttribute('aria-label', '未公开');
  await page.locator('#adm-chips [data-chip="2"]').click();
  await expect(page.locator('#adm-links .cu-adm-title')).toHaveText(['草稿里的 · foo.dev']);
});

test('列表：开关立刻 PATCH {use}；打开分类后组内收藏状态跟着变；失败回弹 + toast；分类上移 / 下移走 reorder（全量 ids）', async ({ page }) => {
  const { calls } = await mock(page, { fail: '/links/12' });
  await page.goto('/zh/admin/curio/');
  await page.locator('#adm-categories .cu-adm-row').nth(1).locator('.cu-adm-sw').click();
  await expect.poll(() => calls.map((c) => c.method + ' ' + c.path + ' ' + JSON.stringify(c.body))).toEqual(['PATCH /categories/2 {"use":true}']);
  await expect(page.locator('#adm-categories .cu-adm-st').nth(1)).toHaveText('公开');
  await page.locator('#adm-categories [data-move="1"]').first().click();
  await expect(page.locator('#adm-categories .cu-adm-title')).toHaveText(['草稿', '工具']);
  expect(calls[1]).toMatchObject({ method: 'POST', path: '/categories/reorder', body: { ids: ['2', '1'] } });
  await page.locator('[data-adm-tab="links"]').click();
  await expect(page.locator('#adm-links .cu-adm-row[data-id="13"] .cu-adm-st')).toHaveText('公开');
  await page.locator('#adm-links .cu-adm-row[data-id="12"] .cu-adm-sw').click();
  await expect(page.locator('#bk-toast')).toHaveText('出了点问题，请再试一次。');
  await expect(page.locator('#adm-links .cu-adm-row[data-id="12"] input[data-use]')).not.toBeChecked();
  await expect(page.locator('#adm-links .cu-adm-row[data-id="12"] .cu-adm-st')).toHaveText('未公开');
});

test('新建分类：use 默认关；没有组内收藏区、没有删除；保存回列表 toast 已保存', async ({ page }) => {
  const { calls } = await mock(page);
  await page.goto('/zh/admin/curio/categories/new/');
  await expect(page.locator('#edit-title')).toHaveText('新建分类');
  await expect(page.locator('#f-use')).not.toBeChecked();
  await expect(page.locator('#c-links-sec')).toBeHidden();
  await expect(page.locator('#edit-del')).toBeHidden();
  await page.locator('#edit-save').click();
  await expect(page.locator('#edit-err')).toHaveText('起个名字。');
  await page.locator('#c-name-zh').fill('读物');
  await page.locator('#c-name-en').fill('Reading');
  await page.locator('#edit-save').click();
  await expect(page).toHaveURL(/\/zh\/admin\/curio\/$/);
  await expect(page.locator('#bk-toast')).toHaveText('已保存');
  expect(calls[0]).toMatchObject({ method: 'POST', path: '/categories', body: { name: { zh: '读物', en: 'Reading' }, use: false } });
});

test('编辑分类：组内收藏上移 / 下移 POST /links/reorder {category_id, ids 全量}，失败回弹；还有收藏时删除不可点，清空后才能删', async ({ page }) => {
  const { calls } = await mock(page);
  await page.goto('/zh/admin/curio/categories/1/');
  await expect(page.locator('#c-name-zh')).toHaveValue('工具');
  await expect(page.locator('#f-use')).toBeChecked();
  await expect(page.locator('#c-links-h')).toHaveText('这个分类里的收藏');
  await expect(page.locator('#c-links .cu-adm-title')).toHaveText(['示例 · example.com', '藏起来 · hidden.org']);
  await expect(page.locator('#c-links [data-move="-1"]').first()).toBeDisabled();
  await page.locator('#c-links .cu-adm-row').nth(1).locator('[data-move="-1"]').click();
  await expect(page.locator('#c-links .cu-adm-title')).toHaveText(['藏起来 · hidden.org', '示例 · example.com']);
  await expect.poll(() => calls.length).toBe(1);
  expect(calls[0]).toMatchObject({ method: 'POST', path: '/links/reorder', body: { category_id: '1', ids: ['12', '11'] } });
  await expect(page.locator('#edit-del')).toBeDisabled();
  await expect(page.locator('#edit-del-hint')).toHaveText('分类清空后才能删除。');
  await page.route('**/curio/api/links/reorder', (r) => r.fulfill({ status: 500, json: { ok: false, error: { code: 'test.unknown' } } }));
  await page.locator('#c-links .cu-adm-row').first().locator('[data-move="1"]').click();
  await expect(page.locator('#bk-toast')).toBeVisible();
  await expect(page.locator('#c-links .cu-adm-title').first()).toHaveText('藏起来 · hidden.org');
});

test('删空分类：确认框取消不发；确认后 DELETE（manage，不领票）→ 回列表', async ({ page }) => {
  const { calls, identity } = await mock(page);
  await page.route('**/curio/api/links?**', (r) => r.fulfill({ json: { ok: true, data: LINKS.filter((l) => l.category_id !== '2'), page: { next_cursor: null } } }));
  await page.goto('/zh/admin/curio/categories/2/');
  await expect(page.locator('#c-name-zh')).toHaveValue('草稿');
  await expect(page.locator('#edit-del')).toBeEnabled();
  await page.locator('#edit-del').click();
  await page.locator('#confirm-cancel').click();
  expect(calls).toEqual([]);
  await page.locator('#edit-del').click();
  await page.locator('#confirm-ok').click();
  await expect(page).toHaveURL(/\/zh\/admin\/curio\/$/);
  expect(calls).toEqual([expect.objectContaining({ method: 'DELETE', path: '/categories/2', sudo: '' })]);
  expect(identity).toEqual([]);
});

test('新建收藏：原编辑表单整页（自动填写、英文名和简介、当场新建分类），use 默认关；保存回收藏标签', async ({ page }) => {
  const { calls } = await mock(page);
  await page.goto('/zh/admin/curio/links/new/');
  await expect(page.locator('#edit-title')).toHaveText('收藏');
  await expect(page.locator('#f-use')).not.toBeChecked();
  await expect(page.locator('#edit-del')).toBeHidden();
  await expect(page.locator('#f-cats [data-cat="1"]')).toHaveAttribute('aria-checked', 'true');
  await page.locator('#edit-save').click();
  await expect(page.locator('#edit-err')).toHaveText('填一个有效的网址。');
  await page.locator('#f-url').fill('new.example.net/x');
  await page.locator('#f-fill').click();
  await expect.poll(() => calls.filter((c) => c.path === '/previews').length).toBe(1);
  expect(calls[0].body).toEqual({ url: 'https://new.example.net/x' });
  await page.locator('#f-name').fill('新站');
  await page.locator('#f-en-toggle').click();
  await page.locator('#f-name2').fill('New site');
  await page.locator('#f-cat-name').fill('新分类');
  await page.locator('#f-cat-add').click();
  await expect(page.locator('#f-cats [data-cat="9"]')).toHaveAttribute('aria-checked', 'true');
  expect(calls.find((c) => c.method === 'POST' && c.path === '/categories').body).toEqual({ name: { zh: '新分类', en: '' } }); /* 不带 use = 默认关 */
  await page.locator('#edit-save').click();
  await expect(page).toHaveURL(/\/zh\/admin\/curio\/#links$/);
  await expect(page.locator('#bk-toast')).toHaveText('已保存');
  expect(calls.find((c) => c.method === 'POST' && c.path === '/links').body).toMatchObject({ category_id: '9', url: 'https://new.example.net/x', name: { zh: '新站', en: 'New site' }, use: false });
});

test('编辑收藏：按地址里的 id 填表（use 开）；改成关 PATCH；删除要确认 → DELETE → 回收藏标签', async ({ page }) => {
  const { calls } = await mock(page);
  await page.goto('/zh/admin/curio/links/11/');
  await expect(page.locator('#edit-title')).toHaveText('编辑');
  await expect(page.locator('#f-url')).toHaveValue('https://example.com/a');
  await expect(page.locator('#f-name')).toHaveValue('示例');
  await expect(page.locator('#f-use')).toBeChecked();
  await page.locator('label:has(#f-use)').click();
  await page.locator('#edit-save').click();
  await expect(page).toHaveURL(/#links$/);
  expect(calls[0]).toMatchObject({ method: 'PATCH', path: '/links/11', body: { use: false, category_id: '1' } });
  await page.goto('/zh/admin/curio/links/12/');
  await page.locator('#edit-del').click();
  await expect(page.locator('#confirm-wrap')).toHaveClass(/open/);
  await page.locator('#confirm-ok').click();
  await expect(page).toHaveURL(/\/zh\/admin\/curio\/#links$/);
  expect(calls.some((c) => c.method === 'DELETE' && c.path === '/links/12')).toBe(true);
});

test('导入 / 导出（root）：不领票；导入默认未公开（不带 ?use），勾「导入为公开」才 ?use=1，出计数；导出 ?lang=zh 拿文件', async ({ page }) => {
  const { calls, identity } = await mock(page);
  await page.goto('/zh/admin/curio/#links');
  await expect(page.locator('#adm-links .cu-adm-row')).toHaveCount(3);
  await page.locator('#adm-import-open').click();
  await expect(page.locator('#adm-import')).toBeVisible();
  const file = { name: 'bookmarks.html', mimeType: 'text/html', buffer: Buffer.from('<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><DT><A HREF="https://a.example/">A</A></DL>') };
  await page.locator('#imp-file').setInputFiles(file);
  await page.locator('#imp-go').click();
  await expect(page.locator('#imp-result')).toHaveText('导入 2 条，跳过 1 条');
  await page.locator('#imp-file').setInputFiles(file);
  await page.locator('label:has(#imp-public)').click();
  await page.locator('#imp-go').click();
  await expect.poll(() => calls.filter((c) => c.path === '/links/import').length).toBe(2);
  const imps = calls.filter((c) => c.path === '/links/import');
  expect(imps.map((c) => c.search)).toEqual(['', '?use=1']);
  expect(imps.every((c) => c.sudo === '' && String(c.body).includes('NETSCAPE'))).toBe(true);
  const dl = page.waitForEvent('download');
  await page.locator('#adm-export').click();
  expect((await dl).suggestedFilename()).toBe('curio-bookmarks.html');
  await expect(page.locator('#bk-toast')).toHaveText('已导出');
  expect(calls.find((c) => c.path === '/links/export')).toMatchObject({ method: 'GET', search: '?lang=zh', sudo: '' });
  expect(identity).toEqual([]);
});

test('导入（非 root 的 sudoers）：弹一次通行密钥 → sudo-grant 绑 POST /curio/api/links/import → 带 X-Sgx-Sudo 只发一次', async ({ page }) => {
  const { calls, identity } = await mock(page, { user: SUDOER });
  await page.goto('/zh/admin/curio/#links');
  await page.locator('#adm-import-open').click();
  await page.locator('#imp-file').setInputFiles({ name: 'b.html', mimeType: 'text/html', buffer: Buffer.from('<DL></DL>') });
  await page.locator('#imp-go').click();
  await expect(page.locator('#imp-result')).toHaveText('导入 2 条，跳过 1 条');
  expect(identity.map((b) => b.action)).toEqual(['sudo-challenge', 'sudo-grant']);
  expect(identity[1]).toMatchObject({ command: { method: 'POST', path: '/curio/api/links/import' }, cid: 'cid-1', credential: { id: 'k1' } });
  expect(calls.filter((c) => c.path === '/links/import')).toEqual([expect.objectContaining({ search: '', sudo: 'T-once' })]);
});

test('导出（非 root）取消通行密钥：toast「已取消」，sudo-grant 与导出请求都不发', async ({ page }) => {
  const { calls, identity } = await mock(page, { user: SUDOER, cancel: true });
  await page.goto('/zh/admin/curio/#links');
  await expect(page.locator('#adm-links .cu-adm-row')).toHaveCount(3);
  await page.locator('#adm-export').click();
  await expect(page.locator('#bk-toast')).toHaveText('已取消');
  expect(identity.map((b) => b.action)).toEqual(['sudo-challenge']);
  expect(calls).toEqual([]);
});

test('没登录（网关替身照 adminPage）：被送到同语言登录页 ?next=%2Fzh%2Fadmin%2Fcurio%2F，登录卡在；管理页不取数据、不开终端（管理页 GUI 登录设计稿 v1.2 §十二 12.14 第 8 条）', async ({ page }) => {
  let got = 0;
  await page.addInitScript(() => { window.__sgxCurioApi = true; });
  await page.route('**/curio/api/**', (r) => { got++; return r.fulfill({ json: { ok: true, data: [] } }); });
  await gateway(page, /^\/(?:zh\/)?admin\//);
  await page.goto('/zh/admin/curio/');
  await expect(page).toHaveURL((u) => u.pathname === '/zh/admin/login/' && u.search === '?next=%2Fzh%2Fadmin%2Fcurio%2F');
  await expect(page.locator('html')).toHaveAttribute('data-sgx-lock-session', 'locked');
  await expect(page.locator('#sgx-login')).toBeVisible();
  await expect(page.locator('#sgx-login-user')).toHaveAttribute('autocomplete', 'username');
  await expect(page.locator('#cu-admin')).toHaveCount(0);
  await expect(page.locator('#sgx-term')).not.toHaveAttribute('open', '');
  expect(got).toBe(0);
});

test('英文地址 /admin/curio/：标签 Categories / Links，状态 Hidden by collection, applies once it\'s on', async ({ page }) => {
  await mock(page);
  await page.goto('/admin/curio/#links');
  await expect(page.locator('[data-adm-tab]')).toHaveText(['Categories', 'Links']);
  await expect(page.locator('#adm-links .cu-adm-row[data-id="13"] .cu-adm-st')).toHaveText("Hidden by collection, applies once it's on");
  await expect(page.locator('#adm-links .cu-adm-title').first()).toHaveAttribute('href', '/admin/curio/links/11/');
});
