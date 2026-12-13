/**
 * 割接（v6 cutover）：账号 Worker 这一侧——
 * - /proxy/api/*（A2 前是 POST /api/account/proxy）认 v6 新会话（root 档）：su root 放行、不要旧 reauth 票；styrigx / 访客被拒；
 *   sudo 借来的 root 也放行（sudo 自动生效），审计记真正执行的人 + via sudo
 * - AccountVerifier.admit 带 action（子站接口 Worker 经网关转来）：按那个 action 的档判、回答带回 action；路由没列这个 action → 拒（不退回路由档）
 * - 公开读接口的 action private = 本站写组
 * - AccountVerifier.createAudits：只认真 root 层（救援不算），只收 rm-bulk / import / export / share
 * 运行：node --test tests/workers/account/v6-cutover.test.mjs
 */
import './_cf-workers.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeAccountD1 } from './_d1.mjs';
import { routeAccess as RA } from './_identity.mjs';
import { unwrap } from '../../../space/web/assets/common/js/auth/post-json.js';

const SRC = new URL('../../../space/workers/account/src/', import.meta.url).pathname;
const { serviceFetch } = await import(SRC + 'rpc/account-service.js');
const { checkAdmit, checkCreateAudits, REMOTE_AUDIT_COMMANDS } = await import(SRC + 'rpc/account-verifier.js');
const { _resetSecretCache } = await import(SRC + 'secrets.js');
const { makePasswordRecord } = await import(SRC + 'identity/password.js');
const stack = await import(SRC + 'identity/stack.js');

const ORIGIN = 'https://styrigx.com';
const PEP = 'pepper-account-test';
const PW = { root: 'root-pass-01', styrigx: 'sty-pass-01', alice: 'alice-pass-01' };

function fakeProxy() {
  const calls = [];
  const rec = (name, ret) => async (...args) => { calls.push([name, ...args]); return ret; };
  return { calls, listSources: rec('listSources', { ok: true, sources: [] }), getToken: rec('getToken', { ok: true, token: 'S'.repeat(43) }), rotateToken: rec('rotateToken', { ok: true }),
    updateKey: rec('updateKey', { ok: true }), createSources: rec('createSources', { ok: true }), uploadSources: rec('uploadSources', { ok: true }),
    updateSources: rec('updateSources', { ok: true }), deleteSources: rec('deleteSources', { ok: true }) };
}

async function setup() {
  _resetSecretCache();
  const env = { SGX_ENV: 'production', SGX_RP_ID: 'styrigx.com', SGX_ORIGIN: ORIGIN, SGX_ACCOUNT_PASSWORD_PEPPER: PEP,
    D1_ACCOUNT: makeAccountD1(), PROXY: fakeProxy() };
  const raw = env.D1_ACCOUNT.raw;
  const addUser = async (uid, name, groups) => {
    raw.prepare("INSERT INTO account_users (uid, name, avatar, expires_at, epoch, disabled, created_at) VALUES (?, ?, '', 0, 0, 0, 1)").run(uid, name);
    for (const g of groups) raw.prepare('INSERT INTO account_user_groups (uid, grp, added_at) VALUES (?, ?, 1)').run(uid, g);
    raw.prepare("INSERT INTO account_user_password (uid, record, pepper_id, must_change, expires_at) VALUES (?, ?, 'account', 0, 0)").run(uid, JSON.stringify(await makePasswordRecord(PW[name], PEP)));
  };
  await addUser(0, 'root', []);
  /* 割接时的十个组 + v6.5.4 第四节「迁移」加的 console、site-manage、ai-manage */
  await addUser(1000, 'styrigx', ['wheel', 'sudoers', 'music-use', 'curio-use', 'daymark-use', 'status-use', 'ai-use', 'music-manage', 'curio-manage', 'daymark-manage', 'console', 'site-manage', 'ai-manage']);
  await addUser(1001, 'alice', ['music-use', 'sudoers']);
  return env;
}
let ipN = 0;
async function call(env, method, path, o = {}) {
  const headers = { Origin: ORIGIN, 'CF-Connecting-IP': o.ip || '198.51.100.' + (++ipN % 250) };
  if (o.cookie) headers.Cookie = 'sgx-session=' + o.cookie;
  const init = { method, headers };
  if (o.body !== undefined) { init.body = JSON.stringify(o.body); headers['Content-Type'] = 'application/json'; }
  const res = await serviceFetch(new Request(ORIGIN + path, init), env, { waitUntil() {} });
  let json = null;
  try { json = unwrap(JSON.parse(await res.clone().text())); } catch (e) {}
  return { status: res.status, json, cookies: res.headers.getSetCookie() };
}
const tokenOf = (r) => { const c = r.cookies.find((x) => x.startsWith('sgx-session=')); return c ? c.split(';')[0].slice('sgx-session='.length) : ''; };
const id = (env, body, cookie) => call(env, 'POST', '/api/identity', { body, cookie });
async function login(env, user) {
  const r = await id(env, { action: 'su', user, password: PW[user] });
  assert.equal(r.status, 200, 'su ' + user + ' ' + JSON.stringify(r.json));
  return tokenOf(r);
}
async function rootToken(env) {
  const t = await login(env, 'styrigx');
  const r = await id(env, { action: 'su', user: 'root', password: PW.root }, t);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return t;
}
const rows = (env, sql, ...p) => env.D1_ACCOUNT.raw.prepare(sql).all(...p).map((r) => ({ ...r }));

