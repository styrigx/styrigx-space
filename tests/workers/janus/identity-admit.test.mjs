/**
 * v6 P1 网关 admit 的新路径（space/workers/janus/src/admit/identity-admit.js + gate.js admit）：
 * - 没有 sgx-session cookie → 不问账号 Worker（线上 P1 没有签发入口，行为不变）
 * - public 接口不问；v6 P4 起旧进站会话删除，旧 sgx-space-session 不算进门
 * - 带 sgx-session → 经 ACCOUNT_VERIFIER.admit(cookie, 方法, 路径) 问；只认 allowed === true
 * - allowed 不是 true / 没 uid / RPC 抛错 / 绑定没有 admit → 401（fail closed）；有 uid 但档不够 → 403 forbidden（2b）
 * - 子站关口同一个 admit
 * - cookie 名与账号 Worker 一致
 * 这里只看网关这一道门：门回 {ok:false}，接口回 {error:'unauthorized'}。
 *
 * 运行：node --test tests/workers/janus/identity-admit.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeAuthD1 } from '../_harness.mjs';

const REPO = new URL('../../../', import.meta.url).pathname;
const worker = (await import(REPO + 'space/workers/janus/src/handler.js')).default;
const { NEW_SESSION_COOKIE, newSessionAdmits } = await import(REPO + 'space/workers/janus/src/admit/identity-admit.js');
const { SESSION_COOKIE } = await import(REPO + 'space/workers/account/src/identity/session.js');

const CTX = { waitUntil() {} };
const TOKEN = 'A'.repeat(43);

/** @param {(c:string, m:string, p:string) => any} [admit] */
function env(admit) {
  const calls = [];
  return {
    calls,
    SGX_ENV: 'production', SGX_SITE: 'space',
    D1_JANUS: makeAuthD1(),
    ACCOUNT_VERIFIER: admit === undefined ? { async authorize() { return { ok: false }; } } : {
      async authorize() { return { ok: false }; },
      async admit(c, m, p) { calls.push([c, m, p]); return admit(c, m, p); },
    },
    ASSETS: { async fetch() { return new Response('<!DOCTYPE html><html><body>x</body></html>', { headers: { 'Content-Type': 'text/html' } }); } },
  };
}
function req(e, p, cookie = '', method = 'GET') {
  const headers = { Origin: 'https://styrigx.com' };
  if (cookie) headers.Cookie = cookie;
  return worker.fetch(new Request('https://styrigx.com' + p, { method, headers }), e, CTX);
}
/** 门挡下 = {ok:false} 且没有 error；过了门 = 接口自己的回答 */
/* A1 起关口和接口的 401 是同一个信封 common.unauthorized（SGX-API-001 §4）；问没问账号 Worker 看 e.calls */
const gateBlocked = async (res) => res.status === 401 && ((await res.clone().json()).error || {}).code === 'common.unauthorized';

test('cookie 名与账号 Worker 一致', () => {
  assert.equal(NEW_SESSION_COOKIE, SESSION_COOKIE);
});

test('没有 sgx-session：不问账号 Worker，门照旧 401', async () => {
  const e = env(() => ({ allowed: true }));
  assert.equal(await gateBlocked(await req(e, '/api/nope')), true);
  assert.equal(await gateBlocked(await req(e, '/api/nope', 'sgx-session-x=1; foo=bar')), true);
  assert.deepEqual(e.calls, []);
});

test('public 接口：不问（v6 P4 起旧进站会话删除，旧 sgx-space-session 不算进门）', async () => {
  const e = env(() => ({ allowed: false }));
  const f = await req(e, '/api/geo', 'sgx-session=' + TOKEN);
  assert.notEqual(f.status, 401);
  assert.deepEqual(e.calls, []);
  const old = await req(env(), '/api/nope', 'sgx-space-session=password.0.9999999999999.');
  assert.equal(await gateBlocked(old), true, '旧进站 cookie 不再被认');
});

