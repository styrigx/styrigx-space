/**
 * 预览站（真实网关 + 账号 Worker，组合入口 preview-worker.js）上的会话边界与 GUI 登录 E2E。
 *
 * v6 P4（定稿 v5.3 §十三 P4 行）：锁屏凭证、进站会话、退出所有设备随后端删旧删除；留下「旧进站会话 cookie 不算会话」。
 * 管理页 GUI 登录设计稿 v1.1（§四第 2 条、§九第 6 条）：登录改走管理页 GUI 登录卡，锁屏终端（未登录骨架唤终端、终端里 su <用户>）退役——
 * - 旧 cookie 不算会话：打开管理页被送到独立登录页（管理页 GUI 登录设计稿 v1.2 §十二 12.3），登录卡（locked），终端打不开、页面上没有 nobody
 * - Passkey 走 GUI 登录成功（v6.5.4 第 6–8 条，§5.3：不要用户名，由钥匙认人）：CDP 虚拟认证器里放一把测试通行密钥（私钥现生成），
 *   预览 D1 里给站长 styrigx 挂上它的公钥（JWK，同账号 Worker 注册后存的记录），GUI 不填用户名 → Passkey → su-challenge（可发现凭据）
 *   → navigator.credentials.get → su { cid, credential }（请求体没有 user）；重载登录页 → 送回 next 深链（v1.2 §十二 12.6）；钥匙的 signCount / lastUsedAt 回写、审计 su styrigx。
 *   跑完 lock、删掉这把通行密钥（站长行是这里补的才删）。
 * - root 的钥匙走公开登录被拒（v6.5.4 第 9 条）：同一句 bad_credentials、不签会话、登录卡不出专门提示；审计只记 `login-fail su`（不带用户名）；
 *   验签在先，root 钥匙的 signCount / lastUsedAt 照样回写（接受）。
 * - 访客 su root + 密码（v6.5.4 第 14 条）：通用 bad_credentials（401），不再 permission_denied { need: wheel }；审计 login-fail su root。
 * 通行密钥的验签与依赖方红线在单测里：tests/workers/account/rp.test.mjs、v6-identity-api.test.mjs。
 *
 * 运行：SGX_TEST_SUITE=passkey SGX_TEST_BASE=https://<preview> npx playwright test --config=tests/config/playwright.config.js
 * 本地没配 SGX_TEST_BASE 时跳过；CI（CI=true）里缺了直接失败。写预览 D1 的那条要 SGX_TEST_CF_*（requireCf）。
 */
const crypto = require('node:crypto');
const { test, expect } = require('@playwright/test');
const h = require('../helpers/preview-helpers.cjs');
const { adminRedirect, fulfillRedirect } = require('../helpers/admin-login.cjs');

const { BASE, ORIGIN } = h;
const WEBMASTER_UID = 1000;
const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const ROOT_UID = 0;

/**
 * 预览 D1 里给某个用户挂一把测试通行密钥（私钥现生成，公钥 JWK 同账号 Worker 注册后存的记录）；用户行缺就补上（drop 时一起删）。
 * @param {number} uid @param {string} name @param {string} label
 */
async function seedKey(uid, name, label) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const credRaw = crypto.randomBytes(16);
  const handleRaw = crypto.randomBytes(16);
  const credId = b64url(credRaw);
  const record = { name: label, provider: '', aaguid: '', createdAt: Date.now(), lastUsedAt: 0, credId, publicKey: { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, signCount: 0, uv: 1 };
  const had = await h.d1Query('SELECT uid FROM account_users WHERE uid = ?', [uid]);
  const addedUser = !(had.results && had.results.length);
  if (addedUser) await h.d1Query('INSERT INTO account_users (uid, name, avatar, expires_at, epoch, disabled, created_at) VALUES (?, ?, \'\', 0, 0, 0, ?)', [uid, name, Date.now()]);
  await h.d1Query('INSERT INTO account_user_passkey (credential_id, uid, user_handle, legacy_handle, record) VALUES (?, ?, ?, \'\', ?)', [credId, uid, b64url(handleRaw), JSON.stringify(record)]);
  return {
    credId, credRaw, handleRaw, privateKey,
    drop: async () => {
      await h.d1Query('DELETE FROM account_user_passkey WHERE credential_id = ?', [credId]);
      if (addedUser) await h.d1Query('DELETE FROM account_users WHERE uid = ?', [uid]);
    },
  };
}

/** 把钥匙放进 CDP 虚拟认证器（可发现凭据，带 userHandle）。每个用例只放一把，不触发选择器。 @param {any} auth @param {any} key */
async function putKey(auth, key) {
  await auth.cdp.send('WebAuthn.addCredential', {
    authenticatorId: auth.authenticatorId,
    credential: {
      credentialId: key.credRaw.toString('base64'),
      isResidentCredential: true,
      rpId: new URL(BASE).hostname,
      privateKey: key.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
      userHandle: key.handleRaw.toString('base64'),
      signCount: 0,
    },
  });
}