test('proxy（root 档）：su root 后 status / show / rm 直接到 ProxyAdmin（不要 reauth 票），除 status 外审计 sub <action> [源名]（不记令牌 / 链接）；styrigx 401', async () => {
  const env = await setup();
  const sty = await login(env, 'styrigx');
  assert.equal((await call(env, 'GET', '/proxy/api/sources', { cookie: sty })).status, 401);
  assert.equal(env.PROXY.calls.length, 0);
  const rt = await rootToken(env);
  assert.equal((await call(env, 'GET', '/proxy/api/sources', { cookie: rt })).status, 200);
  const show = await call(env, 'GET', '/proxy/api/token', { cookie: rt });
  assert.equal(show.status, 200);
  assert.equal(show.json.base, 'https://proxy.styrigx.com/s/');
  assert.equal((await call(env, 'POST', '/proxy/api/sources', { cookie: rt, body: { name: 'jc', url: 'https://sub.example.com/x?token=SECRET' } })).status, 200);
  assert.equal((await call(env, 'DELETE', '/proxy/api/sources/jc', { cookie: rt })).status, 200);
  assert.deepEqual(env.PROXY.calls.map((c) => c[0]), ['listSources', 'getToken', 'createSources', 'deleteSources']);
  const au = rows(env, "SELECT uid, command FROM account_user_audit WHERE command LIKE 'sub %' ORDER BY ts").map((a) => a.command);
  assert.deepEqual(au, ['sub show', 'sub add jc', 'sub rm jc']);
  for (const c of au) assert.ok(!c.includes('SECRET') && !c.includes('S'.repeat(10)));
});

test('sudo 借 root 执行 proxy（割接后 sudo 自动生效）：每次验自己的凭据；审计记真正执行的人 + via sudo', async () => {
  const env = await setup();
  const at = await login(env, 'alice');
  assert.equal((await call(env, 'GET', '/proxy/api/sources', { cookie: at })).status, 401, 'alice 直接调被拒');
  const p = await id(env, { action: 'sudo', password: PW.alice, command: { method: 'PATCH', path: '/proxy/api/sources/jc', body: { enabled: true } } }, at);
  assert.equal(p.status, 200, JSON.stringify(p.json));
  const au = rows(env, "SELECT uid, command FROM account_user_audit WHERE command LIKE 'sub %' ORDER BY ts");
  assert.deepEqual(au.map((a) => [a.uid, a.command]), [[1001, 'sub on jc via sudo']]);
});

