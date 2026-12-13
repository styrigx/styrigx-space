/**
 * 2b（v6 割接后续）：纯 v6 登录的页面视为已登录——网关这一侧。
 * - 页面状态（data-sgx-lock-session，gate.js pageStateOf）：只有 v6 / 只有旧（v6 P4 起不认）/ 都没有 / v6 过期 / 救援 / RPC 出错；主站、子站、旧 /en/ 404 页同一套
 * - PAGE_PROBE（v6.5.4 第 5c 条：只查本人）= POST /api/identity action who，在账号路由表里是本人、不是救援可用、不挂组（判断只在 ROUTE_ACCESS + permits）
 * - 云同步 GET /api/prefs：纯 v6 过网关门、转给账号 Worker（数据归谁由账号 Worker dataUid 按 v6 uid 定）
 * - 网关自己的接口：/api/status（变量 status.summary）、/api/models、/api/answers（变量 ai.models / ai.ask）——v6.5.5 第 31、32 条：
 *   变量关（默认）时只有该 manage 组成员能用，别人（含访客、失效会话）一律 404，不回 401 / 403、不出锁卡；变量开时谁都能用
 * 放行判断用 ../_v6admit.mjs（真的 ROUTE_ACCESS + permits）。
 * 运行：node --test tests/workers/janus/v6-session-pages.test.mjs
 */
import '../account/_cf-workers.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeAuthD1 } from '../_harness.mjs';
import { admitFor, SWITCH_DEFAULTS } from '../_v6admit.mjs';

const REPO = new URL('../../../', import.meta.url).pathname;
const worker = (await import(REPO + 'space/workers/janus/src/handler.js')).default;
const IA = await import(REPO + 'space/workers/janus/src/admit/identity-admit.js');
const RA = await import(REPO + 'space/workers/account/src/access/route-access.js');

const ctx = { waitUntil() {} };
const HTML = '<!DOCTYPE html><html lang="en"><body>x</body></html>';

function setup(o = {}) {
  const rec = { calls: [], forwarded: [] };
  const env = {
    SGX_ENV: 'production', SGX_SITE: 'space',
    D1_JANUS: makeAuthD1(),
    ACCOUNT_VERIFIER: {
      async admit(c, m, p, opts) { rec.calls.push([c, m, p]); if (o.throws) throw new Error('down'); return admitFor(c, m, p, opts, { ...SWITCH_DEFAULTS, ...(o.switches || {}) }); },
    },
    ACCOUNT: { async fetch(req) { rec.forwarded.push(new URL(req.url).pathname); return new Response('{"ok":true,"items":{},"updatedAt":0}', { headers: { 'Content-Type': 'application/json' } }); } },
    STATUS: { async fetch() { return new Response('{"ok":true,"sites":[]}', { status: 200 }); } },
    AI_SERVICE: { async fetch() { return new Response('{"ok":true,"models":[]}', { status: 200, headers: { 'Content-Type': 'application/json' } }); } },
    ASSETS: { async fetch() { return new Response(HTML, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }); } },
  };
  return { env, rec };
}
async function page(env, path, cookie) {
  const res = await worker.fetch(new Request('https://styrigx.com' + path, { headers: cookie ? { Cookie: cookie } : {} }), env, ctx);
  const html = await res.text();
  const m = /<html[^>]*data-sgx-lock-session="([a-z]+)"/.exec(html);
  return { status: res.status, state: m ? m[1] : null, cc: res.headers.get('Cache-Control') };
}
/** 旧进站会话 cookie 的样子（v6 P4 起网关不再验它，任何值都一样） */
const oldCookie = async () => 'sgx-space-session=password.0.9999999999999.sig';

test('PAGE_PROBE（v6.5.4 第 5c 条）：只查本人——POST /api/identity action who 是 selfActions、档 public（不挂任何组）、不是救援可用', () => {
  assert.deepEqual({ ...IA.PAGE_PROBE }, { method: 'POST', path: '/api/identity', action: 'who' });
  const q = { action: IA.PAGE_PROBE.action };
  assert.equal(RA.levelOf(IA.PAGE_PROBE.method, IA.PAGE_PROBE.path, q), 'public', '不挂组');
  assert.equal(RA.selfOf(IA.PAGE_PROBE.method, IA.PAGE_PROBE.path, q), true, '本人');
  assert.equal(RA.rescueOf(IA.PAGE_PROBE.method, IA.PAGE_PROBE.path, q), false, '救援会话不算登录');
});

test('页面状态：只有 v6（styrigx / 没有任何 manage 组的 styrigx / root / alice / 无组临时用户）→ valid；按 PAGE_PROBE 问一次', async () => {
  for (const who of ['styrigx', 'plain', 'root', 'alice', 'temp']) {
    const { env, rec } = setup();
    const r = await page(env, '/', 'sgx-session=' + who);
    assert.equal(r.state, 'valid', who);
    assert.equal(r.cc, 'private, no-store');
    assert.deepEqual(rec.calls, [['sgx-session=' + who, 'POST', '/api/identity']], who);
  }
});

test('页面状态（v6 P4）：只有旧进站会话 → locked、不问 v6；两样都有 → 按 v6 判（valid）', async () => {
  const { env, rec } = setup();
  const old = await oldCookie();
  assert.equal((await page(env, '/', old)).state, 'locked');
  assert.equal(rec.calls.length, 0);
  assert.equal((await page(env, '/zh/', old + '; sgx-session=styrigx; sgx-id=1')).state, 'valid');
  assert.equal(rec.calls.length, 1);
});

