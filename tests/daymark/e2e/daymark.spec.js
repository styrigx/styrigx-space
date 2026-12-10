// 日刻首页（手机）：接口用 page.route 假数据，不碰线上。
// - 顶栏：字标 · 页名胶囊（首页 = 日刻，切分区换分区名）· 外观 · 盾牌 · >_ · 头像；顶栏没有分段滑块；没有搜索栏
// - 2026-11 对齐 PR-C2（设计稿 pg=day）：余响居中一屏（cat daymark/<日期> · 日期行 · 引句 · 命令链 · 13 格日期条）+ 三窗（窗标题进拾录 / 百味）+ 前后日卡；
//   平铺入口、段式标签、实心按钮组、右上分享图标删除
// - 分区：默认余响，#trove / #flavors 直达，点窗标题改 hash，拾录 / 百味「cd ..」回余响；#d/<日期> 看那天；英文页 Echo / Trove / Flavors
// - 余响：今日一句；shuf -n1 再抽一句 → cat today 回到今日；长按复制（浏览页只管看，前后台分离 v1.2 §五：没有 set today）
// - 日期条 / 前后日：/api/days 记下的日子能点（看那天的句子、地址 #d/<日期>），还没到的灰掉；明天是「明天见」
// - 拾录：全部句子新的在前；浏览页没有「su 登录后可编辑」（v1.2 §十一第 10 条）；webmaster（GET /api/me manage）看得到 use 关 / 被分组隐藏的句子，标题后「未公开」
// - 百味：自建专题在前，再是人物（每位作者一组）；点进分组、页内返回；浏览页没有新建 / 排序 / 删除
// - /admin/daymark/（v1.2 §六、§十一第 9 条）：句子 / 专题两个标签，标题 · 状态 · use 开关（PATCH {use}，失败回弹）、专题上移 / 下移（reorder）；
//   句子编辑页（原编辑浮层整页：预览、加译文、作者补全 + 最近作者、出处类型 + 名字补全、归入百味（含就地新建）、标签块、随手一笔、use）→ 回列表 toast 已保存；
//   删除要确认；设为今日（409 daymark.quote_hidden 出文案）；专题编辑页 名称 · 简介 · use，删整个专题走 root
const { test, expect } = require('@playwright/test');

/* 语言清理（2026-11-07）起奇趣 / 日刻也「跟随系统」每页都跳（四站同一份首帧跳转 lang-boot.js），Playwright 默认 en-US 会把 /<站>/zh/… 换到英文页。
   本文件的中文用例按中文浏览器跑（同 ui-cookie.spec.js）；要看英文页的地方先明确选英文（同源 localStorage sgx-lang=en），见 chooseLang。 */
test.use({ locale: 'zh-CN' });
/** 明确选语言（同源 localStorage sgx-lang；'system' = 回到跟随系统）。页面已在本站时用。 @param {import('@playwright/test').Page} page @param {string} l */
const chooseLang = (page, l) => page.evaluate((v) => { localStorage.setItem('sgx-lang', v); }, l);

const QUOTES = [
  { id: 'aaaaaaaaaaa1', text: '世上本没有路，走的人多了，也便成了路。', trans: '', author: '鲁迅', source: '故乡', source_type: 'book', tags: ['人生'], use: true, created_at: '2026-10-04T00:00:00.000Z', updated_at: '2026-10-04T00:00:00.000Z' },
  { id: 'aaaaaaaaaaa2', text: 'Stay hungry, stay foolish.', trans: '求知若饥，虚心若愚。', author: 'Steve Jobs', source: '', source_type: '', tags: ['English'], use: false, created_at: '2026-10-03T00:00:00.000Z', updated_at: '2026-10-03T00:00:00.000Z' },
  { id: 'aaaaaaaaaaa3', text: '人生如逆旅，我亦是行人。', trans: '', author: '苏轼', source: '临江仙', source_type: 'poetry', tags: ['人生'], use: true, created_at: '2026-10-02T00:00:00.000Z', updated_at: '2026-10-02T00:00:00.000Z' },
  { id: 'aaaaaaaaaaa4', text: '回首向来萧瑟处，也无风雨也无晴。', trans: '', author: '苏轼', source: '定风波', source_type: 'poetry', tags: [], use: true, created_at: '2026-10-01T00:00:00.000Z', updated_at: '2026-10-01T00:00:00.000Z' },
];
const COLS = [{ id: 'cccccccccc01', name: '晨读', intro: '早上读一遍', created_at: '2026-10-01T00:00:00.000Z', quote_ids: ['aaaaaaaaaaa3', 'aaaaaaaaaaa1', 'aaaaaaaaaaa2'] }];

