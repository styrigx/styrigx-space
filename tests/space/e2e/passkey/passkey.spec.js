/**
 * 预览站（真实网关 + 账号 Worker，组合入口 preview-worker.js）上的会话边界与 GUI 登录 E2E。
 *
 * v6 P4（定稿 v5.3 §十三 P4 行）：锁屏凭证、进站会话、退出所有设备随后端删旧删除；留下「旧进站会话 cookie 不算会话」。
 * 管理页 GUI 登录设计稿 v1.1（§四第 2 条、§九第 6 条）：登录改走管理页 GUI 登录卡，锁屏终端（未登录骨架唤终端、终端里 su <用户>）退役——
 * - 旧 cookie 不算会话：管理页是 GUI 登录卡（真实网关注入 locked），终端打不开、页面上没有 nobody
 * - Passkey 走 GUI 登录成功：CDP 虚拟认证器里放一把测试通行密钥（私钥现生成），预览 D1 里给站长 styrigx 挂上它的公钥（JWK，同账号 Worker 注册后存的记录），
 *   GUI 填用户名 → Passkey → su-challenge（可发现凭据）→ navigator.credentials.get → su { user, cid, credential }；真实网关放行 webmaster → 重载回原深链。
 *   跑完 lock、删掉这把通行密钥（站长行是这里补的才删）。
 * 通行密钥的验签与依赖方红线在单测里：tests/workers/account/rp.test.mjs、v6-identity-api.test.mjs。
 *
 * 运行：SGX_TEST_SUITE=passkey SGX_TEST_BASE=https://<preview> npx playwright test --config=tests/config/playwright.config.js
 * 本地没配 SGX_TEST_BASE 时跳过；CI（CI=true）里缺了直接失败。写预览 D1 的那条要 SGX_TEST_CF_*（requireCf）。
 */
const crypto = require('node:crypto');
const { test, expect } = require('@playwright/test');
const h = require('../helpers/preview-helpers.cjs');

const { BASE, ORIGIN } = h;
const WEBMASTER_UID = 1000;
const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/**
 * 管理页标记替身：预览站（SGX_ENV=preview，真实预览与本地模拟器同样）网关跳过会话检查（janus gate.js NON_PROD_ENVS），
 * 不给管理页注入 data-sgx-lock-session——登录卡只在 locked 时显示。这里按网关 pageStateOf 的口径补上：
 * 用这次请求的 cookie 问真实账号 Worker whoami（同源 POST /api/identity），有身份注入 valid，否则 locked。网关与账号 Worker 行为不动。
 * @param {import('@playwright/test').Page} page
 */
async function adminGate(page) {
  await page.route((u) => u.origin === ORIGIN && /^\/(zh\/)?admin(\/|$)/.test(u.pathname), async (route) => {
    if (route.request().resourceType() !== 'document') return route.fallback();
    const cookie = (await route.request().allHeaders()).cookie || '';
    let signedIn = false;
    try {
      const r = await fetch(ORIGIN + '/api/identity', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: cookie },
        body: JSON.stringify({ action: 'whoami' }),
      });
      const j = await r.json();
      signedIn = !!(j && j.ok && j.data && j.data.user && !j.data.user.rescue);
    } catch (e) {}
    const res = await route.fetch();
    const mark = signedIn ? 'valid' : 'locked';
    const html = (await res.text()).replace(/<html([^>]*)>/, (m, a) => '<html' + a.replace(/\sdata-sgx-lock-session="[^"]*"/, '') + ' data-sgx-lock-session="' + mark + '">');
    await route.fulfill({ response: res, body: html, headers: { ...res.headers(), 'content-type': 'text/html; charset=utf-8' } });
  });
}