test('带 sgx-session：问 admit(cookie, 方法, 路径)，allowed === true 且有 uid 才过门；档不够 403 common.forbidden（2b）', async () => {
  const e = env((c, m, p) => ({ allowed: p === '/api/nope', uid: 1000 }));
  const r = await req(e, '/api/nope', 'sgx-session=' + TOKEN);
  assert.equal(await gateBlocked(r), false, '过了门');
  assert.deepEqual((await r.json()).error, { code: 'common.not_found' }, '过了门交给路由：表外接口 404');
  assert.deepEqual(e.calls, [['sgx-session=' + TOKEN, 'GET', '/api/nope']], '接口不再问第二次');
  const a = await req(e, '/api/audits', 'sgx-session=' + TOKEN);
  assert.equal(a.status, 403, '有 v6 身份、档不够：403 不是 401（前端 401 = 没登录）');
  assert.deepEqual((await a.json()).error, { code: 'common.forbidden' });
  /* allowed 却没有 uid（坏回答）：不算进门 */
  assert.equal(await gateBlocked(await req(env(() => ({ allowed: true })), '/api/nope', 'sgx-session=' + TOKEN)), true);
});

test('fail closed：allowed 不是 true / RPC 抛错 / 没有 admit / 没绑定 → 401', async () => {
  for (const reply of [() => ({ allowed: 'true' }), () => null, () => ({ ok: true }), () => { throw new Error('rpc'); }]) {
    assert.equal(await gateBlocked(await req(env(reply), '/api/nope', 'sgx-session=' + TOKEN)), true);
  }
  assert.equal(await gateBlocked(await req(env(), '/api/nope', 'sgx-session=' + TOKEN)), true);
  assert.equal(await newSessionAdmits({}, new Request('https://styrigx.com/api/status', { headers: { Cookie: 'sgx-session=' + TOKEN } })), false);
  assert.equal(await newSessionAdmits({}, null), false);
});

test('子站关口同一个 admit（漏到网关的 /<站>/api/*）', async () => {
  const e = env(() => ({ allowed: false }));
  assert.equal(await gateBlocked(await req(e, '/curio/api/nope', 'sgx-session=' + TOKEN)), true);
  assert.deepEqual(e.calls.map((c) => c.slice(1)), [['GET', '/curio/api/nope']]);
});

test('v6.5.5 第 31、36 条：权限变量路由（/api/status、/api/answers、/api/models）带不带会话都问账号 Worker；不能用 → 404（不是 401 / 403，从不出锁卡）；能用的结论交给接口不再问', async () => {
  const mk = (reply) => env((c, m, p) => reply(c, m, p));
  /* 访客、变量关 */
  let e = mk((c, m, p) => ({ allowed: false, uid: null, action: '', switch: 'status.summary', switchOn: false }));
  let r = await req(e, '/api/status');
  assert.equal(r.status, 404);
  assert.deepEqual((await r.json()).error, { code: 'common.not_found' });
  assert.deepEqual(e.calls, [['', 'GET', '/api/status']], '没 cookie 也问，cookie 头原样为空');
  /* 已登录不是成员、变量关 → 同样 404 */
  e = mk(() => ({ allowed: false, uid: 1000, action: '', switch: 'status.summary', switchOn: false }));
  assert.equal((await req(e, '/api/status', 'sgx-session=' + TOKEN)).status, 404);
  /* 变量开（访客也 allowed，没有 uid）：过了门交给接口，接口复用关口的结论（只问一次），测试台没有 STATUS → 503 */
  e = mk(() => ({ allowed: true, uid: null, action: '', switch: 'status.summary', switchOn: true }));
  r = await req(e, '/api/status');
  assert.equal(r.status, 503);
  assert.equal(e.calls.length, 1, '接口不再问第二次');
  /* 回答没带 switch（旧版本账号 Worker / 看不懂）→ 当不能用 */
  for (const reply of [() => ({ allowed: true, uid: 1000 }), () => null, () => { throw new Error('rpc'); }, () => ({ allowed: true, uid: 1000, action: 'private', switch: 'ai.ask' })]) {
    assert.equal((await req(mk(reply), '/api/status', 'sgx-session=' + TOKEN)).status, 404);
  }
});
