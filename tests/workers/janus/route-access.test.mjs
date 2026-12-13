/**
 * v5 S3 网关分层（space/workers/janus/src/gate.js 访问表 ROUTE_ACCESS）：整站页面公开，只有三处上锁。
 * - 快照：访问表整张写在这里，改表必须改这条测试（评审里一眼看得见谁被放开了）
 * - 规则：页面 / 静态文件一律 public；/api/* 和 /<站>/api/* 只有表里逐条的「方法 + 路径」public，其余 entry（fail closed）
 * - 精确匹配：多一段 /x、换方法、编码 / 大小写绕法都不算 public
 * - 访客：/status/、/blog/、/curio/、/daymark/ 页面 200；/api/answers、/api/models、/api/status 变量关时 404（v6.5.5）；/api/audits、/api/account 401；屏幕时间合计公开
 * - v6 会话（站长 / root）放行；没身份 401、档不够 403（v6 P4 起进站会话、分享链接会话、lock-now、纪元全部删除，对应用例一并删除）
 * 听歌三层（歌单公开 / 听要进站 / 管理要账号）在奇趣接口（atlas）自己的访问表里，见 tests/workers/atlas/curio-music.test.mjs。
 * 运行：node --test tests/workers/janus/route-access.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { v6Space } from '../_v6admit.mjs';
import { makeAuthD1 } from '../_harness.mjs';

const REPO = new URL('../../../', import.meta.url).pathname;
const worker = (await import(REPO + 'space/workers/janus/src/handler.js')).default;
const { ROUTE_ACCESS, ACCESS, accessOf, isApiPath } = await import(REPO + 'space/workers/janus/src/gate.js');
const { API_ROUTES, FORWARDING } = await import(REPO + 'space/workers/janus/src/router.js');
const { PUBLIC_API: ACCOUNT_PUBLIC_API } = await import(REPO + 'space/workers/account/src/gate.js');

const CTX = { waitUntil() {} };

function env(db = makeAuthD1()) {
  const seen = [];
  return {
    seen,
    db,
    SGX_ENV: 'production', SGX_SITE: 'space',
    D1_JANUS: db,
    ACCOUNT_VERIFIER: v6Space({}),
    ACCOUNT: { async fetch(req) { seen.push('ACCOUNT ' + new URL(req.url).pathname); return new Response('{"ok":true}', { headers: { 'Content-Type': 'application/json', 'X-SGX-Runtime': 'account' } }); } },
    ASSETS: {
      async fetch(req) {
        const p = new URL(req.url).pathname;
        seen.push('ASSETS ' + p);
        return new Response('<!DOCTYPE html><html lang="zh"><body>page ' + p + '</body></html>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      },
    },
  };
}
const cookieOf = async (who) => 'sgx-session=' + who;
function get(e, p, { cookie = '', method = 'GET' } = {}) {
  const headers = { Origin: 'https://styrigx.com' };
  if (cookie) headers.Cookie = cookie;
  return worker.fetch(new Request('https://styrigx.com' + p, { method, headers, body: method === 'GET' || method === 'HEAD' ? undefined : '{}' }), e, CTX);
}

test('访问表快照：改了这张表，这里必须跟着改', () => {
  assert.deepEqual(ROUTE_ACCESS.map((r) => r.method + ' ' + r.path + ' → ' + r.access), [
    'POST /api/identity → public',
    'GET /api/geo → public',
    'GET /api/profile → public',
    'GET /api/find → public',
    'GET /api/status → switch',
    'POST /api/answers → switch',
    'GET /api/models → switch',
  ]);
  assert.ok(Object.isFrozen(ROUTE_ACCESS) && ROUTE_ACCESS.every((r) => Object.isFrozen(r)));
  for (const r of ROUTE_ACCESS) assert.ok(typeof r.why === 'string' && r.why.length > 0, r.path + ' 要写为什么公开');
  /* 表里只有 public 与 switch（v6.5.5 第 36 条：挂权限变量的三条）：entry 是默认值，不用写 */
  assert.ok(ROUTE_ACCESS.every((r) => r.access === ACCESS.PUBLIC || r.access === ACCESS.SWITCH));
  assert.equal(accessOf('GET', '/api/status'), ACCESS.SWITCH);
  assert.equal(accessOf('POST', '/api/answers'), ACCESS.SWITCH);
  assert.equal(accessOf('GET', '/api/models'), ACCESS.SWITCH);
  assert.equal(accessOf('POST', '/api/status'), ACCESS.ENTRY, '换方法不是变量路由');
  for (const p of ['/api/audits', '/api/account', '/api/prefs', '/api/avatar', '/api/share', '/api/lock-now', '/api/lock-reauth', '/api/lock-all-devices', '/api/lock-entry', '/api/lock-session-check', '/api/lock-password', '/api/lock-passkey', '/api/lock-credentials', '/api/lock-reset', '/api/space-auth']) {
    assert.ok(!ROUTE_ACCESS.some((r) => r.path === p), p + ' 不许出现在访问表里');
    for (const m of ['GET', 'POST', 'PUT', 'DELETE', 'HEAD', 'OPTIONS']) assert.equal(accessOf(m, p), ACCESS.ENTRY, m + ' ' + p);
  }
  /* 名片：只有 GET 公开（v6 P2c，定稿 v5 §五），PUT 等照旧要进门 */
  assert.equal(accessOf('GET', '/api/profile'), ACCESS.PUBLIC);
  for (const m of ['POST', 'PUT', 'DELETE', 'HEAD', 'OPTIONS']) assert.equal(accessOf(m, '/api/profile'), ACCESS.ENTRY, m + ' /api/profile');
  /* 表里的接口都真有处理的地方（网关路由表或账号转发表；v6 P4 起分享短链 /s/:code 删除） */
  assert.ok(!ROUTE_ACCESS.some((r) => r.path.startsWith('/s/')), '/s/:code 不在表里');
  for (const r of ROUTE_ACCESS) {
    const known = API_ROUTES.has(r.path) || FORWARDING.some((f) => f.path === r.path);
    assert.ok(known, r.path);
  }
});

