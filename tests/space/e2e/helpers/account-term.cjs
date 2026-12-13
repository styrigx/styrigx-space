/**
 * 账号 e2e 共用的小工具。S9 起账号卡片（头像 #sgx-acct）只展示，账号的流程都在全站终端 #sgx-term 的账号层（shell/account/cmd/layer.js）里。
 * v6 P4（定稿 v5.2 §十三 P4）起只有 v6 身份：openTerm 打开全站终端（顶栏 >_）；身份 = POST /api/identity whoami 替身（默认 root via styrigx），
 * v6 登录标记 cookie sgx-id=1 首帧就有（终端一挂就问 whoami）。旧的 /api/lock-session-check、GET /api/account、sgx-account-signed-in 都删了。
 *
 * 测试构建是静态服务器（没有网关）：/api/identity、/api/devices、/proxy/api/* 等接口全用 page.route 替身；锁屏禁用（SGX_TEST_NO_LOCK）。
 */
const { expect } = require('@playwright/test');
const { blockExternalRequests } = require('./helpers');

const json = (o, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(o) });

/**
 * v6 身份视图（同 space/workers/account/src/http/identity.js view()）：'root'（root via styrigx）/ 'styrigx'（站长，wheel + sudoers）/ 其他名字（无组普通用户）。
 * @param {string} [name]
 */
const V6_USER = (name = 'root') => {
  if (name === 'root') return { uid: 0, name: 'root', groups: [], root: true, rescue: false, via: 'styrigx', path: 'root via styrigx', webmaster: false, wheel: false, sudoers: false, layerExpiresAt: Date.now() + 3600000, idleMs: 0 };
  const webmaster = name === 'styrigx';
  const groups = webmaster ? ['wheel', 'sudoers', 'console', 'music-use', 'curio-use', 'daymark-use', 'status-use', 'ai-use', 'music-manage', 'curio-manage', 'daymark-manage', 'site-manage', 'ai-manage'] : [];
  return { uid: webmaster ? 1000 : 1001, name, groups, root: false, rescue: false, via: '', path: name, webmaster, wheel: webmaster, sudoers: webmaster, layerExpiresAt: Date.now() + 30 * 86400000, idleMs: 0 };
};

/**
 * 旧错误码 → API 契约 A2 登记的码（同 space/workers/account/src/errors.js；替身按旧码写，回给页面前换成新码）。
 * 代理订阅管理的替身按 ProxyAdmin 旧原因词写，这里换成 A5 登记的码（同 space/workers/proxy/src/sub/admin.js）：
 * 参数类 → common.bad_params + detail.field；拉机场失败（带 kept）→ proxy.fetch_failed + detail.reason；上传解析不过 → proxy.file_invalid + detail.reason。
 */
const ACCOUNT_CODES = {
  method: 'common.method_not_allowed', body: 'common.bad_json', params: 'common.bad_params', action: 'common.bad_params', origin: 'common.origin_denied',
  session: 'common.unauthorized', unauthorized: 'common.unauthorized', forbidden: 'common.forbidden', challenge: 'account.challenge_expired',
  auth: 'account.bad_credentials', verify: 'account.passkey_unverified', cooldown: 'common.rate_limited', name: 'account.bad_name',
  current: 'account.current_device', 'not-found': 'common.not_found', target: 'account.bad_target', permission: 'account.permission_denied',
  'exit-first': 'account.exit_first', 'already-root': 'account.already_root', identity: 'account.identity_mismatch', 'must-change': 'account.must_change_password',
  weak: 'account.weak_password', 'root-creds': 'account.root_credentials', expiry: 'account.bad_expiry', temporary: 'account.temporary_user',
  group: 'account.bad_group', protected: 'account.protected_user', 'last-member': 'account.last_member', server: 'common.internal', internal: 'common.internal',
  upstream: 'common.upstream', config: 'common.unavailable', busy: 'common.busy', exists: 'account.user_exists',
};
const PROXY_CODES = {
  busy: ['common.busy'], config: ['common.unavailable'], 'not-found': ['common.not_found'], exists: ['proxy.conflict'],
  name: ['common.bad_params', { field: 'name' }], type: ['common.bad_params', { field: 'name' }], url: ['common.bad_params', { field: 'url' }],
  file: ['common.bad_params', { field: 'text' }], word: ['common.bad_params', { field: 'word' }], 'bad-code': ['common.bad_params', { field: 'code' }],
  fp: ['common.bad_params', { field: 'value' }], size: ['common.too_large'], pubkey: ['proxy.key_invalid'], 'pq-unsupported': ['proxy.key_unsupported'],
  'no-token': ['proxy.token_missing'], 'token-unsealed': ['proxy.token_unsealed'], off: ['proxy.source_disabled'],
  'too-many-sources': ['proxy.limit_reached', { limit: 20 }], 'too-many-words': ['proxy.limit_reached', { limit: 100 }],
};
/** 节点解析的原因词（上传 → proxy.file_invalid；拉机场带 kept → proxy.fetch_failed） */
const PARSE_WORDS = ['format', 'empty', 'too-many'];

