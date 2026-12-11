/**
 * AI 窗口（重设计 PR-5 ai-v1；前后台分离设计稿 v1.4 §十一第 11 条起由顶栏 AI 按钮 .sgx-tb-ask 打开，桌面与终端同一个居中外框）：× 关窗、模型胶囊、来源卡片；
 * 浏览页不挂终端：索引档的 su 按钮 /「登录后可问 AI」入口删了，文案「登录后可用」；
 * 2026-11-24 分档·索引直出（设计稿 v1.0）：401 / 403 索引档、胶囊纯放大镜 + 说明、0 条 / degraded / 429、会话中途 403、按地址去重、头部头像。
 */
const { test } = require('@playwright/test');
const { blockExternalRequests, freezeTime, expect } = require('../helpers/helpers');

async function go(page, path, opts = {}) {
  await blockExternalRequests(page);
  await freezeTime(page);
  /* 中文页：先存语言偏好，免得按浏览器语言跳回英文页（同 topbar-spec.spec.js） */
  if (path.indexOf('/zh/') === 0) await page.addInitScript(() => { try { localStorage.setItem('sgx-lang', 'zh'); } catch (e) {} });
  if (opts.route) await opts.route(page);
  if (opts.account !== undefined) {
    await page.route('**/api/account**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(opts.account) }));
  }
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.sgx-topbar')).toBeVisible({ timeout: 15000 });
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-sgx-layout'));
}
const settled = (page, id) => page.waitForFunction((i) => document.getElementById(i).getAnimations({ subtree: true }).every((a) => a.playState !== 'running' || (a.effect && a.effect.getTiming().iterations === Infinity)), id);
/* 页面时钟被 freezeTime 冻住：接口替身里的时间按页面的 Date.now() 算 */
const pageNow = (page) => page.evaluate(() => Date.now());

const json = (o) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(o) });

