// 日刻接口（space/workers/atlas/src/daymark）（2026-11-14 合并进 styrigx-atlas；本文件由 tests/workers/daymark-core/ 迁来，旧迁移 / 种子 / wrangler.toml 的用例随旧目录删除，配置与迁移结构见 core.test.mjs）：
// - 路由表与 src/api 接口文件一一对应
// - 响应一律信封（API 契约 A4 daymark）；/api/today 公开（同源，不带 CORS），其余按 v6 路由档问网关（JANUS.admit，每个请求每个 action 最多一次）；网关出错当没有 v6
// - 鉴权（v6，定稿 v5.3 §十二）：没有身份 401 unauthorized、档不够 403 forbidden（写 = daymark-manage，删整个专题 = root）
// - 读：没有 use / manage 组只看公开，有 use 组看全部；写：非同源 403、校验、增改删
// - 今日一句：只从公开里挑，同一天固定，按北京时间换天；当天第一次请求锁进 daily_pick（加句子不变）；
//   GET 只给今天（查询串忽略）；缓存不跨过北京时间零点；边缘缓存键只认当天，写操作后清掉；
//   记下的那句被删 / 改私密就重挑；PUT /api/today {quote_id} 设为今日要 v6 manage 组 + 同源（没有身份 401、档不够 403 common.forbidden、私密 409 daymark.quote_hidden）
// - list 分页（limit / cursor）、ISO 时间、GET /api/me、专题排序 POST /api/collections/reorder
// - 三页签：出处类型、随手一笔（没有 use / manage 组和 /api/today 永不返回）、百味专题的增删改、归属与排序、没有 use / manage 组只见公开
// SQL 用 node:sqlite 真跑（CI 用 Node 22）。
// 运行：node --test tests/workers/atlas/daymark.test.mjs
import { migratedDb } from './_atlas-d1.mjs';
import '../account/_cf-workers.mjs'; /* cloudflare:workers 替身：index.js 再导出 HourlyJob（WorkerEntrypoint） */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { whoAuth } from '../_v6who.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const W = REPO + '/space/workers/atlas/src/daymark';
const worker = (await import(W + '/index.js')).default;
const { API_ROUTES } = await import(W + '/routes.js');
const Q = await import(W + '/api/_quotes.js');
const TD = await import(W + '/api/_today.js');
const { ROUTE_ACCESS, accessOf } = await import(W + '/routes.js');
const { GUARDS } = await import(W + '/api/_auth.js');

/** node:sqlite 包成 D1 的样子（batch 和 D1 一样是一个事务，每条回 { meta: { changes } }） */
function makeD1(db = migratedDb()) {
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async () => db.prepare(sql).get(...args) || null,
    _exec: () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  });
  return {
    raw: db,
    prepare: (sql) => stmt(sql),
    batch: async (list) => {
      db.exec('BEGIN');
      try {
        const out = list.map((s) => s._exec());
        db.exec('COMMIT');
        return out;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  };
}
/* 网关 v6 替身：who = null（访客）/ 'lock'（temp，有身份没组）/ 'owner'（root）/ 'styrigx' / 'noscope'（alice，只有 music-use）/ 'garbage'（见 ../_v6who.mjs） */
const auth = (who = null, throws = false) => whoAuth(who, { throws });
const CTX = { waitUntil() {} };
const ORIGIN = 'https://styrigx.com';
const SITE = ORIGIN + '/daymark';
function call(p, { who = null, db = makeD1(), method = 'GET', body, origin = ORIGIN, throws = false } = {}) {
  const headers = { Cookie: 'sgx-session=x' };
  if (origin) headers.Origin = origin;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const req = new Request(ORIGIN + p, { method, headers, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  return worker.fetch(req, { JANUS: auth(who, throws), D1_QUOTES: db, KV_SEARCH_INDEX: { async put() {} } }, CTX);
}
/* 新建默认 use 关（前后台分离 v1.1 §三）：测试里不写 use 的句子按开着建 */
const add = async (db, q) => (await (await call('/daymark/api/quotes', { who: 'owner', db, method: 'POST', body: { use: true, ...q } })).json()).data;
/** 列表（data 数组）、我能做什么（GET /api/me 的 {manage, <日刻变量>}） */
const list = async (p, o = {}) => (await (await call(p, o)).json()).data;
const me = async (who, db) => (await (await call('/daymark/api/me', { who, db })).json()).data;

test('路由表与 src/api 接口文件一一对应', () => {
  /* 文件名 [名] ↔ 路由表 :名（/api/quotes/:id ↔ api/quotes/[id].js） */
  const walk = (dir, pre) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(dir + '/' + e.name, pre + '/' + e.name)
    : e.name.endsWith('.js') && !e.name.startsWith('_') ? [pre + '/' + e.name.slice(0, -3).replace(/^\[(\w+)\]$/, ':$1')] : []);
  assert.deepEqual([...API_ROUTES.keys()].sort(), walk(W + '/api', '/api').sort());
});

test('访问表（v5 S3）快照：一档一个守卫，方法 + 路径精确匹配；改表必须改这里', () => {
  assert.deepEqual(ROUTE_ACCESS.map((r) => r.method + ' ' + r.path + ' → ' + r.access), [
    'GET /api/me → public',
    'GET /api/quotes → switch',
    'POST /api/quotes → entry',
    'PATCH /api/quotes/:id → entry',
    'DELETE /api/quotes/:id → entry',
    'GET /api/collections → switch',
    'POST /api/collections → entry',
    'PATCH /api/collections/:id → entry',
    'DELETE /api/collections/:id → entry',
    'POST /api/collections/reorder → entry',
    'GET /api/today → switch',
    'PUT /api/today → entry',
    'GET /api/days → switch',
  ]);
  for (const r of ROUTE_ACCESS) assert.ok(API_ROUTES.has(r.path), r.path);
  for (const [p, mod] of API_ROUTES) {
    for (const k of Object.keys(mod)) {
      const m = /^onRequest(Get|Post|Put|Patch|Delete|Head)$/.exec(k);
      if (m) assert.ok(ROUTE_ACCESS.some((r) => r.path === p && r.method === m[1].toUpperCase()), p + ' ' + m[1]);
    }
  }
  assert.equal(accessOf('GET', '/api/today/'), 'switch');
  assert.equal(accessOf('GET', '/api/quotes/x'), 'entry');
  assert.equal(accessOf('PATCH', '/api/quotes/abc'), 'entry');
  assert.equal(accessOf('PUT', '/api/quotes'), 'entry');
  assert.equal(accessOf('GET', '/api/collections/reorder'), 'entry');
  assert.equal(accessOf('GET', '/api/nope'), 'entry');
  assert.deepEqual(Object.keys(GUARDS).sort(), ['entry', 'public', 'switch']);
});

test('访客：读公开、写 401，带运行标记；不存在的路径一律 401（路由表里没有，v6 不放行）；网关挂了当没有 v6', async () => {
  for (const p of ['/daymark/api/me', '/daymark/api/quotes', '/daymark/api/collections', '/daymark/api/days', '/daymark/api/today']) {
    const r = await call(p);
    assert.equal(r.status, 200, p);
    assert.equal(r.headers.get('X-Daymark-Runtime'), 'worker');
  }
  for (const [p, method] of [['/daymark/api/quotes', 'POST'], ['/daymark/api/collections', 'DELETE'], ['/daymark/api/today', 'PATCH'], ['/daymark/api/nope', 'GET'], ['/daymark/api/quotes/x', 'GET']]) {
    assert.equal((await call(p, { method, body: method === 'GET' ? undefined : {} })).status, 401, method + ' ' + p);
  }
  assert.equal((await call('/daymark/api/nope', { who: 'owner' })).status, 401, '路由表里没有的路径：有身份也不放行');
  assert.equal((await call('/daymark/api/quotes', { throws: true })).status, 404, '变量路由：网关出错 = 问不到变量 → 当不能用（fail closed，v6.5.5 第 36 条）');
  assert.equal((await call('/daymark/api/quotes', { throws: true, method: 'POST', body: {} })).status, 401, '网关出错：当没有 v6（fail closed）');
});

test('网关回答：只认 JanusVerifier.admit 的 v6 结论；看不懂的、只有旧方法（session / lockSession / conclusion）的绑定当没有 v6', async () => {
  assert.equal((await call('/daymark/api/quotes', { who: 'garbage', method: 'POST', body: {} })).status, 401);
  assert.deepEqual(await me('garbage'), { manage: false, 'daymark.list': false, 'daymark.collections': false, 'daymark.days': false, 'daymark.today': false });
  assert.equal((await call('/daymark/api/quotes', { who: 'owner' })).status, 200);
  assert.equal((await call('/daymark/api/quotes', { who: 'lock' })).status, 200);
  assert.equal((await call('/daymark/api/quotes', { who: 'garbage' })).status, 404, '变量路由：看不懂的回答当不能用');
  /* 锁屏复查是网关的 /api/lock-session-check（图志根路径），不归本 Worker：本站前缀外的路径一律 404 */
  assert.equal((await call('/api/lock-session-check', { who: 'lock' })).status, 404);
  assert.equal((await call('/api/quotes', { who: 'owner' })).status, 404);
  const errs = console.error;
  console.error = () => {};
  try {
    for (const legacy of [{ async session() { return { ok: true, who: 'owner' }; } }, { async lockSession() { return { ok: true, who: 'owner' }; } }, { async conclusion() { return { space: { ok: true }, account: { ok: true, scopes: ['daymark.write'] } }; } }]) {
      const r = await worker.fetch(new Request(ORIGIN + '/daymark/api/me', { headers: { Cookie: 'sgx-session=x' } }), { JANUS: legacy, D1_QUOTES: makeD1(), KV_SEARCH_INDEX: { async put() {} } }, CTX);
      assert.equal(r.status, 200);
      assert.deepEqual((await r.json()).data, { manage: false, 'daymark.list': false, 'daymark.collections': false, 'daymark.days': false, 'daymark.today': false });
      const w = new Request(ORIGIN + '/daymark/api/quotes', { method: 'POST', headers: { Cookie: 'sgx-session=x', Origin: ORIGIN, 'Content-Type': 'application/json' }, body: '{"text":"x"}' });
      assert.equal((await worker.fetch(w, { JANUS: legacy, D1_QUOTES: makeD1(), KV_SEARCH_INDEX: { async put() {} } }, CTX)).status, 401);
    }
  } finally {
    console.error = errs;
  }
});

test('/daymark/api/today 公开：不验会话，同源（不带 CORS），空库 quote=null；OPTIONS / HEAD 不在表里', async () => {
  const r = await call('/daymark/api/today');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), null);
  assert.deepEqual(await r.json(), { ok: true, data: { picked_on: Q.dayInShanghai(), quote: null } });
  for (const method of ['OPTIONS', 'HEAD']) assert.equal((await call('/daymark/api/today', { method })).status, 401, method);
});

