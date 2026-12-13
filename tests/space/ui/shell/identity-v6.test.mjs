/**
 * v6 身份统一 P2b（终端）：提示符 user@space:path、身份合成（v6 先于旧身份）、man 只给 v6 身份列新命令、命令分流
 * （sudo <管理命令> / exit / lock / passwd 有 v6 会话时转身份层，旧写法原样）、参数解析、前台空闲计时、头像 = whoami 的接线。
 * v6 P4（定稿 v5.2 §十三）起旧身份（link / styrigx / root@account）和旧写法（sudo styrigx / sudo root / sudo -v、lock passwd …）删了，只剩 v6。
 * 运行：node --test tests/space/ui/shell/identity-v6.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createShell, createWho, ps1, COMMANDS } from '../../../../space/web/assets/common/js/frame/term/terminal.js';
import { kindOf, isV6, title } from '../../../../space/web/assets/common/js/frame/term/core/who.js';
import { parseUsermod, parseSwitch, sudoCommand, USER_NAME_RE, SUDO_CMDS } from '../../../../space/web/assets/common/js/frame/term/core/ident-args.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const rd = (p) => readFileSync(path.join(REPO, p), 'utf8');

function mem() { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; }
function fixedWho(w) { let cur = w; const subs = []; return { get: () => cur, on: (f) => subs.push(f), set: (x) => { cur = x; subs.forEach((f) => f(x)); } }; }
const act = { cd: () => ({ kind: 'scroll', label: '' }), theme() {}, ask() {}, find: () => Promise.resolve({ ok: true, results: [] }), today: () => Promise.resolve(null), daymarkHref: () => '/daymark/', close() {} };
function layers(session) {
  const calls = [];
  const rec = (n, ret) => (...a) => { calls.push([n, ...a]); return ret; };
  const ident = { hasSession: () => session, cmdWhoami: rec('whoami'), cmdSu: rec('su'), cmdGroups: rec('groups'), cmdWho: rec('who'), cmdAdmin: rec('admin'), cmdSwitch: rec('switch'),
    cmdSudo: rec('sudo'), cmdExit: rec('exit', session), cmdLock: rec('lock'), cmdPasswd: rec('passwd'), cmdRescue: rec('rescue') };
  const acct = {};
  return { v: { acct, ident }, calls };
}
const run = async (sh, line, v) => { const r = sh.exec(line, v); return r && typeof r.then === 'function' ? await r : r; };

test('提示符（定稿 v4 §七）：v6 普通用户 <名>@space:<路径>$，v6 root root@space:<路径>#；访客 nobody@space:~$（v6 P4 起旧身份删了）', () => {
  assert.equal(ps1('u:styrigx', '~'), 'styrigx@space:~$');
  assert.equal(ps1('u:alice', 'blog'), 'alice@space:~/blog$');
  assert.equal(ps1('u:root', 'curio'), 'root@space:~/curio#');
  assert.equal(title('u:root', '~'), 'root@space: ~');
  assert.equal(ps1('nobody', '~'), 'nobody@space:~$');
  assert.equal(kindOf('u:alice'), 'user');
  assert.equal(kindOf('u:root'), 'root6');
  assert.equal(kindOf('nobody'), 'nobody');
  assert.ok(isV6('u:x') && !isV6('root'));
});

test('createWho（v6 P4：只有 v6）：首帧访客，refresh 问 whoami 以回答为准；setV6(null) 回访客；whoami 出错不改；首帧标记 v6Hinted', async () => {
  let user = { name: 'styrigx', root: false };
  const w = createWho({ whoami: () => Promise.resolve(user), v6Hint: () => true });
  assert.equal(w.get(), 'nobody', '首帧不猜，等 refresh');
  assert.equal(w.v6Hinted(), true);
  assert.equal(await w.refresh(), 'u:styrigx');
  w.setV6({ name: 'root', root: true, via: 'styrigx' });
  assert.equal(w.get(), 'u:root');
  w.setV6(null);
  assert.equal(w.get(), 'nobody', '没有 v6 会话 → 访客');
  user = null;
  assert.equal(await w.refresh(), 'nobody');
  /* whoami 出错（undefined）不改 v6 状态 */
  w.setV6({ name: 'alice' });
  const w2 = createWho({ whoami: () => Promise.reject(new Error('x')) });
  assert.equal(await w2.refresh(), 'nobody');
  const w3 = createWho({ whoami: () => Promise.resolve(undefined) });
  w3.setV6({ name: 'alice' });
  assert.equal(await w3.refresh(), 'u:alice', '没问到不改');
  assert.equal(createWho({}).v6Hinted(), false);
  w.drop();
  assert.equal(w.get(), 'nobody', 'drop 回访客');
});

