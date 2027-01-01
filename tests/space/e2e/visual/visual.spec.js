/**
 * 2.4.0 E：视觉回归测试。
 * 5 视口 × 中英 × 深浅色 × 主要页面（/；进站 v3 L1 删了 /security/、/security/lock/、/security/tempkeys/，盾牌截图见 baseline-shield-open；P4-3 PR-4b 主页和设置合成旷野页，原设置首页那组截图删除（内容并进 /）；2026-10-22 /search/ 页删除（改成原地搜索层，见 baseline-search-open）；B2-2 删除 /store/，2026-10-19 删除 /files/，
 * 2026-10-20 /browser/ 拆成 /bookmarks/ + /search/，2026-10-21 主站书签下线（迁到 奇趣 Curio），/bookmarks/ 截图删除）
 * + F 的基准（弹层打开）+ 快捷面板打开（第 1 页导航 baseline-quick-panel-nav-open、第 2 页快捷设置 baseline-quick-panel-open）+ AI 窗口打开（baseline-ai-panel-open）。
 * 2026-11-04 P5-1（顶栏全大椭圆，方案 6.6）：全部重拍；baseline-drawer-open（导航抽屉删了）换成 baseline-quick-panel-nav-open；
 * baseline-search-open 删除、不重拍（导航页不放搜索框，搜索层在 P4-2 随页面退役，定案第 2 条）。
 * 首次运行：npx playwright test --update-snapshots 生成基准；
 * 后续运行自动对比，不一致即失败。
 *
 * Hark：goto 用 domcontentloaded + 等具体元素，不用 networkidle
 * （CI 里外部请求会让 networkidle 永远等不到）；删掉全部 waitForTimeout。
 */
const { test } = require('@playwright/test');
/* 2026-11 UI 重设计 PR-1：旧截图基线已删除（普通提交，不改历史），新精简基线在重设计最后一个 PR 重拍；
   在那之前不比截图（SHOTS = false），同一用例里的布局 / 行为断言照跑。重拍时改回 true。 */
const SHOTS = true;
const { blockExternalRequests, freezeTime, expect } = require('../helpers/helpers');
const { mockAccount, V6_USER } = require('../helpers/account-term.cjs');

const VIEWPORTS = {
  mobile: { width: 412, height: 915 },
  landscape: { width: 915, height: 412 },
  tabletPortrait: { width: 800, height: 1280 },
  tabletLandscape: { width: 1280, height: 800 },
  desktop: { width: 1920, height: 1080 },
};
/* 安全与隐私：新页面加入视觉回归（先只报告，基线未生成前不阻塞） */
/* 2026-11-08 账号 UI 改版：/account/ 整页（总览 / 账号安全 / 重置 / 应用授权）删除，账号在头像下拉的账号终端里，
   截图改拍终端各层（见下「账号终端」一组）；原 /account/* 四页 × 5 视口 × 中英 × 深浅、account-login-* 和 account-sub-devices 一并删除 */
const PAGES = ['/']; /* 进站 v3 L1：安全页三页删除（盾牌命令行取代），截图 *_security_* / mobile-space-tempkeys-* 一并删除 */
const fxStatus = require('../../../fixtures/status-summary.cjs');
const LANGS = [
  /* P4-3 PR-4c：英文无前缀、中文 /zh/（截图名不变） */
  { prefix: '/zh', name: 'zh' },
  { prefix: '', name: 'en' },
];
/* 2026-11-12 调色板 v4：没有深浅模式，深浅由调色板决定——light = 浅套雾霾蓝 dustyblue，dark = 默认陶土 terra（深套）；截图名照旧 */
const THEMES = [
  { name: 'light', setup: 'light' },
  { name: 'dark', setup: 'dark' },
];

/* 页面主容器：等它出现即认为页面主体已渲染 */
const MAIN = 'main, #app-grid';

/** 等页面就绪：主容器可见 + 字体加载完成 */
async function waitPageReady(pg) {
  await expect(pg.locator(MAIN).first()).toBeVisible({ timeout: 15000 });
  await pg.evaluate(() => document.fonts.ready);
}

