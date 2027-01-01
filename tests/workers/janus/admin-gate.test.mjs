/**
 * /admin 前缀守卫（前后台分离 v1.2 §六，Gray 2026-12-10 16:46 / 17:03；v6.5.4 第 5、5b 条起按 console 组）：
 * - ADMIN_PROBE（GET /api/console）在账号路由表里是 console 档、救援会话走不了；console 档只有这一条
 * - isAdminPath：/admin、/zh/admin 及其下；/administrator/、/blog/admin/ 不算
 * - console 成员（styrigx，含没有任何 manage 组的 styrigx）/ root → 回源、valid；已登录不在 console → 404、valid、无 Location；RPC 出错 → 不放行
 * - 管理页 GUI 登录设计稿 v1.2 §十二 12.3（PR-B）：没登录 / 过期 / 救援 / RPC 出错 → GET、HEAD 302 到同语言登录页 ?next=（不回源、private, no-store），其他方法照旧回源 locked；
 *   登录页 /admin/login/、/zh/admin/login/：没有身份 → 回源 locked；console / root → 302 到 safeAdminNext(next)；不在 console → 404、无 Location
 * safeAdminNext 的 12.4 向量在 admin-next.test.mjs。放行判断用 ../_v6admit.mjs（真的 ROUTE_ACCESS + permits）。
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
async function get(env, path, cookie, method = 'GET') {
  const res = await worker.fetch(new Request('https://styrigx.com' + path, { method, headers: cookie ? { Cookie: cookie } : {} }), env, ctx);
  const html = await res.text();
  const m = /<html[^>]*data-sgx-lock-session="([a-z]+)"/.exec(html);
  return { status: res.status, state: m ? m[1] : null, body: html, cc: res.headers.get('Cache-Control'), loc: res.headers.get('Location'), headers: res.headers };
}
/** 没登录时 /admin 页面的 302 目标（12.3）：同语言登录页 + ?next=<原 pathname + 查询串> 编码 @param {string} p */
const loginFor = (p) => (p.startsWith('/zh/') ? '/zh/admin/login/' : '/admin/login/') + '?next=' + encodeURIComponent(p);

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

test('没登录 / 过期 / 救援会话 / RPC 出错 → GET 302 到同语言登录页 ?next=（v1.2 §十二 12.3）：不回源、private, no-store；没 cookie 不问', async () => {
  for (const p of ['/admin/', '/zh/admin/', '/admin/daymark/', '/zh/admin/daymark/quotes/12/?tab=a&x=1', '/zh/admin/logib']) {
    const a = setup();
    const r = await get(a.env, p);
    assert.equal(r.status, 302, p);
    assert.equal(r.loc, loginFor(p), p);
    assert.equal(r.cc, 'private, no-store', p);
    assert.equal(r.state, null);
    assert.deepEqual(a.rec.assets, [], '302 之前不回源');
    assert.equal(a.rec.calls.length, 0, '没 cookie 不问账号 Worker');
  }
  assert.equal(loginFor('/zh/admin/daymark/'), '/zh/admin/login/?next=%2Fzh%2Fadmin%2Fdaymark%2F');
  for (const ck of ['sgx-session=expired', 'sgx-session=rescue']) {
    const { env, rec } = setup();
    const x = await get(env, '/zh/admin/', ck);
    assert.equal(x.status, 302, ck);
    assert.equal(x.loc, '/zh/admin/login/?next=%2Fzh%2Fadmin%2F', ck);
    assert.deepEqual(rec.assets, [], ck);
  }
  const t = setup({ throws: true });
  const tr = await get(t.env, '/admin/', 'sgx-session=styrigx');
  assert.equal(tr.status, 302);
  assert.equal(tr.loc, '/admin/login/?next=%2Fadmin%2F');
});

test('没有身份：HEAD 同 GET（302）；POST 等其他方法照旧回源、注入 locked（12.3：只对 GET / HEAD 跳）', async () => {
  const h = setup();
  const r = await get(h.env, '/zh/admin/daymark/', undefined, 'HEAD');
  assert.equal(r.status, 302);
  assert.equal(r.loc, '/zh/admin/login/?next=%2Fzh%2Fadmin%2Fdaymark%2F');
  assert.equal(r.cc, 'private, no-store');
  assert.deepEqual(h.rec.assets, []);
  for (const m of ['POST', 'PUT', 'DELETE']) {
    const { env, rec } = setup();
    const x = await get(env, '/admin/', 'sgx-session=expired', m);
    assert.equal(x.status, 200, m);
    assert.equal(x.state, 'locked', m);
    assert.equal(x.loc, null, m);
    assert.deepEqual(rec.assets, ['/admin/'], m);
  }
});

