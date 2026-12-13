/**
 * POST /api/answers、GET /api/models（网关，src/http/answers.js、src/http/models.js + limit/ai-limit.js；P4-1，方案 5.3 / 5.6；A3 起由 /api/ai 拆名）：
 * 同源、v6 身份（ai 组；v6 P4 起旧进站会话 / 旧账号会话删除）、每 IP 第 7 次 429 cooldown、全站第 61 次 429 common.busy（跨请求共享计数、超闸不写行）、
 * D1 出错 429 busy（fail closed）、结论头只在 v6 身份够 AI 私密档（站长 / root）时写、转发只带 Content-Type 和结论头（不转 cookie）、
 * 浏览器伪造的 X-Styrigx-Account-* 被剥（整条 handler.js 链路）、SSE 原样流回、没绑定 503 / 抛错 502、wrangler.toml 绑定。
 * 运行：node --test tests/workers/janus/ai-api.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as aiApi from '../../../space/workers/janus/src/http/answers.js';
import * as modelsApi from '../../../space/workers/janus/src/http/models.js';
import * as L from '../../../space/workers/janus/src/limit/ai-limit.js';
import { API_ROUTES } from '../../../space/workers/janus/src/router.js';
import '../account/_cf-workers.mjs';
import { withAuthD1, makeAuthD1 } from '../_harness.mjs';
import { admitFor, SWITCH_DEFAULTS } from '../_v6admit.mjs';

const REPO = new URL('../../../', import.meta.url).pathname;
const worker = (await import(REPO + 'space/workers/janus/src/handler.js')).default;
const CTX = { waitUntil() {} };

/* v6 身份（../_v6admit.mjs）：bob = 已登录、不在 ai-manage（只召回公开）；styrigx = 站长（ai-manage，私密）；temp = 无组。
   v6.5.5 第 32 条：进门看变量 ai.ask / ai.models（默认关）；下面的替身默认把两个变量拨开（测转发、限流、结论头），门的用例另用 SWITCH_DEFAULTS（关） */
const PW_SESS = 'bob';

function kv() {
  const m = new Map();
  return { async get(k) { return m.has(k) ? m.get(k) : null; }, async put(k, v) { m.set(k, String(v)); }, async delete(k) { m.delete(k); }, async list() { return { keys: [] }; } };
}

/** styrigx-ai 替身：记下转进来的请求，回一段 SSE */
function aiSvc(log, fn) {
  return {
    async fetch(r) {
      log.push({ url: r.url, method: r.method, headers: Object.fromEntries(r.headers), body: await r.clone().text(), signal: r.signal });
      if (fn) return fn(r);
      return new Response('event: delta\ndata: {"text":"ok"}\n\nevent: done\ndata: {}\n\n', {
        status: 200, headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'X-Styrigx-AI-Scope': r.headers.get('X-Styrigx-Account-Session') === '1' ? 'private' : 'public' },
      });
    },
  };
}
const ON = Object.freeze({ ...SWITCH_DEFAULTS, 'ai.ask': true, 'ai.models': true });
const verifier = (values) => ({
  async admit(c, m, p, o) {
    if (/sgx-session=boom/.test(c) && o && o.action === 'private') throw new Error('rpc');
    return admitFor(String(c).replace('sgx-session=boom', 'sgx-session=styrigx'), m, p, o, values);
  },
});
const ACCOUNT_VERIFIER = verifier(ON);
const VERIFIER_OFF = verifier(SWITCH_DEFAULTS);
/** Rate Limiting 替身：每个 key 计数，超过 limit 回 success:false */
function limiter(limit) {
  const m = new Map();
  return { calls: m, async limit({ key }) { const n = (m.get(key) || 0) + 1; m.set(key, n); return { success: n <= limit }; } };
}