/** 所有组合：视口 × 语言 × 主题 × 页面 */
for (const [vpName, vp] of Object.entries(VIEWPORTS)) {
  for (const lang of LANGS) {
    for (const theme of THEMES) {
      for (const page of PAGES) {
        const name = `${vpName}-${lang.name}-${theme.name}${page.replace(/\//g, '_')}`;
        test(name, async ({ page: pg }) => {
          await pg.setViewportSize(vp);
          await blockExternalRequests(pg);
          /* 关掉动画，保证截图稳定（goto 之前设置，context 级生效） */
          await pg.emulateMedia({ reducedMotion: 'reduce' });
          /* 预置主题 + 冻结时间，避免动态内容导致截图不稳定
             （锁屏由构建期 SGX_TEST_NO_LOCK=1 禁用，见 deploy.yml） */
          await pg.addInitScript((t) => {
            if (t === 'light') {
              try { localStorage.setItem('sgx-palette', 'dustyblue'); } catch (e) {}
            }
          }, theme.setup);
          /* 2.8.0：语言跟随系统（2.7.0 起）会按浏览器 locale 跳到另一种语言（P4-3 PR-4c 起英文 /、中文 /zh/），
             Playwright 默认 en-US 会导致中文截图拍到英文页。
             按测试语言显式钉住 sgx-lang，保证截图语言确定、基线可复现；
             跟随行为本身由 lang-follow.spec.js 单独覆盖。 */
          await pg.addInitScript((ln) => {
            try { localStorage.setItem('sgx-lang', ln); } catch (e) {}
          }, lang.name);
          /* 2.8.0：中文走系统字体回退，不同机器默认中文字体不同会导致截图漂移。
             在默认栈尾部显式指定 Noto Sans CJK SC（CI 已安装，见 deploy.yml），
             拉丁文仍走原栈（Inter/webfont），保证截图跨环境一致。 */
          await pg.addStyleTag({
            content: 'html{font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans CJK SC","Noto Sans CJK",sans-serif !important}',
          });
          await freezeTime(pg);
          await pg.goto(lang.prefix + page, { waitUntil: 'domcontentloaded' });
          await waitPageReady(pg);
          if (SHOTS) await expect(pg).toHaveScreenshot(`${name}.png`, {
            fullPage: false,
            animations: 'disabled',
            /* 遮罩动态区域：门内倒计时数字（P4-2c 起首页时钟、天气已删）；
               首页 neofetch 的 Built 行是 Hugo 构建时的墙钟（精确到分）、Build 行是提交短 SHA，生成和对比不是同一次构建 / 同一个提交，都盖掉 */
            mask: [pg.locator('#sgx-credential-countdown .sgx-credential-countdown-text'), pg.locator('[data-about="built"], [data-about="build"]')],
          });
        });
      }
    }
  }
}

/* F 基准 1（日期和时间弹层）P4-2c 随日期和时间设置一起删除 */

/** 快捷面板 / AI 窗口截图的共同准备：手机、减弱动效、中文、固定字体和时间，旷野子页 /status/（P4-3 PR-4b 前是 /display/，显示页已删除） */
async function frameShotPage(pg) {
  await pg.setViewportSize(VIEWPORTS.mobile);
  await blockExternalRequests(pg);
  await pg.emulateMedia({ reducedMotion: 'reduce' });
  await pg.addInitScript(() => {
    try { localStorage.setItem('sgx-lang', 'zh'); } catch (e) {}
  });
  await pg.addStyleTag({
    content: 'html{font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans CJK SC","Noto Sans CJK",sans-serif !important}',
  });
  await freezeTime(pg);
  await pg.goto('/zh/status/', { waitUntil: 'domcontentloaded' }); /* P4-3 PR-4c：中文 /zh/ */
  await waitPageReady(pg);
}
/** 点快捷面板图标，等面板稳定在打开状态（不拍滑下中途）。2026-11-07 PR-4b 2/2：快捷面板只有一页（没有导航 / 快捷设置两页），导航搬到九宫格面板 */
async function openQuickPanel(pg) {
  await pg.click('.sgx-tb-quick');
  await expect(pg.locator('#sgx-qp.is-open')).toBeVisible({ timeout: 10000 });
  await expect(pg.locator('#sgx-qp')).toHaveAttribute('data-state', 'open');
}
/** 点九宫格图标，等导航面板稳定在打开状态 */
async function openNavPanel(pg) {
  await pg.click('.sgx-tb-grid');
  await expect(pg.locator('.sgx-tb-grid')).toHaveAttribute('aria-expanded', 'true');
  await expect(pg.locator('#sgx-nav')).toHaveAttribute('data-state', 'open');
  await expect(pg.locator('#sgx-nav')).toBeVisible({ timeout: 10000 });
}