/**
 * 替身的旧形状回答 → 信封（SGX-API-001 §4）。已经是信封的原样回。
 * @param {any} j @param {'account'|'proxy'} domain
 */
function envelope(j, domain) {
  if (!j || typeof j !== 'object' || typeof j.ok !== 'boolean') return j;
  if (j.ok === true) {
    if (Object.prototype.hasOwnProperty.call(j, 'data')) return j;
    const { ok, ...data } = j;
    return { ok: true, data };
  }
  if (j.error && typeof j.error === 'object') return j;
  const { ok, error, ...detail } = j;
  let code = String(error || '');
  if (!code.includes('.')) {
    if (domain === 'proxy') {
      if (detail.kept) { detail.reason = code; code = 'proxy.fetch_failed'; }
      else if (PARSE_WORDS.includes(code)) { detail.reason = code; code = 'proxy.file_invalid'; }
      else if (PROXY_CODES[code]) { Object.assign(detail, PROXY_CODES[code][1] || {}); code = PROXY_CODES[code][0]; }
      else code = 'common.bad_params';
    } else code = ACCOUNT_CODES[code] || 'common.bad_params';
  }
  const e = { code };
  if (Object.keys(detail).length) e.detail = detail;
  return { ok: false, error: e };
}

/**
 * API 契约 A2 的资源路径 → 替身的键与旧形状的请求体（spec 里的 handlers / calls 照旧按 '<入口>/<action>' 写）。
 * @param {string} method @param {string} path @param {any} body
 * @returns {{key: string, body: any}|null}
 */
function legacyOf(method, path, body) {
  const b = body || {};
  const seg = (s) => { try { return decodeURIComponent(s); } catch (e) { return s; } };
  let m;
  if (method === 'GET' && path === '/api/devices') return { key: 'devices/list', body: {} };
  if (method === 'POST' && path === '/api/devices/revoke') return { key: 'devices/revoke-all', body: {} };
  if (method === 'POST' && (m = /^\/api\/devices\/([^/]+)\/revoke$/.exec(path))) return { key: 'devices/revoke', body: { n: Number(m[1]) } };
  if (path === '/proxy/api/sources') return method === 'GET' ? { key: 'proxy/status', body: {} } : { key: 'proxy/add', body: { name: b.name, url: b.url } };
  if ((m = /^\/proxy\/api\/sources\/([^/]+)$/.exec(path))) {
    const name = seg(m[1]);
    if (method === 'DELETE') return { key: 'proxy/rm', body: { name } };
    if (b.name !== undefined) return { key: 'proxy/mv', body: { from: name, to: b.name } };
    return { key: b.enabled ? 'proxy/on' : 'proxy/off', body: { name } };
  }
  if ((m = /^\/proxy\/api\/sources\/([^/]+)\/(upload|refresh|nodes)$/.exec(path))) {
    const name = seg(m[1]);
    if (m[2] === 'upload') return { key: 'proxy/upload', body: { name, text: b.text } };
    if (m[2] === 'refresh') return { key: 'proxy/update', body: { name } };
    return { key: 'proxy/map_ls', body: { name } };
  }
  if (path === '/proxy/api/maps') return method === 'GET' ? { key: 'proxy/map', body: {} } : { key: 'proxy/map_set', body: b };
  if ((m = /^\/proxy\/api\/maps\/([^/]+)$/.exec(path))) return { key: 'proxy/map_rm', body: { word: seg(m[1]) } };
  if (path === '/proxy/api/token') return { key: 'proxy/show', body: {} };
  if (path === '/proxy/api/token/rotate') return { key: 'proxy/token', body: {} };
  if (path === '/proxy/api/key') return { key: 'proxy/key', body: { pubkey: b.pubkey } };
  if (path === '/proxy/api/fp') return { key: 'proxy/fp', body: method === 'GET' ? {} : { value: b.value } };
  return null;
}