function env(over = {}) {
  const log = [];
  const e = withAuthD1({ SGX_ENV: 'production', SGX_SITE: 'space', KV_LOCK_DOOR: kv(), ACCOUNT_VERIFIER, AI_SERVICE: aiSvc(log), ...over });
  e.log = log;
  return e;
}
function req({ cookie = PW_SESS, acc, origin = 'https://styrigx.com', ip = '203.0.113.7', body = { q: '主题' }, extra = {} } = {}) {
  const headers = { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, ...extra };
  const c = [];
  if (acc || cookie) c.push('sgx-session=' + (acc || cookie));
  if (c.length) headers.Cookie = c.join('; ');
  if (origin) headers.Origin = origin;
  return new Request('https://styrigx.com/api/answers', { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
}
const call = (r, e) => aiApi.onRequestPost({ request: r, env: e, data: {} });
/* 网关自己的错误是信封 { ok:false, error:{ code } }（A1）；styrigx-ai 透传回来的还是旧形状 { error:'<码>' }（A3 改），两种都读 */
const errOf = async (res) => { const e = (await res.json()).error; return e && typeof e === 'object' ? e.code : e; };
const rows = (e) => e.D1_JANUS.raw
  ? e.D1_JANUS.raw.prepare("SELECT realm, kind, bucket, count FROM attempt_limit WHERE realm = 'ai'").all()
  : null;

test('路由（A3）：POST /api/answers → http/answers.js，GET /api/models → http/models.js；/api/ai 退役（不留兼容层）', () => {
  assert.equal(API_ROUTES.get('/api/answers'), aiApi);
  assert.equal(API_ROUTES.get('/api/models'), modelsApi);
  assert.equal(API_ROUTES.has('/api/ai'), false);
  assert.deepEqual(Object.keys(aiApi).filter((k) => k.startsWith('onRequest')).sort(), ['onRequestPost']);
  assert.deepEqual(Object.keys(modelsApi).filter((k) => k.startsWith('onRequest')).sort(), ['onRequestGet']);
});

test('GET /api/models（P4-2）：变量 ai.models 开谁都能取、关只有 ai-manage（别人 404）；站长写结论头、不转 cookie；不计 AI 限流；绑定缺失 503 / 抛错 502', async () => {
  const get = ({ cookie = PW_SESS, acc } = {}) => {
    const c = [];
    if (acc || cookie) c.push('sgx-session=' + (acc || cookie));
    return new Request('https://styrigx.com/api/models', { headers: c.length ? { Cookie: c.join('; '), 'CF-Connecting-IP': '203.0.113.7' } : {} });
  };
  const models = (r) => new Response(JSON.stringify({ ok: true, data: { default: 'm', models: [], can_choose: r.headers.get('X-Styrigx-Account-Session') === '1' } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const lim = limiter(0);
  let log = [];
  let e = env({ AI_SERVICE: aiSvc(log, models), AI_LIMITER: lim });
  const off = env({ AI_SERVICE: aiSvc(log, models), ACCOUNT_VERIFIER: VERIFIER_OFF });
  let r = await modelsApi.onRequestGet({ request: get({ cookie: null }), env: off, data: {} });
  assert.equal(r.status, 404, '变量关：访客 404（v6.5.5 第 31 条）');
  r = await modelsApi.onRequestGet({ request: get(), env: off, data: {} });
  assert.equal(r.status, 404, '变量关：不在 ai-manage 404');
  assert.equal(log.length, 0);
  r = await modelsApi.onRequestGet({ request: get({ acc: 'styrigx' }), env: off, data: {} });
  assert.equal(r.status, 200, '变量关：ai-manage 成员照常');
  log.length = 0;
  r = await modelsApi.onRequestGet({ request: get({ cookie: null }), env: e, data: {} });
  assert.equal(r.status, 200, '变量开：访客也能取');
  assert.equal((await r.json()).data.can_choose, false);
  log.length = 0;
  r = await modelsApi.onRequestGet({ request: get(), env: e, data: {} });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).data.can_choose, false);
  assert.deepEqual([log[0].url, log[0].method], ['https://styrigx-ai/models', 'GET']);
  assert.equal(log[0].headers.cookie, undefined);
  r = await modelsApi.onRequestGet({ request: get({ acc: 'styrigx' }), env: e, data: {} });
  assert.equal((await r.json()).data.can_choose, true);
  assert.match(r.headers.get('Cache-Control'), /no-store/);
  assert.equal(lim.calls.size, 0, '不计限流');
  assert.deepEqual(rows(e) || [], [], '不计全站总闸');
  r = await modelsApi.onRequestGet({ request: get(), env: env({ AI_SERVICE: undefined }), data: {} });
  assert.equal(r.status, 503);
  r = await modelsApi.onRequestGet({ request: get(), env: env({ AI_SERVICE: { fetch() { throw new Error('x'); } } }), data: {} });
  assert.equal(r.status, 502);
});

test('门：跨源 403 common.origin_denied；变量 ai.ask 关时访客 / 坏令牌 / 不在 ai-manage 一律 404（从不出锁卡）；都不转发、不计数', async () => {
  const e = env({ AI_LIMITER: limiter(6), ACCOUNT_VERIFIER: VERIFIER_OFF });
  let r = await call(req({ origin: 'https://evil.example' }), e);
  assert.equal(r.status, 403);
  assert.equal(await errOf(r), 'common.origin_denied');
  r = await call(req({ origin: null }), e);
  assert.equal(r.status, 403);
  for (const cookie of [null, 'garbage', 'temp', 'bob']) {
    r = await call(req({ cookie }), e);
    assert.equal(r.status, 404, String(cookie));
    assert.equal(await errOf(r), 'common.not_found');
  }
  assert.equal(e.log.length, 0);
  assert.equal(e.AI_LIMITER.calls.size, 0);
  assert.deepEqual(rows(e) || [], []);
});

test('ai.ask 开：不是站长（bob）、访客也转发，但不写结论头（只召回公开）', async () => {
  for (const cookie of [PW_SESS, null]) {
    const e = env();
    const r = await call(req({ cookie }), e);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('Content-Type'), 'text/event-stream; charset=utf-8');
    assert.equal(r.headers.get('X-Styrigx-AI-Scope'), 'public');
    assert.match(r.headers.get('Cache-Control'), /no-store/);
    assert.match(await r.text(), /^event: delta\n/);
    const f = e.log[0];
    assert.equal(f.url, 'https://styrigx-ai/ask');
    assert.equal(f.method, 'POST');
    assert.equal(f.body, JSON.stringify({ q: '主题' }));
    assert.equal(f.headers['x-styrigx-account-session'], undefined);
    assert.equal(f.headers.cookie, undefined, '不转 cookie');
  }
});

test('站长（styrigx，AI 私密档）→ 写结论头；私密档 RPC 出错 → 不写（只召回公开）', async () => {
  let e = env();
  let r = await call(req({ acc: 'styrigx' }), e);
  assert.equal(r.headers.get('X-Styrigx-AI-Scope'), 'private');
  assert.equal(e.log[0].headers['x-styrigx-account-session'], '1');
  assert.deepEqual(Object.keys(e.log[0].headers).filter((k) => !k.startsWith('x-styrigx-account-')).sort(), ['content-type']);
  e = env();
  r = await call(req({ acc: 'boom' }), e);
  assert.equal(r.status, 200);
  assert.equal(e.log[0].headers['x-styrigx-account-session'], undefined);
});

test('整条链路：浏览器伪造的 X-Styrigx-Account-* / x-sgx-* 被剥，到不了 styrigx-ai', async () => {
  const e = env();
  const r = await worker.fetch(req({ extra: { 'X-Styrigx-Account-Session': '1', 'X-Styrigx-Account-Scopes': 'curio.write', 'X-Sgx-Anything': '1' } }), e, CTX);
  assert.equal(r.status, 200);
  assert.equal(e.log.length, 1);
  const h = e.log[0].headers;
  assert.equal(h['x-styrigx-account-session'], undefined);
  assert.equal(h['x-styrigx-account-scopes'], undefined);
  assert.equal(h['x-sgx-anything'], undefined);
  /* ai.ask 关、没会话：网关的门先 404（v6.5.5 第 31 条） */
  const e2 = env({ ACCOUNT_VERIFIER: VERIFIER_OFF });
  const r2 = await worker.fetch(req({ cookie: null }), e2, CTX);
  assert.equal(r2.status, 404);
  assert.equal(e2.log.length, 0);
});

test('第一档：同一 IP 一分钟第 7 次 429 common.rate_limited + Retry-After: 60；别的 IP 不受影响；绑定缺失 / 出错放行', async () => {
  const e = env({ AI_LIMITER: limiter(6) });
  for (let i = 1; i <= 6; i++) assert.equal((await call(req(), e)).status, 200, '第 ' + i + ' 次');
  const r = await call(req(), e);
  assert.equal(r.status, 429);
  assert.equal(r.headers.get('Retry-After'), '60');
  assert.deepEqual(await r.json(), { ok: false, error: { code: 'common.rate_limited', detail: { retry_after_ms: 60000 } } });
  assert.equal(e.log.length, 6);
  assert.equal((await call(req({ ip: '198.51.100.9' }), e)).status, 200);
  assert.equal((await call(req(), env({}))).status, 200, '没绑 AI_LIMITER 放行');
  assert.equal((await call(req(), env({ AI_LIMITER: { async limit() { throw new Error('x'); } } }))).status, 200, '出错放行');
});

test('第二档：全站第 61 次 429 common.busy（跨请求、跨 IP 共享计数），超闸不写行；下一分钟重新计', async () => {
  const d1 = makeAuthD1();
  const e = { D1_JANUS: d1 };
  const t0 = Date.UTC(2026, 10, 4, 8, 0, 10);
  for (let i = 1; i <= 60; i++) assert.equal(await L.aiGlobalGate(e, t0 + i), null, '第 ' + i + ' 次');
  const r = await L.aiGlobalGate(e, t0 + 61);
  assert.equal(r.status, 429);
  assert.deepEqual((await r.json()).error, { code: 'common.busy', detail: { retry_after_ms: 50000 } });
  assert.equal(r.headers.get('Retry-After'), '50');
  const row = await d1.prepare("SELECT count, window_start, expires_at FROM attempt_limit WHERE realm = 'ai' AND kind = 'global' AND bucket = ?").bind(String(Math.floor(t0 / 60000))).first();
  assert.equal(row.count, 60, '超闸的请求不写行');
  assert.equal(row.window_start, Math.floor(t0 / 60000) * 60000);
  assert.equal(row.expires_at, Math.floor(t0 / 60000) * 60000 + 60000 + 120000);
  /* 下一分钟：新行，从 1 开始（第 61 次那一刻满了的窗口不影响下一分钟） */
  const m0 = Math.floor(t0 / 60000);
  assert.equal(await L.aiGlobalGate(e, t0 + 60000), null);
  let left = await d1.prepare("SELECT bucket, count FROM attempt_limit WHERE realm = 'ai' ORDER BY bucket").all();
  assert.deepEqual(left.results.map((x) => [x.bucket, x.count]), [[String(m0), 60], [String(m0 + 1), 1]]);
  /* 过期行（窗口结束 + 2 分钟）在某分钟第一次放行时清掉 */
  assert.equal(await L.aiGlobalGate(e, t0 + 4 * 60000), null);
  left = await d1.prepare("SELECT bucket FROM attempt_limit WHERE realm = 'ai'").all();
  assert.deepEqual(left.results.map((x) => x.bucket), [String(m0 + 4)]);
});

test('第二档经 /api/answers：这一分钟已满 60 次 → 429 common.busy，不转发', async () => {
  const e = env();
  const now = Date.now();
  const minute = Math.floor(now / 60000);
  await e.D1_JANUS.prepare("INSERT INTO attempt_limit (realm, kind, bucket, count, strikes, locked_until, window_start, expires_at) VALUES ('ai', 'global', ?, 60, 0, 0, ?, ?)")
    .bind(String(minute), minute * 60000, minute * 60000 + 180000).run();
  const before = e.log.length;
  const r = await call(req({ ip: '192.0.2.1' }), e);
  if (Math.floor(Date.now() / 60000) !== minute) return; /* 正好跨分钟：这次不判 */
  assert.equal(r.status, 429);
  assert.equal(await errOf(r), 'common.busy');
  assert.equal(e.log.length, before);
});

test('D1 出错 → fail closed 429 common.busy，不转发', async () => {
  const broken = { prepare() { throw new Error('d1 down'); } };
  const e = env();
  e.D1_JANUS = broken;
  /* 门还要读锁屏纪元：用 data.lockSession 直接给进门结论 */
  const r = await aiApi.onRequestPost({ request: req(), env: e, data: { lockSession: { ok: true, by: 'password' } } });
  assert.equal(r.status, 429);
  assert.equal(await errOf(r), 'common.busy');
  assert.ok(Number(r.headers.get('Retry-After')) >= 1);
  assert.equal(e.log.length, 0);
  const r2 = await L.aiGlobalGate({}, Date.now());
  assert.equal(r2.status, 429, '没绑 D1 也 fail closed');
});

test('请求体超 16 KB → 413 common.too_large，不转发、不计全站数', async () => {
  const e = env();
  const r = await call(req({ body: JSON.stringify({ q: 'a', pad: 'x'.repeat(aiApi.BODY_MAX) }) }), e);
  assert.equal(r.status, 413);
  assert.equal(await errOf(r), 'common.too_large');
  assert.equal(e.log.length, 0);
});

test('没绑 AI_SERVICE 503 common.unavailable；绑定抛错 502 common.upstream；styrigx-ai 的错误状态原样回', async () => {
  let e = env({ AI_SERVICE: undefined });
  let r = await call(req(), e);
  assert.equal(r.status, 503);
  assert.equal(await errOf(r), 'common.unavailable');
  assert.ok(Number(r.headers.get('Retry-After')) >= 1, '503 带 Retry-After');
  e = env({ AI_SERVICE: { async fetch() { throw new Error('x'); } } });
  r = await call(req(), e);
  assert.equal(r.status, 502);
  assert.equal(await errOf(r), 'common.upstream');
  const log = [];
  e = env({ AI_SERVICE: aiSvc(log, () => new Response('{"ok":false,"error":"too-long"}', { status: 400, headers: { 'Content-Type': 'application/json' } })) });
  r = await call(req({ body: { q: 'x'.repeat(300) } }), e);
  assert.equal(r.status, 400);
  assert.equal(await errOf(r), 'too-long');
});

test('浏览器断开：转进去的请求带着浏览器请求的 signal', async () => {
  const ac = new AbortController();
  const e = env();
  const r0 = req();
  const r = new Request(r0, { signal: ac.signal });
  await call(r, e);
  const sig = e.log[0].signal;
  assert.equal(sig.aborted, false);
  ac.abort();
  assert.equal(sig.aborted, true);
});

test('wrangler.toml：AI_SERVICE → styrigx-ai、AI_LIMITER 2802（6 次 / 60 秒）；没有 AI_GLOBAL_LIMITER；SEARCH / CHAT 在 P4-2b 删除', () => {
  const toml = readFileSync(REPO + 'space/workers/janus/wrangler.toml', 'utf8').replace(/^#.*$/gm, '');
  assert.match(toml, /\[\[services\]\]\s*\nbinding = "AI_SERVICE"\s*\nservice = "styrigx-ai"/);
  assert.match(toml, /\[\[ratelimits\]\]\s*\nname = "AI_LIMITER"\s*\nnamespace_id = "2802"\s*\nsimple = \{ limit = 6, period = 60 \}/);
  assert.doesNotMatch(toml, /AI_GLOBAL_LIMITER|2803/);
  assert.doesNotMatch(toml, /binding = "(SEARCH|CHAT)"|styrigx-search-index|styrigx-chat/);
  assert.equal(L.AI_GLOBAL_LIMIT, 60);
  assert.equal(L.AI_IP_PERIOD, 60);
});
