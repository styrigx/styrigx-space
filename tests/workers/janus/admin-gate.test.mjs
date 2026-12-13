/**
 * /admin 前缀守卫（前后台分离 v1.2 §六，Gray 2026-12-10 16:46 / 17:03；v6.5.4 第 5、5b 条起按 console 组）：
 * - ADMIN_PROBE（GET /api/console）在账号路由表里是 console 档、救援会话走不了；console 档只有这一条
 * - isAdminPath：/admin、/zh/admin 及其下；/administrator/、/blog/admin/ 不算
 * - console 成员（styrigx，含没有任何 manage 组的 styrigx）/ root → 回源、valid；已登录不在 console → 404、valid；没登录 / 过期 / 救援 → 骨架、locked；RPC 出错 → 不放行
 * 放行判断用 ../_v6admit.mjs（真的 ROUTE_ACCESS + permits）。
 * 运行：node --test tests/workers/janus/admin-gate.test.mjs
 */
import '../account/_cf-workers.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeAuthD1 } from '../_harness.mjs';
import { admitFor } from '../_v6admit.mjs';

const REPO = new URL('../../../', import.meta.url).pathname;
const worker = (await import(REPO + 'space/workers/janus/src/handler.js')).default;
const IA = await import(REPO + 'space/workers/janus/src/admit/identity-admit.js');
const G = await import(REPO + 'space/workers/janus/src/gate.js');
const RA = await import(REPO + 'space/workers/account/src/access/route-access.js');

const ctx = { waitUntil() {} };
const PAGE = '<!DOCTYPE html><html lang="en"><body>admin</body></html>';
const NF = '<!DOCTYPE html><html lang="en"><body>404</body></html>';

function setup(o = {}) {
  const rec = { calls: [], assets: [] };
  const env = {
    SGX_ENV: 'production', SGX_SITE: 'space',
    D1_JANUS: makeAuthD1(),
    ACCOUNT_VERIFIER: { async admit(c, m, p, opts) { rec.calls.push([m, p]); if (o.throws) throw new Error('down'); return admitFor(c, m, p, opts); } },
    ASSETS: { async fetch(req) { const p = new URL(req.url).pathname; rec.assets.push(p); return new Response(p.includes('__sgx-not-found__') ? NF : PAGE, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }); } },
  };
  return { env, rec };
}
async function get(env, path, cookie) {
  const res = await worker.fetch(new Request('https://styrigx.com' + path, { headers: cookie ? { Cookie: cookie } : {} }), env, ctx);
  const html = await res.text();
  const m = /<html[^>]*data-sgx-lock-session="([a-z]+)"/.exec(html);
  return { status: res.status, state: m ? m[1] : null, body: html, cc: res.headers.get('Cache-Control') };
}

test('ADMIN_PROBE（v6.5.4 第 5b 条）：GET /api/console，账号路由表里是 console 档（唯一一条），救援会话走不了，不是本人', () => {
  assert.deepEqual({ ...IA.ADMIN_PROBE }, { method: 'GET', path: '/api/console' });
  assert.equal(RA.levelOf(IA.ADMIN_PROBE.method, IA.ADMIN_PROBE.path), 'console');
  assert.equal(RA.rescueOf(IA.ADMIN_PROBE.method, IA.ADMIN_PROBE.path), false);
  assert.equal(RA.selfOf(IA.ADMIN_PROBE.method, IA.ADMIN_PROBE.path), false);
  assert.deepEqual(RA.ROUTE_ACCESS.filter((r) => r.level === 'console' || Object.values(r.actions || {}).includes('console')).map((r) => r.method + ' ' + r.path), ['GET /api/console']);
  assert.notDeepEqual({ ...IA.ADMIN_PROBE }, { ...IA.PAGE_PROBE }, '进控制台与「已登录」分开问');
});

test('isAdminPath：/admin、/zh/admin 及其下算；相近路径和子站下的不算', () => {
  for (const p of ['/admin', '/admin/', '/admin/daymark/', '/admin/daymark/quotes/12/', '/zh/admin/', '/zh/admin/daymark/', '/ADMIN/', '//admin/']) assert.equal(G.isAdminPath(p), true, p);
  for (const p of ['/', '/administrator/', '/admins/', '/zh/', '/zh/admins/', '/blog/admin/', '/daymark/admin/', '/en/admin/']) assert.equal(G.isAdminPath(p), false, p);
});

