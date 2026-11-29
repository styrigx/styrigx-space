/* 书库 E2E（设计稿 space-tasks「2026-11-28 书库并入 space 设计稿-v1.0」第 2 个 PR）：对着生产构建 space/web/public（主站和各子站同一个 Hugo 站），
 * 起模拟 Pages 的静态服务器（space/scripts/blog/serve-static.mjs），书库在 /book/ 下，阅读器第三方库在 /book/vendor/。
 * 接口不连线上：spec 用 page.route 把 /book/api/* 转给真的 atlas-core 书库代码（tests/book/e2e/_harness.mjs，内存 D1 / R2）。
 * 设备：手机 412×915 / 360×800（isMobile + hasTouch），桌面 1440×900。
 * book-visual.spec.mjs 是视觉回归：只在基线目录 book-visual.spec.mjs-snapshots/ 存在或 SGX_SHOTS=1 时截图比对（基线只在 CI 生成：update-snapshots.yml），
 * 平时只跑同一用例里的布局断言。CI 见仓库根 .github/workflows/deploy.yml 的 e2e-sites (book)。
 */
const { defineConfig } = require('@playwright/test');

const PHONE = { deviceScaleFactor: 2.625, isMobile: true, hasTouch: true };

module.exports = defineConfig({
  testDir: '../e2e',
  testMatch: ['*.spec.mjs'],
  expect: {
    toHaveScreenshot: { maxDiffPixelRatio: 0.02, threshold: 0.2, animations: 'disabled' },
  },
  projects: [
    { name: 'phone-412', use: { browserName: 'chromium', viewport: { width: 412, height: 915 }, ...PHONE } },
    { name: 'phone-360', testIgnore: ['book-visual.spec.mjs'], use: { browserName: 'chromium', viewport: { width: 360, height: 800 }, ...PHONE } },
    { name: 'desktop-1440', use: { browserName: 'chromium', viewport: { width: 1440, height: 900 } } },
  ],
  webServer: {
    command: 'node ../../../space/scripts/blog/serve-static.mjs ../../../space/web/public 8935',
    port: 8935,
    reuseExistingServer: true,
  },
  use: {
    baseURL: 'http://localhost:8935',
    timezoneId: 'Asia/Shanghai',
    locale: 'en-US',
    trace: 'retain-on-failure',
  },
  reporter: [['list']],
  timeout: 60000,
});