/* 导航面板（2026-11-07 PR-4b 2/2 起是九宫格面板，不再是快捷面板第 1 页；文件名沿用）：设置子页上点顶栏九宫格，面板落下，主站当前项高亮 */
test('baseline-quick-panel-nav-open', async ({ page: pg }) => {
  await frameShotPage(pg);
  await openNavPanel(pg);
  if (SHOTS) await expect(pg).toHaveScreenshot('baseline-quick-panel-nav-open.png', { animations: 'disabled' });
});

/* 管理页终端（前后台分离设计稿 v1.4 §十一第 11 条：终端只在 /admin/，外框与 AI 窗口同一套几何；浏览页盾牌是普通链接、不开窗，原 baseline-shield-open 删了）：
   手机 412×915，/zh/admin/ 顶栏 >_ 打开终端（站长，提示符 styrigx@space；管理页终端里不再出现访客 nobody，GUI 登录设计稿 v1.1 §七） */
test('baseline-admin-term-open', async ({ page: pg }) => {
  await pg.setViewportSize(VIEWPORTS.mobile);
  await blockExternalRequests(pg);
  await pg.emulateMedia({ reducedMotion: 'reduce' });
  await pg.addInitScript(() => { try { localStorage.setItem('sgx-lang', 'zh'); } catch (e) {} });
  await pg.addStyleTag({
    content: 'html{font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans CJK SC","Noto Sans CJK",sans-serif !important}',
  });
  await freezeTime(pg);
  await mockAccount(pg, { user: V6_USER('styrigx') });
  await pg.goto('/zh/admin/', { waitUntil: 'domcontentloaded' });
  await expect(pg.locator('.sgx-topbar')).toBeVisible({ timeout: 15000 });
  await pg.evaluate(() => document.fonts.ready);
  await pg.click('#site-nav .sgx-tb-term');
  await expect(pg.locator('#sgx-term')).toHaveAttribute('open', '');
  await expect(pg.locator('#sgx-term')).toHaveAttribute('data-state', 'open');
  await expect(pg.locator('#sgx-term [data-term-ps]')).toHaveText(/^styrigx@space/, { timeout: 10000 });
  await pg.evaluate(() => /** @type {HTMLElement} */ (document.activeElement).blur());
  if (SHOTS) await expect(pg).toHaveScreenshot('baseline-admin-term-open.png', { animations: 'disabled', caret: 'hide' });
});

/* 手机触屏终端打开（终端触屏附加键设计稿 v1.2 §九「基线」，#585；图由 update-snapshots.yml 机器人拍）：412×915、isMobile + hasTouch、命令行状态，最底一行是键排 esc tab ↑ ↓ ^C ^L。
   Playwright 的 hasTouch 不改 matchMedia('(pointer: …)')：按真机改成粗指针真、精确指针假（同 topbar/terminal.spec.js 的 fakeTouchKeyboard）。上面那张不是触屏，仍是文字提示 */
test.describe('触屏', () => {
  test.use({ viewport: VIEWPORTS.mobile, isMobile: true, hasTouch: true });
  test('baseline-admin-term-open-touch', async ({ page: pg }) => {
    await blockExternalRequests(pg);
    await pg.emulateMedia({ reducedMotion: 'reduce' });
    await pg.addInitScript(() => {
      try { localStorage.setItem('sgx-lang', 'zh'); } catch (e) {}
      const mm = window.matchMedia.bind(window);
      const noop = () => {};
      const fake = (q, m) => ({ matches: m, media: q, onchange: null, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop });
      window.matchMedia = (q) => (/pointer:\s*coarse/.test(q) ? fake(q, true) : /pointer:\s*fine/.test(q) ? fake(q, false) : mm(q));
    });
    await pg.addStyleTag({
      content: 'html{font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans CJK SC","Noto Sans CJK",sans-serif !important}',
    });
    await freezeTime(pg);
    await mockAccount(pg, { user: V6_USER('styrigx') });
    await pg.goto('/zh/admin/', { waitUntil: 'domcontentloaded' });
    await expect(pg.locator('.sgx-topbar')).toBeVisible({ timeout: 15000 });
    await pg.evaluate(() => document.fonts.ready);
    await pg.tap('#site-nav .sgx-tb-term');
    await expect(pg.locator('#sgx-term')).toHaveAttribute('open', '');
    await expect(pg.locator('#sgx-term')).toHaveAttribute('data-state', 'open');
    await expect(pg.locator('#sgx-term [data-term-ps]')).toHaveText(/^styrigx@space/, { timeout: 10000 });
    await expect(pg.locator('#sgx-term [data-term-form]')).toHaveAttribute('data-mode', 'cmd');
    await expect(pg.locator('#sgx-term [data-term-kh] [data-kh-key]')).toHaveCount(6);
    await pg.evaluate(() => { const a = /** @type {HTMLElement|null} */ (document.activeElement); if (a && a.blur) a.blur(); });
    if (SHOTS) await expect(pg).toHaveScreenshot('baseline-admin-term-open-touch.png', { animations: 'disabled', caret: 'hide' });
  });
});

