// /admin 日刻（前后台分离 v1.2 §六、§十一第 4–6、9–10 条）：接口用 page.route 假数据，不碰线上。
// - 列表 /zh/admin/daymark/：句子 / 专题两个标签；每行标题（正文前 20 字 + ——作者）· 状态（公开 / 未公开 / 被分组隐藏，打开分组后生效——只这一整句）· use 开关；不渲染正文
// - 开关点了立刻 PATCH {use}，失败回弹 + toast；专题上移 / 下移 POST /api/collections/reorder（全量 ids）
// - 句子编辑页（新建 quotes/new/；带 id 的地址线上由 _redirects 200 改写，这里用 route 把 new/ 的页面回给它）：原编辑浮层整页 + use；保存回列表 toast 已保存；删除要确认；设为今日 409 出文案
// - 专题编辑页：名称 · 简介 · use；专题里的句子上移 / 下移（PATCH {quote_ids} 全量，失败回弹）；没有句子（含新建）不出；删整个专题走 root（whoami root → 不领票）
// - 没登录：网关替身（tests/space/e2e/helpers/admin-login.cjs gateway()，照 janus adminPage）把人送到同语言登录页 ?next=，不取数据、不开终端（管理页 GUI 登录设计稿 v1.2 §十二 12.14 第 8 条）
// 测试构建（data-sgx-test-no-api）里 admin.js 默认不取数据：先设 window.__sgxDaymarkApi = true。
const { test, expect } = require('@playwright/test');
const { gateway } = require('../../space/e2e/helpers/admin-login.cjs');

test.use({ locale: 'zh-CN' });

const QUOTES = [
  { id: 'aaaaaaaaaaa1', text: '世上本没有路，走的人多了，也便成了路。', trans: '', author: '鲁迅', source: '故乡', source_type: 'book', tags: ['人生'], use: true, note: '', collections: ['cccccccccc01'], created_at: '2026-10-04T00:00:00Z' },
  { id: 'aaaaaaaaaaa2', text: 'Stay hungry, stay foolish.', trans: '求知若饥，虚心若愚。', author: '', source: '', source_type: '', tags: ['English'], use: false, note: '', collections: [], created_at: '2026-10-03T00:00:00Z' },
  { id: 'aaaaaaaaaaa3', text: '人生如逆旅，我亦是行人。', trans: '', author: '苏轼', source: '临江仙', source_type: 'poetry', tags: [], use: true, note: '', collections: ['cccccccccc02'], created_at: '2026-10-02T00:00:00Z' },
];
const COLS = [
  { id: 'cccccccccc01', name: '晨读', intro: '早上读一遍', use: true, quote_ids: ['aaaaaaaaaaa1'] },
  { id: 'cccccccccc02', name: '草稿', intro: '', use: false, quote_ids: ['aaaaaaaaaaa3'] },
];

/** 假接口；fail = 让某个写请求失败的路径片段 */
async function mock(page, opts = {}) {
  const calls = [];
  await page.addInitScript(() => { window.__sgxDaymarkApi = true; });
  await page.route('**/avatar/**', (r) => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>' }));
  await page.route('**/api/identity', (r) => { const b = r.request().postData() || ''; return b.includes('"whoami"') ? r.fulfill({ json: { ok: true, data: { user: { root: true } } } }) : r.fallback(); });
  /* 编辑页地址（线上 _redirects 200 改写到 new/）：回 new/ 的页面 */
  await page.route(/\/admin\/daymark\/(quotes|collections)\/[0-9a-f]{12}\/$/, async (r) => {
    const u = new URL(r.request().url());
    const res = await page.request.get(u.origin + u.pathname.replace(/[0-9a-f]{12}\/$/, 'new/'));
    r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: await res.text() });
  });
  await page.route('**/daymark/api/**', async (r) => {
    const req = r.request();
    const path = new URL(req.url()).pathname.replace('/daymark/api', '');
    if (req.method() === 'GET') {
      const data = path === '/quotes' ? QUOTES : path === '/collections' ? COLS : null;
      return r.fulfill({ json: { ok: true, data, page: { next_cursor: null } } });
    }
    const body = req.postData() ? req.postDataJSON() : null;
    calls.push({ method: req.method(), path, body, sudo: req.headers()['x-sgx-sudo'] || '' });
    if (opts.fail && path.includes(opts.fail)) return r.fulfill({ status: opts.status || 500, json: { ok: false, error: { code: opts.code || 'test.unknown' } } });
    if (path === '/collections' && req.method() === 'POST') return r.fulfill({ status: 201, json: { ok: true, data: { id: 'cccccccccc09', name: body.name, intro: body.intro || '', use: !!body.use, quote_ids: [] } } });
    return r.fulfill({ json: { ok: true, data: body || {} } });
  });
  return calls;
}