test('每个接口请求每个 action 最多问网关一次（守卫问到的 v6 结论经 context.data.v6 传给 handler；变量路由先问一次路由档，公开读再按 canManage 问 manage，前后台分离 v1.1 §四）；GET /api/today 只问变量；cookie 原样转给 admit', async () => {
  const calls = [];
  const db = makeD1();
  const env = (who) => ({ JANUS: whoAuth(who, { calls }), D1_QUOTES: db, KV_SEARCH_INDEX: { async put() {} } });
  const req = (p, method = 'GET', body) => new Request(ORIGIN + p, {
    method,
    headers: { Cookie: 'sgx-session=x', Origin: ORIGIN, 'User-Agent': 'UA/2', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const go = async (who, p, method, body) => {
    calls.length = 0;
    const res = await worker.fetch(req(p, method, body), env(who), CTX);
    return { res, n: calls.length };
  };
  let r = await go('owner', '/daymark/api/quotes', 'POST', { text: '一句' });
  assert.equal(r.res.status, 201);
  assert.equal(r.n, 1);
  assert.equal(calls[0].opts, undefined);
  assert.equal(calls[0].cookie, 'sgx-session=x');
  assert.equal(calls[0].path, '/daymark/api/quotes');
  const id = (await r.res.json()).data.id;
  for (const [who, p, method, body, n] of [
    ['owner', '/daymark/api/quotes', 'GET', undefined, 2],
    ['lock', '/daymark/api/quotes', 'GET', undefined, 2],
    ['owner', '/daymark/api/collections', 'GET', undefined, 2],
    ['lock', '/daymark/api/collections', 'GET', undefined, 2],
    ['owner', '/daymark/api/quotes/' + id, 'PATCH', { trans: 'A line' }],
    ['lock', '/daymark/api/quotes/' + id, 'PATCH', { trans: 'x' }],
    ['owner', '/daymark/api/collections', 'POST', { name: '晨读' }],
    ['owner', '/daymark/api/today', 'PUT', { quote_id: id }],
    ['lock', '/daymark/api/today', 'PUT', { quote_id: id }],
    ['owner', '/daymark/api/me', 'GET'],
  ]) {
    r = await go(who, p, method, body);
    assert.ok(r.res.status < 500, p + ' ' + r.res.status);
    assert.equal(r.n, n || 1, who + ' ' + (method || 'GET') + ' ' + p);
    for (const c of calls) assert.ok(c.opts === undefined || c.opts.action === 'manage' || c.opts.switch === true, JSON.stringify(c.opts));
  }
  r = await go('lock', '/daymark/api/quotes/' + id, 'DELETE');
  assert.equal(r.res.status, 403);
  assert.equal((await r.res.json()).error.code, 'common.forbidden');
  assert.equal(r.n, 1);
  r = await go('owner', '/daymark/api/quotes/' + id, 'DELETE');
  assert.equal(r.res.status, 200);
  assert.equal(r.n, 1);
  r = await go(null, '/daymark/api/today');
  assert.equal(r.res.status, 200);
  assert.equal(r.n, 1, '今日一句：只问一次变量 daymark.today（v6.5.5 第 34 条 (d)：判在内部缓存之前）');
  assert.deepEqual(calls[0].opts, { switch: true });
  /* 同一个 context 同一个 action 只问一次；旧结论的接口随应用授权删除（定稿 v5.3 §十二） */
  const A = await import(W + '/api/_auth.js');
  calls.length = 0;
  const V = await import(REPO + '/space/workers/atlas/src/common/visibility.js');
  const RT = await import(W + '/routes.js');
  const ctx = { request: req('/daymark/api/quotes'), env: env('owner'), data: { route: RT.routeOf('GET', '/api/quotes'), ask: A.v6Of } };
  assert.equal(await V.canManage(ctx), true);
  await V.canManage(ctx);
  assert.equal(calls.length, 1, 'manage 问一次，同一个 context 不重复问');
  /* 组权限 v1.1 §八：两份 _auth.js 里重复的 readAccess 删掉，统一走 common/visibility.js */
  for (const gone of ['conclusionOf', 'askConclusion', 'normalizeConclusion', 'canReadPrivate', 'can', 'visibility', 'readAccess', 'DENIED', 'SCOPE_WRITE']) assert.equal(gone in A, false, gone);
});

test('写接口（v6 路由档）：没有身份 401 unauthorized、有身份没 manage 组 403 forbidden、有档 2xx', async () => {
  const seed = makeD1();
  const q = await add(seed, { text: '种子' });
  const c = (await (await call('/daymark/api/collections', { who: 'owner', db: seed, method: 'POST', body: { name: '种子专题' } })).json()).data;
  const writes = [
    ['/daymark/api/quotes', 'POST', { text: '新的一句' }, 201],
    ['/daymark/api/quotes/' + q.id, 'PATCH', { trans: 'x' }, 200],
    ['/daymark/api/collections', 'POST', { name: '晨读' }, 201],
    ['/daymark/api/collections/' + c.id, 'PATCH', { name: '晨读·改' }, 200],
    ['/daymark/api/today', 'PUT', { quote_id: q.id }, 200],
    ['/daymark/api/collections/reorder', 'POST', { ids: [] }, 409],
    ['/daymark/api/collections/' + c.id, 'DELETE', undefined, 200],
    ['/daymark/api/quotes/' + q.id, 'DELETE', undefined, 200],
  ];
  for (const [p, method, body, okStatus] of writes) {
    const tag = method + ' ' + p;
    let r = await call(p, { db: seed, method, body });
    assert.equal(r.status, 401, tag);
    assert.deepEqual(await r.json(), { ok: false, error: { code: 'common.unauthorized' } }, tag);
    for (const who of ['lock', 'noscope']) {
      r = await call(p, { who, db: seed, method, body });
      assert.equal(r.status, 403, tag + ' ' + who);
      assert.deepEqual(await r.json(), { ok: false, error: { code: 'common.forbidden' } }, tag + ' ' + who);
    }
    r = await call(p, { who: 'owner', db: seed, method, body });
    assert.equal(r.status, okStatus, tag);
  }
});

test('接口响应都带 nosniff 和 HSTS（core 不经过网关，自己补；公开的 /api/today 也有）', async () => {
  for (const r of [await call('/daymark/api/quotes'), await call('/daymark/api/quotes', { who: 'owner' }), await call('/daymark/api/today'), await call('/daymark/api/nope', { who: 'owner' }), await call('/daymark/api/quotes', { throws: true })]) {
    assert.equal(r.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(r.headers.get('Strict-Transport-Security'), 'max-age=31536000');
    assert.equal(r.headers.get('X-Daymark-Runtime'), 'worker');
  }
});

test('删句子：句子和专题归属在同一个事务里删；第二条失败时句子也不删', async () => {
  const db = makeD1();
  const q = await add(db, { text: '要删的' });
  const c = (await (await call('/daymark/api/collections', { who: 'owner', db, method: 'POST', body: { name: '晨读' } })).json()).data;
  assert.equal((await call('/daymark/api/quotes/' + q.id, { who: 'owner', db, method: 'PATCH', body: { collections: [c.id] } })).status, 200);
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM collection_quotes WHERE quote_id = ?').get(q.id).n, 1);
  db.raw.exec("CREATE TRIGGER boom BEFORE DELETE ON collection_quotes BEGIN SELECT RAISE(ABORT, 'boom'); END");
  assert.equal((await call('/daymark/api/quotes/' + q.id, { who: 'owner', db, method: 'DELETE' })).status, 500);
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM quotes WHERE id = ?').get(q.id).n, 1);
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM collection_quotes WHERE quote_id = ?').get(q.id).n, 1);
  db.raw.exec('DROP TRIGGER boom');
  assert.equal((await call('/daymark/api/quotes/' + q.id, { who: 'owner', db, method: 'DELETE' })).status, 200);
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM quotes WHERE id = ?').get(q.id).n, 0);
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM collection_quotes WHERE quote_id = ?').get(q.id).n, 0);
  assert.equal((await call('/daymark/api/quotes/' + q.id, { who: 'owner', db, method: 'DELETE' })).status, 404);
});

test('写：非同源 403、没 Origin 403、没写权限 403、未登录 401', async () => {
  const body = { text: 'x' };
  assert.equal((await call('/daymark/api/quotes', { who: 'owner', method: 'POST', body, origin: 'https://evil.com' })).status, 403);
  assert.equal((await call('/daymark/api/quotes', { who: 'owner', method: 'POST', body, origin: null })).status, 403);
  assert.equal((await call('/daymark/api/quotes', { who: 'lock', method: 'POST', body })).status, 403);
  assert.equal((await call('/daymark/api/quotes', { method: 'POST', body })).status, 401);
});

test('新增：校验与规整；坏 JSON 400；空句子 400', async () => {
  const db = makeD1();
  assert.equal((await call('/daymark/api/quotes', { who: 'owner', db, method: 'POST', body: '{x' })).status, 400);
  const r = await call('/daymark/api/quotes', { who: 'owner', db, method: 'POST', body: { text: '  ' } });
  assert.deepEqual((await r.json()).error, { code: 'common.bad_params', detail: { field: 'text' } });
  assert.equal((await (await call('/daymark/api/quotes', { who: 'owner', db, method: 'POST', body: [] })).json()).error.code, 'common.bad_request');
  const q = await add(db, { text: ' 第一行\r\n\n\n\n第二行 ', author: '鲁迅', source: '《呐喊》', tags: '#人生, 勇气 人生', use: false });
  assert.match(q.id, /^[0-9a-f]{12}$/);
  assert.equal(q.text, '第一行\n\n第二行');
  assert.deepEqual(q.tags, ['人生', '勇气']);
  assert.equal(q.use, false);
  assert.equal((await call('/daymark/api/quotes', { who: 'owner', db, method: 'POST', body: { text: 'x', use: 'secret' } })).status, 400);
});

test('读：不是 daymark-manage 成员只拿公开，成员拿全部；能做什么只看 GET /api/me 的 {manage, <日刻变量>}（v6.5.5 第 37 条）', async () => {
  const db = makeD1();
  await add(db, { text: '公开' });
  await add(db, { text: '私密', use: false });
  const v = await (await call('/daymark/api/quotes', { who: 'lock', db })).json();
  assert.deepEqual(Object.keys(v).sort(), ['data', 'ok', 'page'], '列表里没有 canManage / showPrivate');
  assert.deepEqual(v.data.map((q) => q.text), ['公开']);
  assert.deepEqual(await me('lock', db), { manage: false, 'daymark.list': true, 'daymark.collections': true, 'daymark.days': true, 'daymark.today': true });
  const o = await list('/daymark/api/quotes', { who: 'owner', db });
  assert.equal(o.length, 2);
  assert.deepEqual(await me('owner', db), { manage: true, 'daymark.list': true, 'daymark.collections': true, 'daymark.days': true, 'daymark.today': true });
  /* 有身份但不在 daymark-manage（alice 只带旧组名 music-use）：只拿公开、不能写 */
  assert.equal((await list('/daymark/api/quotes', { who: 'noscope', db })).length, 1);
  assert.deepEqual(await me('noscope', db), { manage: false, 'daymark.list': true, 'daymark.collections': true, 'daymark.days': true, 'daymark.today': true });
  const st = await list('/daymark/api/quotes', { who: 'styrigx', db });
  assert.deepEqual([st.length, 'note' in st[0]], [2, true]);
  assert.deepEqual(await me('styrigx', db), { manage: true, 'daymark.list': true, 'daymark.collections': true, 'daymark.days': true, 'daymark.today': true });
});

test('list 分页（SGX-API-001 §5）：limit 默认 50、上限 200；cursor 接着上一页；新的在前；坏 limit / cursor 400', async () => {
  const db = makeD1();
  for (let i = 0; i < 5; i++) {
    const q = await add(db, { text: '句' + i });
    db.raw.prepare('UPDATE quotes SET created_at = ? WHERE id = ?').run(1000 + (i < 3 ? 0 : i), q.id); /* 前三句同一毫秒：按 id 降序 */
  }
  const all = db.raw.prepare('SELECT id FROM quotes ORDER BY created_at DESC, id DESC').all().map((r) => r.id);
  const seen = [];
  let cursor = '';
  for (let n = 0; n < 5; n++) {
    const j = await (await call('/daymark/api/quotes?limit=2' + (cursor ? '&cursor=' + cursor : ''), { who: 'owner', db })).json();
    seen.push(...j.data.map((q) => q.id));
    cursor = j.page.next_cursor;
    if (!cursor) break;
  }
  assert.deepEqual(seen, all);
  assert.equal(cursor, null);
  for (const q of ['limit=0', 'limit=201', 'limit=x', 'cursor=@@', 'cursor=WzFd']) {
    const r = await call('/daymark/api/quotes?' + q, { db });
    assert.equal(r.status, 400, q);
    assert.equal((await r.json()).error.detail.field, q.split('=')[0], q);
  }
  /* 时间输出是 ISO（SGX-API-001 §6.1） */
  const one = (await list('/daymark/api/quotes', { db }))[0];
  assert.match(one.created_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.match(one.updated_at, /^\d{4}-\d{2}-\d{2}T/);
  /* 专题也分页 */
  for (let i = 0; i < 3; i++) await call('/daymark/api/collections', { who: 'owner', db, method: 'POST', body: { name: '专' + i } });
  const p1 = await (await call('/daymark/api/collections?limit=2', { who: 'owner', db })).json();
  const p2 = await (await call('/daymark/api/collections?limit=2&cursor=' + p1.page.next_cursor, { who: 'owner', db })).json();
  assert.deepEqual([...p1.data, ...p2.data].map((c) => c.name), ['专0', '专1', '专2']);
  assert.equal(p2.page.next_cursor, null);
});

test('改、删：只改给的字段；id 不对 400；不存在 404', async () => {
  const db = makeD1();
  const q = await add(db, { text: '原句', author: '甲', tags: ['a'] });
  const r = await call('/daymark/api/quotes/' + q.id, { who: 'owner', db, method: 'PATCH', body: { trans: 'Original', tags: [] } });
  const u = (await r.json()).data;
  assert.equal(u.text, '原句');
  assert.equal(u.author, '甲');
  assert.equal(u.trans, 'Original');
  assert.deepEqual(u.tags, []);
  assert.equal((await call('/daymark/api/quotes/zz', { who: 'owner', db, method: 'PATCH', body: { text: 'y' } })).status, 400);
  assert.equal((await call('/daymark/api/quotes/000000000000', { who: 'owner', db, method: 'PATCH', body: { text: 'y' } })).status, 404);
  assert.equal((await call('/daymark/api/quotes/' + q.id, { who: 'owner', db, method: 'PATCH', body: {} })).status, 400);
  assert.equal((await call('/daymark/api/quotes/' + q.id, { who: 'lock', db, method: 'DELETE' })).status, 403);
  assert.equal((await call('/daymark/api/quotes/' + q.id, { who: 'owner', db, method: 'DELETE' })).status, 200);
  assert.equal((await call('/daymark/api/quotes/' + q.id, { who: 'owner', db, method: 'DELETE' })).status, 404);
});

test('今日一句：只挑公开的；同一天固定；不同天会换', async () => {
  const db = makeD1();
  for (let i = 0; i < 12; i++) await add(db, { text: '句' + i });
  await add(db, { text: '私密', use: false });
  /* 接口只给今天：同一天两次一样 */
  const a = (await (await call('/daymark/api/today', { db })).json()).data;
  const b = (await (await call('/daymark/api/today', { db })).json()).data;
  assert.equal(a.quote.text, b.quote.text);
  assert.notEqual(a.quote.text, '私密');
  assert.ok(!('use' in a.quote));
  /* 接口只给今天，挑句规则直接测 resolveDay（只读不写） */
  const seen = new Set();
  for (let d = 1; d <= 20; d++) {
    const day = '2026-11-' + String(d).padStart(2, '0');
    const x = TD.publicQuote(await TD.resolveDay(db, day));
    const y = TD.publicQuote(await TD.resolveDay(db, day));
    assert.equal(x.text, y.text);
    assert.notEqual(x.text, '私密');
    assert.ok(!('use' in x));
    seen.add(x.text);
  }
  assert.ok(seen.size > 3, '20 天里应该换过好几句');
});

test('/daymark/api/today 只给今天：查询串一律忽略（没有 ?d=）', async () => {
  const db = makeD1();
  for (let i = 0; i < 6; i++) await add(db, { text: '句' + i });
  const base = (await (await call('/daymark/api/today', { db })).json()).data;
  for (const q of ['?d=2026-01-02', '?d=bad', '?x=1']) {
    const r = await call('/daymark/api/today' + q, { db });
    assert.equal(r.status, 200, q);
    assert.deepEqual((await r.json()).data, base, q);
  }
  assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM daily_pick WHERE day != ?").get(Q.dayInShanghai()).n, 0);
});

test('北京时间换天：UTC 15:59 还是当天，16:00 是第二天', () => {
  assert.equal(Q.dayInShanghai(Date.parse('2026-10-20T15:59:00Z')), '2026-10-20');
  assert.equal(Q.dayInShanghai(Date.parse('2026-10-20T16:00:00Z')), '2026-10-21');
});

/* ================= 三页签：出处类型、随手一笔、百味专题 ================= */
const addC = async (db, c) => (await (await call('/daymark/api/collections', { who: 'owner', db, method: 'POST', body: { use: true, ...c } })).json()).data;
const listC = async (db, who) => list('/daymark/api/collections', { who, db });

test('出处类型 + 随手一笔：账号已登录拿得到；类型不合法 400', async () => {
  const db = makeD1();
  const q = await add(db, { text: '床前明月光', author: '李白', source: '静夜思', source_type: 'poetry', note: '小时候背的第一首' });
  assert.equal(q.source_type, 'poetry');
  assert.equal(q.note, '小时候背的第一首');
  assert.deepEqual(q.collections, []);
  assert.equal((await call('/daymark/api/quotes', { who: 'owner', db, method: 'POST', body: { text: 'x', source_type: 'tv' } })).status, 400);
  const u = (await (await call('/daymark/api/quotes/' + q.id, { who: 'owner', db, method: 'PATCH', body: { source_type: '', note: '改了' } })).json()).data;
  assert.equal(u.source_type, '');
  assert.equal(u.note, '改了');
  const o = await list('/daymark/api/quotes', { who: 'owner', db });
  assert.equal(o[0].note, '改了');
});

test('随手一笔不外泄：账号未登录的列表、专题、/api/today 都没有 note 键，也没有内容', async () => {
  const db = makeD1();
  const SECRET = '只给自己看的悄悄话';
  const q = await add(db, { text: '公开的一句', note: SECRET });
  const c = await addC(db, { name: '晨读' });
  await call('/daymark/api/collections/' + c.id, { who: 'owner', db, method: 'PATCH', body: { quote_ids: [q.id] } });
  const vr = await call('/daymark/api/quotes', { who: 'lock', db });
  const vt = await vr.text();
  assert.ok(!vt.includes(SECRET));
  const v = JSON.parse(vt).data;
  assert.equal(v.length, 1);
  assert.ok(!('note' in v[0]));
  assert.ok(!('collections' in v[0]));
  const ct = await (await call('/daymark/api/collections', { who: 'lock', db })).text();
  assert.ok(!ct.includes(SECRET));
  const t = await (await call('/daymark/api/today', { db })).text();
  assert.ok(!t.includes(SECRET));
  assert.ok(!('note' in JSON.parse(t).data.quote));
  assert.ok(!('use' in JSON.parse(t).data.quote));
  for (let d = 1; d <= 3; d++) {
    const pq = JSON.stringify(TD.publicQuote(await TD.resolveDay(db, '2026-12-0' + d)));
    assert.ok(!pq.includes(SECRET));
    assert.ok(!('note' in JSON.parse(pq)) && !('use' in JSON.parse(pq)));
  }
});

test('百味专题：新建校验、写操作只给账号已登录（可写） + 同源', async () => {
  const db = makeD1();
  assert.equal((await call('/daymark/api/collections', { who: 'owner', db, method: 'POST', body: { name: ' ' } })).status, 400);
  assert.equal((await call('/daymark/api/collections', { who: 'lock', db, method: 'POST', body: { name: 'x' } })).status, 403);
  assert.equal((await call('/daymark/api/collections', { who: 'owner', db, method: 'POST', body: { name: 'x' }, origin: 'https://evil.com' })).status, 403);
  assert.equal((await call('/daymark/api/collections', { db, method: 'POST', body: { name: 'x' } })).status, 401);
  assert.equal((await call('/daymark/api/collections', { db })).status, 200, '读公开（v5 S3）');
  const a = await addC(db, { name: '  晨读  ', intro: '早上读的' });
  const b = await addC(db, { name: '电影台词' });
  assert.equal(a.name, '晨读');
  assert.equal(a.intro, '早上读的');
  assert.equal('sort' in a, false, '顺序由列表给出，不带 sort');
  assert.deepEqual(a.quote_ids, []);
  assert.deepEqual((await listC(db, 'owner')).map((c) => c.name), ['晨读', '电影台词']);
  /* 专题之间的顺序：POST /api/collections/reorder {ids}，全部专题一个不多一个不少 */
  const ro = (body, who = 'owner') => call('/daymark/api/collections/reorder', { who, db, method: 'POST', body });
  assert.equal((await (await ro({ ids: [b.id, a.id] })).json()).data.ids.length, 2);
  assert.deepEqual((await listC(db, null)).length, 0, '访客：没有公开句子的专题不出');
  assert.deepEqual((await listC(db, 'owner')).map((c) => c.name), ['电影台词', '晨读']);
  for (const [body, code] of [[{ ids: [a.id] }, 'daymark.order_mismatch'], [{ ids: [a.id, a.id] }, 'daymark.order_mismatch'], [{ ids: [a.id, b.id, '000000000000'] }, 'daymark.order_mismatch'], [{ ids: 'x' }, 'common.bad_params'], [[], 'common.bad_request']]) {
    assert.equal((await (await ro(body)).json()).error.code, code, JSON.stringify(body));
  }
  assert.equal((await ro({ ids: [a.id, b.id] }, 'lock')).status, 403);
  assert.deepEqual((await listC(db, 'owner')).map((c) => c.name), ['电影台词', '晨读'], '失败的不动');
});

test('百味专题：归入（句子的 collections）、排序和移出（专题的 quote_ids）、删句子 / 删专题都清掉归属', async () => {
  const db = makeD1();
  const c = await addC(db, { name: '晨读' });
  const d = await addC(db, { name: '夜读' });
  const q1 = await add(db, { text: '一', collections: [c.id] });
  const q2 = await add(db, { text: '二', collections: [c.id, d.id, '000000000000'] });
  const q3 = await add(db, { text: '三' });
  assert.deepEqual(q2.collections, [c.id, d.id]);
  assert.equal((await call('/daymark/api/quotes', { who: 'owner', db, method: 'POST', body: { text: 'x', collections: ['bad'] } })).status, 400);
  let o = await listC(db, 'owner');
  assert.deepEqual(o[0].quote_ids, [q1.id, q2.id]);
  /* 编辑句子时加入：排到末尾 */
  const u3 = (await (await call('/daymark/api/quotes/' + q3.id, { who: 'owner', db, method: 'PATCH', body: { collections: [c.id] } })).json()).data;
  assert.deepEqual(u3.collections, [c.id]);
  o = await listC(db, 'owner');
  assert.deepEqual(o[0].quote_ids, [q1.id, q2.id, q3.id]);
  /* 排序 + 移出 */
  const r = await call('/daymark/api/collections/' + c.id, { who: 'owner', db, method: 'PATCH', body: { quote_ids: [q3.id, q1.id], name: '晨读·改' } });
  const cc = (await r.json()).data;
  assert.deepEqual(cc.quote_ids, [q3.id, q1.id]);
  assert.equal(cc.name, '晨读·改');
  /* 句子自己的归属跟着变 */
  const all = await list('/daymark/api/quotes', { who: 'owner', db });
  assert.deepEqual(all.find((q) => q.id === q2.id).collections, [d.id]);
  /* 句子里只改正文，归属不动 */
  const u1 = (await (await call('/daymark/api/quotes/' + q1.id, { who: 'owner', db, method: 'PATCH', body: { text: '一·改' } })).json()).data;
  assert.deepEqual(u1.collections, [c.id]);
  /* 删句子 → 从专题里消失 */
  await call('/daymark/api/quotes/' + q3.id, { who: 'owner', db, method: 'DELETE' });
  o = await listC(db, 'owner');
  assert.deepEqual(o[0].quote_ids, [q1.id]);
  /* 坏参数 / 不存在 */
  assert.equal((await call('/daymark/api/collections/' + c.id, { who: 'owner', db, method: 'PATCH', body: {} })).status, 400);
  assert.equal((await call('/daymark/api/collections/' + c.id, { who: 'owner', db, method: 'PATCH', body: { quote_ids: 'x' } })).status, 400);
  assert.equal((await call('/daymark/api/collections/000000000000', { who: 'owner', db, method: 'PATCH', body: { name: 'y' } })).status, 404);
  assert.equal((await call('/daymark/api/collections/zz', { who: 'owner', db, method: 'DELETE' })).status, 400);
  /* 删专题：句子还在，归属没了 */
  assert.equal((await call('/daymark/api/collections/' + c.id, { who: 'lock', db, method: 'DELETE' })).status, 403);
  assert.equal((await call('/daymark/api/collections/' + c.id, { who: 'owner', db, method: 'DELETE' })).status, 200);
  assert.equal((await call('/daymark/api/collections/' + c.id, { who: 'owner', db, method: 'DELETE' })).status, 404);
  const left = await list('/daymark/api/quotes', { who: 'owner', db });
  assert.equal(left.length, 2);
  assert.deepEqual(left.find((q) => q.id === q1.id).collections, []);
});

test('百味专题 · 访客：只含对外可见的句子，空专题不返回', async () => {
  const db = makeD1();
  const pub = await add(db, { text: '公开' });
  const pri = await add(db, { text: '私密', use: false });
  const c = await addC(db, { name: '混合' });
  const e = await addC(db, { name: '只有私密' });
  await addC(db, { name: '空的' });
  await call('/daymark/api/collections/' + c.id, { who: 'owner', db, method: 'PATCH', body: { quote_ids: [pri.id, pub.id] } });
  await call('/daymark/api/collections/' + e.id, { who: 'owner', db, method: 'PATCH', body: { quote_ids: [pri.id] } });
  const v = await listC(db, 'lock');
  assert.deepEqual(v.map((x) => x.name), ['混合']);
  assert.deepEqual(v[0].quote_ids, [pub.id]);
  const o = await listC(db, 'owner');
  assert.equal(o.length, 3);
  assert.deepEqual(o[0].quote_ids, [pri.id, pub.id]);
});

test('use 开关（前后台分离 v1.1 §三、§四）：新建默认关；多专题按 OR；专题关只藏自己那条路；访客不见 use 键；webmaster 响应 private + Vary Cookie', async () => {
  const db = makeD1();
  /* 新建不给 use = 关 */
  const raw = (await (await call('/daymark/api/quotes', { who: 'owner', db, method: 'POST', body: { text: '默认' } })).json()).data;
  assert.equal(raw.use, false);
  const rawC = (await (await call('/daymark/api/collections', { who: 'owner', db, method: 'POST', body: { name: '默认' } })).json()).data;
  assert.equal(rawC.use, false);
  assert.equal((await call('/daymark/api/collections/' + rawC.id, { who: 'owner', db, method: 'PATCH', body: { use: 1 } })).status, 400, 'use 只收布尔');
  const loose = await add(db, { text: '无专题' });
  const both = await add(db, { text: '两个专题' });
  const onlyOff = await add(db, { text: '只在关掉的专题' });
  const on = await addC(db, { name: '开' });
  const off = await addC(db, { name: '关' });
  await call('/daymark/api/collections/' + on.id, { who: 'owner', db, method: 'PATCH', body: { quote_ids: [both.id] } });
  await call('/daymark/api/collections/' + off.id, { who: 'owner', db, method: 'PATCH', body: { quote_ids: [both.id, onlyOff.id], use: false } });
  const vr = await call('/daymark/api/quotes', { db });
  assert.equal(vr.headers.get('Vary'), 'Cookie');
  const v = (await vr.json()).data;
  assert.deepEqual(v.map((q) => q.text).sort(), ['两个专题', '无专题'].sort());
  for (const q of v) assert.ok(!('use' in q));
  assert.deepEqual((await listC(db, null)).map((c) => c.name), ['开']);
  /* webmaster：全部，带 use，不进共享缓存 */
  const or = await call('/daymark/api/quotes', { who: 'styrigx', db });
  assert.equal(or.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(or.headers.get('Vary'), 'Cookie');
  assert.equal((await or.json()).data.length, 4);
  /* 今日：对外不可见的句子（只在关掉的专题里）不能设为今日 */
  const pt = await call('/daymark/api/today', { who: 'owner', db, method: 'PUT', body: { quote_id: onlyOff.id } });
  assert.equal(pt.status, 409);
  assert.equal((await pt.json()).error.code, 'daymark.quote_hidden');
  const oc = await listC(db, 'styrigx');
  assert.deepEqual(oc.map((c) => [c.name, c.use]), [['默认', false], ['开', true], ['关', false]]);
  /* 只有 daymark-use 组（临时用户）= 访客 */
  assert.equal((await list('/daymark/api/quotes', { who: 'lock', db })).length, 2);
  /* 关掉的专题打开 → 那句跟着出 */
  await call('/daymark/api/collections/' + off.id, { who: 'owner', db, method: 'PATCH', body: { use: true } });
  assert.equal((await list('/daymark/api/quotes', { db })).length, 3);
  /* 句子自己关：任何专题开着也不出 */
  await call('/daymark/api/quotes/' + both.id, { who: 'owner', db, method: 'PATCH', body: { use: false } });
  assert.deepEqual((await list('/daymark/api/quotes', { db })).map((q) => q.text).sort(), ['只在关掉的专题', '无专题'].sort());
  assert.equal(loose.use, true);
});

/* ================= 锁定今日一句 + 设为今日（daily_pick，迁移 0004） ================= */
const TODAY = () => Q.dayInShanghai();
const pickRow = (db, day = TODAY()) => { const r = db.raw.prepare('SELECT quote_id, set_by FROM daily_pick WHERE day = ?').get(day); return r ? { ...r } : null; };
const getToday = async (db, who = null, p = '/daymark/api/today') => (await (await call(p, { db, who })).json()).data;
const setToday = (db, id, o = {}) => call('/daymark/api/today', { db, method: 'PUT', body: o.body !== undefined ? o.body : { quote_id: id }, who: 'who' in o ? o.who : 'owner', origin: 'origin' in o ? o.origin : ORIGIN });

test('锁定：当天第一次请求挑好写进 daily_pick（auto），之后加句子当天也不变', async () => {
  const db = makeD1();
  for (let i = 0; i < 5; i++) await add(db, { text: '原有' + i });
  const a = await getToday(db);
  assert.equal(a.picked_on, TODAY());
  assert.deepEqual(pickRow(db), { quote_id: a.quote.id, set_by: 'auto' });
  for (let i = 0; i < 30; i++) await add(db, { text: '新加' + i });
  for (const who of [null, 'lock', 'owner']) assert.equal((await getToday(db, who)).quote.id, a.quote.id, String(who));
  /* 初选仍是原来的规则：没锁时按 pickForDay 在当时的公开句子里挑 */
  const fresh = makeD1();
  for (let i = 0; i < 5; i++) await add(fresh, { text: '原有' + i });
  const ids = fresh.raw.prepare("SELECT id FROM quotes WHERE use = 1 ORDER BY id").all().map((r) => ({ id: r.id }));
  assert.equal((await getToday(fresh)).quote.id, Q.pickForDay(ids, TODAY()).id);
});

test('锁定：resolveDay 看别的日期只读不写，那天有记录就读记录', async () => {
  const db = makeD1();
  for (let i = 0; i < 6; i++) await add(db, { text: '句' + i });
  await TD.resolveDay(db, '2026-01-02');
  assert.equal(pickRow(db, '2026-01-02'), null);
  const qs = db.raw.prepare('SELECT id FROM quotes ORDER BY id').all();
  db.raw.prepare("INSERT INTO daily_pick (day, quote_id, set_by, set_at) VALUES ('2026-01-02', ?, 'grant', 1)").run(qs[3].id);
  assert.equal((await TD.resolveDay(db, '2026-01-02')).id, qs[3].id);
});

test('锁定：记下的那句被删了 / 改成私密了 → 重挑一条公开的并重新锁住；空库不写', async () => {
  const db = makeD1();
  await getToday(db);
  assert.equal(pickRow(db), null, '没有句子不写记录');
  for (let i = 0; i < 6; i++) await add(db, { text: '句' + i });
  const first = (await getToday(db)).quote;
  assert.equal((await call('/daymark/api/quotes/' + first.id, { who: 'owner', db, method: 'DELETE' })).status, 200);
  const second = (await getToday(db)).quote;
  assert.notEqual(second.id, first.id);
  assert.deepEqual(pickRow(db), { quote_id: second.id, set_by: 'auto' });
  assert.equal((await call('/daymark/api/quotes/' + second.id, { who: 'owner', db, method: 'PATCH', body: { use: false } })).status, 200);
  for (const who of [null, 'lock', 'owner']) {
    const t = await getToday(db, who);
    assert.notEqual(t.quote.id, second.id, '私密句子不出 /api/today：' + who);
    assert.ok(!('use' in t.quote) && !('note' in t.quote));
  }
  assert.notEqual(pickRow(db).quote_id, second.id);
});

test('锁定：resolveDay 同时首挑以先写进去的为准；persist=false 不写', async () => {
  const db = makeD1();
  for (let i = 0; i < 6; i++) await add(db, { text: '句' + i });
  const day = '2026-03-04';
  const hit = await TD.resolveDay(db, day);
  assert.equal(pickRow(db, day), null);
  const other = db.raw.prepare('SELECT id FROM quotes WHERE id != ? ORDER BY id').get(hit.id).id;
  /* 模拟另一请求抢先写入：INSERT OR IGNORE 不覆盖，返回已写的那句 */
  db.raw.prepare("INSERT INTO daily_pick (day, quote_id, set_by, set_at) VALUES (?, ?, 'auto', 1)").run(day, other);
  assert.equal((await TD.resolveDay(db, day, { persist: true })).id, other);
});

test('设为今日：v6 manage 组 + 同源；没有身份 401、档不够 403 forbidden、非同源 / 没 Origin 403；GET 才公开', async () => {
  const db = makeD1();
  for (let i = 0; i < 6; i++) await add(db, { text: '句' + i });
  const before = (await getToday(db)).quote.id;
  const target = db.raw.prepare('SELECT id FROM quotes WHERE id != ? ORDER BY id').get(before).id;
  assert.equal((await setToday(db, target, { who: null })).status, 401);
  const na = await setToday(db, target, { who: 'lock' });
  assert.equal(na.status, 403);
  assert.equal((await na.json()).error.code, 'common.forbidden');
  assert.equal((await setToday(db, target, { who: 'noscope' })).status, 403);
  assert.equal((await setToday(db, target, { origin: 'https://sub.styrigx.com' })).status, 403); /* 接口在主域名：别的子域名源算跨源 */
  assert.equal((await setToday(db, target, { origin: 'https://evil.com' })).status, 403);
  assert.equal((await setToday(db, target, { origin: null })).status, 403);
  assert.equal((await call('/daymark/api/today', { db, method: 'PUT', body: { quote_id: target }, throws: true })).status, 401, '网关出错：当没有 v6');
  assert.equal((await getToday(db)).quote.id, before, '没设成就不变');
  assert.equal(pickRow(db).set_by, 'auto');
  assert.equal(accessOf('GET', '/api/today'), 'switch');
  assert.equal(accessOf('OPTIONS', '/api/today/'), 'entry');
  assert.equal(accessOf('HEAD', '/api/today'), 'entry');
  assert.equal(accessOf('PUT', '/api/today'), 'entry');
  assert.equal((await call('/daymark/api/today', { db, method: 'DELETE', who: 'owner' })).status, 401, '路由表里没有的方法：v6 不放行（守卫在 405 之前）');
});

test('设为今日：账号已登录（可写）时改写当天这一句；所有人的 GET 跟着变；之后加句子也不变；校验 / 404 / 私密 409', async () => {
  const db = makeD1();
  for (let i = 0; i < 6; i++) await add(db, { text: '句' + i });
  const pri = await add(db, { text: '私密', use: false, note: '心里话' });
  const before = (await getToday(db)).quote.id;
  const target = db.raw.prepare("SELECT id FROM quotes WHERE id != ? AND use = 1 ORDER BY id").get(before).id;
  assert.equal((await setToday(db, null, { body: '{x' })).status, 400);
  assert.deepEqual((await (await setToday(db, 'nope')).json()).error, { code: 'common.bad_params', detail: { field: 'quote_id' } });
  assert.equal((await (await setToday(db, null, { body: { id: 'ffffffffffff' } })).json()).error.detail.field, 'quote_id', '旧字段名 id 不认');
  assert.equal((await setToday(db, 'ffffffffffff')).status, 404);
  const p = await setToday(db, pri.id);
  assert.equal(p.status, 409);
  assert.equal((await p.json()).error.code, 'daymark.quote_hidden');
  assert.equal(pickRow(db).quote_id, before);
  const r = await setToday(db, target);
  assert.equal(r.status, 200);
  const j = (await r.json()).data;
  assert.equal(j.picked_on, TODAY());
  assert.equal(j.quote.id, target);
  assert.deepEqual(Object.keys(j.quote).sort(), ['author', 'id', 'source', 'source_type', 'tags', 'text', 'trans']);
  assert.deepEqual(pickRow(db), { quote_id: target, set_by: 'grant' });
  for (const who of [null, 'lock', 'owner']) assert.equal((await getToday(db, who)).quote.id, target, String(who));
  for (let i = 0; i < 10; i++) await add(db, { text: '再加' + i });
  assert.equal((await getToday(db)).quote.id, target);
  /* 再设一次照样覆盖 */
  assert.equal((await (await setToday(db, before)).json()).data.quote.id, before);
  assert.equal((await getToday(db)).quote.id, before);
  /* GET 的缓存：公开、最多一分钟、不跨过北京时间零点（改了之后主站很快跟上） */
  const cc = (await call('/daymark/api/today', { db })).headers.get('Cache-Control');
  const m = /^public, max-age=(\d+), s-maxage=(\d+)$/.exec(cc) || /^public, max-age=(0), must-revalidate$/.exec(cc);
  assert.ok(m, cc);
  assert.ok(Number(m[1]) <= 60);
});

/* ================= /api/today 缓存：不跨过换天；边缘缓存（caches.default） ================= */
const TODAY_JS = await import(W + '/api/today.js');

test('缓存秒数：最多 60 秒，离北京时间零点不足 60 秒时只缓存到零点，零点前最后一秒不缓存', () => {
  const at = (s) => Date.parse(s);
  assert.equal(TODAY_JS.cacheSeconds(at('2026-10-26T12:00:00+08:00')), 60);
  assert.equal(TODAY_JS.cacheSeconds(at('2026-10-26T23:58:59+08:00')), 60);
  assert.equal(TODAY_JS.cacheSeconds(at('2026-10-26T23:59:30+08:00')), 30);
  assert.equal(TODAY_JS.cacheSeconds(at('2026-10-26T23:59:59.500+08:00')), 0);
  assert.equal(TODAY_JS.cacheSeconds(at('2026-10-27T00:00:00+08:00')), 60);
  /* UTC 16:00 就是北京零点 */
  assert.equal(TODAY_JS.cacheSeconds(at('2026-10-26T15:59:45Z')), 15);
});

test('信封响应自己就带 nosniff（不只靠 index.js 的 tag()）', async () => {
  const H = await import(REPO + '/space/workers/atlas/src/common/http.js');
  assert.equal(H.ok({}).headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(H.fail('common.bad_params').headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(H.ok({}, { headers: { 'Cache-Control': 'public, max-age=1' } }).headers.get('X-Content-Type-Options'), 'nosniff');
});

/** 假的 caches.default：按 URL 存；记下 put / delete 的键 */
function fakeCaches() {
  const store = new Map();
  const log = { put: [], del: [] };
  const def = {
    async match(req) { const r = store.get(new URL(req.url).toString()); return r ? new Response(r.body, { status: r.status, headers: r.headers }) : undefined; },
    async put(req, res) { log.put.push(req.url); store.set(req.url, { body: await res.text(), status: res.status, headers: [...res.headers] }); },
    async delete(req) { log.del.push(req.url); return store.delete(req.url); },
  };
  return { caches: { default: def }, store, log };
}
async function withCaches(fn) {
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'caches');
  const old = globalThis.caches;
  const f = fakeCaches();
  globalThis.caches = f.caches;
  try {
    await fn(f);
  } finally {
    if (had) globalThis.caches = old;
    else delete globalThis.caches;
  }
}
/** 和 call 一样，但收集 waitUntil 的 promise 并等完 */
async function callWait(p, o = {}) {
  const pending = [];
  const ctx = { waitUntil: (x) => pending.push(x) };
  const headers = { Cookie: 'sgx-session=x', Origin: 'origin' in o ? o.origin : ORIGIN };
  if (o.body !== undefined) headers['Content-Type'] = 'application/json';
  const req = new Request(ORIGIN + p, { method: o.method || 'GET', headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
  const res = await worker.fetch(req, { JANUS: auth(o.who || null), D1_QUOTES: o.db, KV_SEARCH_INDEX: { async put() {} } }, ctx);
  await Promise.all(pending);
  return res;
}

test('边缘缓存：第一次读 D1 并存一份（键只有当天日期）；之后命中不碰 D1；乱加查询串也打不穿', async () => {
  await withCaches(async ({ store, log }) => {
    const db = makeD1();
    for (let i = 0; i < 6; i++) await add(db, { text: '句' + i });
    let reads = 0;
    const spy = { ...db, prepare: (sql) => { reads++; return db.prepare(sql); } };
    const a = await callWait('/daymark/api/today', { db: spy });
    assert.equal(a.status, 200);
    const ja = await a.json();
    assert.ok(reads > 0);
    if (TODAY_JS.cacheSeconds() === 0) return; /* 正好卡在零点前最后一秒：不缓存，后面不测 */
    assert.deepEqual(log.put, [ORIGIN + '/daymark/api/today?day=' + Q.dayInShanghai()]);
    for (const p of ['/daymark/api/today', '/daymark/api/today?x=1', '/daymark/api/today?d=' + Q.dayInShanghai(), '/daymark/api/today/']) {
      reads = 0;
      const r = await callWait(p, { db: spy });
      assert.equal(r.status, 200, p);
      assert.deepEqual(await r.json(), ja, p);
      assert.equal(reads, 0, '命中缓存不碰 D1：' + p);
      assert.equal(r.headers.get('X-Content-Type-Options'), 'nosniff');
      assert.equal(r.headers.get('Access-Control-Allow-Origin'), null);
      assert.match(r.headers.get('Cache-Control'), /^public, max-age=\d+, s-maxage=\d+$/);
    }
    assert.equal(store.size, 1);
    assert.equal(log.put.length, 1);
    assert.equal(store.size, 1);
  });
});

test('边缘缓存：命中时 Cache-Control 按现在重算，浏览器缓存也不跨过北京时间零点', async () => {
  const realNow = Date.now;
  await withCaches(async ({ log }) => {
    try {
      const db = makeD1();
      for (let i = 0; i < 3; i++) await add(db, { text: '句' + i });
      Date.now = () => Date.parse('2026-10-26T23:58:30+08:00');
      const a = await callWait('/daymark/api/today', { db });
      assert.equal(a.headers.get('Cache-Control'), 'public, max-age=60, s-maxage=60');
      assert.deepEqual(log.put, [ORIGIN + '/daymark/api/today?day=2026-10-26']);
      Date.now = () => Date.parse('2026-10-26T23:59:50+08:00');
      let reads = 0;
      const spy = { ...db, prepare: (sql) => { reads++; return db.prepare(sql); } };
      const b = await callWait('/daymark/api/today', { db: spy });
      assert.equal(reads, 0);
      assert.equal(b.headers.get('Cache-Control'), 'public, max-age=10, s-maxage=10');
      /* 换天：键带日期，不会读到昨天那份 */
      Date.now = () => Date.parse('2026-10-27T00:00:01+08:00');
      const c = (await (await callWait('/daymark/api/today', { db: spy })).json()).data;
      assert.equal(c.picked_on, '2026-10-27');
      assert.ok(reads > 0);
    } finally {
      Date.now = realNow;
    }
  });
});

test('边缘缓存：设为今日、改句子（改私密 / 删）之后清掉今天那份，下一次 GET 拿到新的', async () => {
  await withCaches(async ({ store, log }) => {
    const db = makeD1();
    for (let i = 0; i < 6; i++) await add(db, { text: '句' + i });
    const key = ORIGIN + '/daymark/api/today?day=' + Q.dayInShanghai();
    const before = (await (await callWait('/daymark/api/today', { db })).json()).data.quote.id;
    const target = db.raw.prepare("SELECT id FROM quotes WHERE id != ? ORDER BY id").get(before).id;
    const s = await callWait('/daymark/api/today', { db, method: 'PUT', body: { quote_id: target }, who: 'owner' });
    assert.equal(s.status, 200);
    assert.ok(log.del.includes(key));
    assert.equal((await (await callWait('/daymark/api/today', { db })).json()).data.quote.id, target);
    /* 改成私密：清缓存，GET 不再给这句 */
    log.del.length = 0;
    const u = await callWait('/daymark/api/quotes/' + target, { db, method: 'PATCH', body: { use: false }, who: 'owner' });
    assert.equal(u.status, 200);
    assert.ok(log.del.includes(key));
    assert.ok(!store.has(key));
    assert.notEqual((await (await callWait('/daymark/api/today', { db })).json()).data.quote.id, target);
    /* 没成功的写（没登录账号 401 account）不清 */
    log.del.length = 0;
    assert.equal((await callWait('/daymark/api/quotes/' + target, { db, method: 'DELETE', who: 'lock' })).status, 403);
    assert.deepEqual(log.del, []);
  });
});

/* ---------- /api/days（2026-11 对齐 PR-C2：日刻日期条 / 前后日卡 / 余响窗） ---------- */
const DY = await import(W + '/api/days.js');

test('/api/days：公开（v5 S3）；只读已记下的日子、只出公开句子、新→旧；不写库', async () => {
  const db = makeD1();
  const a = await add(db, { text: '甲', author: '某' });
  const b = await add(db, { text: '乙' });
  const c = await add(db, { text: '丙', use: false });
  const today = Q.dayInShanghai();
  const d1 = DY.addDays(today, -1), d2 = DY.addDays(today, -2), d3 = DY.addDays(today, -3);
  for (const [d, id] of [[d1, a.id], [d2, b.id], [d3, c.id]]) db.raw.prepare("INSERT INTO daily_pick (day, quote_id, set_by, set_at) VALUES (?, ?, 'auto', 0)").run(d, id);
  assert.equal(accessOf('GET', '/api/days'), 'switch');
  const before = db.raw.prepare('SELECT COUNT(*) AS n FROM daily_pick').get().n;
  for (const who of [null, 'lock', 'owner']) {
    const j = await (await call('/daymark/api/days', { db, who })).json();
    assert.equal(j.ok, true);
    assert.deepEqual(j.page, { next_cursor: null });
    assert.deepEqual(j.data.map((x) => x.picked_on), [d1, d2], who + '：私密的那天不出，今天没记录不现挑');
    assert.equal(j.data[0].quote.text, '甲');
    assert.deepEqual(Object.keys(j.data[0].quote).sort(), ['author', 'id', 'source', 'source_type', 'tags', 'text', 'trans']);
  }
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM daily_pick').get().n, before, '只读不写');
  const r = await (await call('/daymark/api/days?from=' + d2 + '&to=' + d2, { db, who: 'lock' })).json();
  assert.deepEqual(r.data.map((x) => x.picked_on), [d2]);
  /* 分页：limit=1 一天一页，cursor 接着往前 */
  const p1 = await (await call('/daymark/api/days?limit=1', { db })).json();
  const p2 = await (await call('/daymark/api/days?limit=1&cursor=' + p1.page.next_cursor, { db })).json();
  assert.deepEqual([p1.data[0].picked_on, p2.data[0].picked_on], [d1, d2]);
  assert.equal(p2.page.next_cursor, null);
  assert.equal((await call('/daymark/api/days', { db, who: 'owner', method: 'POST', body: {} })).status, 401, '路由表里没有的方法：v6 不放行');
});

test('/api/days 区间：默认今天往前 13 天；to 截到今天；坏日期 / from 晚于 to / 超过 31 天 → 400 common.bad_params（detail.field）', async () => {
  const today = '2026-11-08';
  const sp = (s) => new URLSearchParams(s);
  assert.deepEqual(DY.rangeOf(sp(''), today), { from: '2026-10-26', to: today });
  assert.deepEqual(DY.rangeOf(sp('to=2099-01-01'), today), { from: '2026-10-26', to: today });
  assert.deepEqual(DY.rangeOf(sp('from=2026-10-09&to=2026-11-08'), today), { from: '2026-10-09', to: today });
  for (const [q, field] of [['from=2026-10-08&to=2026-11-08', 'from'], ['from=2026-11-09&to=2026-11-08', 'from'], ['to=2026-02-30', 'to'], ['from=x', 'from'], ['to=', 'to'], ['from=2026-1-2', 'from']]) assert.deepEqual(DY.rangeOf(sp(q), today), { field }, q);
  assert.equal(DY.addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(DY.validDay('2024-02-29'), true);
  assert.equal(DY.validDay('2026-02-29'), false);
  const r = await call('/daymark/api/days?from=bad', { who: 'owner' });
  assert.equal(r.status, 400);
  assert.deepEqual((await r.json()).error, { code: 'common.bad_params', detail: { field: 'from' } });
});
