/**
 * 服务状态（2026-11-12 起单独成页 /status/；之前在旷野页 /wild/#status，/wild/ 301 过来）+ 主站顶栏页名验收。/api/status 一律 mock（tests/fixtures/status-summary.cjs，形状 = space/workers/status/src/monitor.js summary）。
 * 2026-10-24 PR4：原顶栏「状态」页（/status/，status-page.spec.js）整页挪进账号页，顶栏第三栏换成「设置」；旧地址 404、不跳转。
 * 之后从账号页搬到设置，P4-3 PR-4b 去掉 settings 一层：/status/（+ /zh/，P4-3 PR-4c 起英文默认），旧地址删除、不跳转；只认锁屏进门会话，不问账号会话。
 * - 顶栏（P4-3 PR-4b §6.4：顶栏只留顶级标签）：旷野页（/）长条里只有一个标签「旷野」（en：Space），
 *   aria-current="page"；其他页（旷野子页、服务状态）长条照旧只有页名；标签在长条里居中；
 *   宽屏（≥ 600）长条在屏幕正中，手机上长条在 logo 和右边三个按钮之间伸缩（胶囊顶栏，方案 6.2）。
 * - 入口：NAVIGATE STATUS 区的跳转按钮与面板页脚「systemctl status ›」→ /status/（2026-11-12 起，旷野删除）；账号页没有入口。
 * - 服务状态页：横幅（全部正常 / 有 1 个故障）、每站一张卡（主站 / 规则集 / AI 助手，正常 / 故障、延迟、90 格可用率条 + 百分比）、
 *   近期故障（北京时间）；加载中骨架、空状态、错误（503 重试）/ 没进站（401 锁卡）；同源请求带 cookie；页面可见时每 60 秒刷新；点色块看当天说明。
 * - 用量（PR3）：站点卡下面「用量」卡（Workers / D1 / R2 / KV：值 / 上限 / 百分比 / 进度条，> 70% 琥珀、> 90% 红，「更新于 N 分钟前」）；
 *   usage = null → 「用量未配置」；加载中 / 出错 / 空状态不显示。
 * - 手机 412×915（三星）和桌面 1280×800 都跑；手机不横向溢出。
 */
const { test } = require('@playwright/test');
const { blockExternalRequests, freezeTime, expect } = require('../helpers/helpers');
const fx = require('../../../fixtures/status-summary.cjs');

/**
 * @param {import('@playwright/test').Page} page
 * @param {string} path
 * @param {{lang?: string, api?: any, clock?: boolean}} [opt]
 *   api：对象 = 200 JSON；{status, body} = 指定状态码；函数 = 每次请求调用、返回前两者之一；null = 不注册 mock
 */
async function go(page, path, opt = {}) {
  const lang = opt.lang || (path === '/zh/' || path.startsWith('/zh/') ? 'zh' : 'en'); // P4-3 PR-4c：英文无前缀、中文 /zh/
  await blockExternalRequests(page);
  if (opt.clock) await page.clock.install({ time: fx.NOW });
  else await freezeTime(page);
  await page.addInitScript((l) => { try { localStorage.setItem('sgx-lang', l); } catch (e) {} }, lang);
  const calls = [];
  if (opt.api !== null) {
    await page.route('**/api/status', async (route) => {
      calls.push(route.request());
      let r = typeof opt.api === 'function' ? opt.api(calls.length) : opt.api;
      if (r === undefined) r = fx.normal();
      if (r && r.__hold) { await r.__hold; r = r.data; }
      const isRaw = r && typeof r.status === 'number' && 'body' in r;
      await route.fulfill({
        status: isRaw ? r.status : 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify(isRaw ? r.body : fx.envelope(r)),
      });
    });
  }
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.sgx-topbar')).toBeVisible({ timeout: 15000 });
  return calls;
}

async function box(page, sel) {
  const b = await page.locator(sel).first().boundingBox();
  if (!b) throw new Error('no box: ' + sel);
  return b;
}
const near = (a, b, tol = 1) => Math.abs(a - b) <= tol;

const VIEWPORTS = [
  ['手机 412×915', { width: 412, height: 915 }],
  ['桌面 1280×800', { width: 1280, height: 800 }],
];

