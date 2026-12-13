/**
 * 2c（v6 割接后续）：AI 回答的私密范围按 v6 身份——网关这一侧（space/workers/janus/src/http/answers.js aiConclusionHeaders）。
 * - 先问账号 Worker POST /api/answers 的 action private（ROUTE_ACCESS = ai-manage，经 permits()）：styrigx（站长）/ root → 只写 X-Styrigx-Account-Session: 1
 * - v6 不够（bob：已登录、不在 ai-manage）/ 没有 v6 会话 → 不写 = 只给公开内容（v6 P4 起旧账号会话回退删除，定稿 v5.2 §十三）
 * - 进接口本身挂权限变量 ai.ask / ai.models（v6.5.5 第 32 条，默认关）：关时非成员 404；开时谁都能问（私密范围仍只给 ai-manage）
 * - GET /api/models（模型列表的 can_choose）问同一条，与 POST 一致
 * - 浏览器伪造的结论头不会带过去
 * 放行判断用 ../_v6admit.mjs（真的 ROUTE_ACCESS + permits）。
 * 运行：node --test tests/workers/janus/v6-cutover-2c.test.mjs
 */
import '../account/_cf-workers.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { admitFor, SWITCH_DEFAULTS } from '../_v6admit.mjs';
import { withAuthD1 } from '../_harness.mjs';

const REPO = new URL('../../../', import.meta.url).pathname;
const AI = await import(REPO + 'space/workers/janus/src/http/answers.js');
const MODELS = await import(REPO + 'space/workers/janus/src/http/models.js');
const IA = await import(REPO + 'space/workers/janus/src/admit/identity-admit.js');
const RA = await import(REPO + 'space/workers/account/src/access/route-access.js');

const SESSION = 'X-Styrigx-Account-Session';
/** @param {{ throws?: boolean, switches?: Record<string, boolean> }} [o] */
function setup(o = {}) {
  const rec = { admits: [], sent: [] };
  const values = Object.assign({}, SWITCH_DEFAULTS, o.switches || {});
  const env = withAuthD1({
    ACCOUNT_VERIFIER: {
      async admit(c, m, p, opts) { rec.admits.push([m, p, opts && opts.action]); if (o.throws) throw new Error('down'); return admitFor(c, m, p, opts, values); },
    },
    AI_SERVICE: {
      async fetch(req) {
        const h = {};
        req.headers.forEach((v, k) => { if (k.startsWith('x-styrigx-')) h[k] = v; });
        rec.sent.push({ path: new URL(req.url).pathname, h });
        if (new URL(req.url).pathname === '/models') return new Response(JSON.stringify({ ok: true, data: { models: [], can_choose: req.headers.get(SESSION) === '1' } }), { headers: { 'Content-Type': 'application/json' } });
        return new Response('data: {}\n\n', { headers: { 'Content-Type': 'text/event-stream', 'X-Styrigx-AI-Scope': req.headers.get(SESSION) === '1' ? 'private' : 'public' } });
      },
    },
  });
  return { env, rec };
}

test('AI_PRIVATE：就是账号路由表里 POST /api/answers 的 action private（= ai-manage，v6.5.4 第 27 条），不是救援可用', () => {
  assert.deepEqual({ ...IA.AI_PRIVATE }, { method: 'POST', path: '/api/answers', action: 'private' });
  assert.equal(RA.levelOf('POST', '/api/answers', { action: 'private' }), 'ai-manage');
  assert.equal(RA.levelOf('POST', '/api/answers'), 'public', 'v6.5.5 第 29 条：ai-use 组删除，进接口本身是 public + 变量 ai.ask');
  assert.equal(RA.switchOf('POST', '/api/answers'), 'ai.ask');
  assert.equal(RA.switchOf('GET', '/api/models'), 'ai.models');
  assert.equal(RA.rescueOf('POST', '/api/answers', { action: 'private' }), false);
});

test('aiConclusionHeaders：v6 styrigx / root → 只写 Session: 1；bob（ai 组非站长）、alice、临时用户、救援、过期 → 不写', async () => {
  for (const who of ['styrigx', 'root']) {
    const { env, rec } = setup();
    const req = new Request('https://styrigx.com/api/answers', { method: 'POST', headers: { Cookie: 'sgx-session=' + who } });
    const h = await AI.aiConclusionHeaders(req, env, new Headers());
    assert.equal(h.get(SESSION), '1', who);
    assert.equal(h.get('X-Styrigx-Account-Device'), null, who + '：v6 不写旧设备头');
    assert.deepEqual(rec.admits, [['POST', '/api/answers', 'private']], who);
  }
  /* v6.5.4 第 27 条：私密召回看 ai-manage，不看是不是 styrigx——plain / keeper（styrigx 但不在 ai-manage）也不写 */
  for (const who of ['bob', 'alice', 'temp', 'rescue', 'expired', 'plain', 'keeper']) {
    const { env, rec } = setup();
    const req = new Request('https://styrigx.com/api/answers', { method: 'POST', headers: { Cookie: 'sgx-session=' + who } });
    const h = await AI.aiConclusionHeaders(req, env, new Headers());
    assert.equal(h.get(SESSION), null, who);
    assert.deepEqual(rec.admits, [['POST', '/api/answers', 'private']], who);
  }
});

