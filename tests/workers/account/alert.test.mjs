/**
 * 邮件提醒（alert/alert.js、rpc/account-alert.js；设计稿 space-tasks「2026-11-30 邮件提醒设计稿-v1.0」），真 SQL（node:sqlite）。
 *
 * 覆盖：
 * - 没有 EMAIL 绑定 → 不发、不写库、不抛错
 * - 种类 / 字段白名单：未知种类拒；字段外的键丢掉；控制字符去掉、截 64
 * - 去重：同种类同键 10 分钟内只发一封；下一个窗口的那封带「另有 N 次」
 * - 登录失败：15 分钟内第 10 次才发一封，正文带分类计数和不同 IP 前缀个数；同窗口不再发
 * - 单日上限：第 40 封换成「已到上限」，之后只记数；次日第一封带昨日被压掉的计数，notifySummary() 不重复发
 * - 失败隔离：send 抛错 / 超时 / 库坏 → notify 不抛、回 ok:false；E_DAILY_LIMIT_EXCEEDED 后当天不再试
 * - 正文：只有事件名、CST 时间、用户名、IP 前缀；不含完整 IP
 * - 接入：POST /api/identity 的 rescue / 登录失败经 waitUntil 发提醒，响应不等它；wrangler.toml 绑定锁死收发、预览不绑
 *
 * 运行：node --test tests/workers/account/alert.test.mjs
 */
import './_cf-workers.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeAccountD1 } from './_d1.mjs';

const REPO = new URL('../../../', import.meta.url).pathname;
const SRC = REPO + 'space/workers/account/src/';
const A = await import(SRC + 'alert/alert.js');
const { AccountAlert } = await import(SRC + 'rpc/account-alert.js');
const { serviceFetch } = await import(SRC + 'rpc/account-service.js');
const { _resetSecretCache } = await import(SRC + 'secrets.js');
const { makePasswordRecord } = await import(SRC + 'identity/password.js');

const T0 = Date.UTC(2026, 10, 30, 2, 0, 0); /* 2026-11-30 10:00 CST */
const MIN = 60 * 1000;

function mailer(behave) {
  const sent = [];
  return { sent, send: async (m) => { if (behave) await behave(m); sent.push(m); return { messageId: 'm' + sent.length }; } };
}
function env(o = {}) {
  return { D1_ACCOUNT: makeAccountD1(), EMAIL: o.email === undefined ? mailer() : o.email };
}
const rows = (e) => e.D1_ACCOUNT.raw.prepare('SELECT * FROM account_alert_state ORDER BY kind_key').all().map((r) => ({ ...r }));

test('没有 EMAIL 绑定：不发、不写库、不抛错', async () => {
  const e = env({ email: null });
  const r = await A.notify(e, { kind: 'rescue', fields: { ipPrefix: '1.2.3.x' } }, T0);
  assert.deepEqual(r, { ok: true, sent: false, reason: 'no-binding' });
  assert.equal(rows(e).length, 0);
});

test('白名单：未知种类拒；字段外的键丢掉；控制字符去掉、截 64', async () => {
  const e = env();
  assert.equal((await A.notify(e, { kind: 'anything' }, T0)).reason, 'kind');
  assert.equal(e.EMAIL.sent.length, 0);
  const f = A.cleanFields({ user: 'a\nb', password: 'p', target: 'x'.repeat(100) });
  assert.deepEqual(Object.keys(f).sort(), ['target', 'user']);
  assert.equal(f.user, 'a b');
  assert.equal(f.target.length, 64);
});