/* signedIn = true：GET /api/me 回 {manage: true}（webmaster：读接口回全部、每条带 use）；false：{manage: false}（访客，只有对外可见的、没有 use 字段）。
   接口一律信封（API 契约 A4 daymark）：list 回 {ok, data:[…], page:{next_cursor:null}}，写回 {ok, data}。 */
async function mock(page, signedIn) {
  const manage = signedIn === true;
  const show = manage;
  const list = manage
    ? QUOTES.map((q) => ({ ...q, note: '', collections: COLS[0].quote_ids.includes(q.id) ? ['cccccccccc01'] : [] }))
    : QUOTES.filter((q) => q.use).map(({ use, ...q }) => q);
  let cols = show ? COLS.map((c) => ({ ...c, use: true, quote_ids: c.quote_ids.slice() })) : COLS.map((c) => ({ ...c, quote_ids: c.quote_ids.filter((id) => list.some((q) => q.id === id)) }));
  const calls = [];
  await page.route('**/avatar/**', (r) => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>' }));
  await page.route('**/api/lock-session-check', (r) => r.fulfill({ json: { ok: true } }));
  /* D-3 a′：可写会话按 root 模拟（whoami 回 root），root 档操作不走领票；非 whoami 的身份请求放行给别的路由。 */
  await page.route('**/api/identity', (r) => { const b = r.request().postData() || ''; return (manage) && b.includes('"whoami"') ? r.fulfill({ json: { ok: true, data: { user: { root: true } } } }) : r.fallback(); });
  const idOf = (url) => decodeURIComponent(new URL(url).pathname.split('/').pop());
  await page.route('**/daymark/api/me', (r) => r.fulfill({ json: { ok: true, data: { manage } } }));
  await page.route('**/api/today**', (r) => r.fulfill({ json: { ok: true, data: { picked_on: '2026-10-20', quote: { ...QUOTES[0] } } } }));
  await page.route('**/api/collections**', async (r) => {
    const req = r.request();
    calls.push({ method: req.method(), url: req.url(), body: req.postDataJSON ? req.postDataJSON() : null });
    if (req.method() === 'GET') return r.fulfill({ json: { ok: true, data: cols, page: { next_cursor: null } } });
    if (req.method() === 'POST') {
      const c = { id: 'cccccccccc09', name: req.postDataJSON().name, intro: req.postDataJSON().intro || '', created_at: '2026-10-09T00:00:00.000Z', quote_ids: [] };
      cols = cols.concat(c);
      return r.fulfill({ status: 201, json: { ok: true, data: c } });
    }
    if (req.method() === 'PATCH') {
      const id = idOf(req.url());
      cols = cols.map((c) => (c.id === id ? { ...c, ...req.postDataJSON() } : c));
      return r.fulfill({ json: { ok: true, data: cols.find((c) => c.id === id) } });
    }
    return r.fulfill({ json: { ok: true, data: { id: idOf(req.url()) } } });
  });
  await page.route('**/api/quotes**', async (r) => {
    const req = r.request();
    if (req.method() === 'GET') return r.fulfill({ json: { ok: true, data: list, page: { next_cursor: null } } });
    const body = req.postDataJSON();
    calls.push({ method: req.method(), url: req.url(), body });
    if (req.method() === 'POST') {
      const q = { id: 'bbbbbbbbbbb1', trans: '', author: '', source: '', source_type: '', tags: [], use: false, note: '', collections: [], created_at: '2026-10-09T00:00:00.000Z', updated_at: '2026-10-09T00:00:00.000Z', ...body };
      return r.fulfill({ status: 201, json: { ok: true, data: q } });
    }
    if (req.method() === 'PATCH') return r.fulfill({ json: { ok: true, data: { ...list[0], ...body } } });
    return r.fulfill({ json: { ok: true, data: { id: idOf(req.url()) } } });
  });
  return calls;
}

test('账号未登录：余响居中一屏（命令行 · 日期行 · 引句 · 命令链 · 日期条）+ 三窗（顶栏没有页签）、没有搜索栏；NAVIGATE 同主站（五项）', async ({ page }) => {
  await mock(page, false);
  await page.goto('/daymark/zh/');
  /* 对齐 PR-C2：没有平铺入口 / 段式标签；三窗 余响 · 拾录 · 百味，拾录 / 百味的窗标题是进完整列表的链接；页名胶囊在首页显示站名 */
  await expect(page.locator('#dm-entries, #dm-segs, .sgx-ents, .sgx-segs, #dm-share')).toHaveCount(0);
  await expect(page.locator('.dm-dcol .sgx-term-title')).toHaveText(['余响', '拾录', '百味']);
  await expect(page.locator('#dm-wt-trove a')).toHaveAttribute('href', '#trove');
  await expect(page.locator('#dm-wt-flavors a')).toHaveAttribute('href', '#flavors');
  await expect(page.locator('#dm-n-trove')).toHaveText('3');
  await expect(page.locator('#dm-w-trove .dm-li')).toHaveCount(3);
  await expect(page.locator('#dm-w-trove .dm-li').first()).toHaveText('书世上本没有路，走的人多了，也便成了路。');
  await expect(page.locator('#dm-w-flavors .dm-li').first()).toContainText('晨读');
  await expect(page.locator('.sgx-tb-pill .sgx-seg, .sgx-tb-pill [role="tab"]')).toHaveCount(0);
  await expect(page.locator('.sgx-tb-title')).toHaveText('日刻');
  await expect(page.locator('#dm-pane-echo')).toBeVisible();
  /* 没有搜索栏（2026-11-04 P5-1 起有快捷面板 + AI 窗口，共享外壳顶栏，下面单独验） */
  await expect(page.locator('#bk-cap, .sgx-tb-search, input[type="search"]:visible, [role="search"]:visible')).toHaveCount(0);
  await expect(page.locator('#dm-cmd-day')).toHaveText('2026-10-20');
  await expect(page.locator('#dm-echo-day')).toHaveText('2026 · 10 · 20 · 星期二'); /* 设计稿日期行；星期交给 Intl */
  await expect(page.locator('#dm-echo-body')).toContainText('鲁迅 · 《故乡》');
  await expect(page.locator('#dm-draw')).toHaveText('shuf -n1 ↻再抽一句');
  await expect(page.locator('#dm-signin, [data-dm-signin]')).toHaveCount(0); /* 浏览页不出 su（v1.2 §十一第 10 条） */
  /* 13 格日期条：今天在中间、主题色描边；后面 6 天还没到（灰、点不了） */
  await expect(page.locator('#dm-dcal .dm-dc')).toHaveCount(13);
  await expect(page.locator('#dm-dcal .dm-dc.is-today')).toHaveText('20');
  await expect(page.locator('#dm-dcal .dm-dc[aria-current="date"]')).toHaveText('20');
  await expect(page.locator('#dm-dcal .dm-dc:disabled')).toHaveCount(6);
  /* 前后日卡：明天是「明天见」（不是链接） */
  await expect(page.locator('#dm-nx a.sgx-nx-a')).toHaveAttribute('href', '#d/2026-10-19');
  await expect(page.locator('#dm-nx .is-off')).toHaveText('cat 2026-10-21 ›明天见');
  /* 2026-11 UI 重设计 PR-1 顶栏 v3（四站同一个）：通栏 字标 · 页名标记（不显示）· 外观 · 盾牌 · | · >_ · 头像 + 底边进度条；AI 浮钮右下角；
     抽屉、右圆分享删除；每页底部 tmux 页脚（当前窗口 3:daymark） */
  expect(await page.locator('.sgx-topbar > *').evaluateAll((els) => els.map((e) => e.className.split(' ')[0]))).toEqual(['sgx-tb-logo', 'sgx-tb-pill', 'sgx-tb-acts', 'sgx-tb-prog']);
  await expect(page.locator('#site-nav .sgx-tb-pill')).toBeHidden();
  await expect(page.locator('.sgx-tb-logo')).toHaveAttribute('href', '/zh/'); /* 2026-11-12：logo 四站统一回主站首页 */
  await expect(page.locator('.sgx-tb-acts .sgx-tb-quick')).toHaveAttribute('aria-controls', 'sgx-qp');
  await expect(page.locator('#site-nav > .sgx-tb-ai')).toHaveAttribute('aria-controls', 'sgx-ai');
  /* 头像在顶栏最右（也在 AI 窗口头部），去主站账号页（子站单独起服务时也能到主站：绝对地址） */
  expect(await page.locator('.sgx-tb-acts > *').evaluateAll((els) => els.map((e) => e.className.split(' ').filter((c) => c !== 'sgx-tb-btn')[0]))).toEqual(['sgx-tb-quick', 'sgx-tb-grid', 'sgx-tb-music', 'sgx-tb-shield', 'sgx-tb-sep', 'sgx-tb-term', 'sgx-tb-admin', 'sgx-tb-av'] /* 顶栏 v6（Gray 2026-11-13）；管理入口 sgx-tb-admin（前后台分离 v1.2 §六，只给 webmaster，平时 hidden） */);
  await expect(page.locator('.sgx-tb-acts .sgx-tb-grid')).toHaveAttribute('aria-controls', 'sgx-nav');
  await expect(page.locator('.sgx-tb-acts .sgx-tb-av')).toHaveAttribute('href', 'https://styrigx.com/zh/account/');
  await expect(page.locator('.sgx-tb-acts .sgx-tb-shield')).toHaveAttribute('href', 'https://styrigx.com/zh/#sec');
  /* 2026-11 PR-5：账号入口 = 顶栏头像 → 账号下拉（AI 窗口头部不再有头像）；2026-11-08 账号下拉 = 账号终端，没有去账号页的链接 */
  await expect(page.locator('#sgx-acct')).toHaveCount(1);
  await expect(page.locator('#sgx-acct a[href*="/account/"]')).toHaveCount(0);
  await expect(page.locator('.sgx-tb-acts .sgx-tb-avatar')).toHaveAttribute('src', 'https://styrigx.com/avatar/192.webp');
  await expect(page.locator('#sgx-ai .sgx-ai-me')).toHaveCount(0);
  await expect(page.locator('#site-nav .sgx-tb-me')).toHaveCount(0);
  await expect(page.locator('.sgx-tb-nav, #sgx-drawer, .sgx-tb-end, .sgx-tb-share, .sgx-topbar [data-sgx-share], .sgx-tb-end-group, .sgx-tb-guestbook, a[href*="guestbook"]')).toHaveCount(0);
  await expect(page.locator('footer')).toHaveCount(1);
  await expect(page.locator('footer.sgx-foot .sgx-foot-win a[aria-current="page"]')).toHaveAttribute('data-win', 'daymark');
  await expect(page.getByText('Powered by')).toHaveCount(0);
  /* NAVIGATE 面板 #sgx-nav（主站共享外壳 nav.json）：00 主页 · 01 博客 · 02 日刻 · 03 音乐 · 04 奇趣 · 05 游戏 · 06 书库（Gray 2026-11-21；旧 05 旷野 2026-11-12 删除，奇趣重组 PR 2 追加 05 游戏，06 书库接在最后），日刻是当前项；主站项绝对地址，子站之间同源相对；没有搜索框 */
  await page.locator('.sgx-tb-grid').click();
  await expect(page.locator('#sgx-nav')).toHaveAttribute('data-state', 'open');
  await expect(page.locator('#sgx-nav .sgx-nav-tile .sgx-nav-name')).toHaveText(['主页', '博客', '日刻', '音乐', '奇趣', '游戏', '书库']);
  await expect(page.locator('#sgx-nav [data-nav-count]')).toHaveText('02/06');
  await expect(page.locator('#sgx-nav [data-nav="home"]')).toHaveAttribute('href', 'https://styrigx.com/zh/');
  await expect(page.locator('#sgx-nav [data-nav="curio"]')).toHaveAttribute('href', '/curio/zh/');
  await expect(page.locator('#sgx-nav [data-nav="daymark"]')).toHaveAttribute('href', '/daymark/zh/');
  await expect(page.locator('#sgx-nav [data-nav="blog"]')).toHaveAttribute('href', '/blog/zh/');
  await expect(page.locator('#sgx-nav [aria-current="page"]')).toHaveCount(1);
  await expect(page.locator('#sgx-nav [data-nav="daymark"]')).toHaveAttribute('aria-current', 'page');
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

test('分区：点窗标题改 hash、胶囊换分区名；cd .. / hash 回余响；#trove / #flavors 直达；英文页 Echo / Trove / Flavors', async ({ page }) => {
  await mock(page, false);
  await page.goto('/daymark/zh/');
  await page.locator('#dm-wt-trove a').click();
  await expect(page).toHaveURL(/#trove$/);
  await expect(page.locator('#dm-pane-trove')).toBeVisible();
  await expect(page.locator('#dm-pane-echo')).toBeHidden();
  await expect(page.locator('.sgx-tb-title')).toHaveText('拾录');
  await expect(page.locator('#dm-pane-trove .sgx-ph-cmd')).toHaveText('nobody@space:~$ ls daymark/trove/', { useInnerText: true });
  /* cd .. 回余响 */
  await page.locator('#dm-pane-trove .sgx-cmds a[href="#"]').click();
  await expect(page.locator('#dm-pane-echo')).toBeVisible();
  await expect(page.locator('.sgx-tb-title')).toHaveText('日刻');
  await page.evaluate(() => { location.hash = '#flavors'; });
  await expect(page).toHaveURL(/#flavors$/);
  await expect(page.locator('.sgx-tb-title')).toHaveText('百味');
  await page.evaluate(() => { location.hash = '#echo'; });
  await expect(page.locator('#dm-pane-echo')).toBeVisible();
  await expect(page.locator('.sgx-tb-title')).toHaveText('日刻');
  await page.goto('/daymark/zh/#flavors');
  await expect(page.locator('#dm-pane-flavors')).toBeVisible();
  await expect(page.locator('.sgx-tb-title')).toHaveText('百味');
  await chooseLang(page, 'en');
  await page.goto('/daymark/#trove');
  await expect(page.locator('.dm-dcol .sgx-term-title')).toHaveText(['Echo', 'Trove', 'Flavors']);
  await expect(page.locator('#dm-pane-trove')).toBeVisible();
  await expect(page.locator('.sgx-tb-title')).toHaveText('Trove');
});

test('余响：再抽一句 → 出现回到今日；回到今日恢复今日一句；长按复制', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await mock(page, false);
  await page.goto('/daymark/zh/');
  await expect(page.locator('#dm-echo-body')).toContainText('世上本没有路');
  await expect(page.locator('#dm-back-today')).toBeHidden();
  await page.locator('#dm-draw').click();
  await expect(page.locator('#dm-back-today')).toBeVisible();
  await expect(page.locator('#dm-echo-body')).not.toContainText('世上本没有路');
  await expect(page.locator('#dm-echo-day')).toContainText('拾于');
  await page.locator('#dm-back-today').click();
  await expect(page.locator('#dm-echo-body')).toContainText('世上本没有路');
  await expect(page.locator('#dm-back-today')).toBeHidden();
  const box = await page.locator('#dm-echo .dm-text').boundingBox();
  await page.mouse.move(box.x + 20, box.y + 10);
  await page.mouse.down();
  /* 按住不放，等长按（≈550ms 计时器）真的触发、复制完弹出提示，再松手 */
  await expect(page.locator('#bk-toast')).toHaveText('已复制');
  await page.mouse.up();
  await expect(page.locator('#bk-toast')).toHaveText('已复制');
});

test('拾录 · 账号没登录：只有公开句子、没有「未公开」标记，浏览页没有写控件，也没有「su 登录后可编辑」（v1.2 §十一第 10 条）', async ({ page }) => {
  await mock(page, false);
  await page.goto('/daymark/zh/#trove');
  await expect(page.locator('#dm-list .dm-card')).toHaveCount(3);
  await expect(page.locator('.dm-hidden-mark')).toHaveCount(0);
  await expect(page.locator('#dm-fab, #dm-set-today, #edit-wrap, #col-wrap, #confirm-wrap, #dm-g-tools')).toHaveCount(0);
  await expect(page.locator('#dm-signin-trove, #dm-signin, [data-dm-signin]')).toHaveCount(0);
  await expect(page.locator('#dm-pane-trove .sgx-cmd')).toHaveCount(1); /* 只剩 cd .. */
});

test('拾录 · webmaster（GET /api/me manage）：use 关的句子照常显示，标题后「锁 + 未公开」（同一行、小一档、弱化灰、无底色）；点句子不开编辑', async ({ page }) => {
  await mock(page, true);
  await page.goto('/daymark/zh/#trove');
  await expect(page.locator('#dm-list .dm-card')).toHaveCount(4);
  await expect(page.locator('#dm-list .dm-card').first()).toContainText('世上本没有路');
  const mark = page.locator('#dm-list .dm-card[data-id="aaaaaaaaaaa2"] .dm-text > .dm-hidden-mark');
  await expect(mark).toHaveText('未公开');
  await expect(mark.locator('svg')).toHaveCount(1);
  await expect(page.locator('#dm-list .dm-hidden-mark')).toHaveCount(1);
  const st = await mark.evaluate((el) => {
    const a = getComputedStyle(el), t = getComputedStyle(el.parentElement), r = el.getBoundingClientRect(), q = el.previousElementSibling.getBoundingClientRect();
    return { smaller: parseFloat(a.fontSize) < parseFloat(t.fontSize), bg: a.backgroundColor, sameLine: Math.abs(r.bottom - q.bottom) < 6 };
  });
  expect(st).toEqual({ smaller: true, bg: 'rgba(0, 0, 0, 0)', sameLine: true });
  await page.locator('#dm-list .dm-card').first().click();
  await expect(page).toHaveURL(/\/daymark\/zh\/#trove$/);
});

test('拾录 · webmaster：use 开但所属专题全关（被分组隐藏）的句子同样标「未公开」；不在专题里、或任一专题开的不标（v1.2 §五，Gray 12-10 17:49）', async ({ page }) => {
  await mock(page, true);
  await page.route('**/api/collections**', (r) => r.fulfill({ json: { ok: true, data: [{ ...COLS[0], use: false }], page: { next_cursor: null } } }));
  await page.goto('/daymark/zh/#trove');
  await expect(page.locator('#dm-list .dm-card')).toHaveCount(4);
  /* 晨读（关）里有 1、2、3：1、3 被分组隐藏，2 自己关；4 不在专题里 */
  for (const id of ['aaaaaaaaaaa1', 'aaaaaaaaaaa2', 'aaaaaaaaaaa3']) {
    await expect(page.locator('#dm-list .dm-card[data-id="' + id + '"] .dm-text > .dm-hidden-mark')).toHaveText('未公开');
  }
  await expect(page.locator('#dm-list .dm-card[data-id="aaaaaaaaaaa4"] .dm-hidden-mark')).toHaveCount(0);
});

test('百味 · webmaster：专题在前、人物每位作者一组；进分组页内返回；use 关的专题名后「未公开」；浏览页没有新建 / 排序 / 删除', async ({ page }) => {
  await mock(page, true);
  await page.route('**/api/collections**', (r) => r.fulfill({ json: { ok: true, data: [{ ...COLS[0], use: true }, { id: 'cccccccccc02', name: '草稿', intro: '', use: false, quote_ids: [] }], page: { next_cursor: null } } }));
  await page.goto('/daymark/zh/#flavors');
  await expect(page.locator('#dm-cols .dm-fcard')).toHaveCount(2);
  await expect(page.locator('#dm-cols .dm-fcard').first()).toContainText('晨读');
  await expect(page.locator('#dm-cols .dm-fcard').first()).toContainText('3 句');
  await expect(page.locator('#dm-cols .dm-fcard').nth(1).locator('.dm-hidden-mark')).toHaveText('未公开');
  await expect(page.locator('#dm-cols .dm-fcard').first().locator('.dm-hidden-mark')).toHaveCount(0);
  await expect(page.locator('#dm-col-new, #dm-g-tools, #dm-g-edit, #dm-g-del')).toHaveCount(0);
  await expect(page.locator('#dm-authors .dm-fcard')).toHaveCount(3);
  await expect(page.locator('#dm-authors .dm-fcard').first()).toContainText('苏轼');
  await expect(page.locator('#dm-authors .dm-fcard').first()).toContainText('2 句');

  await page.locator('#dm-cols [data-key="cccccccccc01"]').click();
  await expect(page).toHaveURL(/#flavors\/c\/cccccccccc01$/);
  await expect(page.locator('#dm-g-title')).toHaveText('晨读');
  await expect(page.locator('#dm-g-list .dm-card')).toHaveCount(3);
  await expect(page.locator('#dm-g-list .dm-card').first()).toContainText('人生如逆旅');
  await expect(page.locator('#dm-g-list [data-move], #dm-g-list [data-remove]')).toHaveCount(0);
  await page.locator('#dm-fl-back').click();
  await expect(page).toHaveURL(/#flavors$/);
  await expect(page.locator('#dm-fl-home')).toBeVisible();
  await page.locator('#dm-cols [data-key="cccccccccc02"]').click();
  await expect(page.locator('#dm-g-title')).toHaveText('草稿 未公开');
});

test('百味 · 账号未登录：没有新建；专题里只显示看得到的句子', async ({ page }) => {
  await mock(page, false);
  await page.goto('/daymark/zh/#flavors/c/cccccccccc01');
  await expect(page.locator('#dm-g-title')).toHaveText('晨读');
  await expect(page.locator('#dm-g-list .dm-card')).toHaveCount(2);
  await expect(page.locator('#dm-g-tools')).toHaveCount(0);
  await page.locator('#dm-fl-back').click();
  await expect(page.locator('#dm-col-new')).toHaveCount(0);
});

test('主题跟主站 sgx-ui cookie：pal 换预设（深浅跟着调色板）；旧 cookie 的 accent 忽略（自定义主题色 2026-11-12 删除）', async ({ page, context, baseURL }) => {
  await mock(page, false);
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const set = (ui) => context.addCookies([{ name: 'sgx-ui', value: enc(ui), url: baseURL }]);
  const ind = () => page.evaluate(() => getComputedStyle(document.querySelector('.sgx-tb-ai')).backgroundColor);
  await page.goto('/daymark/zh/');
  const base = await ind(); /* 没有 cookie：默认 terra */
  const matchaSeed = JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', '..', '..', 'space/web/data/common/palette-list.json'), 'utf8')).presets.find((p) => p.id === 'matcha').seed;
  await set({ v: 2, mode: 'dark', pal: 'matcha', accent: matchaSeed });
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-palette', 'matcha');
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expect(page.locator('#sgx-accent-roles')).toHaveCount(0);
  expect(await ind()).not.toBe(base);
  /* 调色板 v4：旧 cookie 的自定义色忽略，按调色板（lake，深套）渲染；旧 mode=light 也不影响 */
  await set({ v: 2, mode: 'light', pal: 'lake', accent: '#ff8800' });
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-palette', 'lake');
  await expect(page.locator('html')).toHaveClass(/dark/);
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--sgx-seed'))).toBe('');
  await expect(page.locator('#sgx-accent-roles, #sgx-accent-js')).toHaveCount(0);
  expect(await ind()).not.toBe(base);
});

test('余响 · 日期条 / 前后日（/api/days）：记下的日子能点，看那天的句子（地址 #d/<日期>、命令行换日期）；cat today / 点今天格回来；那天没记下的灰掉；余响窗列往前记下的几天（不重复今天，R-15）', async ({ page }) => {
  await mock(page, false);
  const asked = [];
  await page.route('**/api/days**', (r) => {
    asked.push(new URL(r.request().url()).search);
    return r.fulfill({ json: { ok: true, page: { next_cursor: null }, data: [
      { picked_on: '2026-10-19', quote: { id: 'aaaaaaaaaaa3', text: '人生如逆旅，我亦是行人。', trans: '', author: '苏轼', source: '临江仙', source_type: 'poetry', tags: [] } },
      { picked_on: '2026-10-17', quote: { id: 'aaaaaaaaaaa4', text: '回首向来萧瑟处，也无风雨也无晴。', trans: '', author: '苏轼', source: '定风波', source_type: 'poetry', tags: [] } },
    ] } });
  });
  await page.goto('/daymark/zh/');
  /* R-15（主号 22:14）：今天那句只在大字里，余响窗只列往前记下的几天，计数 = 那几天 */
  await expect(page.locator('#dm-w-echo .dm-li')).toHaveText(['10-19人生如逆旅，我亦是行人。', '10-17回首向来萧瑟处，也无风雨也无晴。']);
  await expect(page.locator('#dm-n-echo')).toHaveText('2');
  expect(asked[0]).toBe('?from=2026-10-14&to=2026-10-19&limit=200');
  /* 10-18 没记下：灰掉 */
  await expect(page.locator('#dm-dcal [data-day="2026-10-18"]')).toBeDisabled();
  await expect(page.locator('#dm-nx a.sgx-nx-a').first()).toHaveText('‹ cat 2026-10-19人生如逆旅，我亦是行人。');
  await page.locator('#dm-dcal [data-day="2026-10-19"]').click();
  await expect(page).toHaveURL(/#d\/2026-10-19$/);
  await expect(page.locator('#dm-cmd-day')).toHaveText('2026-10-19');
  await expect(page.locator('#dm-echo-day')).toHaveText('2026 · 10 · 19 · 星期一');
  await expect(page.locator('#dm-echo-body')).toContainText('人生如逆旅');
  await expect(page.locator('#dm-back-today')).toBeVisible();
  await expect(page.locator('#dm-dcal .dm-dc[aria-current="date"]')).toHaveText('19');
  /* 前后日：往后一天是今天（链接回首页），往前一天 10-18 没记下 */
  await expect(page.locator('#dm-nx a.is-next')).toHaveAttribute('href', '#');
  await expect(page.locator('#dm-nx a.sgx-nx-a').first()).toHaveText('‹ cat 2026-10-18那天没有记下句子。');
  await page.locator('#dm-nx a.sgx-nx-a').first().click();
  await expect(page).toHaveURL(/#d\/2026-10-18$/);
  await expect(page.locator('#dm-echo-body')).toHaveText('那天没有记下句子。');
  /* cat today 回来 */
  await page.locator('#dm-back-today').click();
  await expect(page.locator('#dm-echo-body')).toContainText('世上本没有路');
  await expect(page.locator('#dm-cmd-day')).toHaveText('2026-10-20');
  await expect(page.locator('#dm-back-today')).toBeHidden();
  /* 余响窗的行也能点；点今天格回来 */
  await page.locator('#dm-w-echo .dm-li[href="#d/2026-10-17"]').click();
  await expect(page.locator('#dm-echo-body')).toContainText('也无风雨也无晴');
  await page.locator('#dm-dcal .dm-dc.is-today').click();
  await expect(page.locator('#dm-echo-body')).toContainText('世上本没有路');
  /* 直接打开 #d/<日期> */
  await page.goto('/daymark/zh/#d/2026-10-19');
  await expect(page.locator('#dm-echo-body')).toContainText('人生如逆旅');
  await expect(page.locator('#dm-cmd-day')).toHaveText('2026-10-19');
});