test.describe('会话边界与 GUI 登录 e2e（预览站）', () => {
  h.requirePreview(test);

  test('旧进站会话 cookie（sgx-space-session=1）不算会话：接口 401；管理页是 GUI 登录卡，终端打不开，页面无 nobody', async ({ page }) => {
    await page.context().addCookies([
      { name: 'sgx-space-session', value: '1', url: ORIGIN + '/', httpOnly: true, secure: ORIGIN.startsWith('https:'), sameSite: 'Lax' },
    ]);
    const pr = await h.apiGet(page, '/api/prefs');
    expect(pr.status).toBe(401);
    await adminGate(page);
    await page.goto(BASE + '/zh/admin/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveAttribute('data-sgx-lock-session', 'locked');
    await expect(page.locator('#sgx-login')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('html')).toHaveAttribute('data-sgx-login', 'signin');
    await page.keyboard.press('Control+k');
    await page.waitForTimeout(300);
    await expect(page.locator('#sgx-term')).not.toHaveAttribute('open', '');
    expect(await page.evaluate(() => document.body.innerText)).not.toMatch(/nobody/);
  });

  test('Passkey 走 GUI 登录：填用户名 → Passkey → 真实 su（可发现凭据 challenge）→ 重载回原深链、webmaster 管理页；终端 styrigx@space:~$', async ({ page }) => {
    h.requireCf(test);
    test.setTimeout(h.KV_TEST_TIMEOUT);
    const rpId = new URL(BASE).hostname;
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const jwk = publicKey.export({ format: 'jwk' });
    const credRaw = crypto.randomBytes(16);
    const handleRaw = crypto.randomBytes(16);
    const credId = b64url(credRaw);
    const record = { name: 'e2e-gui-login', provider: '', aaguid: '', createdAt: Date.now(), lastUsedAt: 0, credId, publicKey: { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, signCount: 0, uv: 1 };
    const had = await h.d1Query('SELECT uid FROM account_users WHERE uid = ?', [WEBMASTER_UID]);
    const addedUser = !(had.results && had.results.length);
    if (addedUser) await h.d1Query('INSERT INTO account_users (uid, name, avatar, expires_at, epoch, disabled, created_at) VALUES (?, \'styrigx\', \'\', 0, 0, 0, ?)', [WEBMASTER_UID, Date.now()]);
    await h.d1Query('INSERT INTO account_user_passkey (credential_id, uid, user_handle, legacy_handle, record) VALUES (?, ?, ?, \'\', ?)', [credId, WEBMASTER_UID, b64url(handleRaw), JSON.stringify(record)]);
    const auth = await h.addVirtualAuth(page, { uv: true });
    try {
      await auth.cdp.send('WebAuthn.addCredential', {
        authenticatorId: auth.authenticatorId,
        credential: {
          credentialId: credRaw.toString('base64'),
          isResidentCredential: true,
          rpId: rpId,
          privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
          userHandle: handleRaw.toString('base64'),
          signCount: 0,
        },
      });
      await adminGate(page);
      const url = BASE + '/zh/admin/daymark/';
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      await expect(page.locator('#sgx-login')).toBeVisible({ timeout: 15000 });
      await page.locator('#sgx-login-user').fill('styrigx');
      const reloaded = page.waitForEvent('load', { timeout: 60000 });
      await page.locator('#sgx-login [data-login-passkey]').click();
      await reloaded;
      await expect(page).toHaveURL(url);
      await expect(page.locator('html')).toHaveAttribute('data-sgx-lock-session', 'valid', { timeout: 15000 });
      await expect(page.locator('#sgx-login')).toBeHidden();
      await page.keyboard.press('Control+k');
      await expect(page.locator('#sgx-term [data-term-ps]')).toHaveText('styrigx@space:~$', { timeout: 15000 });
    } finally {
      await page.evaluate(() => fetch('/api/identity', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'lock' }) }).then((r) => r.status)).catch(() => 0);
      await auth.remove();
      await h.d1Query('DELETE FROM account_user_passkey WHERE credential_id = ?', [credId]);
      if (addedUser) await h.d1Query('DELETE FROM account_users WHERE uid = ?', [WEBMASTER_UID]);
    }
  });
});
