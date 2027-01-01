/**
 * 2c（v6 割接后续）：当前页 su / exit / lock 之后页面标记就地切——前端这一侧。
 * - 终端身份 term/core/who.js：pageStateFor（同网关 pageStateOf：旧进站会话或非救援 v6 身份 → valid）；setV6 之后通知 onV6 订阅者（refresh 不通知）
 * - 管理页顶栏 topbar/admin.js switchPageSession：只在网关注入过标记时切，变了才发 window 'sgx:session' { ok, live: true }（终端只在管理页，前后台分离 v1.4 §十一第 11 条）
 * - 各处接住 live 事件：守卫补绑自动回锁、AI 窗口解锁 / 上锁、服务状态卡重取 / 锁卡（源码约定）
 * - 奇趣 / 日刻浏览页的「su 登录后可编辑」入口与文案删了
 * 运行：node --test tests/space/ui/shell/v6-cutover-2c.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { pageStateFor, createWho } from '../../../../space/web/assets/common/js/frame/term/core/who.js';
import { SESSION_EVENT } from '../../../../space/web/assets/common/js/auth/guard.js';

/* admin.js 的依赖链里有模块在加载时读 document：先放一个最小替身 */
const hadDoc = Object.prototype.hasOwnProperty.call(globalThis, 'document');
if (!hadDoc) globalThis.document = /** @type {any} */ ({ documentElement: { dataset: {}, getAttribute: () => null }, addEventListener() {}, cookie: '' });
const { switchPageSession } = await import('../../../../space/web/assets/common/js/frame/topbar/admin.js');
if (!hadDoc) delete globalThis.document;

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const rd = (p) => readFileSync(path.join(REPO, p), 'utf8');
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };

test('pageStateFor（v6 P4：只看 v6）：非救援 v6 身份 → valid；救援 / 没有 → locked', () => {
  assert.equal(pageStateFor({ name: 'styrigx' }), 'valid');
  assert.equal(pageStateFor({ name: 'root', root: true }), 'valid');
  assert.equal(pageStateFor({ name: 'alice' }), 'valid', 'su 成任何 v6 用户都算');
  assert.equal(pageStateFor({ name: 'root', root: true, rescue: true }), 'locked', '救援会话不算登录');
  assert.equal(pageStateFor(null), 'locked');
  assert.equal(pageStateFor({ name: '' }), 'locked');
});

test('createWho：setV6（su / exit / lock）之后通知 onV6；refresh 不通知（网络错不误锁）', async () => {
  let ans = null;
  const who = createWho({ whoami: () => Promise.resolve(ans) });
  const seen = [];
  who.onV6((s) => seen.push(s));
  who.setV6({ name: 'styrigx', uid: 1000 });
  who.setV6({ name: 'root', root: true, uid: 0 });
  who.setV6(null);
  assert.deepEqual(seen, ['valid', 'valid', 'locked']);
  ans = { name: 'styrigx' };
  await who.refresh();
  assert.deepEqual(seen, ['valid', 'valid', 'locked'], 'refresh 不通知');
});

function fakeDoc(state) {
  const attrs = state === undefined ? {} : { 'data-sgx-lock-session': state };
  const events = [];
  const win = { dispatchEvent: (e) => { events.push(e); return true; } };
  return {
    events,
    documentElement: { getAttribute: (n) => (n in attrs ? attrs[n] : null), setAttribute: (n, v) => { attrs[n] = String(v); } },
    defaultView: win,
    get state() { return attrs['data-sgx-lock-session']; },
  };
}

test('switchPageSession：locked → valid 就地切并发 live 事件；没变不发；没有网关标记（本地 / 测试构建）不动；不认识的值不动', () => {
  assert.equal(SESSION_EVENT, 'sgx:session');
  const d = fakeDoc('locked');
  assert.equal(switchPageSession(d, 'valid'), true);
  assert.equal(d.state, 'valid');
  assert.equal(d.events.length, 1);
  assert.equal(d.events[0].type, 'sgx:session');
  assert.deepEqual(d.events[0].detail, { ok: true, live: true });
  assert.equal(switchPageSession(d, 'valid'), false, '没变');
  assert.equal(d.events.length, 1);
  assert.equal(switchPageSession(d, 'locked'), true);
  assert.deepEqual(d.events[1].detail, { ok: false, live: true });
  const u = fakeDoc(undefined);
  assert.equal(switchPageSession(u, 'valid'), false);
  assert.equal(u.state, undefined);
  assert.equal(u.events.length, 0);
  assert.equal(switchPageSession(fakeDoc('locked'), 'x'), false);
});