/** 15 个权限变量（v6.5 权限设计稿 第 32 条，同 whoami.js SWITCH_NAMES） */
const SWITCH_NAMES = ['music.playlist', 'music.artists', 'music.listen', 'ai.ask', 'ai.models', 'status.summary',
  'book.catalog', 'book.cover', 'book.read', 'curio.links', 'curio.icon', 'daymark.list', 'daymark.collections', 'daymark.days', 'daymark.today'];
/** 有身份（manage 成员）：全开 */
const SWITCHES_ALL_ON = Object.freeze(Object.fromEntries(SWITCH_NAMES.map((n) => [n, true])));
/** 访客：迁移 0015 的默认值（music.listen、ai.ask、ai.models、status.summary 关，其余开） */
const SWITCHES_VISITOR = Object.freeze(Object.fromEntries(SWITCH_NAMES.map((n) => [n, !['music.listen', 'ai.ask', 'ai.models', 'status.summary'].includes(n)])));

/**
 * v6 替身：POST /api/identity { action } → whoami 回 o.user（默认 root；null = 访客，不写登录标记），其他 action 按 handlers['identity/<action>']；
 * 设备会话 /api/devices… 与代理订阅管理 /proxy/api/…（API 契约 A2 的资源路径）按 legacyOf 换成 handlers['<入口>/<action>'] 回
 * （[状态码, JSON] 或 (body) => [状态码, JSON]；JSON 照旧形状写，回给页面前套成信封）。
 * 记下的请求体里 action 写成 '<入口>/<action>'（比如 'devices/revoke'、'identity/passkey-delete'；whoami 不记）。
 * 没写的：devices/list、identity/passkey-list 回空列表，其余 400。
 * @param {import('@playwright/test').Page} page
 * 有身份（user 不是 null）时默认给每个页面打上网关的 valid 标记（mark: false 不打）：前后台分离设计稿 v1.4 §十一第 11 条起只在 valid 时问 whoami。
 * whoami 同时回 switches（v6.5.5 第 37 条、D3：15 个权限变量「当前调用者能不能用」，顶栏、状态页、AI 窗按它藏入口 / 不去调）：
 * 有身份默认全开（站长 / root 是各 manage 组成员，恒为 true）；访客按迁移 0015 的默认值（SWITCHES_VISITOR）；o.switches 逐项覆盖。
 * @param {{user?: any, handlers?: Record<string, any>, mark?: boolean, switches?: Record<string, boolean>}} [o]
 * @returns {Promise<Array<any>>} 记录的请求体
 */