/* 外观面板（2026-11 PR-1：MODE + PALETTE；分享 / 立即锁定搬进 NAVIGATE，四站同一套，主站也有分享） */
test('baseline-quick-panel-open', async ({ page: pg }) => {
  await frameShotPage(pg);
  await openQuickPanel(pg);
  await expect(pg.locator('#sgx-qp [data-qp-seg="mode"]')).toHaveCount(0); /* 调色板 v4：没有 MODE */
  await expect(pg.locator('#sgx-qp [data-qp-palette]').first()).toBeVisible();
  await expect(pg.locator('#sgx-nav [data-qp="share"]')).toHaveCount(0); /* v6 P4：分享磁贴拿掉（Gray 11-11 17:47） */
  if (SHOTS) await expect(pg).toHaveScreenshot('baseline-quick-panel-open.png', { animations: 'disabled' });
});

/* AI 窗口打开（2026-11-04 P5-1，方案 5.5）：空状态（没有历史），落在顶栏下方，和快捷面板同一种形式 */
test('baseline-ai-panel-open', async ({ page: pg }) => {
  await frameShotPage(pg);
  await pg.click('.sgx-tb-ask');
  await expect(pg.locator('#sgx-ai.is-open')).toBeVisible({ timeout: 10000 });
  await expect(pg.locator('#sgx-ai')).toHaveAttribute('data-state', 'open');
  await expect(pg.locator('#sgx-ai .sgx-ai-msg[data-greet]')).toBeVisible();
  /* 焦点在窗口里（光标闪烁不稳定）：拍之前移走 */
  await pg.evaluate(() => /** @type {HTMLElement} */ (document.activeElement).blur());
  if (SHOTS) await expect(pg).toHaveScreenshot('baseline-ai-panel-open.png', { animations: 'disabled' });
});

/* ===== 账号（S9，Gray 2026-11-11：头像点开的账号卡片 #sgx-acct 只展示，账号的操作都在终端 #sgx-term 里；前后台分离设计稿 v1.4 §十一第 11 条起两者只在管理页 /admin/）=====
 * 手机 412×915 / 桌面 1920×1080 × 中英 × 深浅 × 六个状态：guest（卡片：未登录）/ home（卡片：root 已登录）——卡片；
 * pw-error（styrigx 敲 su root 密码输错一次）/ keys（passkey，一把通行密钥）/ devices（device，两个 v6 会话）/ reset（救援会话 root 的终端，whoami；
 *   恢复钥匙输入在 GUI 登录卡（v1.2 §十二 起只在独立登录页 /admin/login/），终端 rescue 命令随锁屏终端退役：管理页 GUI 登录设计稿 v1.1 §七，登录卡基线在 login/admin-login.spec.js）——终端。
 * 应用授权（卡片「应用授权」行与 grants 状态）随应用授权整套删除（定稿 v5.3 §十二）。
 * v6 P4（定稿 v5.2 §十三 P4）起身份只看 POST /api/identity whoami（替身 helpers/account-term.cjs），旧 /api/lock-session-check、GET /api/account、sudo root 删了。
 * 截图名 <视口>-acct-<状态>-<语言>-<主题>（照旧；SHOTS 关着，只跑布局 / 行为断言）。行为细节见 account/*.spec.js。 */