test.describe('AI 窗口（ai-v1，按设计稿）', () => {
  test('× 关窗，焦点回顶栏 AI 按钮；桌面居中大窗 min(1040px, 86vw) × 72vh（同终端外框）、不压暗页面', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await go(page, '/status/');
    await page.locator('.sgx-tb-ask').click();
    const ai = page.locator('#sgx-ai');
    await expect(ai).toHaveAttribute('data-state', 'open');
    await settled(page, 'sgx-ai');
    const g = await page.evaluate(() => {
      const sh = document.querySelector('#sgx-ai .sgx-qp-sheet').getBoundingClientRect();
      return { l: sh.left, w: sh.width, h: sh.height, bg: getComputedStyle(document.getElementById('sgx-ai')).backgroundColor };
    });
    expect(Math.abs(g.w - Math.min(1040, 1440 * 0.86))).toBeLessThanOrEqual(1);
    expect(Math.abs(g.l + g.w / 2 - 720)).toBeLessThanOrEqual(1);
    expect(Math.abs(g.h - 900 * 0.72)).toBeLessThanOrEqual(1);
    expect(g.bg).toBe('rgba(0, 0, 0, 0)');
    await ai.locator('[data-ai-close]').click();
    await expect(ai).toBeHidden();
    await expect(page.locator('.sgx-tb-ask')).toBeFocused();
  });

  /* ---- 分档·索引直出（2026-11-24 设计稿 v1.0）：GET /api/models 401 / 403 → 索引档，发问走 GET /api/find?…&mode=recall ---- */
  const FIND = [
    { title: '太阳之子', url: 'https://styrigx.com/music/zh/', site: 'curio', snippet: '奇趣 · 音乐' },
    { title: '伟大的渺小', url: 'https://styrigx.com/music/zh/', site: 'curio', snippet: '奇趣 · 音乐' },
    { title: '晴天', url: 'https://styrigx.com/music/zh/', site: 'curio', snippet: '奇趣 · 音乐' },
    { title: '网站改版：把整个站做成一个终端', url: 'https://styrigx.com/blog/zh/post/terminal/', site: 'blog', snippet: '博客' },
    { title: '动物森友会', url: 'https://styrigx.com/curio/zh/games/acnh/', site: 'curio', snippet: '' },
    { title: 'v5：一个终端', url: 'https://styrigx.com/blog/zh/post/v5/', site: 'blog', snippet: '博客' },
    { title: '身份统一 v6', url: 'https://styrigx.com/blog/zh/post/v6/', site: 'blog', snippet: '博客' },
    { title: '第六条', url: 'https://styrigx.com/blog/zh/post/six/', site: 'blog', snippet: '博客' },
  ];
  /** GET /api/models 回 status；/api/find 回 findBody（函数：按 URL 给回答）；记下 POST /api/answers 和 /api/find 的请求 */
  async function tiered(page, status, findBody) {
    const log = { posts: 0, finds: [] };
    await page.route('**/api/{answers,models}', (r) => {
      if (r.request().method() !== 'GET') log.posts++;
      return r.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ ok: false, error: status === 401 ? 'unauthorized' : 'forbidden' }) });
    });
    await page.route('**/api/find?**', (r) => {
      const u = new URL(r.request().url());
      log.finds.push(u);
      return r.fulfill(findBody ? findBody(u) : json({ ok: true, data: { q: u.searchParams.get('q'), results: FIND } }));
    });
    return log;
  }
  async function openAi(page) {
    await page.locator('.sgx-tb-ask').click();
    await expect(page.locator('#sgx-ai')).toHaveAttribute('data-state', 'open');
  }
  const askIn = async (page, q) => {
    const ai = page.locator('#sgx-ai');
    await ai.locator('[data-ai-in]').fill(q);
    await ai.locator('[data-ai-in]').press('Enter');
  };

  for (const [status, who] of [[401, '访客'], [403, '已登录但没有 ai-use']]) {
    test(`索引档 · ${who}：GET /api/models ${status} → 胶囊是纯放大镜图标（不空、无文字）；发问走 /api/find?mode=recall、不问 AI；按地址去重后前 5 条、整条可点`, async ({ page }) => {
      await go(page, '/zh/status/');
      const log = await tiered(page, status);
      await openAi(page);
      const ai = page.locator('#sgx-ai');
      const chip = ai.locator('[data-ai-model]');
      await expect(chip).toHaveClass(/is-find/);
      await expect(chip).toBeVisible();
      await expect(chip.locator('[data-ai-model-find] svg')).toBeVisible();
      await expect(chip.locator('[data-ai-model-name]')).toBeHidden();
      await expect(chip).toHaveText('', { useInnerText: true });
      await expect(chip).toHaveAttribute('aria-label', '站内搜索（不经 AI）');
      await expect(ai.locator('[data-ai-model-lock]')).toHaveCount(0);
      /* 建议问题换成关键词 */
      await expect(ai.locator('.sgx-ai-sug')).toHaveText(['音乐', '博客', '游戏']);
      await askIn(page, '最近在听什么');
      const items = ai.locator('.sgx-ai-msg[data-find] .sgx-ai-find');
      await expect(items).toHaveCount(5);
      expect(log.posts).toBe(0);
      expect(log.finds.length).toBe(1);
      expect(log.finds[0].searchParams.get('q')).toBe('最近在听什么');
      expect(log.finds[0].searchParams.get('lang')).toBe('zh');
      expect(log.finds[0].searchParams.get('mode')).toBe('recall');
      /* 同一个 /music/zh/ 三条只留第一条 */
      await expect(ai.locator('.sgx-ai-find-t')).toHaveText(['太阳之子', '网站改版：把整个站做成一个终端', '动物森友会', 'v5：一个终端', '身份统一 v6']);
      await expect(items.first().locator('.sgx-ai-find-p')).toHaveText('/music/zh/');
      await expect(items.first().locator('.sgx-ai-find-s')).toHaveText('奇趣 · 音乐');
      await expect(items.nth(1)).toHaveAttribute('href', '/blog/zh/post/terminal/');
      await expect(ai.locator('[data-ai-find-login]')).toHaveCount(0);
      await expect(ai.locator('.sgx-ai-msg[data-state="error"]')).toHaveCount(0);
      /* 整条可点：站内同窗打开（关窗口后跳转） */
      await items.nth(1).click();
      await expect(page).toHaveURL(/\/blog\/zh\/post\/terminal\/$/);
    });
  }

  test('索引档胶囊说明：401 一行说明「站内搜索，不经 AI。登录后可用」，没有 su 按钮（浏览页不挂终端）', async ({ page }) => {
    await go(page, '/zh/status/');
    await tiered(page, 401);
    await openAi(page);
    const ai = page.locator('#sgx-ai');
    const chip = ai.locator('[data-ai-model]');
    const info = ai.locator('[data-ai-finfo]');
    await expect(chip).toHaveClass(/is-find/);
    await chip.click();
    await expect(chip).toHaveAttribute('aria-expanded', 'true');
    await expect(info).toBeVisible();
    await expect(info.locator('.sgx-ai-finfo-t')).toHaveText('站内搜索，不经 AI。登录后可用');
    await expect(ai.locator('[data-ai-models]')).toBeHidden();
    await expect(ai.locator('[data-ai-finfo-su], [data-ai-find-login]')).toHaveCount(0);
  });

  test('索引档胶囊说明 · 403：没有 su 按钮', async ({ page }) => {
    await go(page, '/zh/status/');
    await tiered(page, 403);
    await openAi(page);
    const ai = page.locator('#sgx-ai');
    const chip = ai.locator('[data-ai-model]');
    await expect(chip).toHaveClass(/is-find/);
    await chip.click();
    const info = ai.locator('[data-ai-finfo]');
    await expect(info).toBeVisible();
    await expect(info.locator('.sgx-ai-finfo-t')).toHaveText('站内搜索，不经 AI。这个账号没有 AI 权限');
    await expect(info.locator('[data-ai-finfo-su]')).toHaveCount(0);
    await chip.click();
    await expect(info).toBeHidden();
  });

  test('索引档 0 条：一行固定文案（没有「登录后可问 AI」入口）；degraded / 429 各一行固定文案；历史里标成搜索', async ({ page }) => {
    await go(page, '/zh/status/');
    await tiered(page, 401, (u) => {
      const q = u.searchParams.get('q');
      if (q === '没有的东西') return json({ ok: true, data: { q, results: [] } });
      if (q === '降级') return json({ ok: true, data: { q, results: [], degraded: true } });
      if (q === '太快') return { status: 429, contentType: 'application/json', body: '{"ok":false,"error":{"code":"common.rate_limited","detail":{"retry_after_ms":60000}}}' };
      return json({ ok: true, data: { q, results: FIND } });
    });
    await openAi(page);
    const ai = page.locator('#sgx-ai');
    await askIn(page, '没有的东西');
    const none = ai.locator('.sgx-ai-msg[data-find]').last();
    await expect(none.locator('.sgx-ai-find-none')).toHaveText('站里没找到相关内容，换个说法试试');
    await expect(none.locator('[data-ai-find-login]')).toHaveCount(0);
    await askIn(page, '降级');
    await expect(ai.locator('.sgx-ai-msg[data-state="error"]').last()).toHaveText('搜索暂时不可用 · 稍后再试');
    await askIn(page, '太快');
    await expect(ai.locator('.sgx-ai-msg[data-state="error"]').last()).toHaveText('搜得太频繁了 · 一分钟后再试');
    /* 历史：这份对话带「搜索」小标记；找回来不重新请求 */
    await ai.locator('[data-ai-history]').click();
    await expect(ai.locator('.sgx-ai-hist-item').first().locator('[data-ai-hist-find]')).toHaveText('搜索');
  });

  test('模型档会话中途 POST /api/answers 回 403 forbidden：这一问不显示一般错误，当场切索引档、用同一句重问 /api/find，胶囊换成放大镜', async ({ page }) => {
    await go(page, '/zh/status/');
    const finds = [];
    let posts = 0;
    await page.route('**/api/{answers,models}', (r) => {
      if (r.request().method() === 'GET') return r.fulfill(json({ ok: true, data: { default: 'g4', can_choose: false, models: [{ id: 'g4', label: 'Gemma 4' }] } }));
      posts++;
      return r.fulfill({ status: 403, contentType: 'application/json', body: '{"ok":false,"error":{"code":"common.forbidden"}}' });
    });
    await page.route('**/api/find?**', (r) => {
      const u = new URL(r.request().url());
      finds.push(u);
      return r.fulfill(json({ ok: true, data: { q: u.searchParams.get('q'), results: FIND } }));
    });
    await openAi(page);
    const ai = page.locator('#sgx-ai');
    const chip = ai.locator('[data-ai-model]');
    await expect(chip).toHaveText(/Gemma 4/);
    await expect(chip).not.toHaveClass(/is-find/);
    await askIn(page, '在用什么设备');
    await expect(ai.locator('.sgx-ai-msg[data-find] .sgx-ai-find')).toHaveCount(5);
    await expect(ai.locator('.sgx-ai-msg[data-state="error"]')).toHaveCount(0);
    await expect(ai).not.toContainText('当前用户没有 AI 窗口的权限');
    expect(posts).toBe(1);
    expect(finds.map((u) => u.searchParams.get('q'))).toEqual(['在用什么设备']);
    await expect(chip).toHaveClass(/is-find/);
    await expect(chip).toHaveAttribute('aria-label', '站内搜索（不经 AI）');
    /* 之后的问都走索引档 */
    await askIn(page, '游戏');
    await expect(ai.locator('.sgx-ai-msg[data-find]')).toHaveCount(2);
    expect(posts).toBe(1);
    expect(finds.length).toBe(2);
  });

  test('头部头像：/avatar/96.webp（圆形、alt 空、没有 #/$ 角标）；加载失败回落 G', async ({ page }) => {
    const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    await go(page, '/zh/status/', { route: (p) => p.route('**/avatar/96.webp', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG })) });
    await page.route('**/api/{answers,models}', (r) => r.fulfill(json({ ok: true, data: { default: 'g4', can_choose: false, models: [{ id: 'g4', label: 'Gemma 4' }] } })));
    await openAi(page);
    const badge = page.locator('#sgx-ai [data-ai-badge]');
    const img = badge.locator('img');
    await expect(img).toHaveAttribute('src', '/avatar/96.webp');
    await expect(img).toHaveAttribute('alt', '');
    await expect(img).toBeVisible();
    expect(await img.evaluate((el) => getComputedStyle(el).borderRadius)).toBe('50%');
    await expect(badge.locator('.sgx-ai-badge-g')).toBeHidden();
    await expect(page.locator('#sgx-ai .sgx-tb-av-mark')).toHaveCount(0);
    await expect(badge).not.toHaveAttribute('data-fallback', '');
  });

  test('头部头像加载失败（404）：回落 G 徽标', async ({ page }) => {
    await go(page, '/zh/status/', { route: (p) => p.route('**/avatar/96.webp', (r) => r.fulfill({ status: 404, body: '' })) });
    await page.route('**/api/{answers,models}', (r) => r.fulfill(json({ ok: true, data: { default: 'g4', can_choose: false, models: [{ id: 'g4', label: 'Gemma 4' }] } })));
    await openAi(page);
    const badge = page.locator('#sgx-ai [data-ai-badge]');
    await expect(badge).toHaveAttribute('data-fallback', '');
    await expect(badge.locator('img')).toHaveCount(0);
    await expect(badge.locator('.sgx-ai-badge-g')).toBeVisible();
    await expect(badge).toHaveText('G');
  });

  test('模型胶囊：登了账号能在窗口里换（写 sgx-ai-model，发问带上）；站内链接只在正文里（不另列来源卡片，ADR-0004 C7）、建议问题点了就问', async ({ page }) => {
    let body = null;
    await go(page, '/zh/status/');
    await page.route('**/api/{answers,models}', (r) => {
      if (r.request().method() === 'GET') return r.fulfill(json({ ok: true, data: { default: 'g4', can_choose: true, models: [{ id: 'g4', label: 'Gemma 4' }, { id: 'gf', label: 'Gemini Flash' }] } }));
      body = r.request().postDataJSON();
      const sse = 'event: delta\ndata: ' + JSON.stringify({ text: '写过：[AI 代理协作开发规范白皮书](/blog/post/2026-10-11-agent-collaboration-whitepaper-v2/)' }) + '\n\nevent: done\ndata: {}\n\n';
      return r.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: sse });
    });
    await page.locator('.sgx-tb-ask').click();
    const ai = page.locator('#sgx-ai');
    const chip = ai.locator('[data-ai-model]');
    await expect(chip).toHaveText(/Gemma 4/);
    await chip.click();
    await expect(chip).toHaveAttribute('aria-expanded', 'true');
    await ai.locator('.sgx-ai-mopt', { hasText: 'Gemini Flash' }).click();
    await expect(chip).toHaveText(/Gemini Flash/);
    expect(await page.evaluate(() => localStorage.getItem('sgx-ai-model'))).toBe('gf');
    await ai.locator('.sgx-ai-sug').first().click();
    const link = ai.locator('.sgx-ai-md a', { hasText: 'AI 代理协作开发规范白皮书' });
    await expect(link).toHaveCount(1);
    await expect(link).toHaveAttribute('href', '/blog/post/2026-10-11-agent-collaboration-whitepaper-v2/');
    await expect(ai.locator('.sgx-ai-srcs, .sgx-ai-src')).toHaveCount(0);
    expect(body.q).toBe('最近在听什么');
    expect(body.model).toBe('gf');
  });
});
