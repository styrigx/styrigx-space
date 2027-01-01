/**
 * 管理页 GUI 登录卡（管理页 GUI 登录设计稿 v1.1 §三、§四、§六、§七、§八；v1.2 §十二）：纯函数与源码约定。交互在 e2e（tests/space/e2e/login/admin-login*.spec.js）。
 * - 错误映射：凭据错（含钥匙错）一句不分原因；限速有 retry_after_ms 才写秒数；其余一律「暂时登录不了」（§四第 1 条、§一第 6 条）
 * - 救援倒计时 mm:ss；有 sgx-id 标记 cookie 才探测 whoami（§六）
 * - 只走现有 POST /api/identity 的 su / su-challenge / rescue / exit / whoami（不新增接口、签发者、会话类型，§四）
 * - Passkey 不要用户名（v6.5.4 第 6–8 条）；救援卡文案与白名单一致（v6.5.4 第 19a 条）
 * - 文案：login 节中英键一致，英文表 = card.js LOGIN_EN（英文底同步，§八）
 * - partial 只给独立登录页与网关守卫的管理页布局 include，book/admin.html 不带（§三、§三之二；v1.2 §十二 12.10）
 * - 独立登录页 /admin/login/：布局、noindex、管理页顶栏；语言切换带查询串；「会话已过期」sessionStorage 一次性标记（v1.2 §十二 12.5、12.11）
 * 运行：node --test tests/space/ui/account/login-card.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { errorText, mmss, hasIdMarker, LOGIN_EN, VIEWS, KB_GAP, withSearch, takeExpiredFlag, EXPIRED_FLAG } from '../../../../space/web/assets/common/js/frame/account/login/card.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const rd = (p) => readFileSync(path.join(REPO, p), 'utf8');
const S = { ...LOGIN_EN };

test('错误映射（§四第 1 条）：凭据错一句；限速带 retry_after_ms 写秒数、不带不写；服务端 / 配置 / 未知码一律「暂时登录不了」', () => {
  assert.equal(errorText({ s: 401, j: { ok: false, error: 'account.bad_credentials' } }, S), S.badCredentials);
  assert.equal(errorText({ s: 429, j: { ok: false, error: 'common.rate_limited' } }, S), S.rateLimited, 'su 不回等待时长');
  assert.equal(errorText({ s: 429, j: { ok: false, error: 'common.rate_limited', retry_after_ms: 2500 } }, S), 'Too many tries · try again in 3 s');
  assert.equal(errorText({ s: 429, j: null }, S), S.rateLimited, '没信封的 429 也算限速');
  assert.equal(errorText({ s: 503, j: { ok: false, error: 'common.unavailable' } }, S), S.unavailable);
  assert.equal(errorText({ s: 500, j: { ok: false, error: 'common.internal' } }, S), S.unavailable);
  assert.equal(errorText({ s: 409, j: { ok: false, error: 'account.exit_first' } }, S), S.unavailable);
  assert.equal(errorText({ s: 400, j: { ok: false, error: 'account.weak_password' } }, S), S.weak);
  assert.equal(errorText(null, S), S.unavailable);
  assert.notEqual(S.badCredentials, S.unavailable, '网络 / 服务端失败与凭据错分开');
});

test('救援倒计时 mm:ss（向上取整、到 0 为止）；sgx-id 标记 cookie 才算「可能有会话」', () => {
  assert.equal(mmss(15 * 60 * 1000), '15:00');
  assert.equal(mmss(61001), '01:02');
  assert.equal(mmss(999), '00:01');
  assert.equal(mmss(-5), '00:00');
  assert.equal(hasIdMarker(/** @type {any} */ ({ cookie: 'a=1; sgx-id=1' })), true);
  assert.equal(hasIdMarker(/** @type {any} */ ({ cookie: 'sgx-id=10' })), false);
  assert.equal(hasIdMarker(/** @type {any} */ ({ cookie: '' })), false);
  assert.deepEqual(VIEWS, ['signin', 'newpw', 'rescue', 'rescued']);
  assert.equal(KB_GAP, 12, '同终端几何');
});

