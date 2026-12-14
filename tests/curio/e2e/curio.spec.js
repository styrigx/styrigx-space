// 奇趣（手机）：接口用 page.route 假数据，不碰线上。2026-11 对齐 PR-C2（设计稿 pg=curio）：首页 /curio/ 就是「发现」；奇趣重组 PR 2 起页头没有分区 tab 行
//   （#cu-tabs 只剩 grep 一行），/curio/finds/ 301 到首页，音乐是自己的子站 /music/（用例在 curio-music-*.spec.js）；
//   奇趣重组 PR 3 删了设备 / 电影子页：/curio/devices/、/curio/movies/（含中文）直接 404、不跳，首页旧 hash #devices 也不再转跳。
// - 顶栏：字标 · 页名胶囊（首页 = 奇趣）· 外观 · 盾牌 · >_ · 头像；页头没有分区 tab
// - 账号没登录（manage=false）：命令链里没有命令（「su · su 登录后可编辑」入口 #582 删了）；封面卡点开新标签页；图标取不到显示首字母
// - 分类 chips 筛选 + hash；grep 行内过滤；排序；分页条；#c/<分类> 就地生效；左右滑切分区已删
// - curio-manage 成员（me 的 manage）：浏览页只看（前后台分离 v1.4 §五、§十二 U2）——没有收藏 / 管理分类 / 编辑弹层、长按不进编辑、不发写请求；
//   对外不可见的收藏（自己 use 关，或被分类隐藏）卡片标题后标「锁 + 未公开」，未公开分类的 chip 只放锁图标（§十二第 5 条）。写的用例在 admin.spec.js（/admin/curio/）
// - 英文页
const { test, expect } = require('@playwright/test');

/* 语言清理（2026-11-07）起奇趣 / 日刻也「跟随系统」每页都跳（四站同一份首帧跳转 lang-boot.js），Playwright 默认 en-US 会把 /<站>/zh/… 换到英文页。
   本文件的中文用例按中文浏览器跑（同 ui-cookie.spec.js）；要看英文页的地方先明确选英文（同源 localStorage sgx-lang=en），见 chooseLang。 */
test.use({ locale: 'zh-CN' });
/** 明确选语言（同源 localStorage sgx-lang；'system' = 回到跟随系统）。页面已在本站时用。 @param {import('@playwright/test').Page} page @param {string} l */
const chooseLang = (page, l) => page.evaluate((v) => { localStorage.setItem('sgx-lang', v); }, l);

const CATS = [
  { id: 1, name: { zh: '开发与云', en: 'Dev & Cloud' }, use: true, links: [
    { id: 11, url: 'https://github.com/', name: { zh: 'GitHub', en: '' }, desc: { zh: '代码托管', en: 'Code hosting' }, icon: '', use: true },
    { id: 12, url: 'https://dash.cloudflare.com/', name: { zh: 'Cloudflare', en: '' }, desc: { zh: '域名、CDN 与 Pages', en: '' }, icon: '', use: false },
  ] },
  { id: 2, name: { zh: '网络检测', en: 'Network Tests' }, use: true, links: [
    { id: 21, url: 'https://ip.sb/', name: { zh: 'IP.SB', en: '' }, desc: { zh: 'IPv4 / IPv6 地址查询', en: '' }, icon: '', use: true },
  ] },
  { id: 3, name: { zh: '私房', en: '' }, use: false, links: [] },
  /* 被分组隐藏：收藏自己开着，分类关着（v1.4 §三） */
  { id: 4, name: { zh: '草稿', en: '' }, use: false, links: [
    { id: 41, url: 'https://draft.example/', name: { zh: '草稿站', en: '' }, desc: { zh: '', en: '' }, icon: '', use: true },
  ] },
];
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