const ACCT_VPS = { mobile: VIEWPORTS.mobile, desktop: VIEWPORTS.desktop };
const ACCT_STATES = ['guest', 'pw-error', 'home', 'keys', 'devices', 'reset'];
const ACCT_SINCE = fxStatus.NOW - 3 * 3600 * 1000;
const ACCT_DEVICES = [
  { n: 1, path: 'root via styrigx', since: ACCT_SINCE, expiresAt: ACCT_SINCE + 3600000, current: true },
  { n: 2, path: 'styrigx', since: ACCT_SINCE - 86400000, expiresAt: ACCT_SINCE + 29 * 86400000, current: false },
];
for (const [vpName, vp] of Object.entries(ACCT_VPS)) {
  for (const lang of LANGS) {
    for (const theme of THEMES) {
      for (const state of ACCT_STATES) {
        const name = `${vpName}-acct-${state}-${lang.name}-${theme.name}`;
        test(name, async ({ page: pg }) => {
          await pg.setViewportSize(vp);
          await blockExternalRequests(pg);
          await pg.emulateMedia({ reducedMotion: 'reduce' });
          /* 身份：guest = 访客；reset = 救援会话（root，rescue）；pw-error = styrigx（wheel，su root）；其余 = root via styrigx */
          const user = state === 'guest' ? null : state === 'reset' ? Object.assign(V6_USER('root'), { rescue: true, via: '', path: 'root (rescue)' }) : state === 'pw-error' ? V6_USER('styrigx') : V6_USER('root');
          await mockAccount(pg, {
            user,
            mark: state !== 'reset',
            handlers: {
              'identity/su': [401, { ok: false, error: 'auth' }],
              'devices/list': [200, { ok: true, devices: ACCT_DEVICES }],
              'identity/passkey-list': [200, { ok: true, passkeys: [{ n: 1, name: 'Galaxy S26 Ultra', provider: 'samsung-pass', createdAt: 1760000000000, lastUsedAt: 1760000000000 }] }],
            },
          });
          await pg.addInitScript(([t, ln]) => {
            try {
              if (t === 'light') localStorage.setItem('sgx-palette', 'dustyblue');
              localStorage.setItem('sgx-lang', ln);
            } catch (e) {}
          }, [theme.setup, lang.name]);
          await pg.addStyleTag({
            content: 'html{font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans CJK SC","Noto Sans CJK",sans-serif !important}',
          });
          await freezeTime(pg);
          const card = state === 'guest' || state === 'home';
          await pg.goto(lang.prefix + '/admin/', { waitUntil: 'domcontentloaded' });
          await expect(pg.locator('.sgx-topbar')).toBeVisible({ timeout: 15000 });
          await pg.evaluate(() => document.fonts.ready);
          /** 截图 / 溢出检查的面板：卡片的 sheet，或终端窗口 */
          let sheet = '#sgx-acct .sgx-qp-sheet';
          if (card) {
            const d = pg.locator('#sgx-acct');
            await expect.poll(async () => {
              if ((await d.getAttribute('data-state')) !== 'open') await pg.locator('#site-nav .sgx-tb-av').click();
              return d.getAttribute('data-acct-state');
            }, { timeout: 10000 }).toBe(state === 'home' ? 'in' : 'guest');
            await expect(d).toHaveAttribute('data-state', 'open', { timeout: 10000 });
            await expect(d).toHaveAttribute('data-acct-state', state === 'home' ? 'in' : 'guest', { timeout: 10000 });
            await expect(d.locator('.sgx-at')).toHaveAttribute('data-at-layer', state, { timeout: 10000 });
            /* 只展示：卡片里没有命令行 */
            await expect(d.locator('input')).toHaveCount(0);
            if (state === 'home') {
              await expect(d.locator('[data-at-v="grants"]')).toHaveCount(0);
              /* P4-3（定稿 v5.5 §七）：账号安全行删了 */
              await expect(d.locator('[data-at-run]')).toHaveCount(5);
            } else await expect(d.locator('[data-at-run]')).toHaveCount(0);
          } else {
            sheet = '#sgx-term';
            const t = pg.locator('#sgx-term');
            const inp = pg.locator('#sgx-term-in');
            const form = pg.locator('#sgx-term [data-term-form]');
            const out = pg.locator('#sgx-term [data-term-out]');
            await pg.locator('#site-nav .sgx-tb-term').click();
            await expect(t).toHaveAttribute('open', '');
            await expect(pg.locator('#sgx-term [data-term-ps]')).toHaveText(user ? (user.root ? /^root@space/ : /^styrigx@space/) : /^nobody@space/, { timeout: 10000 });
            const run = async (line) => { await inp.fill(line); await inp.press('Enter'); };
            if (state === 'pw-error') {
              await run('su root');
              await expect(form).toHaveAttribute('data-mode', 'pick', { timeout: 10000 });
              await inp.press('1');
              await expect(form).toHaveAttribute('data-mode', 'pw');
              await inp.fill('wrong-value');
              await inp.press('Enter');
              await expect(out.locator('.sgx-at-l--er')).toHaveCount(1, { timeout: 8000 });
            } else if (state === 'reset') {
              await run('whoami');
              await expect(out.locator('> div').last()).toHaveText('root', { timeout: 10000 });
              await expect(form).toHaveAttribute('data-mode', 'cmd');
            } else {
              await run(state === 'keys' ? 'passkey' : 'device');
              await expect(out.locator('.sgx-at-p')).toHaveCount(state === 'keys' ? 1 : 2, { timeout: 10000 });
              await expect(form).toHaveAttribute('data-mode', 'cmd');
            }
          }
          await pg.evaluate(() => { const a = /** @type {HTMLElement|null} */ (document.activeElement); if (a) a.blur(); });
          /* 面板在视口里、不横向溢出 */
          const m = await pg.evaluate((sel) => {
            const de = document.documentElement;
            const r = document.querySelector(sel).getBoundingClientRect();
            return { overflow: de.scrollWidth - de.clientWidth, l: r.left, r: r.right, vw: innerWidth };
          }, sheet);
          if (m.overflow > 1) throw new Error(`横向溢出 ${m.overflow}px on ${name}`);
          expect(m.l).toBeGreaterThanOrEqual(-1);
          expect(m.r).toBeLessThanOrEqual(m.vw + 1);
          if (SHOTS) await expect(pg).toHaveScreenshot(`${name}.png`, { animations: 'disabled', caret: 'hide' });
        });
      }
    }
  }
}