test('立即类：同键 10 分钟内只发一封；下个窗口那封带「另有 N 次」；不同键各发', async () => {
  const e = env();
  for (let i = 0; i < 3; i++) await A.notify(e, { kind: 'passwd', fields: { user: 'styrigx', target: 'alice' } }, T0 + i * MIN);
  assert.equal(e.EMAIL.sent.length, 1);
  await A.notify(e, { kind: 'passwd', fields: { user: 'styrigx', target: 'bob' } }, T0 + 2 * MIN);
  assert.equal(e.EMAIL.sent.length, 2);
  await A.notify(e, { kind: 'passwd', fields: { user: 'styrigx', target: 'alice' } }, T0 + 11 * MIN);
  assert.equal(e.EMAIL.sent.length, 3);
  assert.match(e.EMAIL.sent[2].text, /另有 2 次/);
  const m = e.EMAIL.sent[0];
  assert.equal(m.to, 'styrigx@gmail.com');
  assert.deepEqual(m.from, { email: 'alerts@styrigx.com', name: 'Styrigx 提醒' });
  assert.equal(m.subject, '[styrigx] 安全 · 密码已修改');
  assert.match(m.text, /时间：2026-11-30 10:00 CST/);
  assert.equal(m.html, undefined, '只发纯文本');
});

test('登录失败：15 分钟内第 10 次才发；正文带分类计数和 IP 前缀个数；同窗口不再发', async () => {
  const e = env();
  for (let i = 0; i < 9; i++) await A.alertForAudit(e, { command: i % 2 ? 'login-fail su' : 'login-fail rescue', ok: false, actor: '', ip: '203.0.113.' + i }, T0 + i * 1000);
  assert.equal(e.EMAIL.sent.length, 0);
  await A.alertForAudit(e, { command: 'login-fail su root', ok: false, actor: 'styrigx', ip: '198.51.100.7' }, T0 + 10000);
  assert.equal(e.EMAIL.sent.length, 1);
  const t = e.EMAIL.sent[0].text;
  assert.match(t, /15 分钟内 10 次（rescue 5，su 5）/);
  assert.match(t, /不同 IP 前缀 2 个/);
  assert.doesNotMatch(t, /198\.51\.100\.7|203\.0\.113\.\d\b/, '不含完整 IP');
  for (let i = 0; i < 5; i++) await A.alertForAudit(e, { command: 'login-fail su', ok: false, actor: '', ip: '10.0.0.1' }, T0 + 20000 + i);
  assert.equal(e.EMAIL.sent.length, 1);
  for (let i = 0; i < 10; i++) await A.alertForAudit(e, { command: 'login-fail su', ok: false, actor: '', ip: '10.0.0.1' }, T0 + 16 * MIN + i);
  assert.equal(e.EMAIL.sent.length, 2, '新窗口再到阈值再发');
});

test('审计映射：rescue / passwd / passkey 增删 / 用户管理（含 sudo 借 root）发；su、sudo 其他、失败的命令不发', async () => {
  const e = env();
  const at = (i) => T0 + i * 11 * MIN;
  await A.alertForAudit(e, { command: 'rescue', ok: true, actor: 'root', ip: '1.2.3.4' }, at(0));
  await A.alertForAudit(e, { command: 'passwd first-login', ok: true, actor: 'uid 1001', ip: '' }, at(1));
  await A.alertForAudit(e, { command: 'passkey add', ok: true, actor: 'styrigx', ip: '' }, at(2));
  await A.alertForAudit(e, { command: 'sudo usermod -a music-use alice', ok: true, actor: 'styrigx', ip: '' }, at(3));
  await A.alertForAudit(e, { command: 'su root', ok: true, actor: 'styrigx', ip: '' }, at(4));
  await A.alertForAudit(e, { command: 'sudo who', ok: true, actor: 'styrigx', ip: '' }, at(5));
  await A.alertForAudit(e, { command: 'passkey add', ok: false, actor: 'styrigx', ip: '' }, at(6));
  await A.alertForAudit(e, { command: 'expire userdel bob', ok: true, actor: '', ip: '' }, at(7));
  assert.deepEqual(e.EMAIL.sent.map((m) => m.subject), [
    '[styrigx] 安全 · 救援钥匙已使用', '[styrigx] 安全 · 密码已修改', '[styrigx] 安全 · 通行密钥变更', '[styrigx] 安全 · 用户与组变更']);
  assert.match(e.EMAIL.sent[0].text, /IP 前缀 1\.2\.3\.x/);
  assert.match(e.EMAIL.sent[3].text, /styrigx 执行 usermod -a music-use alice/);
});