test('精确匹配：多一段、换方法、编码 / 大小写都不是 public；只把结尾一个 / 当同一条', () => {
  assert.equal(accessOf('GET', '/api/geo'), 'public');
  assert.equal(accessOf('GET', '/api/geo/'), 'public');
  assert.equal(accessOf('GET', '/api/find'), 'public');
  assert.equal(accessOf('GET', '/api/find/'), 'public');
  for (const [m, p] of [['GET', '/api/geo/x'], ['GET', '/api/geo//'], ['POST', '/api/geo'], ['GET', '/api/geox'], ['GET', '/API/geo'], ['GET', '/api/%67eo'],
    ['GET', '/api/wellbeing'], ['GET', '/api/wellbeing/x'], ['POST', '/api/wellbeing'], ['POST', '/api/find'], ['HEAD', '/api/find'], ['GET', '/api/find/x'], ['GET', '/api/search'], ['GET', '/api/lock-entry/x'], ['POST', '/api/lock-entry'], ['GET', '/api/lock-password'],
    ['GET', '/api/lock-session-check/../ai'], ['GET', '/api/unknown'], ['GET', '/curio/api/music'], ['GET', '/daymark/api/today'], ['GET', '/music/api/albums'], ['POST', '/music/api/albums/1/play']]) {
    assert.equal(accessOf(m, p), 'entry', m + ' ' + p);
  }
  /* v6 P4：/s/<码> 是普通页面路径（public，Pages 回 404），不再是分享短链 */
  assert.equal(accessOf('GET', '/s/abc'), 'public');
  assert.equal(accessOf('POST', '/s/abc'), 'public');
  assert.equal(isApiPath('/s/abc'), false);
  /* 页面路径一律 public */
  for (const p of ['/', '/zh/', '/status/', '/blog/post/x/', '/curio/music/', '/music/', '/music/zh/', '/music/player/', '/daymark/', '/files-index.json', '/index.xml', '/blog/rss.xml', '/avatar/96.webp']) {
    assert.equal(accessOf('GET', p), 'public', p);
    assert.equal(isApiPath(p), false, p);
  }
  for (const p of ['/api/x', '/blog/api/x', '/CURIO/api/x', '/%63urio/api/x', '//daymark//api', '/music/api/albums', '/MUSIC/api/tracks/1/audio', '/music/api']) assert.equal(isApiPath(p), true, p);
  /* music 搬家第 3 步：music 进了 SUBSITES 才认 /music/api/*；/zh/music/api 不是（第一段 zh 不是子站） */
  assert.equal(isApiPath('/zh/music/api/x'), false);
});