/* 假后端（API 契约 A4 curio：信封；GET /api/me、/api/categories、/api/links，写按资源路径）。
   signedIn = true：me 回 manage true（有 curio-manage）；false：manage false（访客）。me 是 v6.5.5 第 37 条形状 {manage, curio.links, curio.icon}，
   两个权限变量默认开（迁移 0015 的默认值），vars 逐项覆盖（关 = 当前调用者不能用）。use 组已删（第 29 条），没有「只看私密不能写」这一档。
   base：分类树（测试里好写），接口按服务端规则摊成两张列表（前后台分离 U2）：不是成员只给对外可见的——收藏自己 use 开且分类 use 开，分类 use 开且有对外可见的收藏，
   不带 use；成员拿全部、带 use。calls：写请求 {method, path, url, body, type}（path 去掉 /curio/api；浏览页不该有）。 */
async function mock(page, signedIn, base = CATS, vars = {}) {
  const manage = signedIn === true;
  const show = manage;
  let cats = JSON.parse(JSON.stringify(base));
  const calls = [];
  const view = () => {
    const vis = show ? cats : cats.filter((c) => c.use).map((c) => ({ ...c, links: c.links.filter((l) => l.use) })).filter((c) => c.links.length);
    const strip = (o) => { if (!show) delete o.use; return o; };
    return {
      categories: vis.map((c) => strip({ id: String(c.id), name: c.name, use: !!c.use, created_at: null })),
      links: vis.flatMap((c) => c.links.map((l) => strip({ ...l, id: String(l.id), category_id: String(c.id) }))),
    };
  };
  await page.route('**/avatar/**', (r) => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>' }));
  await page.route('**/api/lock-session-check', (r) => r.fulfill({ json: { ok: true } }));
  await page.route(/\/curio\/api\//, async (r) => {
    const req = r.request();
    const u = new URL(req.url());
    const p = u.pathname.replace(/^\/curio\/api/, '');
    const m = req.method();
    const ok = (data, list) => r.fulfill({ json: list ? { ok: true, data, page: { next_cursor: null } } : { ok: true, data } });
    if (m === 'GET' && p === '/me') return ok({ manage, 'curio.links': true, 'curio.icon': true, ...vars });
    if (m === 'GET' && p === '/categories') return ok(view().categories, true);
    if (m === 'GET' && p === '/links') return ok(view().links, true);
    const icon = /^\/links\/(\d+)\/icon$/.exec(p);
    if (icon) return icon[1] === '11' ? r.fulfill({ status: 200, contentType: 'image/png', body: PNG }) : r.fulfill({ status: 404, json: { ok: false, error: { code: 'common.not_found' } } });
    if (m === 'GET') return r.fallback();
    let body = null;
    try { body = req.postDataJSON(); } catch (e) { body = req.postData(); }
    calls.push({ method: m, path: p, url: req.url(), body, type: req.headers()['content-type'] });
    return ok({});
  });
  return calls;
}

test('权限变量（v6.5.5 第 34 条 (c)）：curio.links 关 → 不取分类与收藏、页面空；curio.icon 关 → 不请求站点图标；都不出登录提示', async ({ page }) => {
  const gets = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/curio/api/')) gets.push(r.method() + ' ' + u.pathname.replace(/^\/curio\/api/, '')); });
  await mock(page, false, CATS, { 'curio.links': false });
  await page.goto('/curio/zh/');
  await expect(page.locator('#cu-loading')).toBeHidden();
  await expect(page.locator('.cu-cc')).toHaveCount(0);
  expect(gets.filter((g) => / \/(categories|links)/.test(g))).toEqual([]);
  for (const id of ['#cu-fab', '#menu-cats']) await expect(page.locator(id)).toHaveCount(0);

  gets.length = 0;
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await mock(page, false, CATS, { 'curio.icon': false });
  await page.goto('/curio/zh/');
  await expect(page.locator('.cu-cc').first()).toBeVisible();
  await page.waitForTimeout(300);
  expect(gets.filter((g) => /\/icon$/.test(g))).toEqual([]);
});