test('单日上限：第 40 封换成「已到上限」，之后只记数；次日第一封带昨日计数；summary 不重复发', async () => {
  const e = env();
  for (let i = 0; i < 45; i++) await A.notify(e, { kind: 'job-failed', fields: { job: 'job' + i } }, T0 + i);
  assert.equal(e.EMAIL.sent.length, 40);
  assert.equal(e.EMAIL.sent[39].subject, '[styrigx] 提醒 · 今日提醒已到上限');
  const day = rows(e).find((r) => r.kind_key === 'daily:2026-11-30');
  assert.equal(day.count, 40);
  assert.deepEqual(JSON.parse(day.detail).suppressed, { 'job-failed': 6 });
  const next = T0 + 24 * 60 * MIN;
  await A.notify(e, { kind: 'rescue', fields: {} }, next);
  assert.equal(e.EMAIL.sent.length, 41);
  assert.match(e.EMAIL.sent[40].text, /昨日被压掉：job-failed 6/);
  assert.equal((await A.sendSummary(e, next + 1)).sent, false, '已在今天第一封里带过');
});

test('notifySummary()：今天还没发过信 → 单独发一封昨日计数；再调不重发', async () => {
  const e = env();
  for (let i = 0; i < 41; i++) await A.notify(e, { kind: 'job-failed', fields: { job: 'j' + i } }, T0 + i);
  const next = T0 + 24 * 60 * MIN;
  const ep = new AccountAlert({ waitUntil() {} }, e);
  const before = e.EMAIL.sent.length;
  const r = await A.sendSummary(e, next);
  assert.equal(r.sent, true);
  assert.equal(e.EMAIL.sent.length, before + 1);
  assert.equal(e.EMAIL.sent.at(-1).subject, '[styrigx] 提醒 · 昨日被压掉的提醒');
  assert.equal((await A.sendSummary(e, next + 1)).sent, false);
  assert.equal(typeof ep.notifySummary, 'function');
});

test('失败隔离：send 抛错 / 超时 / 库坏都不抛；E_DAILY_LIMIT_EXCEEDED 后当天不再试', async () => {
  const boom = env({ email: { send: async () => { throw Object.assign(new Error('x'), { code: 'E_DAILY_LIMIT_EXCEEDED' }); } } });
  const err = console.error; const logs = []; console.error = (...a) => logs.push(a.join(' '));
  try {
    const r = await A.notify(boom, { kind: 'rescue' }, T0);
    assert.equal(r.ok, false);
    assert.equal(rows(boom).find((x) => x.kind_key === 'daily:2026-11-30').count, A.ALERT_DAILY_CAP);
    let tried = 0;
    boom.EMAIL = { send: async () => { tried++; return {}; } };
    await A.notify(boom, { kind: 'passkey', fields: { user: 'x' } }, T0 + 1);
    assert.equal(tried, 0, '当天不再试');
    assert.ok(logs.some((l) => l.includes('[alert] send failed E_DAILY_LIMIT_EXCEEDED')));
    assert.ok(logs.every((l) => !l.includes('事件：')), '日志不打正文');

    const broken = { D1_ACCOUNT: { prepare() { throw new Error('d1 down'); } }, EMAIL: mailer() };
    assert.deepEqual(await A.notify(broken, { kind: 'rescue' }, T0), { ok: false, sent: false, reason: 'state' });
    assert.equal(broken.EMAIL.sent.length, 0, '库坏不发');
  } finally { console.error = err; }
});

test('超时：send 不返回 → 5 秒后放弃（用假计时器）', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const e = env({ email: { send: () => new Promise(() => {}) } });
  const err = console.error; console.error = () => {};
  try {
    const p = A.notify(e, { kind: 'rescue' }, T0);
    for (let i = 0; i < 50; i++) { await new Promise((r) => setImmediate(r)); t.mock.timers.tick(200); }
    const r = await p;
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'send');
  } finally { console.error = err; }
});