/* ===== 子页（只拍手机）：账号子页（2026-10-24 PR4）云同步（总开关 + 同步项）/ 设备（此设备卡：登录方式 + 退出账号）；
 * 设置里的门内页：服务状态（/status/，原顶栏「状态」页 → 账号页 → 设置）/ 临时钥匙（/security/tempkeys/，原账号 → 临时钥匙）=====
 * 截图名 mobile-<stem>-<lang>-<theme>：账号子页 stem = account-sub-<id>，旷野子页 stem = space-status / space-tempkeys（2026-11 从 account-sub-status / account-sub-tempkeys 改名为 settings-*，P4-3 PR-4b 再改 space-*，页面内容不变）。
 * 手机 412×915 × 中英 × 深浅色。/api/status 用 tests/fixtures/status-summary.cjs（含用量），/api/account 固定已登录（设置页不读它）、设备列表固定两台。 */
const SUB_PAGES = [
  /* 对齐 PR-B：服务状态并进旷野 /status/（截图名留 space-status，新基线在重设计最后一个 PR 重拍） */
  ['space-status', '/status/', async (pg) => { await expect(pg.locator('#st-root')).toHaveAttribute('data-state', 'ready', { timeout: 10000 }); }],
  /* 账号子页（云同步 2026-11-08 删除；设备随 /account/ 整页 2026-11-08 删除，改拍账号终端 devices 层，见上「账号终端」） */
  /* 临时钥匙页 /security/tempkeys/ 随进站 v3 L1 删除（临时钥匙 / 分享链接在盾牌命令行里） */
];
for (const lang of LANGS) {
  for (const theme of THEMES) {
    for (const [stem, path, ready] of SUB_PAGES) {
      const name = `mobile-${stem}-${lang.name}-${theme.name}`;
      test(name, async ({ page: pg }) => {
        await pg.setViewportSize(VIEWPORTS.mobile);
        await blockExternalRequests(pg);
        await pg.emulateMedia({ reducedMotion: 'reduce' });
        await pg.route('**/api/account**', async (route) => {
          if (route.request().method() === 'GET') {
            await route.fulfill({ status: 200, contentType: 'application/json',
              body: JSON.stringify({ ok: true, signing: true, configured: { password: true, passkey: true }, session: { by: 'passkey', authAt: 1760000000000, expiresAt: 4102444800000, recent: true } }) });
            return;
          }
          await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, keys: [], devices: [
            { deviceId: 'aaaaaaaaaaaaaaaa', current: true, name: 'Galaxy S25 Ultra', model: 'SM-S938B', platform: 'Android', browser: 'Samsung Internet', country: 'CN', by: 'passkey', lastSeen: 1760000000000 },
            { deviceId: 'bbbbbbbbbbbbbbbb', current: false, name: 'iPad', platform: 'iOS', browser: 'Safari', country: 'CN', lastSeen: fxStatus.NOW - 3 * 3600 * 1000 },
          ] }) });
        });
        await pg.route('**/api/status', (route) => route.fulfill({ status: 200, contentType: 'application/json',
          body: JSON.stringify(fxStatus.envelope(fxStatus.withUsage(fxStatus.normal(), fxStatus.usage()))) }));
        await pg.addInitScript(([t, ln]) => {
          try {
            if (t === 'light') localStorage.setItem('sgx-palette', 'dustyblue');
            localStorage.setItem('sgx-lang', ln);
          } catch (e) {}
        }, [theme.setup, lang.name]);
        await pg.addStyleTag({
          content: 'html{font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans CJK SC","Noto Sans CJK",sans-serif !important}',
        });
        await freezeTime(pg);
        await pg.goto(lang.prefix + path, { waitUntil: 'domcontentloaded' });
        await waitPageReady(pg);
        await ready(pg);
        if (SHOTS) await expect(pg).toHaveScreenshot(`${name}.png`, { fullPage: false, animations: 'disabled' });
      });
    }
  }
}