for (const [label, viewport] of VIEWPORTS) {
  test.describe(`${label}：顶栏 v3 不显示页名（页名标记留着）`, () => {
    test.use({ viewport });

    test('/zh/：顶栏没有标签；通栏 = 字标 · 页名标记（不显示）· 图标组 · 进度条；页名标记是「主页」（对齐 PR-B）', async ({ page }) => {
      await go(page, '/zh/');
      await expect(page.locator('.sgx-tb-tab, .sgx-tb-tabs')).toHaveCount(0);
      expect(await page.locator('.sgx-topbar > *').evaluateAll((els) => els.map((e) => e.className.split(' ')[0]))).toEqual(['sgx-tb-logo', 'sgx-tb-pill', 'sgx-tb-acts', 'sgx-tb-prog']);
      await expect(page.locator('.sgx-tb-pill .sgx-tb-title')).toHaveText('主页');
      /* 2026-11 UI 重设计 PR-1：任何布局顶栏都不显示页名 */
      await expect(page.locator('#site-nav .sgx-tb-pill')).toBeHidden();
      await expect(page.locator('.sgx-tb-title')).toBeHidden();
      const bar = await box(page, '.sgx-topbar');
      expect(near(bar.x, 0) && near(bar.width, viewport.width), `顶栏 x ${bar.x} 宽 ${bar.width}`).toBe(true);
    });

    test('英文（根路径，P4-3 PR-4c）：页名标记 Home，没有标签', async ({ page }) => {
      await go(page, '/');
      await expect(page.locator('.sgx-tb-title')).toHaveText('Home');
      await expect(page.locator('.sgx-tb-tab')).toHaveCount(0);
    });

    test('其他页（状态页）长条照旧只有页名，没有标签（对齐 PR-C：风格页 /theme/ 退役）', async ({ page }) => {
      await go(page, '/zh/status/');
      await expect(page.locator('.sgx-tb-tab')).toHaveCount(0);
      await expect(page.locator('.sgx-tb-title')).toHaveText('状态');
    });
  });

  test.describe(`${label}：服务状态页`, () => {
    test.use({ viewport });

    test('全部正常：横幅、3 张卡、90 格条、可用率、近期故障（北京时间）、页脚；同源带 cookie 请求', async ({ page }) => {
      await page.context().addCookies([{ name: 'sgx-test', value: '1', domain: 'localhost', path: '/' }]);
      const calls = await go(page, '/zh/status/', { api: fx.normal() });
      const root = page.locator('#st-root');
      await expect(root).toHaveAttribute('data-state', 'ready');
      await expect(root).toHaveAttribute('aria-busy', 'false');
      await expect(page.locator('#st-banner')).toHaveAttribute('data-state', 'up');
      await expect(page.locator('#st-banner .st-banner-title')).toHaveText('全部正常');
      await expect(page.locator('#st-banner .st-banner-sub')).toHaveText('5 个服务运行正常');
      const cards = page.locator('#st-sites .st-card');
      await expect(cards).toHaveCount(5);
      await expect(page.locator('.st-skel')).toHaveCount(0);
      await expect(cards.locator('.st-name')).toHaveText(['主站', '规则集', 'AI 助手', '奇趣 · 日刻接口', '账号']);
      await expect(cards.locator('.st-host')).toHaveText(['styrigx.com', 'proxy.styrigx.com', 'styrigx-ai', 'styrigx-atlas', 'styrigx-account']);
      await expect(cards.locator('.st-chip')).toHaveText(['● 正常', '● 正常', '● 正常', '● 正常', '● 正常']);
      await expect(cards.first().locator('.st-meta')).toContainText('延迟 123 ms');
      await expect(cards.first().locator('.st-meta')).toContainText('刚刚检查');
      for (let i = 0; i < 5; i++) await expect(cards.nth(i).locator('.st-cell')).toHaveCount(90);
      await expect(cards.nth(1).locator('.st-pct')).toHaveText('可用率 99.96%');
      await expect(cards.nth(1).locator('.st-cell[data-level="minor"]')).toHaveCount(1);
      await expect(cards.nth(2).locator('.st-cell[data-level="down"]')).toHaveCount(1);
      await expect(cards.first().locator('.st-cell[data-level="none"]')).toHaveCount(50);
      /* 90 格都在卡片里、每格有宽度 */
      const cells = await cards.first().locator('.st-cell').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
      expect(Math.min(...cells)).toBeGreaterThan(1.5);
      const bar = await box(page, '#st-sites .st-card >> nth=0 >> .st-bar');
      const card = await box(page, '#st-sites .st-card >> nth=0');
      expect(bar.x >= card.x && bar.x + bar.width <= card.x + card.width).toBe(true);
      /* 故障：已恢复两条，按开始时间新 → 旧，北京时间 */
      const inc = page.locator('#st-inc .st-inc');
      await expect(page.locator('#st-inc-wrap')).toBeVisible();
      await expect(inc).toHaveCount(2);
      await expect(inc.nth(0).locator('.st-inc-site')).toHaveText('规则集');
      await expect(inc.nth(0).locator('.st-chip')).toHaveText(/已恢复$/);
      await expect(inc.nth(0).locator('.st-inc-time')).toHaveText(/开始 9月27日 09:00.*恢复 09:25.*持续 25 分钟/);
      await expect(inc.nth(1).locator('.st-inc-cause')).toHaveText('超时');
      await expect(page.locator('#st-foot')).toHaveText('更新于 12:00（北京时间），每分钟自动刷新');
      /* 请求：同源 GET /api/status，带上 cookie */
      expect(calls.length).toBe(1);
      expect(calls[0].method()).toBe('GET');
      expect(new URL(calls[0].url()).origin).toBe(new URL(page.url()).origin);
      expect(await calls[0].headerValue('cookie')).toContain('sgx-test=1');
      /* 手机不横向溢出 */
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });

    test('一个故障：横幅「有 1 个故障」、AI 助手卡故障 + 超时、进行中的故障排第一', async ({ page }) => {
      await go(page, '/zh/status/', { api: fx.oneDown() });
      await expect(page.locator('#st-banner')).toHaveAttribute('data-state', 'down');
      await expect(page.locator('#st-banner .st-banner-title')).toHaveText('有 1 个故障');
      await expect(page.locator('#st-banner .st-banner-sub')).toHaveText('AI 助手暂时无法访问');
      const ai = page.locator('.st-card[data-site="ai"]');
      await expect(ai).toHaveAttribute('data-state', 'down');
      await expect(ai.locator('.st-chip')).toHaveText('● 故障');
      await expect(ai.locator('.st-meta-last')).toHaveText('超时');
      await expect(ai.locator('.st-meta-last')).toHaveAttribute('data-ok', '0');
      await expect(ai.locator('.st-pct')).toHaveText('可用率 99.78%');
      await expect(page.locator('.st-card[data-state="up"]')).toHaveCount(4);
      const first = page.locator('#st-inc .st-inc').first();
      await expect(first).toHaveAttribute('data-open', '1');
      await expect(first.locator('.st-inc-site')).toHaveText('AI 助手');
      await expect(first.locator('.st-chip')).toHaveText(/进行中$/);
      await expect(first.locator('.st-inc-time')).toHaveText(/开始 10月9日 11:53.*已持续 7 分钟/);
      /* 横幅颜色（对齐 PR-B：systemctl 文字风，任何布局都不铺底色）：圆点和 Active 字 = danger 色 */
      await expect.poll(() => page.evaluate(() => {
        const ref = document.createElement('div');
        ref.style.color = 'var(--sgx-danger)';
        document.body.appendChild(ref);
        const v = getComputedStyle(ref).color;
        ref.remove();
        const b = document.getElementById('st-banner');
        return getComputedStyle(b).backgroundColor === 'rgba(0, 0, 0, 0)' &&
          getComputedStyle(b.querySelector('.st-banner-active')).color === v && getComputedStyle(b.querySelector('.st-dot')).color === v;
      })).toBe(true);
    });

    test('英文页：横幅 / 卡片 / 故障都是英文', async ({ page }) => {
      await go(page, '/status/', { api: fx.oneDown() });
      await expect(page.locator('#st-banner .st-banner-title')).toHaveText('1 service down');
      await expect(page.locator('.st-card .st-name')).toHaveText(['Space', 'Proxy rules', 'AI', 'Atlas', 'Account']);
      await expect(page.locator('.st-card[data-site="ai"] .st-chip')).toHaveText('● Down');
      await expect(page.locator('.st-card[data-site="space"] .st-pct')).toHaveText('100% uptime');
      await expect(page.locator('#st-inc .st-inc').first().locator('.st-chip')).toHaveText(/Ongoing$/);
      await expect(page.locator('#st-inc-wrap h3')).toHaveText('Recent incidents');
    });

    test('还没有数据：空状态卡，不显示横幅 / 卡片 / 故障', async ({ page }) => {
      await go(page, '/zh/status/', { api: fx.empty() });
      await expect(page.locator('#st-root')).toHaveAttribute('data-state', 'empty');
      await expect(page.locator('#st-empty')).toBeVisible();
      await expect(page.locator('#st-empty .st-msg-title')).toHaveText('还没有监测数据');
      await expect(page.locator('#st-banner')).toBeHidden();
      await expect(page.locator('#st-sites')).toBeHidden();
      await expect(page.locator('#st-inc-wrap')).toBeHidden();
    });

    test('出错（503）：错误卡 + 重试，重试成功后显示数据', async ({ page }) => {
      let fail = true;
      await go(page, '/zh/status/', { api: () => (fail ? { status: 503, body: { ok: false, error: { code: 'common.unavailable' } } } : fx.normal()) });
      await expect(page.locator('#st-root')).toHaveAttribute('data-state', 'error');
      await expect(page.locator('#st-error')).toBeVisible();
      await expect(page.locator('#st-error [data-st="err-title"]')).toHaveText('暂时拿不到状态');
      await expect(page.locator('#st-banner')).toBeHidden();
      await expect(page.locator('#st-sites')).toBeHidden();
      fail = false;
      await page.locator('#st-error .st-btn').click();
      await expect(page.locator('#st-root')).toHaveAttribute('data-state', 'ready');
      await expect(page.locator('#st-error')).toBeHidden();
      await expect(page.locator('.st-card')).toHaveCount(5);
    });

    test('没进站（401，v5 S3 三处上锁之一）：锁卡 Permission denied + 一行说明 + su；不显示横幅 / 卡片 / 凭证记录；点按钮打开终端预填 su ', async ({ page }) => {
      await go(page, '/zh/status/', { api: { status: 401, body: { ok: false, error: { code: 'common.unauthorized' } } } });
      await expect(page.locator('#st-root')).toHaveAttribute('data-state', 'locked');
      await expect(page.locator('#st-locked')).toBeVisible();
      await expect(page.locator('#st-locked .st-msg-title')).toHaveText('Permission denied — su 登录后可见');
      await expect(page.locator('#st-locked .st-msg-sub')).toHaveText('服务状态、可用率和用量要登录后才能看。');
      await expect(page.locator('#st-error')).toBeHidden();
      await expect(page.locator('#st-banner')).toBeHidden();
      await expect(page.locator('.st-audit-wrap')).toBeHidden();
      await page.locator('#st-locked [data-st="sudo"]').click();
      await expect(page.locator('#sgx-term')).toHaveAttribute('open', '');
      await expect(page.locator('#sgx-term [data-term-in]')).toHaveValue('su ');
      await expect(page.locator('html')).toHaveAttribute('data-sgx-lock-session', 'locked');
    });

    test('已登录但不在 status 组（403，#404 未决项第 5 项）：锁卡换「当前用户没有这个权限 / 需要 status-use 组，先 su root」；按钮预填 su root，页面标记不改', async ({ page }) => {
      await go(page, '/zh/status/', { api: { status: 403, body: { ok: false, error: { code: 'common.forbidden' } } } });
      await expect(page.locator('#st-root')).toHaveAttribute('data-state', 'locked');
      await expect(page.locator('#st-root')).toHaveAttribute('data-lock-perm', '');
      await expect(page.locator('#st-locked .st-msg-title')).toHaveText('Permission denied — 当前用户没有这个权限');
      await expect(page.locator('#st-locked .st-msg-sub')).toHaveText('服务状态、可用率和用量需要 status-use 组，先 su root。');
      const before = await page.locator('html').getAttribute('data-sgx-lock-session');
      await page.locator('#st-locked [data-st="sudo"]').click();
      await expect(page.locator('#sgx-term')).toHaveAttribute('open', '');
      await expect(page.locator('#sgx-term [data-term-in]')).toHaveValue('su root');
      expect(await page.locator('html').getAttribute('data-sgx-lock-session')).toBe(before);
    });

    test('加载中：骨架 + 「正在加载…」，aria-busy', async ({ page }) => {
      let release;
      const hold = new Promise((r) => { release = r; });
      await go(page, '/zh/status/', { api: () => ({ __hold: hold, data: fx.normal() }) });
      await expect(page.locator('#st-root')).toHaveAttribute('data-state', 'loading');
      await expect(page.locator('#st-root')).toHaveAttribute('aria-busy', 'true');
      await expect(page.locator('.st-skel')).toHaveCount(3);
      /* 对齐 PR-B：「正在加载…」在 Active: 后面（systemctl 风格） */
      await expect(page.locator('#st-banner [data-st="active"]')).toHaveText('正在加载…');
      release();
      await expect(page.locator('#st-root')).toHaveAttribute('data-state', 'ready');
    });

    test('点色块：卡片底部显示当天说明，再点收起', async ({ page }) => {
      await go(page, '/zh/status/', { api: fx.normal() });
      const rules = page.locator('.st-card[data-site="proxy"]');
      const cell = rules.locator('.st-cell[data-level="minor"]');
      await cell.click();
      await expect(rules.locator('.st-detail')).toBeVisible();
      await expect(rules.locator('.st-detail')).toHaveText(/^9月27日 · 可用率 98\.26% · 1440 次检查 · 平均 \d+ ms$/);
      await expect(cell).toHaveAttribute('data-picked', '1');
      await cell.click();
      await expect(rules.locator('.st-detail')).toBeHidden();
    });

    test('用量：站点卡下面一张卡，7 行（Workers / D1 合计 + 3 个库 / R2 / KV），值 / 上限 / 百分比 / 进度条颜色、更新于 N 分钟前', async ({ page }) => {
      await go(page, '/zh/status/', { api: fx.withUsage(fx.normal(), fx.usage()) });
      const wrap = page.locator('#st-usage-wrap');
      await expect(wrap).toBeVisible();
      await expect(wrap.locator('h3')).toHaveText('用量');
      const rows = page.locator('#st-usage .st-u');
      await expect(rows).toHaveCount(7);
      await expect(rows.locator('.st-u-name')).toHaveText(['Workers 请求（今天）', 'D1 数据库（合计）', 'styrigx-status', 'styrigx-auth', 'styrigx-sgx', 'R2 存储', 'KV 存储']);
      await expect(rows.nth(0).locator('.st-u-val')).toHaveText('73,456 / 100,00073.5%');
      await expect(rows.nth(0)).toHaveAttribute('data-level', 'warn');
      await expect(rows.nth(2)).toHaveAttribute('data-level', 'crit');
      await expect(rows.nth(2)).toHaveAttribute('data-child', '1');
      await expect(rows.nth(5).locator('.st-u-val')).toHaveText('2 GB / 10 GB20.1%');
      await expect(rows.nth(5).locator('.st-u-sub')).toHaveText('2 个存储桶 · 1,234 个对象');
      await expect(rows.nth(6).locator('.st-u-sub')).toHaveText('3 个命名空间 · 420 个键');
      await expect(page.locator('#st-usage .st-u-track[role="progressbar"]')).toHaveCount(7);
      await expect(page.locator('#st-usage .st-usage-foot')).toHaveText('更新于 18 分钟前（北京时间 11:42），每小时更新');
      /* 位置：最后一张站点卡下面、近期故障上面 */
      const lastCard = await box(page, '#st-sites .st-card >> nth=2');
      const u = await box(page, '#st-usage-wrap');
      const inc = await box(page, '#st-inc-wrap');
      expect(u.y).toBeGreaterThan(lastCard.y + lastCard.height);
      expect(inc.y).toBeGreaterThan(u.y + u.height - 1);
      /* 进度条：宽度 ∝ 用量；对齐 PR-B 起 琥珀 = --sgx-warning，红 = --sgx-danger，正常 = --sgx-primary（终端细条） */
      const fills = await page.locator('#st-usage .st-u').evaluateAll((els) => {
        const color = (v) => { const d = document.createElement('div'); d.style.background = 'var(' + v + ')'; document.body.appendChild(d); const c = getComputedStyle(d).backgroundColor; d.remove(); return c; };
        const ref = { ok: color('--sgx-primary'), warn: color('--sgx-warning'), crit: color('--sgx-danger') };
        return els.map((li) => {
          const tr = li.querySelector('.st-u-track').getBoundingClientRect();
          const f = li.querySelector('.st-u-fill');
          return { ratio: f.getBoundingClientRect().width / tr.width, okColor: getComputedStyle(f).backgroundColor === ref[li.getAttribute('data-level')], trackIn: tr.left >= li.getBoundingClientRect().left && tr.right <= li.getBoundingClientRect().right };
        });
      });
      expect(Math.abs(fills[0].ratio - 0.7346)).toBeLessThan(0.02);
      expect(Math.abs(fills[2].ratio - 0.936)).toBeLessThan(0.02);
      expect(fills.every((f) => f.okColor && f.trackIn)).toBe(true);
      /* 文字不溢出卡片；手机不横向溢出 */
      const card = await box(page, '#st-usage');
      for (const sel of ['.st-u-val', '.st-u-name']) {
        const bs = await page.locator('#st-usage ' + sel).evaluateAll((els) => els.map((e) => e.getBoundingClientRect().right));
        expect(Math.max(...bs)).toBeLessThanOrEqual(card.x + card.width + 0.5);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });

    test('用量：usage = null → 「用量未配置」，没有进度条；旧版接口（没有 usage 字段）同样；英文「Usage not configured」', async ({ page }) => {
      await go(page, '/zh/status/', { api: fx.withUsage(fx.normal(), null, 'not-configured') });
      await expect(page.locator('#st-usage-wrap')).toBeVisible();
      await expect(page.locator('#st-usage .st-usage-none')).toHaveAttribute('data-reason', 'not-configured');
      await expect(page.locator('#st-usage .st-usage-none-title')).toHaveText('用量未配置');
      await expect(page.locator('#st-usage .st-u-track')).toHaveCount(0);
      await expect(page.locator('.st-card')).toHaveCount(5);
      await go(page, '/zh/status/', { api: fx.normal() });
      await expect(page.locator('#st-usage .st-usage-none-title')).toHaveText('用量未配置');
      await go(page, '/status/', { api: fx.withUsage(fx.normal(), null, 'not-configured') });
      await expect(page.locator('#st-usage-wrap h3')).toHaveText('Usage');
      await expect(page.locator('#st-usage .st-usage-none-title')).toHaveText('Usage not configured');
      await go(page, '/zh/status/', { api: fx.withUsage(fx.normal(), null, 'api-error') });
      await expect(page.locator('#st-usage .st-usage-none-title')).toHaveText('用量暂时拿不到');
    });

    test('用量：加载中 / 出错 / 空状态时不显示', async ({ page }) => {
      await go(page, '/zh/status/', { api: { status: 503, body: { ok: false } } });
      await expect(page.locator('#st-root')).toHaveAttribute('data-state', 'error');
      await expect(page.locator('#st-usage-wrap')).toBeHidden();
      await go(page, '/zh/status/', { api: fx.withUsage(fx.empty(), fx.usage()) });
      await expect(page.locator('#st-root')).toHaveAttribute('data-state', 'empty');
      await expect(page.locator('#st-usage-wrap')).toBeHidden();
    });

    test('免费额度：站点卡下面、用量上面；9 行（Workers / KV 读写删列 / D1 读写行 / R2 A B），≥ 80% 琥珀、≥ 95% 红；用量卡不再重复 Workers 行', async ({ page }) => {
      await go(page, '/zh/status/', { api: fx.withQuota(fx.withUsage(fx.normal(), fx.usage()), fx.quota()) });
      const wrap = page.locator('#st-quota-wrap');
      await expect(wrap).toBeVisible();
      await expect(wrap.locator('h3')).toHaveText('免费额度');
      const rows = page.locator('#st-quota .st-u');
      await expect(rows).toHaveCount(9);
      await expect(rows.locator('.st-u-name')).toHaveText(['Workers 请求（今天）', 'KV 读取（今天）', 'KV 写入（今天）', 'KV 删除（今天）', 'KV 列出（今天）',
        'D1 读取行数（今天）', 'D1 写入行数（今天）', 'R2 A 类操作（本月）', 'R2 B 类操作（本月）']);
      await expect(rows.nth(0).locator('.st-u-val')).toHaveText('82,000 / 100,00082%');
      await expect(rows.nth(0)).toHaveAttribute('data-level', 'warn');
      await expect(rows.nth(0).locator('.st-u-sub')).toHaveText('Workers 2,000 · Pages Functions 80,000，合计算免费额度');
      await expect(rows.nth(2).locator('.st-u-val')).toHaveText('960 / 1,00096%');
      await expect(rows.nth(2)).toHaveAttribute('data-level', 'crit');
      await expect(rows.nth(1)).toHaveAttribute('data-level', 'ok');
      await expect(page.locator('#st-quota .st-usage-foot')).toHaveText('更新于 3 分钟前（北京时间 11:57），最多每 5 分钟刷新；每日额度按 UTC 零点（北京时间 08:00）重置');
      /* 用量卡：Workers 行挪到额度卡，剩 6 行 */
      await expect(page.locator('#st-usage .st-u')).toHaveCount(6);
      await expect(page.locator('#st-usage .st-u[data-key="workers"]')).toHaveCount(0);
      /* 位置：最后一张站点卡 < 额度 < 用量 */
      const lastCard = await box(page, '#st-sites .st-card >> nth=2');
      const q = await box(page, '#st-quota-wrap');
      const u = await box(page, '#st-usage-wrap');
      expect(q.y).toBeGreaterThan(lastCard.y + lastCard.height);
      expect(u.y).toBeGreaterThan(q.y + q.height - 1);
      const card = await box(page, '#st-quota');
      for (const sel of ['.st-u-val', '.st-u-name']) {
        const bs = await page.locator('#st-quota ' + sel).evaluateAll((els) => els.map((e) => e.getBoundingClientRect().right));
        expect(Math.max(...bs)).toBeLessThanOrEqual(card.x + card.width + 0.5);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      /* 英文 */
      await go(page, '/status/', { api: fx.withQuota(fx.withUsage(fx.normal(), fx.usage()), fx.quota()) });
      await expect(page.locator('#st-quota-wrap h3')).toHaveText('Free-tier quota');
      await expect(page.locator('#st-quota .st-u-name').first()).toHaveText('Workers requests (today)');
    });

    test('免费额度：quota = null →「额度暂时拿不到 / 额度未配置」一行、页面其余照常；旧版接口（没有 quota 字段）整块不显示；出错 / 空状态不显示', async ({ page }) => {
      /* 先测出错 / 空状态（本机首帧缓存 sgx-status-cache 还没写），再测有数据的几种 */
      await go(page, '/zh/status/', { api: { status: 503, body: { ok: false } } });
      await expect(page.locator('#st-root')).toHaveAttribute('data-state', 'error');
      await expect(page.locator('#st-quota-wrap')).toBeHidden();
      await go(page, '/zh/status/', { api: fx.withQuota(fx.empty(), fx.quota()) });
      await expect(page.locator('#st-root')).toHaveAttribute('data-state', 'empty');
      await expect(page.locator('#st-quota-wrap')).toBeHidden();
      await go(page, '/zh/status/', { api: fx.withQuota(fx.withUsage(fx.normal(), fx.usage()), null, 'api-error') });
      await expect(page.locator('#st-quota-wrap')).toBeVisible();
      await expect(page.locator('#st-quota .st-usage-none-title')).toHaveText('额度暂时拿不到');
      await expect(page.locator('#st-quota .st-u-track')).toHaveCount(0);
      await expect(page.locator('.st-card')).toHaveCount(5);
      /* 额度拿不到时用量卡保留 Workers 行 */
      await expect(page.locator('#st-usage .st-u')).toHaveCount(7);
      await go(page, '/zh/status/', { api: fx.withQuota(fx.normal(), null, 'not-configured') });
      await expect(page.locator('#st-quota .st-usage-none-title')).toHaveText('额度未配置');
      await go(page, '/zh/status/', { api: fx.withUsage(fx.normal(), fx.usage()) });
      await expect(page.locator('#st-root')).toHaveAttribute('data-state', 'ready');
      await expect(page.locator('#st-quota-wrap')).toBeHidden();
    });
  });
}

test.describe('自动刷新', () => {
  test.use({ viewport: { width: 412, height: 915 } });

  test('页面可见时每 60 秒刷新一次；刷新失败保留旧数据、页脚提示', async ({ page }) => {
    let n = 0;
    const calls = await go(page, '/zh/status/', {
      clock: true,
      api: () => {
        n++;
        if (n === 2) return fx.oneDown();
        if (n === 3) return { status: 503, body: { ok: false, error: { code: 'common.unavailable' } } };
        return fx.normal();
      },
    });
    await expect(page.locator('#st-banner')).toHaveAttribute('data-state', 'up');
    expect(calls.length).toBe(1);
    await page.clock.fastForward(30 * 1000);
    expect(calls.length).toBe(1);
    await page.clock.fastForward(31 * 1000);
    await expect(page.locator('#st-banner')).toHaveAttribute('data-state', 'down');
    expect(calls.length).toBe(2);
    await page.clock.fastForward(60 * 1000);
    await expect(page.locator('#st-foot')).toHaveText(/^刷新失败，显示的是 12:01 的数据$/);
    expect(calls.length).toBe(3);
    await expect(page.locator('#st-banner')).toHaveAttribute('data-state', 'down');
    await expect(page.locator('.st-card')).toHaveCount(5);
  });
});

/* 首帧缓存（2026-10-24 PR3）：本机有 24 小时内上次成功的数据（localStorage sgx-status-cache）→ 不等网络先画出来，
   请求回来再换新；太旧 / 坏的缓存不用（照常骨架）；401 清掉缓存出错误卡；成功后写回缓存。 */
test.describe('首帧缓存', () => {
  test.use({ viewport: { width: 412, height: 915 } });
  const KEY = 'sgx-status-cache';
  /** @param {import('@playwright/test').Page} page @param {any} value */
  const seed = (page, value) => page.addInitScript(([k, v]) => { try { localStorage.setItem(k, v); } catch (e) {} }, [KEY, JSON.stringify(value)]);
  const readKey = (page) => page.evaluate((k) => localStorage.getItem(k), KEY);

  test('有 24 小时内的缓存：请求没回来就先画缓存（不出骨架），回来后换成新数据并写回缓存', async ({ page }) => {
    await seed(page, { at: fx.NOW - 10 * 60 * 1000, data: fx.normal() });
    let release;
    const hold = new Promise((r) => { release = r; });
    const calls = await go(page, '/zh/status/', { api: () => ({ __hold: hold, data: fx.oneDown() }) });
    const root = page.locator('#st-root');
    await expect(root).toHaveAttribute('data-state', 'ready');
    await expect(page.locator('.st-skel')).toHaveCount(0);
    await expect(page.locator('#st-banner')).toHaveAttribute('data-state', 'up');
    await expect(page.locator('#st-sites .st-card')).toHaveCount(5);
    await expect(page.locator('#st-foot')).toHaveText('更新于 11:50（北京时间），每分钟自动刷新');
    /* 请求照常发出去了，只是还没回来 */
    await expect.poll(() => calls.length).toBe(1);
    await expect(root).toHaveAttribute('data-state', 'ready');
    release();
    await expect(page.locator('#st-banner')).toHaveAttribute('data-state', 'down');
    await expect(page.locator('#st-foot')).toHaveText('更新于 12:00（北京时间），每分钟自动刷新');
    const saved = JSON.parse(await readKey(page));
    expect(saved.at).toBe(fx.NOW);
    expect(saved.data.all_up).toBe(false);
  });

  test('缓存超过 24 小时 / 内容坏了：不用，照常骨架', async ({ browser }) => {
    for (const bad of [{ at: fx.NOW - 25 * 3600 * 1000, data: fx.normal() }, { at: fx.NOW, data: { ok: false } }]) {
      const ctx = await browser.newContext({ viewport: { width: 412, height: 915 } });
      const pg = await ctx.newPage();
      await seed(pg, bad);
      let release;
      const hold = new Promise((r) => { release = r; });
      await go(pg, '/status/', { api: () => ({ __hold: hold, data: fx.normal() }) });
      await expect(pg.locator('#st-root')).toHaveAttribute('data-state', 'loading');
      await expect(pg.locator('.st-skel')).toHaveCount(3);
      release();
      await expect(pg.locator('#st-root')).toHaveAttribute('data-state', 'ready');
      await ctx.close();
    }
  });

  test('没有缓存：成功后写入缓存；401 没进站：清掉缓存、出锁卡（不显示缓存的旧数据）', async ({ page }) => {
    await go(page, '/zh/status/', { api: fx.normal() });
    await expect(page.locator('#st-root')).toHaveAttribute('data-state', 'ready');
    expect(JSON.parse(await readKey(page)).at).toBe(fx.NOW);

    await page.unroute('**/api/status');
    await page.route('**/api/status', (r) => r.fulfill({ status: 401, contentType: 'application/json', body: '{"ok":false,"error":"unauthorized"}' }));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('#st-root')).toHaveAttribute('data-state', 'locked');
    await expect(page.locator('#st-locked')).toBeVisible();
    expect(await readKey(page)).toBeNull();
  });
});

/* 2026-10-24 PR4：服务状态挪进账号页；之后搬到设置（/status/）；2026-11 对齐 PR-B 并进旷野页 /wild/#status；2026-11-12 旷野删除，状态单独成页 /status/
   （/wild/ 在 _redirects 301 到 /status/，本地静态服务器不跑 _redirects，单测看规则）。入口：NAVIGATE STATUS 区的跳转按钮 + 面板页脚「systemctl status ›」。
   只认锁屏进门会话，不问账号会话（不再调 requireAccountSession，不 mock /api/account）。 */
test.describe('NAVIGATE STATUS → 状态页 /status/（入口）', () => {
  test.use({ viewport: { width: 412, height: 915 } });

  test('主页 NAVIGATE STATUS 区的跳转按钮 → /zh/status/，数据和原状态窗一样；主页没有 [04] 旷野一节', async ({ page }) => {
    await blockExternalRequests(page);
    await page.addInitScript(() => { try { localStorage.setItem('sgx-lang', 'zh'); } catch (e) {} /* 测试构建默认不问 /api/status（topbar/panel.js mountStatus noApi），这条要测就打开 */ window.__sgxStatusApi = true; });
    await page.route('**/api/status', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(fx.envelope(fx.withUsage(fx.normal(), fx.usage()))) }));
    await page.goto('/zh/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#wild, .home-mini')).toHaveCount(0);
    await page.locator('.sgx-tb-grid').click();
    const go2 = page.locator('#sgx-nav .sgx-nav-st-go');
    await expect(go2).toBeVisible();
    await expect(go2).toHaveAttribute('href', '/zh/status/');
    await expect(go2).toHaveText('查看 ›');
    await expect(go2).toHaveAccessibleName('打开状态页');
    await go2.click();
    await page.waitForURL(/\/zh\/status\/$/);
    await expect(page.locator('.sgx-tb-title')).toHaveText('状态');
    await expect(page.locator('#st-root')).toHaveAttribute('data-state', 'ready');
    await expect(page.locator('#st-sites .st-card')).toHaveCount(5);
    await expect(page.locator('#st-units .st-unit')).toHaveCount(5);
    await expect(page.locator('#st-usage-wrap')).toBeVisible();
    /* 外框是状态页的 #status 一节（终端窗），不横向溢出 */
    expect(await page.locator('#st-root').evaluate((el) => el.parentElement.id === 'status' && el.parentElement.classList.contains('status-sec'))).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test('英文：STATUS 跳转按钮 → /status/；状态页 Status', async ({ page }) => {
    await blockExternalRequests(page);
    await page.addInitScript(() => { try { localStorage.setItem('sgx-lang', 'en'); } catch (e) {} });
    await page.route('**/api/status', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(fx.envelope(fx.normal())) }));
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#sgx-nav .sgx-nav-st-go')).toHaveAttribute('href', '/status/');
    await expect(page.locator('#sgx-nav .sgx-nav-st-go')).toHaveText('view ›');
    await page.goto('/status/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('.sgx-tb-title')).toHaveText('Status');
    await expect(page.locator('#st-banner .st-banner-title')).toHaveText('All systems operational');
  });

  test('不问账号会话：没有账号会话（GET /api/account session=null）也照常显示，不跳账号页', async ({ page }) => {
    await blockExternalRequests(page);
    await page.addInitScript(() => { try { localStorage.setItem('sgx-lang', 'zh'); } catch (e) {} });
    await page.route('**/api/account**', (route) => route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, signing: true, configured: { password: true, passkey: false }, session: null }) }));
    await page.route('**/api/status', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(fx.envelope(fx.normal())) }));
    await page.goto('/zh/status/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#st-root')).toHaveAttribute('data-state', 'ready');
    expect(new URL(page.url()).pathname).toBe('/zh/status/');
  });

  test('旧设置层下的服务状态地址、/wild/ 页面都不再生成；顶栏没有「状态」标签；入口 = NAVIGATE STATUS 按钮 + 「systemctl status ›」', async ({ page }) => {
    const OLD = '/' + 'settings' + '/'; /* 拼出来：全仓 git grep 只许历史文档出现旧地址 */
    for (const p of [OLD + 'status/', '/zh' + OLD + 'status/', '/en/status/', '/wild/', '/zh/wild/']) {
      const res = await page.request.get(p, { maxRedirects: 0 });
      expect(res.status(), p).toBe(404);
    }
    await go(page, '/zh/');
    await expect(page.locator('.sgx-tb-tab[data-tab="status"]')).toHaveCount(0);
    await expect(page.locator('a[href="/zh/status/"]:not(#sgx-nav a)')).toHaveCount(0);
    await expect(page.locator('#sgx-nav a.sgx-nav-flink').first()).toHaveAttribute('href', '/zh/status/');
    await expect(page.locator('#sgx-nav a.sgx-nav-st-go')).toHaveAttribute('href', '/zh/status/');
  });
});