test('man（P4-3，定稿 v5.5 §四）：按 root → 站长 → 普通用户 → 访客分段、各人只看到自己这一层及以下，root 看全部；ask 按 ai-manage 组（v6.5.5 起 ai-use 删除）、sudo 按 sudoers 组；useradd / userdel 删了、switch 给已登录身份', async () => {
  const out = async (w, u) => (await run(createShell({ act, storage: mem(), who: Object.assign(fixedWho(w), { v6: () => u || null }) }), 'man')).out.slice(1).map((o) => o.seg[0][1]);
  const names = async (w, u) => (await out(w, u)).filter(Boolean);
  const n0 = await names('nobody');
  for (const c of ['whoami', 'su', 'groups', 'who', 'usermod', 'switch', 'lock', 'passwd', 'passkey', 'device', 'profile', 'sub', 'sudo', 'ask']) assert.ok(!n0.includes(c), 'nobody 不列 ' + c);
  assert.ok(n0.includes('find') && n0.includes('man'));
  const alice = { name: 'alice', webmaster: false, groups: ['music-manage', 'ai-manage'] };
  const u = await names('u:alice', alice);
  /* v6.5.4 第 26 条：passkey 按「本人」，普通用户也列；device 按 site-manage 组（第 27 条） */
  for (const c of ['whoami', 'su', 'groups', 'who', 'lock', 'passwd', 'passkey', 'profile', 'exit', 'ask', 'find', 'switch']) assert.ok(u.includes(c), 'user 列 ' + c);
  for (const c of ['device', 'sudo', 'useradd', 'userdel', 'usermod', 'sub', 'app', 'share']) assert.ok(!u.includes(c), 'user 不列 ' + c);
  assert.ok(!(await names('u:alice', { name: 'alice', webmaster: false, groups: ['music-manage'] })).includes('ask'), '不在 ai-manage 组不列 ask');
  assert.ok(!(await names('u:alice', { name: 'alice', webmaster: false, groups: ['ai-use'] })).includes('ask'), 'v6.5.5 第 29 条：旧组名 ai-use 不算');
  assert.ok(!(await names('u:alice', { name: 'alice', webmaster: false, groups: ['ai'] })).includes('ask'), '旧组名 ai 不算');
  const sty = { name: 'styrigx', webmaster: true, groups: ['wheel', 'sudoers', 'console', 'music-manage', 'curio-manage', 'daymark-manage', 'status-manage', 'book-manage', 'site-manage', 'ai-manage'] };
  const o = await names('u:styrigx', sty);
  for (const c of ['passkey', 'device', 'sudo', 'ask', 'passwd', 'whoami', 'find', 'man', 'switch']) assert.ok(o.includes(c), '站长列 ' + c);
  for (const c of ['useradd', 'userdel', 'usermod', 'sub']) assert.ok(!o.includes(c), '站长不列 root 层 ' + c);
  const ol = await out('u:styrigx', sty);
  assert.ok(ol.indexOf('device') < ol.indexOf('passwd') && ol.indexOf('passwd') < ol.indexOf('man'), '站长层在前、普通用户层其次、访客层最后');
  assert.ok(!(await names('u:styrigx', { ...sty, groups: ['wheel', 'sudoers', 'console'] })).includes('device'), 'v6.5.4 第 27 条：不在 site-manage 不列 device');
  assert.ok(ol.includes(''), '段与段之间空一行');
  const r = await names('u:root', { name: 'root', root: true, groups: [] });
  for (const c of ['whoami', 'groups', 'who', 'usermod', 'switch', 'passwd', 'lock', 'sub', 'device', 'profile', 'passkey', 'sudo', 'ask', 'su', 'find']) assert.ok(r.includes(c), 'root6 看全部：' + c);
  for (const c of ['useradd', 'userdel']) assert.ok(!r.includes(c), 'v6.5.5 第 38 条：' + c + ' 删了');
  const rl = await out('u:root', { name: 'root', root: true, groups: [] });
  assert.deepEqual(rl.slice(0, rl.indexOf('')), ['sub', 'usermod'], 'root 层在最前');
  assert.ok(!r.includes('app'), '应用授权删了（定稿 v5.3 §十二）：root6 也不列 app');
  assert.ok(!r.includes('rescue'), 'rescue 不进索引（audience 空）');
  assert.ok(!r.includes('share'), 'v6 P4：share 删了');
});