test('访客：/status/、/blog/、/curio/、/daymark/、/music/ 页面 200 HTML（标 locked、no-store，不 302）', async () => {
  for (const p of ['/', '/zh/', '/status/', '/zh/status/', '/blog/', '/blog/post/hello/', '/curio/', '/curio/music/', '/curio/zh/music/', '/daymark/', '/daymark/zh/', '/music/', '/music/zh/', '/music/player/?album=1&t=0']) {
    const e = env();
    const r = await get(e, p);
    assert.equal(r.status, 200, p);
    assert.equal(r.headers.get('Location'), null, p);
    assert.equal(r.headers.get('Cache-Control'), 'private, no-store', p);
    assert.match(await r.text(), /<html data-sgx-lock-session="locked" lang="zh"><body>page /, p);
  }
});

test('访客：变量关的 AI 窗口、状态 404（v6.5.5 第 31 条，不出锁卡）；进站凭证记录、账号接口 401；数字健康 /api/wellbeing v6 P4 删除后同样 401', async () => {
  for (const [p, m] of [['/api/models', 'GET'], ['/api/answers', 'POST'], ['/api/status', 'GET']]) {
    const e = env();
    const r = await get(e, p, { method: m });
    assert.equal(r.status, 404, m + ' ' + p + '（变量默认关）');
    assert.deepEqual(await r.json(), { ok: false, error: { code: 'common.not_found' } }, m + ' ' + p);
    assert.match(r.headers.get('Cache-Control') || '', /no-store/);
    assert.deepEqual(e.seen, [], m + ' ' + p + ' 没转发、没回源');
  }
  for (const [p, m] of [['/api/audits', 'GET'], ['/api/account', 'GET'], ['/api/account', 'POST'], ['/api/prefs', 'GET'], ['/api/profile', 'PUT'], ['/api/lock-now', 'POST'], ['/api/geo/x', 'GET'], ['/api/wellbeing', 'GET'], ['/api/wellbeing', 'POST']]) {
    const e = env();
    const r = await get(e, p, { method: m });
    assert.equal(r.status, 401, m + ' ' + p);
    assert.deepEqual(await r.json(), { ok: false, error: { code: 'common.unauthorized' } }, m + ' ' + p);
    assert.match(r.headers.get('Cache-Control') || '', /no-store/);
    assert.deepEqual(e.seen, [], m + ' ' + p + ' 没转发、没回源');
  }
  const e2 = env();
  const pf = await get(e2, '/api/profile');
  assert.notEqual(pf.status, 401, '名片 GET 公开（v6 P2c）');
  assert.deepEqual(e2.seen, ['ACCOUNT /api/profile']);
});

test('账号 Worker 的纵深防御表和网关访问表一致：转给 ACCOUNT 的 public 条目 = account/src/gate.js PUBLIC_API', () => {
  const fwd = ROUTE_ACCESS.filter((r) => FORWARDING.some((f) => (f.path.endsWith('/') ? r.path.startsWith(f.path) : r.path === f.path || r.path.startsWith(f.path + '/'))));
  assert.deepEqual(fwd.map((r) => r.method + ' ' + r.path), [...ACCOUNT_PUBLIC_API]);
});

test('v6 会话（站长 / root）：上锁的接口放行（不再 401）；有身份但档不够 → 403 common.forbidden（不是 401）', async () => {
  for (const who of ['styrigx', 'root']) {
    const c = await cookieOf(who);
    for (const p of ['/api/status', '/api/models']) {
      const r = await get(env(), p, { cookie: c });
      assert.notEqual(r.status, 401, who + ' ' + p);
    }
  }
  const r = await get(env(), '/api/audits', { cookie: await cookieOf('alice') });
  assert.equal(r.status, 403);
  assert.deepEqual((await r.json()).error, { code: 'common.forbidden' });
});

test('坏 / 过期的 v6 令牌：和没会话一样（入口接口 401，变量关的接口 404），页面照常 200（标 locked）', async () => {
  const c = await cookieOf('nobody');
  assert.equal((await get(env(), '/api/audits', { cookie: c })).status, 401);
  assert.equal((await get(env(), '/api/models', { cookie: c })).status, 404);
  assert.equal((await get(env(), '/api/status', { cookie: c })).status, 404);
  const page = await get(env(), '/status/', { cookie: c });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /data-sgx-lock-session="locked"/);
});

test('源码里没有旧的门：没有 302 到锁屏、没有瘦身、没有路径白名单', () => {
  const src = readFileSync(REPO + 'space/workers/janus/src/gate.js', 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  for (const old of ['lockRedirect', 'SGX-DESKTOP', 'API_WHITELIST', 'isWhitelisted', 'GATED_DATA', 'RSS_FEED_RE', 'LOCK_RESET_PATHS', 'PUBLIC_PAGE_PATHS', 'X-Robots-Tag', "'lock-reset'", '?lock=1']) {
    assert.ok(!src.includes(old), old);
  }
});