/** 库里这把钥匙的 record（signCount / lastUsedAt） @param {string} credId */
async function keyRecord(credId) {
  const r = await h.d1Query('SELECT record FROM account_user_passkey WHERE credential_id = ?', [credId]);
  return JSON.parse(r.results[0].record);
}

/** t0 之后写的审计（command / uid / ok） @param {number} t0 */
async function auditsSince(t0) {
  const r = await h.d1Query('SELECT command, uid, ok FROM account_user_audit WHERE ts >= ? ORDER BY ts', [t0]);
  return (r.results || []).map((x) => ({ command: x.command, uid: x.uid === null ? null : Number(x.uid), ok: Number(x.ok) }));
}

/**
 * 管理页网关替身：预览站（SGX_ENV=preview，真实预览与本地模拟器同样）网关跳过会话检查（janus gate.js NON_PROD_ENVS），
 * 不给管理页注入 data-sgx-lock-session、也不 302——登录卡只在 locked 时显示。这里按网关 adminPage 的口径补上（v1.2 §十二 12.3）：
 * 用这次请求的 cookie 问真实账号 Worker whoami（同源 POST /api/identity），有（非救援）身份算 console 身份（预览里能登录的只有 styrigx / root，都在 console）。
 * 302 与否、302 到哪用 helpers/admin-login.cjs adminRedirect（网关同一份 safeAdminNext），302 用 fulfillRedirect 的替身页；不跳的注入 valid / locked。网关与账号 Worker 行为不动。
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
    const to = await adminRedirect(new URL(route.request().url()), route.request().method(), signedIn);
    if (to) return fulfillRedirect(route, to);
    const res = await route.fetch();
    const mark = signedIn ? 'valid' : 'locked';
    const html = (await res.text()).replace(/<html([^>]*)>/, (m, a) => '<html' + a.replace(/\sdata-sgx-lock-session="[^"]*"/, '') + ' data-sgx-lock-session="' + mark + '">');
    await route.fulfill({ response: res, body: html, headers: { ...res.headers(), 'content-type': 'text/html; charset=utf-8' } });
  });
}

test.describe('会话边界与 GUI 登录 e2e（预览站）', () => {
  h.requirePreview(test);

  test('旧进站会话 cookie（sgx-space-session=1）不算会话：接口 401；管理页送到登录页（GUI 登录卡），终端打不开，页面无 nobody', async ({ page }) => {
    await page.context().addCookies([
      { name: 'sgx-space-session', value: '1', url: ORIGIN + '/', httpOnly: true, secure: ORIGIN.startsWith('https:'), sameSite: 'Lax' },
    ]);
    const pr = await h.apiGet(page, '/api/prefs');
    expect(pr.status).toBe(401);
    await adminGate(page);
    await page.goto(BASE + '/zh/admin/', { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL((u) => u.pathname.endsWith('/zh/admin/login/') && u.search === '?next=%2Fzh%2Fadmin%2F', { timeout: 15000 });
    await expect(page.locator('html')).toHaveAttribute('data-sgx-lock-session', 'locked');
    await expect(page.locator('#sgx-login')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('html')).toHaveAttribute('data-sgx-login', 'signin');
    await page.keyboard.press('Control+k');
    await page.waitForTimeout(300);
    await expect(page.locator('#sgx-term')).not.toHaveAttribute('open', '');
    expect(await page.evaluate(() => document.body.innerText)).not.toMatch(/nobody/);
  });

  test('Passkey 走 GUI 登录：深链送到登录页 ?next= → 不填用户名 → Passkey → 真实 su（请求体没有 user，钥匙认人）→ 重载、送回原深链；signCount / lastUsedAt 回写；终端 styrigx@space:~$', async ({ page }) => {
    h.requireCf(test);
    test.setTimeout(h.KV_TEST_TIMEOUT);
    const t0 = Date.now();
    const key = await seedKey(WEBMASTER_UID, 'styrigx', 'e2e-gui-login');
    const auth = await h.addVirtualAuth(page, { uv: true });
    try {
      await putKey(auth, key);
      await adminGate(page);
      const suBodies = [];
      page.on('request', (r) => {
        if (r.method() !== 'POST' || !r.url().endsWith('/api/identity')) return;
        try { const b = JSON.parse(r.postData() || '{}'); if (b.action === 'su') suBodies.push(b); } catch (e) {}
      });
      const url = BASE + '/zh/admin/daymark/';
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      await expect(page).toHaveURL((u) => u.pathname.endsWith('/zh/admin/login/') && u.search === '?next=%2Fzh%2Fadmin%2Fdaymark%2F', { timeout: 15000 });
      await expect(page.locator('#sgx-login')).toBeVisible({ timeout: 15000 });
      await expect(page.locator('#sgx-login-user')).toHaveValue('');
      const reloaded = page.waitForEvent('load', { timeout: 60000 });
      await page.locator('#sgx-login [data-login-passkey]').click();
      await reloaded;
      await expect(page).toHaveURL(url, { timeout: 15000 });
      await expect(page.locator('html')).toHaveAttribute('data-sgx-lock-session', 'valid', { timeout: 15000 });
      await expect(page.locator('#sgx-login')).toHaveCount(0);
      expect(suBodies.length).toBe(1);
      expect(Object.prototype.hasOwnProperty.call(suBodies[0], 'user'), 'su 请求体不带 user（v6.5.4 第 6 条）').toBe(false);
      expect(suBodies[0].credential && suBodies[0].credential.response.userHandle, '可发现凭据的断言带 userHandle（第 7 条）').toBeTruthy();
      const rec = await keyRecord(key.credId);
      expect(rec.lastUsedAt).toBeGreaterThanOrEqual(t0);
      expect(rec.signCount).toBeGreaterThan(0);
      const audits = await auditsSince(t0);
      expect(audits).toContainEqual({ command: 'su styrigx', uid: WEBMASTER_UID, ok: 1 });
      await page.keyboard.press('Control+k');
      await expect(page.locator('#sgx-term [data-term-ps]')).toHaveText('styrigx@space:~$', { timeout: 15000 });
    } finally {
      await page.evaluate(() => fetch('/api/identity', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'lock' }) }).then((r) => r.status)).catch(() => 0);
      await auth.remove();
      await key.drop();
    }
  });

  test('root 的钥匙走公开登录：同一句 bad_credentials、不签会话、没有专门提示；审计只记 login-fail su（不带用户名）；signCount / lastUsedAt 照样回写', async ({ page }) => {
    h.requireCf(test);
    test.setTimeout(h.KV_TEST_TIMEOUT);
    const t0 = Date.now();
    const key = await seedKey(ROOT_UID, 'root', 'e2e-root-key');
    const auth = await h.addVirtualAuth(page, { uv: true });
    try {
      await putKey(auth, key);
      await adminGate(page);
      const suRes = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/api/identity') && /"action":"su"/.test(r.request().postData() || ''));
      await page.goto(BASE + '/zh/admin/', { waitUntil: 'domcontentloaded' });
      await expect(page.locator('#sgx-login')).toBeVisible({ timeout: 15000 });
      await page.locator('#sgx-login [data-login-passkey]').click();
      const res = await suRes;
      expect(res.status()).toBe(401);
      const j = await res.json();
      expect(j.ok).toBe(false);
      expect(JSON.stringify(j)).toContain('account.bad_credentials');
      expect(JSON.stringify(j)).not.toContain('wheel');
      await expect(page.locator('#sgx-login [data-login-err="signin"]')).toHaveText('用户名或密码不对');
      await expect(page.locator('#sgx-login [data-login-pknote]')).toHaveText('');
      await expect(page.locator('html')).toHaveAttribute('data-sgx-login', 'signin');
      const who = await page.evaluate(() => fetch('/api/identity', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'whoami' }) }).then((r) => r.json()));
      expect(who.data.user).toBe(null);
      const audits = await auditsSince(t0);
      expect(audits).toContainEqual({ command: 'login-fail su', uid: null, ok: 0 });
      expect(audits.filter((a) => /root/.test(a.command)), '审计不透露是 root 的钥匙').toEqual([]);
      const rec = await keyRecord(key.credId);
      expect(rec.lastUsedAt, '验签在先，回写 root 钥匙（v6.5.4 第 9 条，接受）').toBeGreaterThanOrEqual(t0);
    } finally {
      await auth.remove();
      await key.drop();
    }
  });

  test('访客 su root + 密码：通用 bad_credentials（401），不再 permission_denied { need: wheel }；审计 login-fail su root', async ({ page }) => {
    h.requireCf(test);
    const t0 = Date.now();
    const r = await page.request.post(BASE + '/api/identity', { headers: { Origin: ORIGIN, 'Content-Type': 'application/json' }, data: { action: 'su', user: 'root', password: 'e2e-not-the-root-password' } });
    expect(r.status()).toBe(401);
    const j = await r.json();
    expect(JSON.stringify(j)).toContain('account.bad_credentials');
    expect(JSON.stringify(j)).not.toContain('wheel');
    const audits = await auditsSince(t0);
    expect(audits).toContainEqual({ command: 'login-fail su root', uid: null, ok: 0 });
  });
});