test('AccountAlert.notify：经入口发；种类外的拒', async () => {
  const e = env();
  const ep = new AccountAlert({ waitUntil() {} }, e);
  assert.equal((await ep.notify({ kind: 'site-down', fields: { site: 'blog', cause: 'http 502' } })).sent, true);
  assert.equal(e.EMAIL.sent[0].subject, '[styrigx] 运行 · 站点故障：blog');
  assert.equal((await ep.notify({ kind: 'nope' })).ok, false);
  assert.equal((await ep.notify(null)).ok, false);
});

test('接入：POST /api/identity 的救援与登录失败经 waitUntil 发提醒，响应不等它', async () => {
  _resetSecretCache();
  const KEY = 'Resc-ue-Key-0123456789-abcdefghijklmnop';
  const e = {
    SGX_ENV: 'production', SGX_RP_ID: 'styrigx.com', SGX_ORIGIN: 'https://styrigx.com', SGX_ACCOUNT_PASSWORD_PEPPER: 'pep', SGX_ACCOUNT_RESCUE_KEY: KEY,
    D1_ACCOUNT: makeAccountD1(), KV_PROFILE: { get: async () => null, put: async () => {}, delete: async () => {} },
    ASSETS: { fetch: async () => new Response('DEFAULT') }, EMAIL: mailer(),
  };
  const raw = e.D1_ACCOUNT.raw;
  raw.prepare("INSERT INTO account_users (uid, name, avatar, expires_at, epoch, disabled, created_at) VALUES (0, 'root', '', 0, 0, 0, 1)").run();
  raw.prepare("INSERT INTO account_user_password (uid, record, pepper_id, must_change, expires_at) VALUES (0, ?, 'account', 0, 0)").run(JSON.stringify(await makePasswordRecord('root-pass', 'pep')));
  const pending = [];
  const ctx = { waitUntil: (p) => pending.push(p) };
  const post = (body, ip) => serviceFetch(new Request('https://styrigx.com/api/identity', { method: 'POST', headers: { Origin: 'https://styrigx.com', 'CF-Connecting-IP': ip, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), e, ctx);
  const ok = await post({ action: 'rescue', key: KEY }, '192.0.2.10');
  assert.equal(ok.status, 200);
  assert.ok(pending.length >= 1, '提醒放进了 waitUntil');
  await Promise.all(pending);
  assert.equal(e.EMAIL.sent.length, 1);
  assert.equal(e.EMAIL.sent[0].subject, '[styrigx] 安全 · 救援钥匙已使用');
  assert.match(e.EMAIL.sent[0].text, /IP 前缀 192\.0\.2\.x/);
  assert.doesNotMatch(e.EMAIL.sent[0].text, new RegExp(KEY), '正文不含钥匙');

  e.EMAIL = { send: async () => { throw new Error('mail down'); } };
  const err = console.error; console.error = () => {};
  try {
    const bad = await post({ action: 'rescue', key: KEY }, '192.0.2.11');
    assert.notEqual(bad.status, 500, '发信坏了不影响主请求');
    await Promise.all(pending);
  } finally { console.error = err; }
});

test('wrangler.toml：顶层一条 send_email EMAIL，收发地址锁死；预览不绑；index.js 导出 AccountAlert', () => {
  const toml = readFileSync(REPO + 'space/workers/account/wrangler.toml', 'utf8');
  const code = toml.split('\n').map((l) => l.replace(/#.*$/, '')).join('\n');
  const [prod, preview] = code.split(/^\[env\.preview\]$/m);
  assert.match(prod, /\[\[send_email\]\]\nname = "EMAIL"\ndestination_address = "styrigx@gmail\.com"\nallowed_sender_addresses = \["alerts@styrigx\.com"\]/);
  assert.equal((prod.match(/\[\[send_email\]\]/g) || []).length, 1);
  assert.doesNotMatch(preview, /send_email/);
  assert.equal(A.ALERT_TO, 'styrigx@gmail.com');
  assert.equal(A.ALERT_FROM.email, 'alerts@styrigx.com');
  assert.match(readFileSync(SRC + 'index.js', 'utf8'), /export \{ AccountAlert \} from '\.\/rpc\/account-alert\.js'/);
});