test('not-normalized 路径（//admin/、/%61dmin/）isAdminPath 认：照样 302，next 照实写（登录后 safeAdminNext 不收，落 /admin/）', async () => {
  for (const p of ['//admin/', '/%61dmin/']) {
    const { env } = setup();
    const r = await get(env, p);
    assert.equal(r.status, 302, p);
    assert.equal(r.loc, '/admin/login/?next=' + encodeURIComponent(p), p);
    assert.equal(G.safeAdminNext(p, false), '/admin/', p);
  }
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

test('U2 /admin/curio/：已登录不在 console → 404、不回源 /admin；没登录 / 过期 / 救援 / RPC 出错 → 302 到登录页（v1.2 §十二 12.3）', async () => {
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
    const { env, rec } = setup();
    const r = await get(env, '/admin/curio/categories/7/', ck);
    assert.equal(r.status, 302, String(ck));
    assert.equal(r.loc, '/admin/login/?next=%2Fadmin%2Fcurio%2Fcategories%2F7%2F', String(ck));
    assert.deepEqual(rec.assets, [], String(ck));
  }
  const t = setup({ throws: true });
  const tr = await get(t.env, '/zh/admin/curio/', 'sgx-session=styrigx');
  assert.equal(tr.status, 302);
  assert.equal(tr.loc, '/zh/admin/login/?next=%2Fzh%2Fadmin%2Fcurio%2F');
});

/* ---- 管理页 GUI 登录设计稿 v1.2 §十二 12.3（PR-B）：登录页 /admin/login/、/zh/admin/login/ ---- */
const LOGIN_PAGES = ['/admin/login/', '/zh/admin/login/', '/admin/login', '/zh/admin/login'];

test('isAdminLoginPath：/admin/login(/)、/zh/admin/login(/)（按 normPath）算；别的 /admin 路径、相近路径不算', () => {
  for (const p of [...LOGIN_PAGES, '/ADMIN/LOGIN/', '//admin//login/', '/admin/%6cogin/']) assert.equal(G.isAdminLoginPath(p), true, p);
  for (const p of ['/admin/', '/zh/admin/', '/admin/logins/', '/admin/login/x/', '/admin/daymark/login/', '/en/admin/login/', '/login/', '/blog/admin/login/', '/admin/zh/login/']) assert.equal(G.isAdminLoginPath(p), false, p);
});

test('登录页：没有身份（没 cookie / 过期 / 救援 / RPC 出错）→ 回源拿登录页、200、locked，不 302', async () => {
  for (const p of LOGIN_PAGES) {
    for (const ck of [undefined, 'sgx-session=expired', 'sgx-session=rescue']) {
      const { env, rec } = setup();
      const r = await get(env, p + '?next=%2Fadmin%2Fdaymark%2F', ck);
      assert.equal(r.status, 200, p + ' ' + ck);
      assert.equal(r.state, 'locked', p + ' ' + ck);
      assert.equal(r.loc, null);
      assert.equal(r.cc, 'private, no-store');
      assert.deepEqual(rec.assets, [p], '回源的就是登录页本身');
    }
  }
  const t = setup({ throws: true });
  const tr = await get(t.env, '/admin/login/', 'sgx-session=styrigx');
  assert.equal(tr.status, 200);
  assert.equal(tr.state, 'locked');
});

test('登录页：console 成员 / root → 302 到 safeAdminNext(next)（12.4），不回源；没有 / 不合格的 next 回同语言 /admin/', async () => {
  const cases = [
    ['/admin/login/?next=%2Fzh%2Fadmin%2Fdaymark%2Fquotes%2F12%2F%3Ftab%3Da%26x%3D1', '/zh/admin/daymark/quotes/12/?tab=a&x=1'],
    ['/zh/admin/login/?next=%2Fzh%2Fadmin%2Fdaymark%2F', '/zh/admin/daymark/'],
    ['/admin/login/?next=/admin', '/admin'],
    ['/admin/login/', '/admin/'],
    ['/zh/admin/login/', '/zh/admin/'],
    ['/zh/admin/login', '/zh/admin/'],
    ['/admin/login/?next=https%3A%2F%2Fevil.example%2F', '/admin/'],
    ['/zh/admin/login/?next=%2F%2Fevil.example%2F', '/zh/admin/'],
    ['/admin/login/?next=%2Fadmin%2Flogin%2F', '/admin/'],
    ['/zh/admin/login/?next=%2Fblog%2F', '/zh/admin/'],
  ];
  for (const who of ['styrigx', 'root']) {
    for (const [p, want] of cases) {
      const { env, rec } = setup();
      const r = await get(env, p, 'sgx-session=' + who);
      assert.equal(r.status, 302, who + ' ' + p);
      assert.equal(r.loc, want, who + ' ' + p);
      assert.equal(r.cc, 'private, no-store');
      assert.deepEqual(rec.assets, [], '不回源');
      assert.deepEqual(rec.calls, [['GET', '/api/console']]);
    }
  }
});

test('有身份但不在 console：所有 /admin 路径（含登录页、GET / HEAD / POST）都是 404，响应头没有 Location（12.3 之二、12.8）', async () => {
  const paths = ['/admin/', '/zh/admin/', '/admin/daymark/', '/zh/admin/curio/links/12/', '/zh/admin/logib', ...LOGIN_PAGES, '/admin/login/?next=%2Fadmin%2Fdaymark%2F'];
  for (const who of ['alice', 'temp', 'bob']) {
    for (const p of paths) {
      for (const m of ['GET', 'HEAD', 'POST']) {
        const { env } = setup();
        const r = await get(env, p, 'sgx-session=' + who, m);
        assert.equal(r.status, 404, who + ' ' + m + ' ' + p);
        assert.equal(r.headers.has('Location'), false, who + ' ' + m + ' ' + p);
        assert.equal(r.cc, 'private, no-store');
      }
    }
  }
});

test('旧 /en/admin/… 仍在 retiredEnSitePrefix 先截成 404（不进 adminPage、不 302）', async () => {
  for (const p of ['/en/admin/', '/en/admin/login/', '/en/admin/daymark/']) {
    for (const ck of [undefined, 'sgx-session=styrigx']) {
      const { env } = setup();
      const r = await get(env, p, ck);
      assert.equal(r.status, 404, p + ' ' + ck);
      assert.equal(r.headers.has('Location'), false, p);
    }
  }
});