async function mockAccount(page, o = {}) {
  const calls = [];
  const user = o.user === undefined ? V6_USER('root') : o.user;
  const sw = () => { const u = typeof user === 'function' ? user() : user; return Object.assign({}, u ? SWITCHES_ALL_ON : SWITCHES_VISITOR, o.switches || {}); };
  if (user) await page.addInitScript(() => { try { document.cookie = 'sgx-id=1; Path=/'; } catch (e) {} });
  if (user && o.mark !== false) await markPage(page, null, 'valid');
  const defaults = {
    'devices/list': [200, { ok: true, devices: [] }],
    'identity/passkey-list': [200, { ok: true, passkeys: [] }],
  };
  const answer = async (route, key, body) => {
    calls.push(Object.assign({}, body, { action: key }));
    const h = (o.handlers || {})[key] || /** @type {any} */ (defaults)[key] || [400, { ok: false, error: 'action' }];
    const r = typeof h === 'function' ? h(body) : h;
    await route.fulfill(json(envelope(r[1], key.startsWith('proxy/') ? 'proxy' : 'account'), r[0]));
  };
  await page.route(/\/api\/identity\/?(\?.*)?$/, async (route) => {
    let body = {};
    try { body = JSON.parse(route.request().postData() || '{}'); } catch (e) {}
    if (body.action === 'whoami') { await route.fulfill(json({ ok: true, data: { user: typeof user === 'function' ? user() : user, switches: sw() } })); return; }
    await answer(route, 'identity/' + body.action, body);
  });
  await page.route(/\/(?:api\/devices|proxy\/api)(?:\/[^?]*)?(\?.*)?$/, async (route) => {
    const req = route.request();
    let body = {};
    try { body = JSON.parse(req.postData() || '{}'); } catch (e) {}
    const l = legacyOf(req.method(), new URL(req.url()).pathname.replace(/\/$/, ''), body);
    if (!l) { await route.fulfill(json({ ok: false, error: { code: 'common.not_found' } }, 404)); return; }
    await answer(route, l.key, l.body);
  });
  return calls;
}

/**
 * 给页面打上网关的会话标记 <html data-sgx-lock-session="valid|locked">（测试构建没有网关；本地与测试模拟登录自己注入 valid，
 * 前后台分离设计稿 v1.4 §十一第 11 条：三档身份只在 valid 时问 whoami）。只改 path 这一页的 HTML（path = null：每个页面）。
 * @param {import('@playwright/test').Page} page @param {string|null} path @param {'valid'|'locked'} state
 */