test('命令分流：sudo <管理命令> → 身份层（每次验自己的凭据）；v6 P4：sudo styrigx / sudo root 旧写法删了 → 用法', async () => {
  const sh = createShell({ act, storage: mem(), who: fixedWho('u:styrigx') });
  const L = layers(true);
  assert.equal((await run(sh, 'sudo usermod -aG music-manage styrigx', L.v)).flow, true);
  assert.deepEqual(L.calls.at(-1), ['sudo', ['usermod', '-aG', 'music-manage', 'styrigx']]);
  await run(sh, 'sudo passwd alice', L.v);
  assert.deepEqual(L.calls.at(-1), ['sudo', ['passwd', 'alice']]);
  await run(sh, 'sudo who', L.v);
  assert.deepEqual(L.calls.at(-1), ['sudo', ['who']]);
  const old = createShell({ act, storage: mem(), who: fixedWho('nobody') });
  const L2 = layers(false);
  for (const line of ['sudo styrigx', 'sudo styrigx reset', 'sudo', 'sudo root', 'sudo root reset', 'sudo -v']) {
    const r = await run(old, line, L2.v);
    assert.ok(r.out.length && !r.flow, line + ' → 用法');
    assert.match(r.out[0].seg.map((x) => x[1]).join(''), /sudo usermod/, line + ' 的用法行是 v6 写法');
  }
  assert.equal(L2.calls.length, 0, '旧写法不进任何层');
});