test('AccountVerifier.admit 带 action：按 action 的档、回答带回 action；路由没列这个 action / 写法不对 → 拒（不退回路由档）；不带 action 时 action 为空', async () => {
  const env = await setup();
  const sty = 'sgx-session=' + (await login(env, 'styrigx'));
  const ali = 'sgx-session=' + (await login(env, 'alice'));
  const rt = 'sgx-session=' + (await rootToken(env));
  const a = (ck, m, p, act) => checkAdmit(env, ck, m, p, act === undefined ? undefined : { action: act });
  /* 管理提示：action manage = manage 组（A4 music 起删专辑是自己的 root 路由，见下面路由档） */
  let r = await a(sty, 'GET', '/music/api/albums', 'manage');
  assert.equal(r.allowed, true); assert.equal(r.action, 'manage'); assert.equal(r.uid, 1000);
  r = await a(ali, 'GET', '/music/api/albums', 'manage');
  assert.equal(r.allowed, false); assert.equal(r.action, 'manage');
  assert.equal((await a(ali, 'GET', '/music/api/albums', 'private')).allowed, false, 'v6.5.5 第 30 条：private = music-manage，alice 的旧 music-use 不认');
  /* 私密行：action private = 写组 */
  assert.equal((await a(sty, 'GET', '/curio/api/links', 'private')).allowed, true);
  assert.equal((await a(ali, 'GET', '/curio/api/links', 'private')).allowed, false);
  assert.equal((await a('', 'GET', '/curio/api/links', 'private')).allowed, false, '访客');
  assert.equal((await a(sty, 'GET', '/daymark/api/quotes', 'private')).allowed, true);
  assert.equal((await a(rt, 'GET', '/daymark/api/quotes', 'private')).allowed, true);
  /* 没列的 action 不退回路由档（GET /api/status 没有 actions；GET links 没有 x） */
  r = await a(sty, 'GET', '/api/status', 'private');
  assert.equal(r.allowed, false); assert.equal(r.reason, 'action');
  assert.equal((await a(sty, 'GET', '/curio/api/links', 'x')).reason, 'action');
  assert.equal((await a(sty, 'GET', '/curio/api/links', 'BAD ACTION')).reason, 'action');
  /* 路由档（网关 / 子站守卫的问法） */
  r = await a(sty, 'POST', '/curio/api/links');
  assert.equal(r.allowed, true); assert.equal(r.action, '');
  assert.equal((await a(sty, 'GET', '/curio/api/links/export')).allowed, false, '导出 = root');
  assert.equal((await a(rt, 'GET', '/curio/api/links/export')).allowed, true);
  assert.equal((await a(sty, 'DELETE', '/daymark/api/collections/abc123abc123')).allowed, false, '删整个专题 = root');
  assert.equal((await a(sty, 'DELETE', '/daymark/api/quotes/abc123abc123')).allowed, true, '删一句 = 写组');
  assert.equal((await a(rt, 'POST', '/api/share')).reason, 'not-listed', '分享短链 v6 P4 删除：表里没有这条');
  assert.equal((await a(sty, 'GET', '/api/audits')).allowed, false);
  assert.equal((await a(rt, 'GET', '/api/audits')).allowed, true);
  r = await a(ali, 'POST', '/music/api/albums/1/play');
  assert.deepEqual([r.allowed, r.switch, r.switchOn], [false, 'music.listen', false], 'v6.5.5：听歌看变量 music.listen（默认关），旧 music-use 不认');
  r = await a(sty, 'POST', '/music/api/albums/1/play');
  assert.deepEqual([r.allowed, r.switch, r.switchOn], [true, 'music.listen', false], '成员变量关也能听');
  r = await a('', 'GET', '/daymark/api/today');
  assert.deepEqual([r.allowed, r.uid, r.switch, r.switchOn, r.action], [true, null, 'daymark.today', true, ''], '变量路由：访客不带 cookie 也回答（变量开 → allowed，没有 uid）');
  r = await a(sty, 'DELETE', '/music/api/albums/1');
  assert.equal(r.allowed, false); assert.equal(r.reason, 'need-root');
  assert.equal((await a(rt, 'DELETE', '/music/api/albums/1')).root, true);
  assert.equal((await a(sty, 'POST', '/music/api/albums')).allowed, true);
  assert.equal((await a(ali, 'POST', '/music/api/albums')).allowed, false);
  assert.equal(r.sessionId, undefined, '会话行 id 不出账号 Worker');
});

test('路由表：action private 挂在奇趣 / 日刻 / 音乐 / 书库公开 GET 与 POST /api/answers 上，v6.5.5 第 30 条起 private = manage = <产品>-manage（AI 召回 = ai-manage）', () => {
  const withPrivate = RA.ROUTE_ACCESS.filter((r) => r.actions && Object.prototype.hasOwnProperty.call(r.actions, 'private'));
  assert.deepEqual(withPrivate.map((r) => r.method + ' ' + r.path).sort(), [
    'GET /book/api/books', 'GET /book/api/books/:id/cover', 'GET /book/api/books/:id/file', 'GET /book/api/me',
    'GET /curio/api/categories', 'GET /curio/api/links', 'GET /curio/api/links/:id/icon', 'GET /curio/api/me',
    'GET /daymark/api/collections', 'GET /daymark/api/me', 'GET /daymark/api/quotes', 'GET /music/api/albums', 'GET /music/api/me', 'POST /api/answers',
  ]);
  for (const r of withPrivate) {
    assert.deepEqual(Object.keys(r.actions).sort(), ['manage', 'private'], r.path);
    assert.equal(r.level, 'public', r.path);
    if (r.path === '/api/answers') {
      /* AI 私密召回跨站（奇趣 / 日刻 / 博客）：ai-manage；进接口本身看变量 ai.ask */
      assert.equal(r.switch, 'ai.ask');
      assert.equal(r.actions.private, 'ai-manage');
      assert.equal(RA.rescueOf('POST', '/api/answers', { action: 'private' }), false, '救援不可用');
      continue;
    }
    const product = r.path.startsWith('/book/') ? 'book' : r.path.startsWith('/music/') ? 'music' : r.path.startsWith('/curio/') ? 'curio' : 'daymark';
    assert.equal(r.product, product, r.path);
    assert.equal(r.actions.private, product + '-manage', r.path);
    assert.equal(r.actions.manage, product + '-manage', r.path);
  }
});