test('console 成员（styrigx、只有 console 的 styrigx、只有 manage 组的 styrigx）/ root → 回源原页、valid、no-store；按 ADMIN_PROBE 问一次', async () => {
  for (const who of ['styrigx', 'plain', 'keeper', 'root']) {
    for (const p of ['/admin/', '/zh/admin/daymark/']) {
      const { env, rec } = setup();
      const r = await get(env, p, 'sgx-session=' + who);
      assert.equal(r.status, 200, who + p);
      assert.equal(r.state, 'valid');
      assert.match(r.body, /admin/);
      assert.equal(r.cc, 'private, no-store');
      assert.deepEqual(rec.calls, [['GET', '/api/console']]);
    }
  }
});

test('已登录但不在 console（alice / 无组临时用户 / 只有 ai-use 的 bob）→ 404 页、valid，不回 /admin 原页', async () => {
  for (const who of ['alice', 'temp', 'bob']) {
    const { env, rec } = setup();
    const r = await get(env, '/admin/daymark/', 'sgx-session=' + who);
    assert.equal(r.status, 404, who);
    assert.equal(r.state, 'valid');
    assert.match(r.body, /404/);
    assert.equal(r.cc, 'private, no-store');
    assert.equal(rec.assets.some((p) => p.startsWith('/admin')), false, '不回源取 /admin');
  }
});

test('没登录 / 过期 / 救援会话 → 骨架页、locked（页面唤起锁屏）；没 cookie 不问；RPC 出错 → locked', async () => {
  const a = setup();
  const r = await get(a.env, '/admin/');
  assert.equal(r.status, 200);
  assert.equal(r.state, 'locked');
  assert.equal(a.rec.calls.length, 0);
  for (const ck of ['sgx-session=expired', 'sgx-session=rescue']) {
    const { env } = setup();
    const x = await get(env, '/zh/admin/', ck);
    assert.equal(x.status, 200, ck);
    assert.equal(x.state, 'locked', ck);
  }
  const t = setup({ throws: true });
  assert.equal((await get(t.env, '/admin/', 'sgx-session=styrigx')).state, 'locked');
});

test('非 /admin 页面不受影响：alice 访问 / 照常 200、valid', async () => {
  const { env } = setup();
  const r = await get(env, '/', 'sgx-session=alice');
  assert.equal(r.status, 200);
  assert.equal(r.state, 'valid');
});

/* ---- 前后台分离 U2（v1.4 §十二）：/admin/curio/ 走同一个前缀守卫，网关代码不改 ---- */
const CURIO_ADMIN = ['/admin/curio/', '/zh/admin/curio/', '/admin/curio/categories/7/', '/admin/curio/categories/new/', '/zh/admin/curio/links/12/', '/admin/curio/links/new/'];

test('U2 isAdminPath：/admin/curio/ 及编辑页算；/curio/admin/、/admin-curio/ 不算', () => {
  for (const p of CURIO_ADMIN) assert.equal(G.isAdminPath(p), true, p);
  for (const p of ['/curio/admin/', '/zh/curio/admin/', '/admin-curio/', '/curio/']) assert.equal(G.isAdminPath(p), false, p);
});

test('U2 /admin/curio/：console 成员 / root → 回源、valid、no-store；只问 ADMIN_PROBE 一次', async () => {
  for (const who of ['styrigx', 'plain', 'root']) {
    for (const p of CURIO_ADMIN) {
      const { env, rec } = setup();
      const r = await get(env, p, 'sgx-session=' + who);
      assert.equal(r.status, 200, who + p);
      assert.equal(r.state, 'valid', who + p);
      assert.equal(r.cc, 'private, no-store');
      assert.deepEqual(rec.calls, [['GET', '/api/console']]);
    }
  }
});

test('U2 /admin/curio/：已登录不在 console → 404、不回源 /admin；没登录 / 救援 → 骨架 locked；RPC 出错 → locked', async () => {
  for (const who of ['alice', 'temp', 'bob']) {
    for (const p of ['/admin/curio/', '/zh/admin/curio/links/12/']) {
      const { env, rec } = setup();
      const r = await get(env, p, 'sgx-session=' + who);
      assert.equal(r.status, 404, who + p);
      assert.equal(r.state, 'valid');
      assert.equal(rec.assets.some((x) => x.startsWith('/admin') || x.startsWith('/zh/admin')), false, '不回源取 /admin');
    }
  }
  for (const ck of [undefined, 'sgx-session=expired', 'sgx-session=rescue']) {
    const { env } = setup();
    const r = await get(env, '/admin/curio/categories/7/', ck);
    assert.equal(r.status, 200, String(ck));
    assert.equal(r.state, 'locked', String(ck));
  }
  const t = setup({ throws: true });
  assert.equal((await get(t.env, '/zh/admin/curio/', 'sgx-session=styrigx')).state, 'locked');
});