test('只走现有 POST /api/identity：su（密码 / 通行密钥 / new_password）、su-challenge、rescue、exit、whoami；不发别的接口', () => {
  const js = rd('space/web/assets/common/js/frame/account/login/card.js');
  const actions = [...js.matchAll(/post\('([a-z-]+)'/g)].map((m) => m[1]).sort();
  assert.deepEqual([...new Set(actions)], ['exit', 'rescue', 'su']);
  assert.match(js, /passkeyProof\('su-challenge'\)/);
  assert.match(js, /new_password: a/);
  assert.doesNotMatch(js, /fetch\(|\/api\/(?!identity)/, '不直接 fetch、不碰别的接口（请求都经 account/identity/api.js）');
  assert.match(js, /account\.must_change_password/);
});

test('文案（§八）：login 节中英键一致，英文表 = LOGIN_EN；锁屏终端 / 访客 su / rescue 专用键删了（§七）', () => {
  const en = yaml.load(rd('space/web/data/common/frame/i18n/en.yaml'));
  const zh = yaml.load(rd('space/web/data/common/frame/i18n/zh.yaml'));
  assert.deepEqual(Object.keys(zh.login).sort(), Object.keys(en.login).sort());
  assert.deepEqual(en.login, { ...LOGIN_EN });
  for (const k of ['title', 'subtitle', 'username', 'password', 'showPassword', 'hidePassword', 'signIn', 'or', 'passkey', 'rescueLink', 'rescueTitle', 'recoveryKey', 'enterRescue',
    'backToSignIn', 'newPasswordTitle', 'newPassword', 'newPasswordAgain', 'mismatch', 'weak', 'badCredentials', 'rateLimited', 'unavailable', 'expired', 'passkeyUnavailable',
    'rescueLeft', 'rescueOnly', 'openTerminal', 'endRescue']) assert.ok(zh.login[k] && en.login[k], k);
  assert.equal(zh.login.title, '登录');
  assert.equal(en.login.subtitle, 'Sign in to the Styrigx admin.');
  for (const t of [en, zh]) {
    for (const k of ['rescueKey', 'rescueLimit', 'rescueRotate', 'signedIn', 'mustChange', 'exitFirst']) assert.equal(t.identity[k], undefined, 'identity.' + k);
    for (const k of ['usageRescue', 'exitFirst']) assert.equal(t.term[k], undefined, 'term.' + k);
    assert.equal(t.man.rescue, undefined);
    assert.equal(t.manBody.rescue, undefined);
  }
});

test('Passkey 不要用户名（v6.5.4 第 6–8 条，§5.3）：su 只带 passkeyProof 的 { cid, credential }；「先填用户名」文案删了；救援卡文案 = 白名单（第 19a 条）', () => {
  const js = rd('space/web/assets/common/js/frame/account/login/card.js');
  const pk = js.slice(js.indexOf("if (pkBtn) pkBtn.addEventListener('click'"), js.indexOf('/* ---------- 救援'));
  assert.ok(pk.length > 0);
  assert.match(pk, /su\(proof, 'signin'\)/, '请求体就是 { cid, credential }，不带 user');
  assert.doesNotMatch(pk, /user\.value|\buser:/, 'Passkey 路不读、不发用户名');
  const en = yaml.load(rd('space/web/data/common/frame/i18n/en.yaml'));
  const zh = yaml.load(rd('space/web/data/common/frame/i18n/zh.yaml'));
  for (const t of [en, zh]) assert.equal(t.login.passkeyNeedUser, undefined);
  assert.equal(LOGIN_EN.passkeyNeedUser, undefined);
  assert.equal(zh.login.rescueOnly, '只能重置站长密码（passwd styrigx）和 root 的通行密钥');
  assert.equal(en.login.rescueOnly, 'Only resets the webmaster’s password (passwd styrigx) and root’s passkeys');
});

test('partial（§三、§三之二；v1.2 §十二 12.10）：独立登录页与网关守卫的 7 个管理页布局 include，book/admin.html 不带；表单 autocomplete 与 Tab 顺序', () => {
  assert.match(rd('space/web/layouts/_default/admin-login.html'), /partial "common\/frame\/admin-login\.html"/, '独立登录页');
  for (const f of ['_default/admin.html', 'daymark/admin.html', 'daymark/admin-collection.html', 'daymark/admin-quote.html', 'curio/admin.html', 'curio/admin-link.html', 'curio/admin-category.html']) {
    const h = rd('space/web/layouts/' + f);
    assert.match(h, /partial "common\/frame\/admin-login\.html"/, f);
    assert.match(h, /data-sgx-admin-body/, f + ' 正文在 locked 时隐藏');
  }
  assert.doesNotMatch(rd('space/web/layouts/book/admin.html'), /admin-login/);
  const p = rd('space/web/layouts/partials/common/frame/admin-login.html');
  assert.match(p, /autocomplete="username"/);
  assert.match(p, /autocomplete="current-password"/);
  assert.equal([...p.matchAll(/autocomplete="new-password"/g)].length, 2);
  assert.match(p, /id="sgx-login-key"[^>]*type="password"[^>]*autocomplete="off"/);
  assert.match(p, /aria-live="polite"/);
  const order = ['id="sgx-login-user"', 'id="sgx-login-pw"', 'data-login-eye', 'data-login-submit', 'data-login-passkey', 'data-login-to-rescue'].map((s) => p.indexOf(s));
  assert.ok(order.every((v, i) => v > 0 && (i === 0 || v > order[i - 1])), 'Tab 顺序 用户名 → 密码 → 眼睛 → 登录 → Passkey → 救援');
  assert.doesNotMatch(p, /<img|avatar/, '不放头像（§十 第 7 条）');
});

test('partial（登录卡宽屏横卡设计稿 v1.1 §四）：同一份 DOM，每个形态包 .sgx-login-brand（标题在左栏）+ .sgx-login-body；卡内站标只有一个、aria-hidden', () => {
  const p = rd('space/web/layouts/partials/common/frame/admin-login.html');
  const views = [...p.matchAll(/<div data-login-view="(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(views, ['signin', 'newpw', 'rescue', 'rescued']);
  for (let i = 0; i < views.length; i++) {
    const from = p.indexOf('data-login-view="' + views[i] + '"');
    const to = i + 1 < views.length ? p.indexOf('data-login-view="' + views[i + 1] + '"') : p.length;
    const v = p.slice(from, to);
    const brand = v.indexOf('class="sgx-login-brand"');
    const h1 = v.indexOf('id="sgx-login-h-' + views[i] + '"');
    const body = v.indexOf('class="sgx-login-body"');
    assert.ok(brand > 0 && h1 > brand && body > h1, views[i] + '：标题在 .sgx-login-brand 里、.sgx-login-body 在其后');
    assert.equal([...v.matchAll(/class="sgx-login-brand"/g)].length, 1, views[i]);
    assert.equal([...v.matchAll(/class="sgx-login-body"/g)].length, 1, views[i]);
  }
  assert.equal([...p.matchAll(/class="sgx-login-mark"/g)].length, 1, '卡内文字站标只有一个（卡片级）');
  assert.match(p, /<span class="sgx-login-mark" aria-hidden="true"[^>]*>\{\{ partial "common\/frame\/wordmark\.html"/);
  const css = rd('space/web/assets/common/css/input.css');
  assert.match(css, /@media \(min-width: 1024px\) and \(orientation: landscape\) and \(min-height: 560px\) \{\n  \.sgx-login-card \{[^}]*grid-template-columns: 1fr 2fr;[^}]*max-width: clamp\(720px, 62vw, 800px\); min-height: 360px;/,
    '只按视口：宽 ≥1024 且横屏且高 ≥560 才横卡；1fr 2fr；clamp(720px, 62vw, 800px)；最小 360');
  assert.doesNotMatch(css.slice(css.indexOf('.sgx-login-mark { display: none; }'), css.indexOf('/* @frame:end terminal */')), /data-sgx-layout/, '横卡不看 data-sgx-layout 开关');
});

test('独立登录页（v1.2 §十二 12.10）：content 两份配对、布局只放登录卡、noindex、管理页顶栏；_redirects 不加条目', () => {
  assert.match(rd('space/web/content/admin-login.md'), /^layout: admin-login$/m);
  assert.match(rd('space/web/content/admin-login.md'), /^url: \/admin\/login\/$/m);
  assert.match(rd('space/web/content/zh/admin-login.md'), /^layout: admin-login$/m);
  assert.match(rd('space/web/content/zh/admin-login.md'), /^url: \/zh\/admin\/login\/$/m);
  const l = rd('space/web/layouts/_default/admin-login.html');
  assert.match(l, /partial "common\/frame\/admin-login\.html"/);
  assert.match(l, /"sgx-entry" "entry-space-admin\.js"/);
  assert.doesNotMatch(l, /data-sgx-admin-body/, '登录页没有管理页正文');
  const b = rd('space/web/layouts/_default/baseof.html');
  assert.match(b, /\(eq \.Layout "admin-login"\) \}\}<meta name="robots" content="noindex,nofollow">/, 'noindex');
  assert.match(b, /"admin" \(or \(eq \.Layout "admin"\) \(eq \.Layout "admin-login"\)\)/, '管理页顶栏');
  assert.doesNotMatch(rd('space/web/static/_redirects'), /\/admin\/login/);
  assert.doesNotMatch(rd('space/web/data/common/public-pages.yaml'), /admin/);
});

test('语言切换带查询串（v1.2 §十二 12.11、12.14 第 7 条）：next 原样接在另一种语言的同一页后面，不改前缀', () => {
  assert.equal(withSearch('/zh/admin/login/', '?next=%2Fadmin%2Fdaymark%2F'), '/zh/admin/login/?next=%2Fadmin%2Fdaymark%2F');
  assert.equal(withSearch('https://styrigx.com/admin/login/', '?next=%2Fzh%2Fadmin%2F'), 'https://styrigx.com/admin/login/?next=%2Fzh%2Fadmin%2F');
  assert.equal(withSearch('/admin/login/#x', '?next=%2Fadmin%2F'), '/admin/login/?next=%2Fadmin%2F#x');
  assert.equal(withSearch('/admin/login/', ''), '/admin/login/');
  assert.equal(withSearch('/admin/login/', '?'), '/admin/login/');
  assert.equal(withSearch('/admin/login/?a=1', '?next=%2Fadmin%2F'), '/admin/login/?a=1', '已有查询串不叠');
  assert.equal(withSearch('', '?next=x'), '');
  const js = rd('space/web/assets/common/js/frame/account/login/card.js');
  assert.match(js, /querySelectorAll\('#site-nav \.sgx-tb-lang, a\[data-sgx-lang-set\]'\)/, '顶栏与页脚的换语言链接都接');
});

test('「会话已过期」一次性标记（v1.2 §十二 12.5、12.14 第 4 条）：sessionStorage、读到即清、不进 URL；键名不触 check-layers 规则 9', () => {
  const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m }; };
  const st = mem();
  assert.equal(takeExpiredFlag(st), false);
  st.setItem(EXPIRED_FLAG, '1');
  assert.equal(takeExpiredFlag(st), true);
  assert.equal(st.getItem(EXPIRED_FLAG), null, '读到即清');
  assert.equal(takeExpiredFlag(st), false, '第二次（刷新）没有');
  st.setItem(EXPIRED_FLAG, 'yes');
  assert.equal(takeExpiredFlag(st), false, '只认 1');
  assert.equal(takeExpiredFlag(null), false);
  assert.equal(takeExpiredFlag(/** @type {any} */ ({ getItem: () => { throw new Error('denied'); } })), false, '存储不可用 = 没有');
  assert.equal(EXPIRED_FLAG, 'sgx-login-expired');
  assert.doesNotMatch(EXPIRED_FLAG, /unlock|sgx-lock|session/i, 'check-layers 规则 9 的键名');
  const js = rd('space/web/assets/common/js/frame/account/login/card.js');
  assert.match(js, /if \(locked\(\) && expEl && takeExpiredFlag\(sessionStore\(\)\)\) expEl\.hidden = false;/, 'locked 首帧读');
  assert.doesNotMatch(js, /[?&]expired=/, '不进 URL');
});