/* ===== 服务状态页底「su / sudo 操作记录」展开态：手机 412×915 × 中英 × 深浅色 =====
 * 默认收起态已在 mobile-space-status-*（首屏，不含页底折叠区）；这里点开摘要、等两条记录渲染完，把折叠区滚到视口里拍首屏。
 * 数据：/api/status 同 space-status；/api/audits 固定两条（一条成功、一条失败），时间相对 fxStatus.NOW。 */
const AUDIT_ITEMS = [
  { ts: fxStatus.NOW - 30 * 60 * 1000, ipPrefix: '203.0.113.x', ok: true },
  { ts: fxStatus.NOW - 26 * 3600 * 1000, ipPrefix: '2001:db8:1:2::x', ok: false },
];
for (const lang of LANGS) {
  for (const theme of THEMES) {
    const name = `mobile-space-status-audit-open-${lang.name}-${theme.name}`;
    test(name, async ({ page: pg }) => {
      await pg.setViewportSize(VIEWPORTS.mobile);
      await blockExternalRequests(pg);
      await pg.emulateMedia({ reducedMotion: 'reduce' });
      await pg.route('**/api/account**', (route) => route.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify({ ok: true, signing: true, configured: { password: true, passkey: true }, session: { by: 'passkey', authAt: 1760000000000, expiresAt: 4102444800000, recent: true } }) }));
      await pg.route('**/api/status', (route) => route.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify(fxStatus.envelope(fxStatus.withUsage(fxStatus.normal(), fxStatus.usage()))) }));
      await pg.route('**/api/audits', (route) => route.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify({ ok: true, data: AUDIT_ITEMS }) }));
      await pg.addInitScript(([t, ln]) => {
        try {
          if (t === 'light') localStorage.setItem('sgx-palette', 'dustyblue');
          localStorage.setItem('sgx-lang', ln);
        } catch (e) {}
      }, [theme.setup, lang.name]);
      await pg.addStyleTag({
        content: 'html{font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans CJK SC","Noto Sans CJK",sans-serif !important}',
      });
      await freezeTime(pg);
      await pg.goto(lang.prefix + '/status/', { waitUntil: 'domcontentloaded' });
      await waitPageReady(pg);
      await expect(pg.locator('#st-root')).toHaveAttribute('data-state', 'ready', { timeout: 10000 });
      await pg.locator('#st-audit summary').click();
      await expect(pg.locator('.st-audit-item')).toHaveCount(2, { timeout: 10000 });
      await expect(pg.locator('#st-audit-body')).toHaveAttribute('aria-busy', 'false');
      await pg.locator('#st-foot').scrollIntoViewIfNeeded();
      const overflow = await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (overflow > 1) throw new Error(`横向溢出 ${overflow}px on ${name}`);
      if (SHOTS) await expect(pg).toHaveScreenshot(`${name}.png`, { fullPage: false, animations: 'disabled' });
    });
  }
}