test('页面状态：都没有 → locked、不问；v6 过期 / 坏令牌 → locked；救援会话 → locked；RPC 出错 → locked（fail closed）', async () => {
  const { env, rec } = setup();
  assert.equal((await page(env, '/')).state, 'locked');
  assert.equal((await page(env, '/', 'sgx-id=1')).state, 'locked', '只有登录标记、没有会话 cookie');
  assert.equal(rec.calls.length, 0, '没 sgx-session 不问');
  assert.equal((await page(env, '/', 'sgx-session=expired')).state, 'locked');
  assert.equal((await page(env, '/', 'sgx-session=rescue')).state, 'locked', '救援会话只做白名单命令，页面不算登录');
  const t = setup({ throws: true });
  assert.equal((await page(t.env, '/', 'sgx-session=styrigx')).state, 'locked');
});

test('子站页面和旧 /en/ 404 页同一套（handleSubsite / retiredEnNotFound）', async () => {
  const { env } = setup();
  for (const p of ['/curio/', '/daymark/', '/blog/']) {
    assert.equal((await page(env, p, 'sgx-session=styrigx')).state, 'valid', p);
    assert.equal((await page(env, p)).state, 'locked', p);
  }
  const en = await page(env, '/en/', 'sgx-session=styrigx');
  assert.equal(en.status, 404);
  assert.equal(en.state, 'valid');
  const sen = await page(env, '/curio/en/', 'sgx-session=expired');
  assert.equal(sen.status, 404);
  assert.equal(sen.state, 'locked');
});

test('云同步 GET /api/prefs：纯 v6 过网关门、转给账号 Worker；访客 401 不转', async () => {
  const { env, rec } = setup();
  const r = await worker.fetch(new Request('https://styrigx.com/api/prefs', { headers: { Cookie: 'sgx-session=styrigx' } }), env, ctx);
  assert.equal(r.status, 200);
  assert.deepEqual(rec.forwarded, ['/api/prefs']);
  const g = await worker.fetch(new Request('https://styrigx.com/api/prefs'), env, ctx);
  assert.equal(g.status, 401);
  assert.deepEqual(rec.forwarded, ['/api/prefs']);
});

test('/api/status（变量 status.summary，默认关）：纯 v6 styrigx（status-manage）200；非成员、访客、失效会话 404；关口问过的结论接口复用（只问一次）', async () => {
  const { env, rec } = setup();
  const get = (ck) => worker.fetch(new Request('https://styrigx.com/api/status', { headers: ck ? { Cookie: ck } : {} }), env, ctx);
  const ok = await get('sgx-session=styrigx');
  assert.equal(ok.status, 200);
  assert.equal(rec.calls.length, 1, '接口用关口的结论');
  const f = await get('sgx-session=temp');
  assert.equal(f.status, 404);
  assert.deepEqual((await f.json()).error, { code: 'common.not_found' });
  assert.equal((await get('')).status, 404);
  assert.equal((await get('sgx-session=expired')).status, 404);
  /* 接口直接调（没有关口结论）：自己问 */
  const S = await import(REPO + 'space/workers/janus/src/http/status.js');
  const d = await S.onRequestGet({ request: new Request('https://styrigx.com/api/status', { headers: { Cookie: 'sgx-session=temp' } }), env, data: {} });
  assert.equal(d.status, 404);
  /* 变量开：访客也 200 */
  const on = setup({ switches: { 'status.summary': true } });
  assert.equal((await worker.fetch(new Request('https://styrigx.com/api/status'), on.env, ctx)).status, 200);
});

test('GET /api/models（变量 ai.models，父 ai.ask，默认关）：纯 v6 styrigx（ai-manage）能取模型列表；alice（旧组名 music-use 不认）与访客 404；父子都开时访客 200', async () => {
  const { env } = setup();
  const get = (ck, e = env) => worker.fetch(new Request('https://styrigx.com/api/models', { headers: ck ? { Cookie: ck } : {} }), e, ctx);
  assert.equal((await get('sgx-session=styrigx')).status, 200);
  const f = await get('sgx-session=alice');
  assert.equal(f.status, 404);
  assert.deepEqual((await f.json()).error, { code: 'common.not_found' });
  assert.equal((await get('')).status, 404);
  assert.equal((await get('', setup({ switches: { 'ai.models': true } }).env)).status, 404, '父 ai.ask 关 → 子按关');
  assert.equal((await get('', setup({ switches: { 'ai.ask': true, 'ai.models': true } }).env)).status, 200);
});

test('newSessionSignedIn：没 cookie 不问；有 v6 会话 true；没绑定 → false（v6 P4 起 entryOrV6 随旧进站会话删除）', async () => {
  const { env, rec } = setup();
  assert.equal('entryOrV6' in IA, false);
  assert.equal(await IA.newSessionSignedIn(env, new Request('https://styrigx.com/')), false);
  assert.equal(rec.calls.length, 0);
  assert.equal(await IA.newSessionSignedIn(env, new Request('https://styrigx.com/', { headers: { Cookie: 'sgx-session=root' } })), true);
  assert.equal(await IA.newSessionSignedIn({}, new Request('https://styrigx.com/', { headers: { Cookie: 'sgx-session=root' } })), false, '没绑定 → false');
});