test('列表：句子 / 专题两个标签；标题 · 状态 · 开关，不渲染正文；被分组隐藏照常可点，状态只显示整句', async ({ page }) => {
  await mock(page);
  await page.goto('/zh/admin/daymark/');
  await expect(page.locator('[data-adm-tab]')).toHaveText(['句子', '专题']);
  await expect(page.locator('#adm-quotes .dm-adm-title')).toHaveText(['世上本没有路，走的人多了，也便成了路。——鲁迅', 'Stay hungry, stay fo……', '人生如逆旅，我亦是行人。——苏轼']);
  await expect(page.locator('#adm-quotes .dm-adm-st')).toHaveText(['公开', '未公开', '被分组隐藏，打开分组后生效']);
  await expect(page.locator('#adm-quotes .dm-adm-row').nth(2).locator('.dm-adm-st, em')).toHaveCount(1); /* 不另标短状态、不另加提示 */
  await expect(page.locator('#adm-quotes .dm-adm-title').first()).toHaveAttribute('href', '/zh/admin/daymark/quotes/aaaaaaaaaaa1/');
  await expect(page.locator('#adm-quotes')).not.toContainText('求知若饥');
  await expect(page.locator('#adm-pane-quotes .sgx-cmd')).toHaveAttribute('href', '/zh/admin/daymark/quotes/new/');
  await expect(page.locator('#adm-quotes input[data-use]').nth(2)).toBeEnabled();
  await page.locator('[data-adm-tab="collections"]').click();
  await expect(page).toHaveURL(/#collections$/);
  await expect(page.locator('#adm-collections .dm-adm-title')).toHaveText(['晨读', '草稿']);
  await expect(page.locator('#adm-collections .dm-adm-st')).toHaveText(['公开', '未公开']);
  await expect(page.locator('#adm-pane-collections .sgx-cmd')).toHaveAttribute('href', '/zh/admin/daymark/collections/new/');
});

test('列表：开关立刻 PATCH {use}；打开分组后句子状态跟着变；失败回弹 + toast；专题上移 / 下移走 reorder（全量 ids）', async ({ page }) => {
  const calls = await mock(page, { fail: '/quotes/aaaaaaaaaaa2' });
  await page.goto('/zh/admin/daymark/#collections');
  await page.locator('#adm-collections .dm-adm-row').nth(1).locator('.dm-adm-sw').click();
  await expect.poll(() => calls.map((c) => c.method + ' ' + c.path + ' ' + JSON.stringify(c.body))).toEqual(['PATCH /collections/cccccccccc02 {"use":true}']);
  await expect(page.locator('#adm-quotes .dm-adm-st').nth(2)).toHaveText('公开');
  await page.locator('#adm-collections [data-move="1"]').first().click();
  await expect(page.locator('#adm-collections .dm-adm-title')).toHaveText(['草稿', '晨读']);
  expect(calls[1]).toMatchObject({ method: 'POST', path: '/collections/reorder', body: { ids: ['cccccccccc02', 'cccccccccc01'] } });
  await page.locator('[data-adm-tab="quotes"]').click();
  await page.locator('#adm-quotes .dm-adm-row').nth(1).locator('.dm-adm-sw').click();
  await expect(page.locator('#bk-toast')).toHaveText('出了点问题，请再试一次。');
  await expect(page.locator('#adm-quotes input[data-use]').nth(1)).not.toBeChecked();
  await expect(page.locator('#adm-quotes .dm-adm-st').nth(1)).toHaveText('未公开');
});

test('新建句子：原编辑表单整页（预览、加译文、作者补全 + 最近作者、出处、归入百味含新建、标签、随手一笔），use 默认关；保存回列表 toast 已保存', async ({ page }) => {
  const calls = await mock(page);
  await page.goto('/zh/admin/daymark/quotes/new/');
  await expect(page.locator('#edit-title')).toHaveText('记一句');
  await expect(page.locator('#edit-del')).toBeHidden();
  await expect(page.locator('#edit-today')).toBeHidden();
  await expect(page.locator('#f-use')).not.toBeChecked();
  await page.locator('#edit-save').click();
  await expect(page.locator('#edit-err')).toHaveText('先写下这一句。');
  await page.locator('#f-text').fill('也无风雨也无晴。');
  await expect(page.locator('#ed-preview .dm-text')).toHaveText('也无风雨也无晴。');
  await page.locator('#f-trans-toggle').click();
  await page.locator('#f-trans').fill('Neither wind nor rain.');
  await expect(page.locator('#f-author-recent [data-author]').first()).toHaveText('鲁迅');
  await page.locator('#f-author').fill('苏');
  await page.locator('#f-author-ac .dm-ac-item').click();
  await page.locator('#f-stype [data-st="poetry"]').click();
  await page.locator('#f-source').fill('定风波');
  await expect(page.locator('#ed-preview .dm-attr')).toHaveText('苏轼 · 《定风波》');
  await page.locator('#f-cols [data-col="cccccccccc01"]').click();
  await page.locator('#f-col-new').click();
  await page.locator('#f-col-name').fill('夜读');
  await page.locator('#f-col-add').click();
  await expect(page.locator('#f-cols [data-col="cccccccccc09"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#f-tag-input').fill('宋词');
  await page.locator('#f-tag-input').press('Enter');
  await page.locator('#f-note').fill('在旧书店读到');
  await page.locator('#edit-save').click();
  await expect(page).toHaveURL(/\/zh\/admin\/daymark\/$/);
  await expect(page.locator('#bk-toast')).toHaveText('已保存');
  const post = calls.find((c) => c.method === 'POST' && c.path === '/quotes');
  expect(post.body).toMatchObject({ text: '也无风雨也无晴。', trans: 'Neither wind nor rain.', author: '苏轼', source: '定风波', source_type: 'poetry', note: '在旧书店读到', use: false, tags: ['宋词'], collections: ['cccccccccc01', 'cccccccccc09'] });
  expect(calls.find((c) => c.method === 'POST' && c.path === '/collections').body).toEqual({ name: '夜读', intro: '' });
});

test('编辑句子：按地址里的 id 填表；设为今日 PUT，409 出 quote_hidden 的文案；删除要确认 → DELETE → 回列表', async ({ page }) => {
  const calls = await mock(page, { fail: '/today', status: 409, code: 'daymark.quote_hidden' });
  await page.goto('/zh/admin/daymark/quotes/aaaaaaaaaaa2/');
  await expect(page.locator('#edit-title')).toHaveText('编辑这一句');
  await expect(page.locator('#f-text')).toHaveValue('Stay hungry, stay foolish.');
  await expect(page.locator('#f-trans-wrap')).toBeVisible();
  await expect(page.locator('#f-use')).not.toBeChecked();
  await page.locator('#edit-today').click();
  await expect(page.locator('#bk-toast')).toHaveText('未公开的句子不能设为今日');
  expect(calls[0]).toMatchObject({ method: 'PUT', path: '/today', body: { quote_id: 'aaaaaaaaaaa2' } });
  await page.locator('#edit-del').click();
  await expect(page.locator('#confirm-wrap')).toHaveClass(/open/);
  await page.locator('#confirm-cancel').click();
  await expect(page.locator('#confirm-wrap')).not.toHaveClass(/open/);
  expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
  await page.locator('#edit-del').click();
  await page.locator('#confirm-ok').click();
  await expect(page).toHaveURL(/\/zh\/admin\/daymark\/$/);
  expect(calls.some((c) => c.method === 'DELETE' && c.path === '/quotes/aaaaaaaaaaa2')).toBe(true);
});

test('专题：新建（名称 · 简介 · use 默认关）回列表专题标签；编辑、删整个专题（root 不领票）', async ({ page }) => {
  const calls = await mock(page);
  await page.goto('/zh/admin/daymark/collections/new/');
  await expect(page.locator('#edit-title')).toHaveText('新建专题');
  await expect(page.locator('#f-use')).not.toBeChecked();
  await expect(page.locator('#c-quotes-sec')).toBeHidden();
  await page.locator('#c-name').fill('电影台词');
  await page.locator('#c-intro').fill('看片时记下的');
  await page.locator('#edit-save').click();
  await expect(page).toHaveURL(/\/zh\/admin\/daymark\/#collections$/);
  await expect(page.locator('#bk-toast')).toHaveText('已保存');
  expect(calls[0]).toMatchObject({ method: 'POST', path: '/collections', body: { name: '电影台词', intro: '看片时记下的', use: false } });
  await page.goto('/zh/admin/daymark/collections/cccccccccc01/');
  await expect(page.locator('#c-name')).toHaveValue('晨读');
  await expect(page.locator('#f-use')).toBeChecked();
  await page.locator('#edit-del').click();
  await page.locator('#confirm-ok').click();
  await expect(page).toHaveURL(/\/zh\/admin\/daymark\/#collections$/);
  const del = calls.find((c) => c.method === 'DELETE');
  expect(del).toMatchObject({ path: '/collections/cccccccccc01', sudo: '' });
});

test('专题编辑页：专题里的句子按专题顺序列出（标题同列表），上移 / 下移立刻 PATCH {quote_ids} 全量；失败回弹 + toast', async ({ page }) => {
  const calls = await mock(page);
  const three = { ...COLS[0], quote_ids: ['aaaaaaaaaaa3', 'aaaaaaaaaaa1', 'aaaaaaaaaaa2'] };
  await page.route('**/daymark/api/collections**', (r) => (r.request().method() === 'GET' && new URL(r.request().url()).pathname.endsWith('/api/collections') ? r.fulfill({ json: { ok: true, data: [three, COLS[1]], page: { next_cursor: null } } }) : r.fallback()));
  await page.goto('/zh/admin/daymark/collections/cccccccccc01/');
  await expect(page.locator('#c-quotes-sec')).toBeVisible();
  await expect(page.locator('#c-quotes-h')).toHaveText('句子');
  await expect(page.locator('#c-quotes .dm-adm-title')).toHaveText(['人生如逆旅，我亦是行人。——苏轼', '世上本没有路，走的人多了，也便成了路。——鲁迅', 'Stay hungry, stay fo……']);
  await expect(page.locator('#c-quotes .dm-rbtn[data-move="-1"]').first()).toBeDisabled();
  await expect(page.locator('#c-quotes .dm-rbtn[data-move="1"]').last()).toBeDisabled();
  await expect(page.locator('#c-quotes .dm-rbtn').first()).toHaveAttribute('aria-label', '上移');
  await page.locator('#c-quotes .dm-adm-row').nth(2).locator('[data-move="-1"]').click();
  await expect(page.locator('#c-quotes .dm-adm-title')).toHaveText(['人生如逆旅，我亦是行人。——苏轼', 'Stay hungry, stay fo……', '世上本没有路，走的人多了，也便成了路。——鲁迅']);
  await expect.poll(() => calls.filter((c) => c.method === 'PATCH').length).toBe(1);
  expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({ path: '/collections/cccccccccc01', body: { quote_ids: ['aaaaaaaaaaa3', 'aaaaaaaaaaa2', 'aaaaaaaaaaa1'] } });
  /* 失败回弹 */
  await page.route('**/daymark/api/collections/cccccccccc01**', (r) => r.fulfill({ status: 500, json: { ok: false, error: { code: 'test.unknown' } } }));
  await page.locator('#c-quotes .dm-adm-row').first().locator('[data-move="1"]').click();
  await expect(page.locator('#bk-toast')).toBeVisible();
  await expect(page.locator('#c-quotes .dm-adm-title').first()).toHaveText('人生如逆旅，我亦是行人。——苏轼');
});

test('没登录（网关替身照 adminPage）：被送到同语言登录页 ?next=%2Fzh%2Fadmin%2Fdaymark%2F，登录卡在；管理页不取数据、不开终端（管理页 GUI 登录设计稿 v1.2 §十二 12.14 第 8 条）', async ({ page }) => {
  let got = 0;
  await page.addInitScript(() => { window.__sgxDaymarkApi = true; });
  await page.route('**/daymark/api/**', (r) => { got++; return r.fulfill({ json: { ok: true, data: [] } }); });
  await gateway(page, /^\/(?:zh\/)?admin\//);
  await page.goto('/zh/admin/daymark/');
  await expect(page).toHaveURL((u) => u.pathname === '/zh/admin/login/' && u.search === '?next=%2Fzh%2Fadmin%2Fdaymark%2F');
  await expect(page.locator('html')).toHaveAttribute('data-sgx-lock-session', 'locked');
  await expect(page.locator('#sgx-login')).toBeVisible();
  await expect(page.locator('#sgx-login-user')).toHaveAttribute('autocomplete', 'username');
  await expect(page.locator('#dm-admin')).toHaveCount(0);
  await expect(page.locator('#sgx-term')).not.toHaveAttribute('open', '');
  expect(got).toBe(0);
});