test('2c：POST /api/answers 的 action private 经 admit + permits 判——ai-manage 成员（styrigx）、root 放行；alice、救援、访客拒；不在 ai-manage 的 styrigx 也拒；回答带回 action', async () => {
  const env = await setup();
  const sty = 'sgx-session=' + (await login(env, 'styrigx'));
  const ali = 'sgx-session=' + (await login(env, 'alice'));
  const rt = 'sgx-session=' + (await rootToken(env));
  const a = (ck) => checkAdmit(env, ck, 'POST', '/api/answers', { action: 'private' });
  let r = await a(sty);
  assert.equal(r.allowed, true); assert.equal(r.action, 'private'); assert.equal(r.uid, 1000);
  r = await a(rt);
  assert.equal(r.allowed, true); assert.equal(r.root, true);
  r = await a(ali);
  assert.equal(r.allowed, false); assert.equal(r.reason, 'need-ai-manage'); assert.equal(r.action, 'private');
  assert.equal((await a('')).allowed, false, '访客');
  env.D1_ACCOUNT.raw.prepare("DELETE FROM account_user_groups WHERE uid = 1000 AND grp = 'ai-manage'").run();
  r = await a(sty);
  assert.equal(r.allowed, false, '身份不带权限：不在 ai-manage 的 styrigx 没有私密召回'); assert.equal(r.reason, 'need-ai-manage');
  assert.equal((await checkAdmit(env, sty, 'POST', '/api/answers')).allowed, false, 'ai.ask 默认关：不在 ai-manage 就问不了（v6.5.5 第 32 条）');
  env.D1_ACCOUNT.raw.prepare("UPDATE account_group_switches SET value = 1 WHERE grp = 'ai-manage' AND name = 'ask'").run();
  assert.equal((await checkAdmit(env, sty, 'POST', '/api/answers')).allowed, true, 'ai.ask 开：能问，只是不召回私密');
  assert.equal((await checkAdmit(env, '', 'POST', '/api/answers')).allowed, true, 'ai.ask 开：访客也能问');
  /* GET /api/models 没列 action：不退回路由档 */
  assert.equal((await checkAdmit(env, sty, 'GET', '/api/models', { action: 'private' })).reason, 'action');
});

test('AccountVerifier.createAudits：真 root 层才写；救援 / styrigx / 访客不写；命令字只收 rm-bulk / import / export / share', async () => {
  const env = await setup();
  const rt = 'sgx-session=' + (await rootToken(env));
  const sty = 'sgx-session=' + (await login(env, 'styrigx'));
  assert.deepEqual([...REMOTE_AUDIT_COMMANDS], ['rm-bulk', 'import', 'export']);
  assert.equal(await checkCreateAudits(env, rt, 'rm-bulk daymark collection abc', '203.0.113.77'), true);
  assert.equal(await checkCreateAudits(env, rt, 'usermod x', '203.0.113.77'), false, '身份命令只在本 Worker 记');
  assert.equal(await checkCreateAudits(env, sty, 'rm-bulk x', '1.2.3.4'), false);
  assert.equal(await checkCreateAudits(env, '', 'rm-bulk x', '1.2.3.4'), false);
  const s = await stack.issueRescueSession(env, { epoch: rows(env, 'SELECT epoch FROM account_users WHERE uid = 0')[0].epoch });
  assert.equal(await checkCreateAudits(env, 'sgx-session=' + s.token, 'rm-bulk x', '1.2.3.4'), false, '救援不算');
  const au = rows(env, "SELECT uid, command, ip_prefix FROM account_user_audit WHERE command LIKE 'rm-bulk%'");
  assert.deepEqual(au, [{ uid: 0, command: 'rm-bulk daymark collection abc', ip_prefix: '203.0.113.x' }]);
});