test('账号未登录：首页就是发现（奇趣重组 PR 2：没有分区 tab 行）；没有收藏 / 管理分类 / 导入 / 导出命令、只看公开、图标取不到显示首字母；快捷面板导航页同主站', async ({ page }) => {
  await mock(page, false);
  await page.goto('/curio/zh/');
  /* 对齐 PR-C2：首页 = ls curio/；奇趣重组 PR 2：下划线分区 tab 行（含计数）去掉，#cu-tabs 只剩 grep 一行 */
  await expect(page.locator('.sgx-ph-cmd')).toHaveText('nobody@space:~$ ls curio/', { useInnerText: true });
  await expect(page.locator('#cu-tabs .sgx-ctab-a, #cu-tabs [data-ctab], [data-cu-count]')).toHaveCount(0);
  await expect(page.locator('#cu-tabs [data-cu-grep]')).toBeVisible();
  await expect(page.locator('#cu-entries, #cu-segs, .sgx-ents, .sgx-segs, #cu-menu-btn')).toHaveCount(0);
  await expect(page.locator('#cu-pane-finds')).toBeVisible();
  await expect(page.locator('.sgx-tb-pill .sgx-seg, .sgx-tb-pill [role="tab"]')).toHaveCount(0);
  await expect(page.locator('.sgx-tb-title')).toHaveText('奇趣');
  await expect(page.locator('.sgx-tb-title')).not.toHaveAttribute('data-sgx-titles', /./);
  /* 顶栏 v3 不显示页名（标记留着） */
  await expect(page.locator('.sgx-tb-title')).toBeHidden();
  await expect(page.locator('#cu-q')).toHaveCount(0);
  await expect(page.locator('#cu-chips [data-cat]')).toHaveText([/^全部\s*2$/, /^开发与云\s*1$/, /^网络检测\s*1$/]);
  await expect(page.locator('.cu-cc')).toHaveCount(2);
  for (const id of ['#cu-fab', '#menu-cats']) await expect(page.locator(id)).toHaveCount(0);
  await expect(page.locator('.cu-hidden-mark, .cu-chip-lock')).toHaveCount(0);
  /* 分页条：-- 2 / 2 --，排序默认「最近收藏」（新收的在前） */
  await expect(page.locator('[data-pg-count]')).toHaveText('-- 2 / 2 --');
  await expect(page.locator('[data-cu-sort]')).toHaveValue('recent');
  expect(await page.locator('.cu-cc').evaluateAll((els) => els.map((e) => e.getAttribute('data-id')))).toEqual(['21', '11']);
  /* 奇趣「su · su 登录后可编辑」入口整块删（前后台分离设计稿 v1.4 §十一第 11 条） */
  await expect(page.locator('#cu-signin, [data-sec-open], a[href*="#sec"]')).toHaveCount(0);
  const gh = page.locator('.cu-cc[data-id="11"]');
  await expect(gh).toHaveAttribute('href', 'https://github.com/');
  await expect(gh).toHaveAttribute('target', '_blank');
  await expect(gh.locator('.sgx-cc-m')).toHaveText('finds · github.com');
  await expect(gh.locator('.sgx-cc-k')).toHaveText('#开发与云');
  await expect(gh.locator('img')).toHaveCount(1);
  await expect(page.locator('.cu-cc[data-id="21"] img')).toHaveCount(0);
  await expect(page.locator('.cu-cc[data-id="21"] .cu-ic-letter')).toHaveText('I');
  /* 顶栏（前后台分离设计稿 v1.4 §十一第 11 条，浏览页）：通栏 字标 · 页名标记（不显示）· 音乐 · 调色板 · NAVIGATE | AI · 盾牌 + 底边进度条；
     没有头像、>_、AI 浮钮、终端与账号卡；每页底部 tmux 页脚（当前窗口 2:curio） */
  expect(await page.locator('.sgx-topbar > *').evaluateAll((els) => els.map((e) => e.className.split(' ')[0]))).toEqual(['sgx-tb-logo', 'sgx-tb-pill', 'sgx-tb-acts', 'sgx-tb-prog']);
  await expect(page.locator('.sgx-tb-logo')).toHaveAttribute('href', '/zh/'); /* 2026-11-12：logo 四站统一回主站首页 */
  await expect(page.locator('.sgx-tb-acts .sgx-tb-quick')).toHaveAttribute('aria-controls', 'sgx-qp');
  await expect(page.locator('.sgx-tb-acts .sgx-tb-ask')).toHaveAttribute('aria-controls', 'sgx-ai');
  expect(await page.locator('.sgx-tb-acts > *').evaluateAll((els) => els.map((e) => e.className.split(' ').filter((c) => c !== 'sgx-tb-btn')[0]))).toEqual(['sgx-tb-music', 'sgx-tb-quick', 'sgx-tb-grid', 'sgx-tb-sep', 'sgx-tb-ask', 'sgx-tb-shield']);
  await expect(page.locator('.sgx-tb-acts .sgx-tb-grid')).toHaveAttribute('aria-controls', 'sgx-nav');
  await expect(page.locator('.sgx-tb-acts .sgx-tb-shield')).toHaveAttribute('href', 'https://styrigx.com/zh/admin/');
  await expect(page.locator('#sgx-acct, #sgx-term, .sgx-tb-av, .sgx-tb-term, .sgx-tb-ai')).toHaveCount(0);
  await expect(page.locator('#sgx-ai .sgx-ai-me')).toHaveCount(0);
  await expect(page.locator('#site-nav .sgx-tb-me')).toHaveCount(0);
  await expect(page.locator('.sgx-tb-nav, #sgx-drawer, .sgx-tb-end, .sgx-tb-share, .sgx-topbar [data-sgx-share], .sgx-tb-end-group, .sgx-tb-guestbook, a[href*="guestbook"]')).toHaveCount(0);
  await expect(page.locator('footer')).toHaveCount(1);
  await expect(page.locator('footer.sgx-foot .sgx-foot-win a[aria-current="page"]')).toHaveAttribute('data-win', 'curio');
  await expect(page.getByText('Powered by')).toHaveCount(0);
  /* NAVIGATE 面板 #sgx-nav（主站共享外壳 nav.json）：00 主页 · 01 博客 · 02 日刻 · 03 音乐 · 04 奇趣 · 05 书库（Gray 2026-11-21；旧 05 旷野 2026-11-12 删除；游戏 2026-12-13 删了，书库前移到 05），奇趣是当前项；主站项绝对地址，子站之间同源相对；没有搜索框 */
  await page.locator('.sgx-tb-grid').click();
  await expect(page.locator('#sgx-nav')).toHaveAttribute('data-state', 'open');
  await expect(page.locator('#sgx-nav .sgx-nav-tile .sgx-nav-name')).toHaveText(['主页', '博客', '日刻', '音乐', '奇趣', '书库']);
  await expect(page.locator('#sgx-nav [data-nav-count]')).toHaveText('04/05');
  await expect(page.locator('#sgx-nav [data-nav="games"]')).toHaveCount(0);
  await expect(page.locator('#sgx-nav [data-nav="book"]')).toHaveAttribute('href', '/book/zh/');
  await expect(page.locator('#sgx-nav [data-nav="home"]')).toHaveAttribute('href', 'https://styrigx.com/zh/');
  await expect(page.locator('#sgx-nav [data-nav="curio"]')).toHaveAttribute('href', '/curio/zh/');
  await expect(page.locator('#sgx-nav [data-nav="daymark"]')).toHaveAttribute('href', '/daymark/zh/');
  await expect(page.locator('#sgx-nav [data-nav="blog"]')).toHaveAttribute('href', '/blog/zh/');
  await expect(page.locator('#sgx-nav [aria-current="page"]')).toHaveCount(1);
  await expect(page.locator('#sgx-nav [data-nav="curio"]')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('#sgx-nav input, #sgx-nav [type="search"], #sgx-nav [role="search"], #sgx-nav a[href*="/search/"]')).toHaveCount(0);
  /* 主站同款：实色面板、当前站「开」态（渐变衬底，和别的站不同） */
  const st = await page.evaluate(() => {
    const cur = getComputedStyle(document.querySelector('#sgx-nav [aria-current="page"]'));
    const other = getComputedStyle(document.querySelector('#sgx-nav .sgx-nav-tile:not([aria-current])'));
    const sh = document.querySelector('#sgx-nav .sgx-qp-sheet');
    return { bg: cur.backgroundImage, other: other.backgroundImage, filter: getComputedStyle(sh).backdropFilter };
  });
  expect(st.bg).not.toBe(st.other);
  expect(st.filter).toBe('none');
  await page.keyboard.press('Escape');
  await expect(page.locator('#sgx-nav')).toBeHidden();
  /* 外观面板：只有 MODE + PALETTE，没有页签、导航列表 */
  await page.locator('.sgx-tb-quick').click();
  await expect(page.locator('#sgx-qp')).toHaveAttribute('data-state', 'open');
  await expect(page.locator('#sgx-qp [role="tab"], #sgx-qp [data-nav], #sgx-qp [data-qp]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('#sgx-qp')).toBeHidden();
});

test('分类 chips 筛选并写 hash，刷新还在；grep 行内过滤（Esc 收起）；排序「名称」重排；分页滚动加载更多', async ({ page }) => {
  await mock(page, false);
  await page.goto('/curio/zh/');
  await expect(page.locator('#cu-chips [data-cat]')).toHaveText([/^全部/, /^开发与云/, /^网络检测/]);
  await page.locator('#cu-chips [data-cat="2"]').click();
  await expect(page).toHaveURL(/#c\/2$/);
  await expect(page.locator('.cu-cc')).toHaveCount(1);
  await page.reload();
  await expect(page.locator('#cu-chips [data-cat="2"]')).toHaveAttribute('aria-selected', 'true');
  await page.locator('#cu-chips [data-cat=""]').click();
  await expect(page.locator('.cu-cc')).toHaveCount(2);
  /* grep：点「grep _」变成行内输入；按名字 / 域名 / #分类过滤；没有匹配时一句提示；Esc 清空收起 */
  await expect(page.locator('#cu-grep-box')).toBeHidden();
  await page.locator('[data-cu-grep]').click();
  await expect(page.locator('#cu-grep')).toBeFocused();
  await page.locator('#cu-grep').fill('#网络');
  await expect(page.locator('.cu-cc:visible')).toHaveCount(1);
  await expect(page.locator('.cu-cc:visible')).toHaveAttribute('data-id', '21');
  await expect(page.locator('[data-pg-count]')).toHaveText('-- 1 / 1 --');
  await page.locator('#cu-grep').fill('nothing-here');
  await expect(page.locator('.cu-cc:visible')).toHaveCount(0);
  await expect(page.locator('[data-cu-nomatch]')).toBeVisible();
  await page.locator('#cu-grep').press('Escape');
  await expect(page.locator('#cu-grep-box')).toBeHidden();
  await expect(page.locator('[data-cu-grep]')).toBeVisible();
  await expect(page.locator('.cu-cc:visible')).toHaveCount(2);
  /* 排序：名称（GitHub < IP.SB） */
  await page.locator('[data-cu-sort]').selectOption('name');
  expect(await page.locator('.cu-cc').evaluateAll((els) => els.map((e) => e.getAttribute('data-id')))).toEqual(['11', '21']);
  await page.locator('[data-cu-sort]').selectOption('recent');
  expect(await page.locator('.cu-cc').evaluateAll((els) => els.map((e) => e.getAttribute('data-id')))).toEqual(['21', '11']);
});

test('分页：先显示一页（手机 8 张），分页条滚进视口再加一页，左边「-- 已显示 / 共 --」', async ({ page }) => {
  const many = [{ id: 1, name: { zh: '很多', en: '' }, use: true, links: Array.from({ length: 11 }, (_, i) => ({ id: 200 + i, url: `https://s${i}.example/`, name: { zh: '站' + i, en: '' }, desc: { zh: '', en: '' }, icon: '', use: true })) }];
  await mock(page, false, many);
  await page.goto('/curio/zh/');
  await expect(page.locator('.cu-cc')).toHaveCount(11);
  await expect(page.locator('.cu-cc:visible')).toHaveCount(8);
  await expect(page.locator('[data-pg-count]')).toHaveText('-- 8 / 11 --');
  await page.locator('[data-cu-pager]').scrollIntoViewIfNeeded();
  await expect(page.locator('[data-pg-count]')).toHaveText('-- 11 / 11 --');
  await expect(page.locator('.cu-cc:visible')).toHaveCount(11);
});

test('curio-manage 成员：浏览页只看（v1.4 §五、§十二 U2）——没有收藏 / 管理分类 / 编辑弹层 / 确认框；未公开与被分组隐藏的收藏标「锁 + 未公开」，未公开分类 chip 只放锁；长按 / E 不进编辑、不发写请求', async ({ page }) => {
  const calls = await mock(page, true);
  await page.goto('/curio/zh/');
  await expect(page.locator('.cu-cc')).toHaveCount(4);
  /* 写控件全部搬到 /admin/curio/：浏览页连 DOM 都没有 */
  await expect(page.locator('#cu-fab, #menu-cats, #edit-wrap, #cats-wrap, #confirm-wrap, #menu-import, #menu-export, #imp-wrap, #imp-file')).toHaveCount(0);
  await expect(page.locator('#cu-cmds .sgx-cmd')).toHaveCount(0);
  /* 「未公开」标记（§十二第 5 条）：卡片标题后面锁 +「未公开」；自己关（12）、被分类隐藏（41）都标；公开的（11、21）不标 */
  await expect(page.locator('.cu-cc[data-id="12"] .sgx-cc-t .cu-hidden-mark')).toHaveText('未公开');
  await expect(page.locator('.cu-cc[data-id="12"] .cu-hidden-mark svg')).toHaveCount(1);
  await expect(page.locator('.cu-cc[data-id="41"] .cu-hidden-mark')).toHaveText('未公开');
  await expect(page.locator('.cu-cc[data-id="11"] .cu-hidden-mark, .cu-cc[data-id="21"] .cu-hidden-mark')).toHaveCount(0);
  /* 标记跟在名字后面、同一行，字号小一档（v1.4 §五） */
  const fs = await page.evaluate(() => {
    const n = document.querySelector('.cu-cc[data-id="12"] .cu-name'), m = document.querySelector('.cu-cc[data-id="12"] .cu-hidden-mark');
    return { name: parseFloat(getComputedStyle(n).fontSize), mark: parseFloat(getComputedStyle(m).fontSize), sameLine: Math.abs(n.getBoundingClientRect().top - m.getBoundingClientRect().top) < 12, after: n.compareDocumentPosition(m) & Node.DOCUMENT_POSITION_FOLLOWING };
  });
  expect(fs.mark).toBeLessThan(fs.name);
  expect(fs.sameLine).toBe(true);
  expect(fs.after).toBeTruthy();
  /* chip：空分类也在（成员）；未公开的分类只放锁图标、不写字，aria-label「未公开」 */
  await expect(page.locator('#cu-chips [data-cat]')).toHaveCount(5);
  await expect(page.locator('#cu-chips [data-cat="3"] .cu-chip-lock')).toHaveAttribute('aria-label', '未公开');
  await expect(page.locator('#cu-chips [data-cat="4"] .cu-chip-lock')).toHaveCount(1);
  await expect(page.locator('#cu-chips [data-cat="1"] .cu-chip-lock')).toHaveCount(0);
  await expect(page.locator('#cu-chips .cu-hidden-mark')).toHaveCount(0);
  await expect(page.locator('#cu-chips [data-cat="3"]')).toHaveText(/^私房\s*0$/);
  /* 长按卡片 / 键盘 E：不进编辑（编辑在 /admin/curio/links/<id>/） */
  const tile = page.locator('.cu-cc[data-id="21"]');
  const box = await tile.boundingBox();
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.down();
  await page.waitForTimeout(800);
  await page.mouse.up();
  await tile.focus();
  await page.keyboard.press('e');
  await expect(page.locator('#edit-wrap, .bk-overlay.open')).toHaveCount(0);
  expect(calls).toEqual([]);
});

test('英文页：分类名、未公开标记用英文（英文空时退回中文）；没有分区 tab（奇趣重组 PR 2）', async ({ page }) => {
  await mock(page, true);
  await page.addInitScript(() => { try { localStorage.setItem('sgx-lang', 'en'); } catch (e) {} });
  await page.goto('/curio/');
  await expect(page.locator('.sgx-tb-title')).toHaveText('Curio');
  await expect(page.locator('#cu-tabs [data-ctab]')).toHaveCount(0);
  await expect(page.locator('#cu-chips [data-cat]')).toHaveText([/^All/, /^Dev & Cloud/, /^Network Tests/, /^私房/, /^草稿/]);
  /* 「未公开」标记英文 Hidden（v1.4 §十一第 10 条同一套词） */
  await expect(page.locator('.cu-cc[data-id="12"] .cu-hidden-mark')).toHaveText('Hidden');
  await expect(page.locator('#cu-chips [data-cat="3"] .cu-chip-lock')).toHaveAttribute('aria-label', 'Hidden');
  await expect(page.locator('.cu-cc[data-id="11"]')).toHaveAttribute('title', /^Code hosting · /);
  await expect(page.locator('.cu-cc .cu-desc')).toHaveCount(0);
});

/* ================= 删掉的子页（奇趣重组 PR 3）：设备 / 电影 ================= */

test('设备 / 电影子页删了：/curio/devices/、/curio/movies/（含中文）直接 404、不跳；首页旧 hash #devices 不再转跳；#c/<分类> 首页就地筛选', async ({ page }) => {
  await mock(page, true);
  for (const p of ['/curio/devices/', '/curio/zh/devices/', '/curio/movies/', '/curio/zh/movies/']) {
    const res = await page.goto(p);
    assert404(res, p);
    await expect(page.locator('#cu-pane-devices, #cu-pane-movies, #dv-list, #mv-list, #dv-fab, #mv-fab')).toHaveCount(0);
  }
  await page.goto('/curio/zh/#devices');
  await expect(page).toHaveURL(/\/curio\/zh\/#devices$/);
  await expect(page.locator('#cu-pane-finds')).toBeVisible();
  await expect(page.locator('#dv-edit-wrap, #mv-edit-wrap, #cu-item')).toHaveCount(0);
  await page.goto('/curio/zh/#c/2');
  await expect(page).toHaveURL(/\/curio\/zh\/#c\/2$/);
  await expect(page.locator('#cu-chips [data-cat="2"]')).toHaveAttribute('aria-selected', 'true');
});

/** 删掉的页：Pages（本地静态服务器同规则）回最近一级 404.html、状态 404 @param {import('@playwright/test').Response|null} res @param {string} p */
function assert404(res, p) {
  expect(res, p).not.toBeNull();
  expect(res.status(), p).toBe(404);
}