test('命令分流：exit / lock / passwd 转身份层；su / whoami / groups / who / usermod / switch 查参数；useradd / userdel 没有了', async () => {
  const sh = createShell({ act, storage: mem(), who: fixedWho('u:alice') });
  const L = layers(true);
  await run(sh, 'exit', L.v);
  assert.deepEqual(L.calls.at(-1), ['exit']);
  await run(sh, 'lock', L.v);
  assert.deepEqual(L.calls.at(-1), ['lock']);
  await run(sh, 'passwd', L.v);
  assert.deepEqual(L.calls.at(-1), ['passwd', '']);
  await run(sh, 'passwd bob', L.v);
  assert.deepEqual(L.calls.at(-1), ['passwd', 'bob']);
  await run(sh, 'su root', L.v);
  assert.deepEqual(L.calls.at(-1), ['su', 'root']);
  await run(sh, 'whoami', L.v);
  assert.deepEqual(L.calls.at(-1), ['whoami']);
  await run(sh, 'groups styrigx', L.v);
  assert.deepEqual(L.calls.at(-1), ['groups', 'styrigx']);
  await run(sh, 'usermod -aG music-manage,ai-manage styrigx', L.v);
  assert.deepEqual(L.calls.at(-1), ['admin', { action: 'usermod', op: '-aG', groups: ['music-manage', 'ai-manage'], name: 'styrigx' }, 'usermod -aG music-manage,ai-manage styrigx']);
  /* v6.5.5 第 36 条、D6：switch 不带参数列出；switch <产品>.<变量> on|off 拨 */
  await run(sh, 'switch', L.v);
  assert.deepEqual(L.calls.at(-1), ['switch', {}]);
  await run(sh, 'switch music.listen on', L.v);
  assert.deepEqual(L.calls.at(-1), ['switch', { name: 'music.listen', value: 'on' }]);
  await run(sh, 'switch Daymark.Today OFF', L.v);
  assert.deepEqual(L.calls.at(-1), ['switch', { name: 'daymark.today', value: 'off' }]);
  const n = L.calls.length;
  for (const bad of ['su', 'su a b', 'usermod -xG a b', 'who x', 'switch music.listen', 'switch music on', 'switch music.listen maybe', 'switch a.b on extra']) {
    const r = await run(sh, bad, L.v);
    assert.ok(r.out.length && !r.flow, bad + ' → usage');
  }
  assert.equal(L.calls.length, n, '参数不对不进身份层');
  /* v6.5.5 第 38 条：useradd / userdel 没有了（找不到命令，不进身份层） */
  for (const gone of ['useradd bob', 'userdel bob']) {
    const r = await run(sh, gone, L.v);
    assert.ok(!r.flow, gone + ' 不进身份层');
  }
  assert.equal(L.calls.length, n);
  assert.ok(!COMMANDS.includes('useradd') && !COMMANDS.includes('userdel') && COMMANDS.includes('switch'));
  /* 访客：exit 关终端；lock 提示先 su；passwd 交给身份层（身份层回没有登录） */
  const old = createShell({ act, storage: mem(), who: fixedWho('nobody') });
  const L2 = layers(false);
  const ex = await run(old, 'exit', L2.v);
  assert.deepEqual(L2.calls.slice(-1)[0], ['exit'], '先问身份层');
  assert.equal(typeof ex.after, 'function', '没有 v6 会话 → 关终端');
  const lk = await run(old, 'lock', L2.v);
  assert.ok(!lk.flow && lk.out.length, 'lock：访客先 su');
  await run(old, 'passwd', L2.v);
  assert.deepEqual(L2.calls.at(-1), ['passwd', '']);
});