test('aiConclusionHeaders（v6 P4）：旧账号会话 cookie 不再给私密；没 sgx-session 不问 v6；访客只给公开', async () => {
  let { env, rec } = setup();
  let h = await AI.aiConclusionHeaders(new Request('https://styrigx.com/api/answers', { method: 'POST', headers: { Cookie: 'sgx-account-session=ok' } }), env, new Headers());
  assert.equal(h.get(SESSION), null, '旧账号会话删除');
  assert.equal(h.get('X-Styrigx-Account-Device'), null);
  assert.equal(rec.admits.length, 0, '没 sgx-session 不问 v6');
  ({ env, rec } = setup());
  h = await AI.aiConclusionHeaders(new Request('https://styrigx.com/api/answers', { method: 'POST' }), env, new Headers());
  assert.equal(h.get(SESSION), null, '访客只给公开');
});

test('aiConclusionHeaders：v6 RPC 出错 → 不算（fail closed）；伪造的结论头被剥掉', async () => {
  const { env } = setup({ throws: true });
  const h = await AI.aiConclusionHeaders(new Request('https://styrigx.com/api/answers', { method: 'POST', headers: { Cookie: 'sgx-session=styrigx' } }), env, new Headers({ [SESSION]: '1', 'X-Styrigx-Account-Scopes': 'x.y' }));
  assert.equal(h.get(SESSION), null);
  assert.equal(h.get('X-Styrigx-Account-Scopes'), null);
});

test('POST /api/answers：纯 v6 styrigx → 转给 styrigx-ai 带 Session: 1（scope private）；ai.ask 开时 bob → 不带（scope public）', async () => {
  const sw = { 'ai.ask': true, 'ai.models': true };
  for (const [who, scope] of [['styrigx', 'private'], ['root', 'private'], ['bob', 'public']]) {
    const { env, rec } = setup({ switches: sw });
    const req = new Request('https://styrigx.com/api/answers', {
      method: 'POST', headers: { Cookie: 'sgx-session=' + who, Origin: 'https://styrigx.com', 'Content-Type': 'application/json' }, body: '{"q":"hi"}',
    });
    const res = await AI.onRequestPost({ request: req, env, data: { sw: IA.normalizeSwitch(admitFor('sgx-session=' + who, 'POST', '/api/answers', undefined, { ...SWITCH_DEFAULTS, ...sw })) } });
    assert.equal(res.status, 200, who);
    assert.equal(res.headers.get('X-Styrigx-AI-Scope'), scope, who);
    assert.equal(rec.sent[0].path, '/ask');
    assert.equal(rec.sent[0].h['x-styrigx-account-session'], scope === 'private' ? '1' : undefined, who);
  }
});

test('GET /api/models：can_choose 跟同一个结论（问 POST /api/answers 的 private）——styrigx true、bob false（ai.ask / ai.models 开）', async () => {
  const sw = { 'ai.ask': true, 'ai.models': true };
  for (const [who, can] of [['styrigx', true], ['bob', false]]) {
    const { env, rec } = setup({ switches: sw });
    const req = new Request('https://styrigx.com/api/models', { headers: { Cookie: 'sgx-session=' + who } });
    const res = await MODELS.onRequestGet({ request: req, env, data: { sw: IA.normalizeSwitch(admitFor('sgx-session=' + who, 'GET', '/api/models', undefined, { ...SWITCH_DEFAULTS, ...sw })) } });
    assert.equal(res.status, 200, who);
    assert.equal((await res.json()).data.can_choose, can, who);
    assert.deepEqual(rec.admits, [['POST', '/api/answers', 'private']], who + '：只问 private 这一次（路由档用关口的结论）');
  }
});

test('变量关（默认）：bob / 访客问 POST /api/answers、GET /api/models → 404（不出锁卡）；styrigx（ai-manage 成员）照常用', async () => {
  for (const [who, st] of [['bob', 404], ['', 404], ['styrigx', 200]]) {
    const { env } = setup();
    const headers = { Origin: 'https://styrigx.com', 'Content-Type': 'application/json' };
    if (who) headers.Cookie = 'sgx-session=' + who;
    const a = await AI.onRequestPost({ request: new Request('https://styrigx.com/api/answers', { method: 'POST', headers, body: '{"q":"hi"}' }), env, data: {} });
    assert.equal(a.status, st, 'answers ' + (who || '访客'));
    const m = await MODELS.onRequestGet({ request: new Request('https://styrigx.com/api/models', { headers: who ? { Cookie: 'sgx-session=' + who } : {} }), env, data: {} });
    assert.equal(m.status, st, 'models ' + (who || '访客'));
  }
});