test('源码约定：管理页顶栏订阅 who.onV6 → switchPageSession（登录了重取 NAVIGATE STATUS）；守卫 / AI 窗口 / 服务状态页 / 云同步接 live 事件', () => {
  const tp = rd('space/web/assets/common/js/frame/topbar/admin.js');
  /* 管理页（没有登录卡）：切到 locked（exit / lock 到底、身份层说会话没了）→ 跳登录页（管理页 GUI 登录设计稿 v1.2 §十二 12.5）；其余照旧就地切标记、登录了重取 STATUS */
  assert.match(tp, /who\.onV6\(function \(\/\*\* @type \{'valid'\|'locked'\} \*\/ st, \/\*\* @type \{string\|undefined\} \*\/ why\) \{\s*if \(!login\) \{\s*if \(st === 'locked' && marked\(\)\) \{ toLogin\(why === 'expired'\); return; \}\s*if \(switchPageSession\(doc, st\) && st === 'valid' && ctx\.status\) ctx\.status\(\);\s*return;\s*\}\s*const moved = switchPageSession\(doc, st\);\s*if \(moved && st === 'valid' && ctx\.status\) ctx\.status\(\);/);
  /* 登录页（有登录卡）：救援里 exit / 会话没了 → 原地回登录卡（关终端在 login.lock 里）；救援会话由登录卡自己换形态（GUI 登录设计稿 v1.1 §五、v1.2 §十二 12.5） */
  assert.match(tp, /if \(moved \|\| why === 'expired' \|\| login\.view\(\) === 'rescued'\) login\.lock\(why === 'expired'\);/);
  assert.doesNotMatch(rd('space/web/assets/common/js/frame/topbar/panel.js'), /switchPageSession|onV6/, '浏览页顶栏不切标记（只接 sgx:session）');
  const g = rd('space/web/assets/common/js/auth/guard.js');
  assert.match(g, /addEventListener\(SESSION_EVENT, function \(\/\*\* @type \{any\} \*\/ e\) \{ if \(e && e\.detail && e\.detail\.live && e\.detail\.ok\) bindAutoLock\(\); \}\)/);
  assert.match(g, /function checkSessionForAutoLock\(\) \{[\s\S]{0,120}if \(pageState\(\) !== 'valid'\) return;/);
  const ai = rd('space/web/assets/common/js/frame/ai/panel.js');
  /* 2026-11-24 AI 窗口分档：登录了重取 GET /api/ai 定档（模型档 / 索引档 · 无权限），回访客切索引档 · 访客 */
  assert.match(ai, /if \(d\.ok\) loadModels\(\); else setTier\('guest'\);/);
  const st = rd('space/web/assets/common/js/frame/apps/space-status.js');
  /* v6.5.5：身份变了先重问权限变量 status.summary（关 → off，不出锁卡）；能看就重取 */
  assert.match(st, /window\.addEventListener\('sgx:session'[\s\S]{0,400}switches\(true\)\.then\(\(sw\) => \{\s*if \(sw && sw\['status\.summary'\] !== true\) \{ dropCache\(\); data = null; setState\('off'\); return; \}\s*if \(d\.ok \|\| sw\) \{ load\(\); return; \}\s*dropCache\(\);\s*data = null;\s*setState\('locked'\);/);
  const core = rd('space/web/assets/common/js/frame/apps/core.js');
  assert.match(core, /bindSessionSync\(\);/);
});

test('守卫：页面标记就地切成 valid（live）→ 补绑自动回锁；首帧事件不重复绑', async () => {
  const winL = {};
  globalThis.window = {
    addEventListener: (t, f) => { (winL[t] = winL[t] || []).push(f); },
    dispatchEvent: (e) => { (winL[e.type] || []).forEach((f) => f(e)); return true; },
    innerWidth: 1000, location: { search: '', hostname: 'styrigx.com' },
  };
  const docL = {};
  globalThis.document = { documentElement: { dataset: { sgxLockSession: 'locked' } }, addEventListener: (t, f) => { (docL[t] = docL[t] || []).push(f); }, cookie: '', visibilityState: 'visible' };
  globalThis.SGX_TEST_NO_LOCK = false;
  globalThis.SGX_FEAT_LOCK_GATE = true;
  const G = await import('../../../../space/web/assets/common/js/auth/guard.js?2c');
  G.initLock();
  assert.equal((docL.visibilitychange || []).length, 0, '访客页不绑');
  document.documentElement.dataset.sgxLockSession = 'valid';
  window.dispatchEvent({ type: 'sgx:session', detail: { ok: true, live: true } });
  assert.equal((docL.visibilitychange || []).length, 1, '切成 valid 补绑');
  window.dispatchEvent({ type: 'sgx:session', detail: { ok: true, live: true } });
  assert.equal((docL.visibilitychange || []).length, 1, '只绑一次');
  /* 就地切回 locked：切回前台不查（不白刷一次） */
  let fetched = 0;
  globalThis.fetch = () => { fetched++; return Promise.resolve({ status: 401 }); };
  document.documentElement.dataset.sgxLockSession = 'locked';
  docL.visibilitychange[0]();
  await settle();
  assert.equal(fetched, 0);
});

test('奇趣 / 日刻浏览页：「su 登录后可编辑」入口连同文案删了（前后台分离 v1.2 §十一第 10 条、v1.4 第 11 条）；旧授权文案不回来', () => {
  for (const site of ['curio', 'daymark']) {
    const zh = rd(`space/web/data/${site}/i18n/zh.yaml`);
    const en = rd(`space/web/data/${site}/i18n/en.yaml`);
    assert.doesNotMatch(zh, /登录账号后可编辑|su 登录后可编辑/, site);
    assert.doesNotMatch(en, /Sign in to your account to edit|Sign in with su to edit/, site);
    for (const k of ['needAccount', 'needReauth', 'noScopeErr', 'noScope', 'verifyNow']) assert.ok(!new RegExp('^\\s+' + k + ':', 'm').test(zh) && !new RegExp('^\\s+' + k + ':', 'm').test(en), site + ' ' + k);
  }
  assert.equal(existsSync(path.join(REPO, 'space/web/layouts/partials/curio/signin.html')), false);
  const dmT = rd('space/web/layouts/daymark/section.html');
  assert.doesNotMatch(dmT, /data-dm-signin|data-acct-app="daymark"/);
  for (const f of ['space/web/assets/curio/js/curio.js', 'space/web/assets/daymark/js/daymark.js']) {
    assert.doesNotMatch(rd(f), /setAcctOpen|data-acct-open|data-acct-app|data-sec-open|T\.signin|cu-signin/, f);
  }
});