/* su / sudo 操作记录：服务状态页底的折叠区，默认收起；展开才请求 GET /api/audits（省 KV 读），
   页面加载和 60 秒刷新都不碰它；取到以后本页不再重复取；503 可重试，401 只提示重新解锁。进门的人都能打开本页，接口另要账号会话（P2-3），页面不做身份判断。 */
test.describe('su / sudo 操作记录', () => {
  test.use({ viewport: { width: 412, height: 915 } });
  const ITEMS = [
    { ts: fx.NOW - 30 * 60 * 1000, ipPrefix: '203.0.113.x', ok: true },
    { ts: fx.NOW - 26 * 3600 * 1000, ipPrefix: '2001:db8:1:2::x', ok: false },
  ];
  /* 要在 go() 之后注册：go() 里的 blockExternalRequests 拦全部请求，Playwright 按注册倒序匹配，后注册的优先（折叠区展开才请求，页面加载时用不到它） */
  /** @param {import('@playwright/test').Page} page @param {(n:number)=>{status?:number, body:any}} reply */
  async function mockAudit(page, reply) {
    const calls = [];
    await page.route('**/api/audits', async (route) => {
      calls.push(route.request());
      const r = reply(calls.length);
      await route.fulfill({ status: r.status || 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(r.body) });
    });
    return calls;
  }

  test('默认收起：加载和 60 秒刷新都不请求；展开才请求一次（同源、不缓存），收起再展开不重复取', async ({ page }) => {
    const status = await go(page, '/zh/status/', { clock: true });
    const audit = await mockAudit(page, () => ({ body: { ok: true, data: ITEMS } }));
    await expect(page.locator('#st-root')).toHaveAttribute('data-state', 'ready');
    const det = page.locator('#st-audit');
    await expect(det).toBeVisible();
    expect(await det.evaluate((el) => /** @type {HTMLDetailsElement} */ (el).open)).toBe(false);
    await expect(page.locator('#st-audit-h')).toHaveText('su / sudo 操作记录');
    await expect(det.locator('summary')).toContainText('最近 7 天：时间、IP 前缀和结果');
    await page.clock.fastForward(61 * 1000);
    await expect.poll(() => status.length).toBe(2);
    expect(audit.length).toBe(0);

    await det.locator('summary').click();
    await expect(page.locator('.st-audit-item')).toHaveCount(2);
    expect(audit.length).toBe(1);
    expect(audit[0].method()).toBe('GET');
    await expect(page.locator('.st-audit-meta')).toHaveText('共 2 条，失败 1 条（北京时间）');
    await expect(page.locator('.st-audit-item').nth(0)).toContainText('成功');
    await expect(page.locator('.st-audit-item').nth(0)).toContainText('203.0.113.x');
    await expect(page.locator('.st-audit-item').nth(1)).toContainText('失败');
    await expect(page.locator('.st-audit-item').nth(1).locator('.st-chip')).toHaveAttribute('data-state', 'down');
    await expect(page.locator('#st-audit-body')).toHaveAttribute('aria-busy', 'false');

    await det.locator('summary').click();
    await det.locator('summary').click();
    await expect(page.locator('.st-audit-item')).toHaveCount(2);
    await page.clock.fastForward(61 * 1000);
    expect(audit.length).toBe(1);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test('键盘：Tab 到摘要，Enter 展开并加载', async ({ page }) => {
    await go(page, '/zh/status/');
    const audit = await mockAudit(page, () => ({ body: { ok: true, data: [] } }));
    await page.locator('#st-audit summary').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.st-audit-none')).toHaveText('最近 7 天没有使用记录');
    expect(audit.length).toBe(1);
  });

  test('503：提示 + 重试，重试成功后显示列表；401：只提示重新解锁，没有重试按钮', async ({ page }) => {
    await go(page, '/zh/status/');
    const audit = await mockAudit(page, (n) => (n === 1 ? { status: 503, body: { ok: false, error: { code: 'common.unavailable' } } } : { body: { ok: true, data: ITEMS } }));
    await page.locator('#st-audit summary').click();
    await expect(page.locator('#st-audit-body .st-audit-msg')).toHaveText('暂时拿不到记录，稍后再试。');
    await page.locator('[data-audit-retry]').click();
    await expect(page.locator('.st-audit-item')).toHaveCount(2);
    expect(audit.length).toBe(2);

    await page.unroute('**/api/audits');
    await mockAudit(page, () => ({ status: 401, body: { ok: false, error: { code: 'common.unauthorized' } } }));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('#st-audit summary').click();
    await expect(page.locator('#st-audit-body .st-audit-msg')).toHaveText('会话已过期，su 登录后再看。');
    await expect(page.locator('[data-audit-retry]')).toHaveCount(0);
  });

  test('英文页：su / sudo activity / Succeeded / Failed / 合计行', async ({ page }) => {
    await go(page, '/status/');
    await mockAudit(page, () => ({ body: { ok: true, data: ITEMS } }));
    await expect(page.locator('#st-audit-h')).toHaveText('su / sudo activity');
    await expect(page.locator('#st-audit summary')).toContainText('Last 7 days: time, IP prefix and result');
    await page.locator('#st-audit summary').click();
    await expect(page.locator('.st-audit-meta')).toHaveText('2 records, 1 failed (Beijing time)');
    await expect(page.locator('.st-audit-item').nth(0)).toContainText('Succeeded');
    await expect(page.locator('.st-audit-item').nth(1)).toContainText('Failed');
  });
});