test('救援入口不在终端里（管理页 GUI 登录设计稿 v1.1 §七）：rescue 命令、man rescue 删了；救援走 GUI 登录卡（POST /api/identity rescue { key }）', async () => {
  const sh = createShell({ act, storage: mem(), who: fixedWho('u:root') });
  const L = layers(false);
  const r = await run(sh, 'rescue', L.v);
  assert.ok(!r.flow, '不交给身份层');
  assert.ok(!L.calls.some((c) => c[0] === 'rescue'));
  assert.ok(!COMMANDS.includes('rescue'));
  const pg = await run(sh, 'man rescue');
  assert.notEqual(pg.pager, 'RESCUE(1)');
  const src = rd('space/web/assets/common/js/frame/account/identity/layer.js');
  assert.doesNotMatch(src, /cmdRescue|api\.post\('rescue'/);
  assert.match(rd('space/web/assets/common/js/frame/account/login/card.js'), /post\('rescue', \{ key: k \}\)/);
});

test('参数解析（ident-args，与服务端同写法）', () => {
  assert.deepEqual(parseSwitch([]), {});
  assert.deepEqual(parseSwitch(['book.read', 'off']), { name: 'book.read', value: 'off' });
  assert.equal(parseSwitch(['book.read']), null);
  assert.equal(parseSwitch(['book', 'on']), null);
  assert.equal(parseSwitch(['book.read', '1']), null);
  assert.deepEqual([...SUDO_CMDS], ['usermod', 'passwd', 'groups', 'who'], 'v6.5.5 第 38 条：sudo 不再借 useradd / userdel');
  assert.equal(sudoCommand(['useradd', 'bob']), null);
  assert.equal(sudoCommand(['userdel', 'bob']), null);
  assert.deepEqual(parseUsermod(['-rG', 'wheel', 'styrigx']), { op: '-rG', groups: ['wheel'], name: 'styrigx' });
  assert.equal(parseUsermod(['-aG', 'wheel']), null);
  assert.deepEqual(sudoCommand(['passwd', 'root']), { action: 'passwd-user', name: 'root' }, 'sudo passwd root 交给服务端回 root-creds');
  assert.deepEqual(sudoCommand(['passwd']), { action: 'passwd' });
  assert.deepEqual(sudoCommand(['groups']), { action: 'groups', user: '' });
  assert.equal(sudoCommand(['su', 'root']), null, 'sudo 不能 su');
  assert.equal(sudoCommand(['rm', '-rf']), null);
  assert.ok(USER_NAME_RE.test('alice') && !USER_NAME_RE.test('A') && !USER_NAME_RE.test('1ab'));
});

test('前台空闲计时（Page Visibility）：可见时累计、隐藏不计、有操作清零、到 15 分钟只触发一次', async () => {
  globalThis.window = globalThis.window || globalThis;
  const { createIdleClock, ROOT_IDLE_MS } = await import('../../../../space/web/assets/common/js/frame/account/identity/layer.js');
  assert.equal(ROOT_IDLE_MS, 15 * 60 * 1000);
  let vis = true;
  let fired = 0;
  const c = createIdleClock({ idleMs: 60000, visible: () => vis, onIdle: () => fired++ });
  c.tick(30000);
  vis = false;
  c.tick(600000);
  assert.equal(c.idle(), 30000, '隐藏不计');
  vis = true;
  c.activity();
  c.tick(45000);
  assert.equal(fired, 0);
  c.tick(15000);
  assert.equal(fired, 1);
  c.tick(60000);
  assert.equal(fired, 1, '只触发一次');
  c.activity();
  c.tick(60000);
  assert.equal(fired, 2);
});

test('接线（管理页顶栏 topbar/admin.js，前后台分离 v1.4 §十一第 11 条）：头像开账号小展示卡；root 叠 #、站长叠 $ 角标；身份层进终端的 layers；页面标记 valid 首帧问 whoami', () => {
  const tp = rd('space/web/assets/common/js/frame/topbar/admin.js');
  assert.doesNotMatch(tp, /avV6Cmd|avDecor/, 'R-33：头像不再分访客预填 / 普通用户装饰，都开账号卡');
  assert.doesNotMatch(tp, /return u\.wheel \? 'su root' : 'profile'/);
  assert.doesNotMatch(tp, /'\/avatar\/u' \+ u\.uid/, 'P4-3：头像一份，归站长（定稿 v5.5 §七），不再按 uid 取');
  assert.match(tp, /mark\.className = 'sgx-tb-av-mark';/);
  assert.match(tp, /const ch = u \? \(u\.root \? '#' : u\.webmaster === true \? '\$' : ''\) : '';/, '角标：root #、站长 $、其余不加');
  assert.match(tp, /return \{ acct: acctTerm, ident: ident \};/);
  assert.match(tp, /if \(who\.v6Hinted\(\)\) who\.refresh\(\);/);
  assert.match(tp, /v6Hint: function \(\) \{ return doc\.documentElement\.getAttribute\('data-sgx-lock-session'\) === 'valid'; \},/, '首帧标记只认页面标记 valid');
  assert.doesNotMatch(rd('space/web/assets/common/js/frame/topbar/quick-panel.js'), /mountIdentityLayer|mountAccountLayer/, '浏览页宿主不带身份层 / 账号层');
  assert.match(rd('space/web/assets/common/css/input.css'), /\.sgx-tb-av-mark \{/);
  /* 身份层只经 ./api.js 发请求；不写 Domain、不读密码之外的东西 */
  const layer = rd('space/web/assets/common/js/frame/account/identity/layer.js');
  assert.doesNotMatch(layer, /fetch\(/);
  assert.match(rd('space/web/assets/common/js/frame/account/identity/whoami.js'), /export const IDENTITY_API = '\/api\/identity';/);
});

/* ---------- 终端会话作废后身份同步 + 「无权限命令 = 找不到命令」（组权限 v1.1 §九，Gray 2026-11-21 01:43–02:24） ---------- */
import { mountIdentityLayer } from '../../../../space/web/assets/common/js/frame/account/identity/layer.js';
import { mountAuthErr } from '../../../../space/web/assets/common/js/frame/account/cmd/auth-err.js';
import { envelope } from '../_envelope.mjs';

const NOT_FOUND = 'command not found: {x} · try man';
/** 身份层替身：假的输入行（记下每一行输出）、假 document（frame 字符串表只放 term.notFound）、假 fetch（按 action 回） */
function identRig(user, answer) {
  const g = /** @type {any} */ (globalThis);
  const had = { window: g.window, fetch: g.fetch };
  g.window = { setInterval: () => 1, clearInterval() {} };
  const sent = [];
  g.fetch = (url, init) => {
    const b = JSON.parse(init.body);
    sent.push(b);
    const [s, j] = answer(b);
    /* A2 起账号 Worker 回信封：替身按旧形状写，这里套成信封（_envelope.mjs） */
    return Promise.resolve({ status: s, json: () => Promise.resolve(envelope(j)) });
  };
  const log = [];
  const line = {
    out: (h, c) => log.push(['out', h, c]), err: (s, x) => log.push(['err', s, x]), warn: (s, x) => log.push(['warn', s, x]),
    ok: (s) => log.push(['ok', s]), note: (s, x) => log.push(['note', s, x]), toCmd() {}, setMode() {},
    ask: (k, f) => f('pw'), opts() {}, pick: (m, d) => m[d](), echoPick() {},
  };
  const frame = JSON.stringify({ term: { notFound: NOT_FOUND } });
  const doc = { addEventListener() {}, visibilityState: 'visible', getElementById: (id) => (id === 'sgx-i18n-frame' ? { textContent: frame } : null) };
  let v6 = user;
  const seen = [];
  const why = [];
  const who = { v6: () => v6, setV6: (u, w) => { seen.push(u); why.push(w); v6 = u; }, on() {} };
  const S = { sessionGone: '{u} gone', webmasterOnly: '{g} webmaster only', notSignedIn: 'not signed in', changed: 'changed', permission: '{c}: denied', trySudo: 'try {x}' };
  const I = mountIdentityLayer({ S, line, who, doc: /** @type {any} */ (doc) });
  return { I, log, sent, seen, why, who, restore() { g.window = had.window; g.fetch = had.fetch; } };
}
const settle = () => new Promise((r) => setTimeout(r, 0));
const ROOT6 = { uid: 0, name: 'root', root: true, via: 'styrigx', groups: [] };
const STY = { uid: 1000, name: 'styrigx', root: false, webmaster: true, wheel: true, sudoers: true, groups: ['wheel', 'sudoers'] };
const ALICE = { uid: 1003, name: 'test', root: false, sudoers: false, groups: [] };

test('§九 修法 1：站长 sudo usermod … styrigx（改自己，changed）→ 本地身份清掉（why = expired，管理页出登录卡）、提示重新登录；root 改别人自己的终端不动', async () => {
  const a = identRig(STY, () => [200, { ok: true, changed: true }]);
  try {
    a.I.cmdSudo(['usermod', '-aG', 'music-use', 'styrigx']);
    await settle(); await settle();
    assert.deepEqual(a.seen, [null], '本地身份清成 nobody');
    assert.ok(a.log.some((l) => l[0] === 'warn' && l[1] === 'styrigx gone' && l[2] === undefined), '提示重新登录（登录在 GUI 登录卡，不再预填 su styrigx）');
    assert.deepEqual(a.why, ['expired']);
  } finally { a.restore(); }
  const b = identRig(ROOT6, () => [200, { ok: true, changed: true }]);
  try {
    b.I.cmdAdmin({ action: 'usermod', op: '-aG', groups: ['music-use'], name: 'test' }, 'usermod -aG music-use test');
    await settle(); await settle();
    assert.deepEqual(b.seen, [], 'root 改 test：自己的终端不动');
    assert.ok(b.log.some((l) => l[0] === 'ok' && l[1] === 'changed'));
  } finally { b.restore(); }
  const c = identRig(STY, () => [200, { ok: true, changed: false }]);
  try {
    c.I.cmdSudo(['usermod', '-aG', 'music-use', 'styrigx']);
    await settle(); await settle();
    assert.deepEqual(c.seen, [], '没变化（changed false）→ epoch 没动，不降');
  } finally { c.restore(); }
});

test('§九 修法 2：任何 401（groups / who 的 unauthorized、账号层 authErr）→ 本地身份清掉（why = expired：管理页登录卡「会话已过期」）；su 只剩 su root', async () => {
  const a = identRig(STY, (b) => (b.action === 'groups' ? [401, { ok: false, error: 'common.unauthorized' }] : [200, { ok: true, user: STY }]));
  try {
    a.I.cmdGroups('');
    await settle(); await settle();
    assert.deepEqual(a.seen, [null]);
    assert.deepEqual(a.why, ['expired']);
    assert.ok(a.log.some((l) => l[0] === 'err' && l[1] === 'not signed in'));
    a.log.length = 0;
    const n = a.sent.length;
    a.I.cmdSu('styrigx');
    await settle(); await settle();
    assert.equal(a.sent.length, n, '终端里不再有 su <用户>（GUI 登录设计稿 v1.1 §七）：不发请求');
    assert.ok(a.log.some((l) => l[0] === 'out'), '只回用法');
  } finally { a.restore(); }
  const log = [];
  const C = { t: (k) => k, err: (s, x) => log.push([s, x]) };
  let cur = STY;
  const seen = [];
  const whys = [];
  mountAuthErr(C, { v6: () => cur, setV6: (u, w) => { seen.push(u); whys.push(w); cur = u; }, refresh: () => seen.push('refresh') });
  assert.equal(C.authErr({ s: 401, j: { ok: false, error: 'common.unauthorized' } }), true);
  assert.deepEqual(seen, [null], '账号层 401：setV6(null)，不只 refresh');
  assert.deepEqual(whys, ['expired'], '账号层 401 = 会话过期（管理页登录卡顶上一行）');
  assert.equal(C.authErr({ s: 403, j: { ok: false, error: 'common.forbidden' } }), true);
  assert.deepEqual(seen, [null, 'refresh'], '403 common.forbidden（auth/post-json.js 拆过信封）照旧重问');
  /* 没拆过的信封（error 是对象）也认 */
  assert.equal(C.authErr({ s: 403, j: { ok: false, error: { code: 'common.forbidden' } } }), true);
  assert.deepEqual(seen, [null, 'refresh', 'refresh']);
  assert.equal(C.authErr({ s: 403, j: { ok: false, error: { code: 'common.origin_denied' } } }), false, '别的 403 交给调用方');
});

test('§九 规则（02:23）：root 给普通用户加 manage 组 → 报真实原因「<组> 只给站长」；普通用户敲 usermod / sudo → 找不到命令', async () => {
  const a = identRig(ROOT6, () => [400, { ok: false, error: 'common.bad_params', field: 'action' }]);
  try {
    a.I.cmdAdmin({ action: 'usermod', op: '-aG', groups: ['music-use', 'music-manage'], name: 'test' }, 'usermod -aG music-use,music-manage test');
    await settle(); await settle();
    assert.deepEqual(a.log.filter((l) => l[0] === 'err'), [['err', 'music-manage webmaster only', undefined]]);
  } finally { a.restore(); }
  const b = identRig(ALICE, () => [200, { ok: true }]);
  try {
    b.I.cmdAdmin({ action: 'usermod', op: '-aG', groups: ['music-use'], name: 'bob' }, 'usermod -aG music-use bob');
    b.I.cmdSudo(['usermod', '-aG', 'music-use', 'bob']);
    await settle();
    assert.deepEqual(b.log.filter((l) => l[0] === 'err'), [['err', NOT_FOUND, 'usermod'], ['err', NOT_FOUND, 'sudo']]);
    assert.equal(b.sent.length, 0, '不发请求');
  } finally { b.restore(); }
  const c = identRig(STY, () => [200, { ok: true }]);
  try {
    c.I.cmdAdmin({ action: 'usermod', op: '-aG', groups: ['music-use'], name: 'test' }, 'usermod -aG music-use test');
    assert.deepEqual(c.log.map((l) => l[0]), ['err', 'note'], 'sudoers 有这条命令（借 sudo）：照旧「权限不够 · 可以用 sudo」');
  } finally { c.restore(); }
});