async function markPage(page, path, state) {
  await page.route((u) => path === null || u.pathname === path, async (route) => {
    if (route.request().resourceType() !== 'document') return route.fallback();
    const res = await route.fetch();
    const html = (await res.text()).replace(/<html([^>]*)>/, (m, a) => '<html' + a.replace(/\sdata-sgx-lock-session="[^"]*"/, '') + ' data-sgx-lock-session="' + state + '">');
    await route.fulfill({ response: res, body: html, headers: { ...res.headers(), 'content-type': 'text/html; charset=utf-8' } });
  });
}

/** 中文、挡外网 @param {import('@playwright/test').Page} page */
async function zh(page) {
  await blockExternalRequests(page);
  await page.addInitScript(() => { try { localStorage.setItem('sgx-lang', 'zh'); } catch (e) {} });
}

/**
 * 进页面（默认 /zh/admin/：终端、账号卡只在管理页，前后台分离 v1.4 §十一第 11 条）等顶栏就绪。
 * @param {import('@playwright/test').Page} page @param {string} [path]
 */
async function goPage(page, path = '/zh/admin/') {
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.sgx-topbar')).toBeVisible({ timeout: 15000 });
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-sgx-layout'));
}

/** 打开全站终端（顶栏 >_），等身份问完（提示符不是 nobody） @param {import('@playwright/test').Page} page */
async function openTerm(page) {
  await page.locator('#site-nav .sgx-tb-term').click();
  const d = page.locator('#sgx-term');
  await expect(d).toHaveAttribute('open', '');
  await expect(page.locator('#sgx-term [data-term-ps]')).not.toHaveText(/^nobody/);
  return d;
}
/**
 * 打开账号卡片（只展示）：管理页顶栏头像点开（[data-acct-open] 入口随浏览页账号卡删了，§十一第 11 条）。
 * @param {import('@playwright/test').Page} page
 */
async function openCard(page) {
  await page.locator('#site-nav .sgx-tb-av').click();
  const d = page.locator('#sgx-acct');
  await expect(d).toHaveAttribute('data-state', 'open');
  await expect(d.locator('.sgx-at')).toBeVisible();
  return d;
}

/** 终端输出区 @param {import('@playwright/test').Page} page */
const log = (page) => page.locator('#sgx-term [data-term-out]');
/** 输入行 @param {import('@playwright/test').Page} page */
const termIn = (page) => page.locator('#sgx-term-in');
/** 提示符 @param {import('@playwright/test').Page} page */
const ps = (page) => page.locator('#sgx-term [data-term-ps]');
/** 选项按钮 @param {import('@playwright/test').Page} page */
const picks = (page) => page.locator('#sgx-term [data-term-pick]');
/** 输入行下面的注释 + 触屏 ^C @param {import('@playwright/test').Page} page */
const hint = (page) => page.locator('#sgx-term [data-term-hint]');

/**
 * 在输入行敲一行 + enter。
 * @param {import('@playwright/test').Page} page @param {string} s
 */
async function typeLine(page, s) {
  const i = termIn(page);
  await expect(i).toBeEditable();
  await i.fill(s);
  await i.press('Enter');
}

/** 等终端进入某个输入模式 @param {import('@playwright/test').Page} page @param {string} m */
async function mode(page, m) {
  await expect(page.locator('#sgx-term [data-term-form]')).toHaveAttribute('data-mode', m);
}

/**
 * 通行密钥替身：navigator.credentials.get 直接回一个假断言（或按 cancel 抛 NotAllowedError）。create 同理。
 * @param {import('@playwright/test').Page} page @param {{cancel?: boolean}} [o]
 */
/**
 * 假的 WebAuthn：默认立即成功；cancel → NotAllowedError（用户取消系统窗口）；hang → 系统窗口一直开着，直到调用方 abort（signal）→ AbortError。
 * window.__pkWaiting：系统窗口（hang）开过几次；window.__pkAborted：被 abort 过几次。
 */
async function fakePasskey(page, o = {}) {
  await page.addInitScript(({ cancel, hang }) => {
    const buf = (s) => new TextEncoder().encode(s).buffer;
    const fake = (kind) => ({
      id: 'Y3JlZA', rawId: buf('cred'), type: 'public-key', authenticatorAttachment: 'platform',
      response: kind === 'get'
        ? { clientDataJSON: buf('{}'), authenticatorData: buf('ad'), signature: buf('sig'), userHandle: buf('u') }
        : { clientDataJSON: buf('{}'), attestationObject: buf('att'), getTransports: () => ['internal'], getPublicKey: () => null, getPublicKeyAlgorithm: () => -7, getAuthenticatorData: () => buf('ad') },
      getClientExtensionResults: () => ({}),
      toJSON: () => ({ id: 'Y3JlZA', rawId: 'Y3JlZA', type: 'public-key', response: {} }),
    });
    if (!window.PublicKeyCredential) /** @type {any} */ (window).PublicKeyCredential = function () {};
    const cc = navigator.credentials;
    const deny = () => Promise.reject(new DOMException('cancel', 'NotAllowedError'));
    /** @type {any} */ (window).__pkAborted = 0;
    /** @type {any} */ (window).__pkWaiting = 0;
    const wait = (/** @type {any} */ opts) => new Promise((res, rej) => {
      /** @type {any} */ (window).__pkWaiting++;
      if (opts && opts.signal) opts.signal.addEventListener('abort', () => { /** @type {any} */ (window).__pkAborted++; rej(new DOMException('aborted', 'AbortError')); });
    });
    const answer = (/** @type {any} */ opts, kind) => (hang ? wait(opts) : cancel ? deny() : Promise.resolve(fake(kind)));
    cc.get = (/** @type {any} */ opts) => (opts && opts.publicKey ? answer(opts, 'get') : Promise.resolve(null));
    cc.create = (/** @type {any} */ opts) => (opts && opts.publicKey ? answer(opts, 'create') : Promise.resolve(null));
  }, { cancel: !!o.cancel, hang: !!o.hang });
}

module.exports = { json, V6_USER, mockAccount, markPage, zh, goPage, openTerm, openCard, log, termIn, ps, picks, hint, typeLine, mode, fakePasskey, SWITCHES_ALL_ON, SWITCHES_VISITOR };
