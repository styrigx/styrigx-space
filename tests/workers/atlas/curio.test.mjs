// 奇趣接口（space/workers/atlas/src/curio；路径、信封、错误码、分页按 API 契约 A4 curio）：
// - 路由表与 src/curio/api 接口文件一一对应（含子目录 [名] ↔ :名）；访问表 ROUTE_ACCESS 快照：读公开，写 / 导出 / 导入 / 预览按 v6 路由档，每个请求每个 action 最多问网关一次
// - 信封：成功 {ok, data, page?}，失败 {ok:false, error:{code, detail?}}；守卫、404、405、500 也是；list 的 limit / cursor
// - 鉴权（v6）：没有身份 401 common.unauthorized、档不够 403 common.forbidden；导入 / 导出 = root
// - 分类、收藏（前后台分离 U2，v1.4 §三、§四、§十二）：use 开关——不是 curio-manage 成员只看对外可见的（收藏自己 use 开且分类 use 开；分类 use 开且有对外可见的收藏），
//   响应不带 use；成员看全部、带 use，private, no-store + Vary: Cookie；新建不给 use = 关；旧字段 private 不认；me 回 {manage, curio.links, curio.icon}；
//   写：非同源 403、校验、增改删排序，写接口只回这一条
// - 导入：先备份原文到 R2（R2 不可用就不导入）、文件夹 → 分类、按网址去重、默认未公开（?use=1 导入为公开）、超上限一条不写、记录 imports、只回计数
// - 导出：Netscape HTML，root + 同站
// - 图标：R2 缓存命中直接回；没缓存现抓并存；抓不到存「没有」标记；看不到对外不可见收藏的图标 = 404；内网地址不抓
// - 预览：POST /api/previews，抓不到 502 curio.preview_failed（detail.reason）
// SQL 用 node:sqlite 真跑（CI 用 Node 22）。
// 运行：node --test tests/workers/atlas/curio.test.mjs
import { migratedDb } from './_atlas-d1.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { whoAuth } from '../_v6who.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const W = REPO + '/space/workers/atlas/src/curio';
const worker = (await import(W + '/app.js')).default;
const { API_ROUTES, ROUTE_ACCESS, accessOf, matchRoute } = await import(W + '/routes.js');
const MR = await import(REPO + '/space/workers/atlas/src/music/routes.js');
const { GUARDS } = await import(W + '/api/_auth.js');
const S = await import(W + '/api/_store.js');
const N = await import(W + '/api/_netscape.js');
const P = await import(W + '/api/_preview.js');
const I = await import(W + '/api/links/[id]/icon.js');
const IMP = await import(W + '/api/links/import.js');

/** node:sqlite 包成 D1 的样子（batch 是一个事务；SELECT 回 results） */
function makeD1(db = migratedDb()) {
  const isRead = (sql) => /^\s*SELECT/i.test(sql);
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async () => db.prepare(sql).get(...args) || null,
    _exec: () => (isRead(sql) ? { results: db.prepare(sql).all(...args) } : { meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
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
/** 内存版 R2（httpEtag 同真 R2：带引号，每次写换一个） */
function makeR2(fail = false) {
  const m = new Map();
  let n = 0;
  return {
    m,
    async put(key, value, opt = {}) {
      if (fail) throw new Error('r2 down');
      const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value);
      const o = { bytes, httpMetadata: opt.httpMetadata || {}, customMetadata: opt.customMetadata || {}, httpEtag: '"r2-' + (++n) + '"' };
      m.set(key, o);
      return { key, httpEtag: o.httpEtag };
    },
    async get(key) {
      const o = m.get(key);
      return o ? { body: o.bytes, httpMetadata: o.httpMetadata, customMetadata: o.customMetadata, httpEtag: o.httpEtag } : null;
    },
  };
}
/* 网关 v6 替身：who = null（访客）/ 'owner'（root）/ 'styrigx' / 'noscope'（alice）/ 'lock'（temp）/ 'garbage'（见 ../_v6who.mjs） */
const auth = (who = null, throws = false) => whoAuth(who, { throws });
const CTX = { waitUntil() {} };
const ORIGIN = 'https://styrigx.com';
const SITE = ORIGIN + '/curio';
function call(p, { who = null, db = makeD1(), r2 = makeR2(), method = 'GET', body, origin = ORIGIN, throws = false, headers: extra = {} } = {}) {
  const headers = { Cookie: 'sgx-session=x', ...extra };
  if (origin) headers.Origin = origin;
  if (body !== undefined && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  const req = new Request(ORIGIN + p, { method, headers, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  return worker.fetch(req, { JANUS: auth(who, throws), D1_FINDS: db, R2_PHOTOS: r2 }, CTX);
}

const api = (p, o = {}) => call('/curio/api' + p, o);
const addCat = (db, b, who = 'owner') => api('/categories', { who, db, method: 'POST', body: b });
const addLink = (db, b, who = 'owner') => api('/links', { who, db, method: 'POST', body: b });
/** 跟着 cursor 拉完一个 list 接口 → 全部 data */
async function all(db, who, p, limit = 200) {
  const out = [];
  let cursor = '';
  for (;;) {
    const r = await api(p + '?limit=' + limit + (cursor ? '&cursor=' + cursor : ''), { who, db });
    assert.equal(r.status, 200, p);
    const j = await r.json();
    out.push(...j.data);
    if (!j.page.next_cursor) return out;
    cursor = j.page.next_cursor;
  }
}
/** 分类 + 收藏拼成树（便于断言）：[{id, name, use?, links:[...]}] */
async function tree(db, who) {
  const cats = await all(db, who, '/categories');
  const links = await all(db, who, '/links');
  return cats.map((c) => ({ ...c, links: links.filter((l) => l.category_id === c.id) }));
}
const meOf = async (db, who) => (await (await api('/me', { who, db })).json()).data;

test('路由表与接口文件一一对应（奇趣表 = src/curio/api/，音乐表 = src/music/api/；两张表不重叠，A4 music 起音乐表不再用产品名当前缀）', () => {
  /* 接口文件（含子目录，[名] ↔ :名；下划线开头的不是接口） */
  const walk = (d, pre = '') => readdirSync(d, { withFileTypes: true }).flatMap((e) => {
    if (e.name.startsWith('_')) return [];
    if (e.isDirectory()) return walk(d + '/' + e.name, pre + '/' + e.name.replace(/^\[(\w+)\]$/, ':$1'));
    return e.name.endsWith('.js') ? ['/api' + pre + '/' + e.name.slice(0, -3).replace(/^\[(\w+)\]$/, ':$1')] : [];
  }).sort();
  assert.deepEqual([...API_ROUTES.keys()].sort(), walk(W + '/api'), '奇趣表 = src/curio/api/ 下的接口文件');
  assert.deepEqual([...MR.API_ROUTES.keys()].sort(), walk(REPO + '/space/workers/atlas/src/music/api'), '音乐表 = src/music/api/ 下的接口文件');
  /* 两个前缀各查各的表；同名的只有单例 /api/me（各回各的产品，同日刻、书库） */
  for (const k of MR.API_ROUTES.keys()) assert.equal(API_ROUTES.has(k), k === '/api/me', k);
  assert.ok([...MR.API_ROUTES.keys()].every((k) => !/^\/api\/music/.test(k)), 'SGX-API-001 §3.4：不用产品名当资源前缀');
});

test('访问表快照（A4 curio）：一档一个守卫，方法 + 路径（参数段逐段比对，字面路径优先）；改表必须改这里', () => {
  assert.deepEqual(ROUTE_ACCESS.map((r) => r.method + ' ' + r.path + ' → ' + r.access), [
    'GET /api/me → public',
    'GET /api/categories → switch',
    'POST /api/categories → entry',
    'PATCH /api/categories/:id → entry',
    'DELETE /api/categories/:id → entry',
    'POST /api/categories/reorder → entry',
    'GET /api/links → switch',
    'POST /api/links → entry',
    'PATCH /api/links/:id → entry',
    'DELETE /api/links/:id → entry',
    'GET /api/links/:id/icon → switch',
    'POST /api/links/reorder → entry',
    'GET /api/links/export → entry',
    'POST /api/links/import → entry',
    'POST /api/previews → entry',
  ]);
  assert.ok(ROUTE_ACCESS.every((r) => r.product === 'curio'));
  /* 音乐的表（src/music/routes.js，公开地址 /music/api/*） */
  assert.deepEqual(MR.ROUTE_ACCESS.map((r) => r.method + ' ' + r.path + ' → ' + r.access), [
    'GET /api/me → public',
    'GET /api/albums → switch',
    'POST /api/albums → entry',
    'PATCH /api/albums/:id → entry',
    'DELETE /api/albums/:id → entry',
    'GET /api/albums/:id/cover → switch',
    'PUT /api/albums/:id/cover → entry',
    'POST /api/albums/:id/tracks → entry',
    'POST /api/albums/:id/play → switch',
    'PATCH /api/tracks/:id → entry',
    'DELETE /api/tracks/:id → entry',
    'GET /api/tracks/:id/audio → switch',
    'HEAD /api/tracks/:id/audio → switch',
    'GET /api/artists → switch',
    'PATCH /api/artists/:id → entry',
    'DELETE /api/artists/:id → entry',
    'GET /api/artists/:id/avatar → switch',
    'PUT /api/artists/:id/avatar → entry',
    'POST /api/artists/:id/merge → entry',
  ]);
  /* 表里的每条都是路由表里真有的接口；每个接口的每个处理方法都在表里 */
  for (const T of [{ API_ROUTES, ROUTE_ACCESS }, MR]) {
    for (const r of T.ROUTE_ACCESS) assert.ok(T.API_ROUTES.has(r.path), r.path);
    for (const [p, mod] of T.API_ROUTES) {
      for (const k of Object.keys(mod)) {
        const m = /^onRequest(Get|Post|Put|Patch|Delete|Head)$/.exec(k);
        if (m) assert.ok(T.ROUTE_ACCESS.some((r) => r.path === p && r.method === m[1].toUpperCase()), p + ' ' + m[1]);
      }
    }
  }
  /* 不在表里 = entry：换方法、多一段、编码绕法都不算 public；字面路径不当成 :id */
  assert.equal(accessOf('GET', '/api/links/'), 'switch');
  assert.equal(accessOf('GET', '/api/links/7/icon'), 'switch');
  assert.equal(accessOf('GET', '/api/links/7'), 'entry');
  assert.equal(accessOf('GET', '/api/links/7/icon/x'), 'entry');
  assert.equal(accessOf('PUT', '/api/links'), 'entry');
  assert.equal(accessOf('GET', '/api/%6cinks'), 'entry');
  assert.equal(matchRoute('/api/links/export').pattern, '/api/links/export');
  assert.equal(matchRoute('/api/links/reorder').pattern, '/api/links/reorder');
  assert.deepEqual(matchRoute('/api/links/12'), { pattern: '/api/links/:id', params: { id: '12' } });
  for (const p of ['/api/icon', '/api/preview', '/api/export', '/api/import', '/api/music', '/api/items', '/api/movies', '/api/photo', '/api/nope']) assert.equal(accessOf('GET', p), 'entry', p);
  assert.equal(MR.accessOf('GET', '/api/albums'), 'switch');
  assert.equal(MR.accessOf('GET', '/api/albums/7/cover'), 'switch');
  assert.equal(MR.accessOf('GET', '/api/albums/7'), 'entry');
  for (const p of ['/api/music', '/api/music-cover', '/api/music-play', '/api/music-stream', '/api/music-upload']) assert.equal(MR.accessOf('GET', p), 'entry', p + '（A4 music 删掉，不在表里）');
  assert.deepEqual(Object.keys(GUARDS).sort(), ['entry', 'public', 'switch']);
  /* switch 行带变量名，和账号 Worker 路由表同一个（v6.5.5 第 36 条） */
  for (const r of ROUTE_ACCESS.concat(MR.ROUTE_ACCESS)) assert.equal(r.access === 'switch', typeof r.switch === 'string', r.method + ' ' + r.path);
});

test('访客：public 的读 200、其余 401 common.unauthorized（信封），带运行标记；不存在的路径一律 401；网关挂了当没有 v6 → 401', async () => {
  for (const p of ['/curio/api/me', '/curio/api/categories', '/curio/api/links']) {
    const r = await call(p, { db: makeD1() });
    assert.equal(r.status, 200, p);
    assert.equal(r.headers.get('X-Curio-Runtime'), 'worker');
  }
  /* 变量路由（v6.5.5 第 31 条）：music.listen 默认关，访客取音频 = 404（同不存在），不是 401 */
  assert.equal((await call('/music/api/tracks/1/audio?t=x')).status, 404);
  for (const p of ['/curio/api/links/export', '/curio/api/links/1', '/music/api/music', '/curio/api/nope', '/curio/api/icon?id=1', '/curio/api/preview?url=x', '/curio/api/items', '/curio/api/movies', '/curio/api/photo?kind=game&id=1']) {
    const r = await call(p);
    assert.equal(r.status, 401, p);
    assert.equal(r.headers.get('X-Curio-Runtime'), 'worker');
  }
  /* 游戏 2026-12-13 删了：/games/api/* 不是本站接口，直接 404（不问网关） */
  for (const p of ['/games/api/games', '/games/api/me']) {
    const g = await call(p, { db: makeD1() });
    assert.equal(g.status, 404, p);
    assert.deepEqual(await g.json(), { ok: false, error: { code: 'common.not_found' } }, p);
  }
  const u = await call('/curio/api/links/import', { method: 'POST', body: 'x' });
  assert.equal(u.status, 401);
  assert.deepEqual(await u.json(), { ok: false, error: { code: 'common.unauthorized' } });
  assert.equal((await call('/curio/api/categories', { method: 'POST', body: { name: 'x' } })).status, 401);
  assert.equal((await call('/curio/api/nope', { who: 'owner' })).status, 401, '路由表里没有的路径：有身份也不放行（不让人探路由表）');
  assert.equal((await call('/curio/api/links/export', { throws: true })).status, 401, '网关出错：当没有 v6（fail closed，不抛错）');
  assert.equal((await call('/api/lock-session-check', { who: 'lock' })).status, 404);
  assert.equal((await call('/api/links', { who: 'owner' })).status, 404);
  assert.equal((await call('/curio/api/links/export', { who: 'garbage' })).status, 401);
  assert.deepEqual(await meOf(makeD1(), 'garbage'), { manage: false, 'curio.links': false, 'curio.icon': false }, '网关回了看不懂的：变量全当不能用');
});

test('信封：404 / 405 / 500 也回信封；list 带 page；坏 limit、坏 cursor 400 common.bad_params', async () => {
  const db = makeD1();
  const nf = await api('/links/999', { who: 'owner', db, method: 'DELETE' });
  assert.equal(nf.status, 404);
  assert.deepEqual(await nf.json(), { ok: false, error: { code: 'common.not_found' } });
  const r = await api('/links', { db });
  assert.deepEqual(await r.json(), { ok: true, data: [], page: { next_cursor: null } });
  for (const [q, field] of [['?limit=0', 'limit'], ['?limit=201', 'limit'], ['?limit=x', 'limit'], ['?cursor=!!', 'cursor'], ['?cursor=WzFd', 'cursor']]) {
    const b = await api('/links' + q, { db });
    assert.equal(b.status, 400, q);
    assert.deepEqual((await b.json()).error, { code: 'common.bad_params', detail: { field } }, q);
  }
  const boom = await api('/links', { db: { prepare() { throw new Error('x'); } } });
  assert.equal(boom.status, 500);
  assert.equal((await boom.json()).error.code, 'common.internal');
  assert.equal((await api('/links', { db: null })).status, 503);
});

test('每个接口请求每个 action 最多问网关一次（变量路由先问一次路由档，列表再问 manage（前后台分离 U2 起列表按 manage 分两种状态）；me 只问 manage，变量走 switches）；cookie 原样转给 admit', async () => {
  const calls = [];
  const db = makeD1();
  const env = (who) => ({ JANUS: whoAuth(who, { calls }), D1_FINDS: db, R2_PHOTOS: makeR2() });
  const req = (p, method = 'GET', body, type = 'application/json') => new Request(ORIGIN + p, {
    method,
    headers: { Cookie: 'sgx-session=x', Origin: ORIGIN, 'User-Agent': 'UA/1', ...(body ? { 'Content-Type': type } : {}) },
    body: body ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
  });
  const cases = [
    ['owner', '/curio/api/me', 'GET', undefined, 1],
    ['owner', '/curio/api/links', 'GET', undefined, 2],
    ['lock', '/curio/api/categories', 'GET', undefined, 2],
    ['owner', '/games/api/games', 'GET', undefined, 0],
    ['owner', '/curio/api/categories', 'POST', { name: '一' }, 1],
    ['lock', '/curio/api/categories', 'POST', { name: '二' }, 1],
    ['owner', '/curio/api/links/export', 'GET', undefined, 1],
    ['lock', '/curio/api/links/export', 'GET', undefined, 1],
    ['owner', '/curio/api/links/999/icon', 'GET', undefined, 1],
    ['owner', '/curio/api/previews', 'POST', { url: 'javascript:1' }, 1],
    ['owner', '/curio/api/links/import', 'POST', 'x', 1, 'text/html'],
  ];
  for (const [who, p, method, body, n, type] of cases) {
    calls.length = 0;
    const res = await worker.fetch(req(p, method, body, type), env(who), CTX);
    assert.ok(res.status < 500, p + ' ' + res.status);
    assert.equal(calls.length, n, who + ' ' + method + ' ' + p);
    for (const c of calls) {
      assert.equal(c.cookie, 'sgx-session=x');
      assert.equal(c.path, new URL(ORIGIN + p).pathname);
      assert.ok(c.opts === undefined || (c.opts && (c.opts.action === 'private' || c.opts.action === 'manage' || c.opts.switch === true)), JSON.stringify(c.opts));
    }
  }
  assert.equal((await worker.fetch(req('/curio/api/categories', 'POST', { name: '三' }), env('lock'), CTX)).status, 403);
  assert.equal((await worker.fetch(req('/curio/api/categories', 'POST', { name: '三' }), env('owner'), CTX)).status, 200);
  const A = await import(W + '/api/_auth.js');
  calls.length = 0;
  const ctx = { request: req('/curio/api/links'), env: env('owner'), data: {} };
  await A.v6Of(ctx);
  await A.v6Of(ctx);
  assert.equal(calls.length, 1, '同一个 context 不再问第二次');
  for (const gone of ['conclusionOf', 'askConclusion', 'normalizeConclusion', 'canReadPrivate', 'can', 'visibility', 'readAccess', 'DENIED', 'SCOPE_WRITE', 'requireAccount']) assert.equal(gone in A, false, gone);
});

test('写接口（v6 路由档 curio-manage）：没有身份 401 common.unauthorized、有身份没 manage 组 403 common.forbidden、有档放行', async () => {
  const writes = [
    ['/curio/api/categories', 'POST', { name: '甲' }, 'application/json', 200],
    ['/curio/api/categories/1', 'PATCH', { name: '乙' }, 'application/json', 404],
    ['/curio/api/categories/1', 'DELETE', undefined, undefined, 404],
    ['/curio/api/categories/reorder', 'POST', { ids: [1] }, 'application/json', 409],
    ['/curio/api/links', 'POST', { category_id: '1', url: 'https://a.example', name: 'A' }, 'application/json', 404],
    ['/curio/api/links/1', 'PATCH', { name: 'B' }, 'application/json', 404],
    ['/curio/api/links/1', 'DELETE', undefined, undefined, 404],
    ['/curio/api/links/reorder', 'POST', { category_id: '1', ids: ['1'] }, 'application/json', 409],
    ['/curio/api/previews', 'POST', { url: 'javascript:1' }, 'application/json', 400],
  ];
  for (const [p, method, body, type, okStatus] of writes) {
    const run = async (who) => {
      const headers = { Cookie: 'sgx-session=x', Origin: ORIGIN };
      if (type) headers['Content-Type'] = type;
      const b = body === undefined ? undefined : body instanceof Uint8Array ? body : JSON.stringify(body);
      const db = makeD1();
      return worker.fetch(new Request(ORIGIN + p, { method, headers, body: b }), { JANUS: auth(who), D1_FINDS: db, R2_PHOTOS: makeR2() }, CTX);
    };
    const tag = method + ' ' + p;
    let r = await run(null);
    assert.equal(r.status, 401, tag);
    const e401 = (await r.json()).error;
    assert.deepEqual(e401, { code: 'common.unauthorized' }, tag);
    for (const who of ['lock', 'noscope']) {
      r = await run(who);
      assert.equal(r.status, 403, tag + ' ' + who);
      assert.deepEqual(await r.json(), { ok: false, error: { code: 'common.forbidden' } }, tag + ' ' + who);
    }
    for (const who of ['styrigx', 'owner']) assert.equal((await run(who)).status, okStatus, tag + ' ' + who);
  }
});

test('导入 = root 档：站长 403 common.forbidden（一条不写、备份也不写）；没有身份 401；有身份没组 403；root 只回计数', async () => {
  const db = makeD1();
  const r2 = makeR2();
  const imp2 = (who) => call('/curio/api/links/import', { who, db, r2, method: 'POST', body: CHROME, headers: { 'Content-Type': 'text/html' } });
  let r = await imp2('styrigx');
  assert.equal(r.status, 403);
  assert.equal((await r.json()).error.code, 'common.forbidden');
  assert.equal(r2.m.size, 0, '档不够连备份都不写');
  r = await imp2(null);
  assert.equal(r.status, 401);
  assert.equal((await r.json()).error.code, 'common.unauthorized');
  r = await imp2('noscope');
  assert.equal(r.status, 403);
  r = await imp2('owner');
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys((await r.json()).data).sort(), ['added', 'categories_added', 'found', 'invalid', 'skipped']);
});

test('接口响应都带 nosniff 和 HSTS（不经过网关，自己补）', async () => {
  for (const r of [await call('/curio/api/links'), await call('/curio/api/links', { who: 'owner' }), await call('/curio/api/nope', { who: 'owner' }), await call('/curio/api/links', { throws: true })]) {
    assert.equal(r.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(r.headers.get('Strict-Transport-Security'), 'max-age=31536000');
    assert.equal(r.headers.get('X-Curio-Runtime'), 'worker');
  }
});

test('写：非同源 403 common.origin_denied、没 Origin 403；坏 JSON 400 common.bad_json；路由表里没有的方法 401（守卫在 405 之前）', async () => {
  const body = { name: 'x' };
  for (const origin of ['https://evil.com', null]) {
    const r = await api('/categories', { who: 'owner', method: 'POST', body, origin });
    assert.equal(r.status, 403);
    assert.equal((await r.json()).error.code, 'common.origin_denied');
  }
  const v = await api('/categories', { who: 'lock', method: 'POST', body });
  assert.equal((await v.json()).error.code, 'common.forbidden');
  const bj = await api('/categories', { who: 'owner', method: 'POST', body: '{oops' });
  assert.equal(bj.status, 400);
  assert.equal((await bj.json()).error.code, 'common.bad_json');
  assert.equal((await api('/links', { who: 'owner', method: 'DELETE' })).status, 401);
});

test('校验：网址只收 http/https、不收带账号密码的；名字必填、截断、去控制字符；改至少一项；ids 不重复', () => {
  const field = (r) => r.detail && r.detail.field;
  assert.equal(field(S.parseLink({ category_id: '1', url: 'javascript:alert(1)', name: 'x' }, false)), 'url');
  assert.equal(field(S.parseLink({ category_id: '1', url: 'https://a:b@x.com', name: 'x' }, false)), 'url');
  assert.equal(field(S.parseLink({ category_id: 'x', url: 'https://x.com', name: 'x' }, false)), 'category_id');
  const ok = S.parseLink({ category_id: '1', url: ' https://x.com ', name: '名字', use: true }, false).value;
  assert.equal(ok.url, 'https://x.com/');
  assert.equal(ok.cat, 1);
  assert.deepEqual(ok.name, { zh: '名字', en: '' });
  assert.equal(ok.use, 1);
  /* U2：use 只收布尔，不给 = 关（新建默认关，v1.4 §三）；旧字段 private 不认（不留兼容） */
  assert.equal(S.parseLink({ category_id: '1', url: 'https://x.com', name: 'x' }, false).value.use, 0);
  assert.equal(S.parseCategory({ name: 'x' }, false).value.use, 0);
  assert.equal(field(S.parseLink({ category_id: '1', url: 'https://x.com', name: 'x', use: 1 }, false)), 'use');
  assert.equal(field(S.parseCategory({ name: 'x', use: 'true' }, false)), 'use');
  assert.equal(S.parseCategory({ private: true }, true).error, 'common.bad_request', '只带旧字段 private = 没有可改的');
  assert.equal(S.parseLink({ private: false }, true).error, 'common.bad_request');
  assert.equal('private' in S.parseLink({ category_id: '1', url: 'https://x.com', name: 'x', private: true }, false).value, false);
  assert.equal(field(S.parseCategory({ name: { zh: ' ', en: '' } }, false)), 'name');
  assert.equal(S.parseCategory({ name: 'a\u0000b' }, false).value.name.zh, 'ab');
  assert.equal(S.parseCategory({ name: 'x'.repeat(200) }, false).value.name.zh.length, S.LIMITS.name);
  assert.equal(field(S.parseReorder({ ids: [1, 1] }, false)), 'ids');
  assert.equal(field(S.parseReorder({ ids: [1] }, true)), 'category_id');
  assert.equal(S.parseLink({}, true).error, 'common.bad_request');
  assert.equal(S.parseCategory({}, true).error, 'common.bad_request');
  assert.equal(S.parseCategory([], false).error, 'common.bad_request');
  assert.equal(S.cleanIcon('http://x.com/a.png'), '');
});

test('增、改、换分类、排序、删：写接口只回这一条；id 是字符串、时间是 ISO；重复网址 409；分类非空不能删', async () => {
  const db = makeD1();
  let r = await addCat(db, { name: { zh: '工具', en: 'Tools' } });
  const cat = (await r.json()).data;
  assert.deepEqual(Object.keys(cat).sort(), ['created_at', 'id', 'name', 'use']);
  assert.equal(cat.use, false, '新建不给 use = 关（v1.4 §三）');
  assert.equal(cat.id, '1');
  assert.match(cat.created_at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  assert.deepEqual(cat.name, { zh: '工具', en: 'Tools' });
  const a = (await (await addLink(db, { category_id: cat.id, url: 'https://a.example', name: 'A', desc: { zh: '甲' } })).json()).data;
  const b = (await (await addLink(db, { category_id: cat.id, url: 'https://b.example', name: 'B' })).json()).data;
  assert.equal(a.category_id, cat.id);
  assert.deepEqual(a.desc, { zh: '甲', en: '' });
  assert.equal(typeof b.id, 'string');
  const dup = await addLink(db, { category_id: cat.id, url: 'https://a.example/', name: 'A again' });
  assert.equal(dup.status, 409);
  assert.deepEqual((await dup.json()).error, { code: 'curio.duplicate_url', detail: { id: a.id } });

  r = await api('/links/reorder', { who: 'owner', db, method: 'POST', body: { category_id: cat.id, ids: [b.id, a.id] } });
  assert.deepEqual((await r.json()).data, { category_id: cat.id, ids: [b.id, a.id] });
  assert.deepEqual((await tree(db, 'owner'))[0].links.map((l) => l.id), [b.id, a.id]);
  const mm = await api('/links/reorder', { who: 'owner', db, method: 'POST', body: { category_id: cat.id, ids: [a.id] } });
  assert.equal(mm.status, 409);
  assert.equal((await mm.json()).error.code, 'curio.order_mismatch');

  r = await api('/links/' + a.id, { who: 'owner', db, method: 'PATCH', body: { name: { zh: 'A2', en: 'A2en' }, icon: 'https://a.example/i.png', use: true } });
  const a2 = (await r.json()).data;
  assert.deepEqual(a2.name, { zh: 'A2', en: 'A2en' });
  assert.equal(a2.icon, 'https://a.example/i.png');
  assert.equal(a2.use, true);
  /* 开关单独发 PATCH {use}（v1.4 §四）；旧字段 private 单独发 = 400 common.bad_request */
  assert.equal((await (await api('/links/' + a.id, { who: 'owner', db, method: 'PATCH', body: { use: false } })).json()).data.use, false);
  const old = await api('/links/' + a.id, { who: 'owner', db, method: 'PATCH', body: { private: true } });
  assert.equal(old.status, 400);
  assert.equal((await old.json()).error.code, 'common.bad_request');
  assert.equal((await api('/links/' + a.id, { who: 'owner', db, method: 'PATCH', body: { url: 'https://b.example/' } })).status, 409);
  assert.equal((await api('/links/' + a.id, { who: 'owner', db, method: 'PATCH', body: {} })).status, 400);
  assert.equal((await api('/links/x', { who: 'owner', db, method: 'PATCH', body: { name: 'x' } })).status, 400);

  const ne = await api('/categories/' + cat.id, { who: 'owner', db, method: 'DELETE' });
  assert.equal(ne.status, 409);
  assert.deepEqual((await ne.json()).error, { code: 'curio.category_not_empty', detail: { links: 2 } });

  const c2 = (await (await addCat(db, { name: '第二' })).json()).data;
  const moved = (await (await api('/links/' + a.id, { who: 'owner', db, method: 'PATCH', body: { category_id: c2.id } })).json()).data;
  assert.equal(moved.category_id, c2.id);
  r = await api('/categories/reorder', { who: 'owner', db, method: 'POST', body: { ids: [c2.id, cat.id] } });
  assert.deepEqual((await r.json()).data, { ids: [c2.id, cat.id] });
  assert.deepEqual((await tree(db, 'owner')).map((c) => c.id), [c2.id, cat.id]);
  assert.equal((await api('/categories/reorder', { who: 'owner', db, method: 'POST', body: { ids: [cat.id] } })).status, 409);
  r = await api('/categories/' + c2.id, { who: 'owner', db, method: 'PATCH', body: { use: true } });
  assert.equal((await r.json()).data.use, true);
  assert.equal((await api('/categories/' + c2.id, { who: 'owner', db, method: 'PATCH', body: { private: true } })).status, 400, '旧字段 private 不认');

  assert.equal((await api('/links/99999', { who: 'owner', db, method: 'DELETE' })).status, 404);
  const nc = await addLink(db, { category_id: '99999', url: 'https://x.com', name: 'x' });
  assert.equal(nc.status, 404);
  assert.deepEqual((await nc.json()).error, { code: 'common.not_found', detail: { field: 'category_id' } });
  r = await api('/links/' + b.id, { who: 'owner', db, method: 'DELETE' });
  assert.deepEqual((await r.json()).data, { id: b.id });
  r = await api('/categories/' + cat.id, { who: 'owner', db, method: 'DELETE' });
  assert.deepEqual((await r.json()).data, { id: cat.id });
  assert.deepEqual((await tree(db, 'owner')).map((c) => c.id), [c2.id]);
});

test('读：不是 curio-manage 成员只看对外可见的（分类关整个不给、收藏关不给、被分类隐藏的不给、空分类不给），成员全看到、带 use；me 回 {manage, curio.links, curio.icon}', async () => {
  const db = makeD1();
  await addCat(db, { name: '公开', use: true });
  await addCat(db, { name: '未公开' });
  await addCat(db, { name: '空的', use: true });
  await addCat(db, { name: '全关', use: true });
  await addLink(db, { category_id: '1', url: 'https://p.com', name: 'P', use: true });
  await addLink(db, { category_id: '1', url: 'https://q.com', name: 'Q' });
  await addLink(db, { category_id: '2', url: 'https://r.com', name: 'R', use: true });
  await addLink(db, { category_id: '4', url: 'https://s.com', name: 'S', use: false });
  assert.deepEqual(await meOf(db, 'lock'), { manage: false, 'curio.links': true, 'curio.icon': true });
  const v = await tree(db, 'lock');
  assert.deepEqual(v.map((c) => c.name.zh), ['公开'], '分类关、空分类、里面全是关掉收藏的分类都不给');
  assert.deepEqual(v[0].links.map((l) => l.url), ['https://p.com/']);
  assert.equal((await all(db, 'lock', '/links')).length, 1, '收藏开、分类关（被分组隐藏）也不给');
  /* 访客的响应不带 use，也不暴露关掉内容的数量或 id（v1.4 §四）；头带 Vary: Cookie */
  const vr = await api('/links', { who: 'lock', db });
  const vj = await vr.json();
  assert.equal('use' in vj.data[0], false);
  assert.equal(vr.headers.get('Vary'), 'Cookie');
  const vc = await api('/categories', { db });
  assert.equal('use' in (await vc.json()).data[0], false);
  assert.equal(vc.headers.get('Vary'), 'Cookie');
  assert.deepEqual(await meOf(db, 'owner'), { manage: true, 'curio.links': true, 'curio.icon': true });
  const ot = await tree(db, 'owner');
  assert.deepEqual(ot.map((c) => c.links.length), [2, 1, 0, 1]);
  assert.deepEqual(ot.map((c) => c.use), [true, false, true, true], '成员每个分类带 use');
  assert.deepEqual(ot[0].links.map((l) => l.use), [true, false], '成员每条收藏带 use');
  /* 成员的响应不进共享缓存（v1.4 §四） */
  for (const p of ['/links', '/categories']) {
    const fr = await api(p, { who: 'owner', db });
    assert.equal(fr.headers.get('Cache-Control'), 'private, no-store', p);
    assert.equal(fr.headers.get('Vary'), 'Cookie', p);
  }
  /* 有身份但不在 curio-manage（alice 只带旧组名 music-use）：私密不给、不能写 */
  assert.deepEqual(await meOf(db, 'noscope'), { manage: false, 'curio.links': true, 'curio.icon': true });
  assert.deepEqual((await tree(db, 'noscope')).map((c) => c.name.zh), ['公开']);
  assert.deepEqual(await meOf(db, 'styrigx'), { manage: true, 'curio.links': true, 'curio.icon': true });
});

test('分页：limit 切页、cursor 接着拉，不重不漏；分类的过滤在 SQL 里做（页大小才准）', async () => {
  const db = makeD1();
  for (let c = 1; c <= 3; c++) await addCat(db, { name: 'c' + c, use: c !== 2 });
  for (let i = 0; i < 7; i++) await addLink(db, { category_id: String((i % 3) + 1), url: 'https://x' + i + '.example/', name: 'n' + i, use: true });
  const full = await all(db, 'owner', '/links', 200);
  assert.equal(full.length, 7);
  assert.deepEqual((await all(db, 'owner', '/links', 2)).map((l) => l.id), full.map((l) => l.id));
  assert.deepEqual(full.map((l) => l.category_id), ['1', '1', '1', '2', '2', '3', '3']);
  const first = await (await api('/categories?limit=1', { db })).json();
  assert.deepEqual(first.data.map((c) => c.name.zh), ['c1']);
  assert.ok(first.page.next_cursor);
  assert.deepEqual((await all(db, null, '/categories', 1)).map((c) => c.name.zh), ['c1', 'c3']);
  assert.equal((await all(db, null, '/links', 1)).length, 5);
});

/* ================= 书签文件 ================= */
const CHROME = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<!-- This is an automatically generated file. -->
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><H3 ADD_DATE="1700000000" LAST_MODIFIED="0" PERSONAL_TOOLBAR_FOLDER="true">书签栏</H3>
    <DL><p>
        <DT><A HREF="https://github.com/" ADD_DATE="1700000001" ICON="data:image/png;base64,AAAA">GitHub</A>
        <DT><H3 ADD_DATE="1700000002">工具</H3>
        <DL><p>
            <DT><A HREF="https://tools.example/a?x=1&amp;y=2" ADD_DATE="1700000003">Tom &amp; Jerry</A>
            <DT><H3>更深</H3>
            <DL><p>
                <DT><A HREF="https://deep.example">Deep</A>
            </DL><p>
            <DT><A HREF="chrome://settings">设置</A>
            <DT><A HREF="javascript:void(0)">小书签</A>
        </DL><p>
        <DT><A HREF="https://github.com/">GitHub 重复</A>
    </DL><p>
    <DT><H3 ADD_DATE="1700000004">其他书签</H3>
    <DL><p>
        <DT><A HREF="https://other.example"></A>
    </DL><p>
</DL><p>
`;

test('解析书签文件：根文件夹不算路径、子文件夹用 / 连、实体解码、只收 http(s)、文件内去重、空标题用域名', () => {
  const r = N.parseBookmarks(CHROME);
  assert.equal(r.found, 7);
  assert.equal(r.invalid, 2);
  assert.equal(r.dupes, 1);
  assert.deepEqual(r.items.map((i) => [i.cat, i.url, i.title]), [
    ['', 'https://github.com/', 'GitHub'],
    ['工具', 'https://tools.example/a?x=1&y=2', 'Tom & Jerry'],
    ['工具 / 更深', 'https://deep.example/', 'Deep'],
    ['', 'https://other.example/', 'other.example'],
  ]);
  assert.equal(r.items[0].added, 1700000001000);
  assert.equal(N.looksLikeBookmarks(CHROME), true);
  assert.equal(N.looksLikeBookmarks('<html><body>hi</body></html>'), false);
});

test('三星浏览器 / Firefox 写法：小写标签、没有 DOCTYPE、单引号属性也认', () => {
  const html = "<dl><p><dt><h3>Samsung</h3><dl><p><dt><a href='https://s.example/'>S</a></dl><p></dl>";
  const r = N.parseBookmarks(html);
  assert.deepEqual(r.items.map((i) => [i.cat, i.url]), [['Samsung', 'https://s.example/']]);
  assert.equal(N.looksLikeBookmarks(html), true);
});

test('导出的文件再解析回来，分类、网址、名字都一样', () => {
  const html = N.renderBookmarks([
    { name: { zh: '工具', en: 'Tools' }, links: [{ url: 'https://a.example/?q=<x>&y', name: { zh: 'A "甲"', en: '' }, desc: { zh: '说明', en: '' } }] },
    { name: { zh: '', en: 'Only EN' }, links: [{ url: 'https://b.example/', name: { zh: '', en: 'B' } }] },
  ], 'zh', 1700000000000);
  const r = N.parseBookmarks(html);
  assert.deepEqual(r.items.map((i) => [i.cat, i.url, i.title]), [
    ['工具', 'https://a.example/?q=%3Cx%3E&y', 'A "甲"'],
    ['Only EN', 'https://b.example/', 'B'],
  ]);
});

/* ================= 导入 ================= */
const imp = (db, r2, body, q = '', who = 'owner') => call('/curio/api/links/import' + q, { who, db, r2, method: 'POST', body, headers: { 'Content-Type': 'text/html' } });

test('导入：先备份原文到 R2；文件夹 → 分类，已有同名分类并进去；按网址去重；默认未公开（use 关，v1.4 §十二第 10 条）；记录 imports', async () => {
  const db = makeD1();
  const r2 = makeR2();
  await addCat(db, { name: '工具', use: true });
  await addLink(db, { category_id: '1', url: 'https://github.com', name: 'GitHub 已有', use: true });
  const r = await imp(db, r2, CHROME);
  assert.equal(r.status, 200);
  const j = (await r.json()).data;
  assert.equal(j.found, 7);
  assert.equal(j.added, 3);
  assert.equal(j.skipped, 2); /* 库里已有 1 + 文件内重复 1 */
  assert.equal(j.invalid, 2);
  assert.equal(j.categories_added, 2); /* 工具 / 更深、未归类 */
  assert.equal('backup' in j, false, '只回计数');
  const key = [...r2.m.keys()][0];
  assert.match(key, /^imports\/\d{8}T\d{6}Z-[0-9a-f]{12}\.html$/);
  assert.equal(new TextDecoder().decode(r2.m.get(key).bytes), CHROME);
  const byName = Object.fromEntries((await tree(db, 'owner')).map((c) => [c.name.zh, c]));
  assert.deepEqual(byName['工具'].links.map((l) => l.url), ['https://github.com/', 'https://tools.example/a?x=1&y=2']);
  assert.equal(byName['工具'].links[1].use, false, '导入的收藏默认未公开');
  assert.equal(byName['工具'].use, true, '并进已有分类不改它的 use');
  assert.equal(byName['工具 / 更深'].use, false, '导入时新建的分类也跟着默认未公开');
  assert.deepEqual(byName['未归类'].name, { zh: '未归类', en: 'Unsorted' });
  assert.deepEqual(byName['未归类'].links.map((l) => l.url), ['https://other.example/']);
  const rec = db.raw.prepare('SELECT * FROM imports').all();
  assert.equal(rec.length, 1);
  assert.equal(rec[0].r2_key, key);
  assert.equal(rec[0].added, 3);
  /* 没登录账号看不到导入的未公开收藏 */
  const v = await tree(db, 'lock');
  assert.deepEqual(v.map((c) => c.links.map((l) => l.url)), [['https://github.com/']]);
  /* 再导一次：全跳过，不新建分类 */
  const j2 = (await (await imp(db, r2, CHROME)).json()).data;
  assert.equal(j2.added, 0);
  assert.equal(j2.categories_added, 0);
});

test('导入：?use=1 导入成公开（U2 起代替 ?private=0；旧参数不认，照默认导入成未公开）', async () => {
  const db = makeD1();
  assert.equal((await imp(db, makeR2(), CHROME, '?use=1')).status, 200);
  assert.ok((await tree(db, 'owner')).every((c) => c.use === true && c.links.every((l) => l.use === true)));
  assert.equal((await tree(db, 'lock')).length, 3);
  const db2 = makeD1();
  assert.equal((await imp(db2, makeR2(), CHROME, '?private=0')).status, 200);
  assert.ok((await tree(db2, 'owner')).every((c) => c.use === false && c.links.every((l) => l.use === false)), '旧参数 ?private=0 不认');
  assert.equal((await tree(db2, 'lock')).length, 0);
});

test('导入：R2 不可用就一条不写；不是书签文件 400；空的 400；档不够 403 forbidden；非同源 403', async () => {
  const db = makeD1();
  const r = await imp(db, makeR2(true), CHROME);
  assert.equal(r.status, 503);
  assert.equal((await r.json()).error.code, 'curio.backup_failed');
  for (const t of ['cats', 'links', 'imports']) assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM ' + t).get().n, 0, t);
  assert.equal((await (await imp(db, makeR2(), '<html><p>hello</p></html>')).json()).error.code, 'curio.not_bookmarks');
  assert.equal((await (await imp(db, makeR2(), '<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p></DL>')).json()).error.code, 'curio.import_empty');
  assert.equal((await imp(db, makeR2(), CHROME, '', 'lock')).status, 403);
  assert.equal((await call('/curio/api/links/import', { who: 'owner', db, method: 'POST', body: CHROME, origin: 'https://evil.com' })).status, 403);
});

test('导入：新分类和收藏在同一个事务里，插收藏失败不留下空分类；大小按 UTF-8 字节算', async () => {
  const db = makeD1();
  /* 让插到某个网址时 SQL 报错（模拟 batch 中途失败） */
  db.raw.exec("CREATE TRIGGER boom BEFORE INSERT ON links WHEN NEW.url = 'https://other.example/' BEGIN SELECT RAISE(ABORT, 'boom'); END");
  const r = await imp(db, makeR2(), CHROME);
  assert.equal(r.status, 500);
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM cats').get().n, 0);
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM links').get().n, 0);
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM imports').get().n, 0);
  db.raw.exec('DROP TRIGGER boom');
  /* 去掉故障再导：新分类的收藏都挂在对的分类下，imports.bytes 记字节数 */
  const j = (await (await imp(db, makeR2(), CHROME)).json()).data;
  assert.equal(j.categories_added, 3);
  assert.equal(j.added, 4);
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM links WHERE cat_id IS NULL OR cat_id NOT IN (SELECT id FROM cats)').get().n, 0);
  assert.equal(db.raw.prepare('SELECT bytes FROM imports').get().bytes, new TextEncoder().encode(CHROME).length);
  /* 中文：字符数没超 8 MB、字节数超了 → 413 */
  const zh = '<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p><DT><A HREF="https://a.example/">' + '书'.repeat(Math.ceil(IMP.MAX_IMPORT / 3) + 10) + '</A></DL>';
  assert.ok(zh.length < IMP.MAX_IMPORT);
  assert.equal((await imp(makeD1(), makeR2(), zh)).status, 413);
});

test('导入：超过 5000 条上限一条不写', async () => {
  const db = makeD1();
  const many = '<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p>' + Array.from({ length: S.LIMITS.links + 1 }, (_, i) => `<DT><A HREF="https://x${i}.example/">${i}</A>`).join('') + '</DL>';
  const r = await imp(db, makeR2(), many);
  assert.equal(r.status, 409);
  assert.deepEqual((await r.json()).error, { code: 'curio.limit_reached', detail: { limit: S.LIMITS.links } });
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM links').get().n, 0);
});

test('导入：一千多条一次写完（json_each 分块），顺序保持', async () => {
  const db = makeD1();
  const n = 1234;
  const many = '<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p><DT><H3>大</H3><DL><p>' + Array.from({ length: n }, (_, i) => `<DT><A HREF="https://x${i}.example/">n${i}</A>`).join('') + '</DL></DL>';
  const j = (await (await imp(db, makeR2(), many)).json()).data;
  assert.equal(j.added, n);
  const t = await tree(db, 'owner');
  assert.equal(t[0].links.length, n);
  assert.equal(t[0].links[n - 1].name.zh, 'n' + (n - 1));
  assert.equal(IMP.backupKey(Date.UTC(2026, 9, 21, 6, 1, 2, 345), 'abcdef0123456789'), 'imports/20261021T060102Z-abcdef012345.html');
});

/* ================= 导出 ================= */

test('导出：v6 root 档 + 同源（直接点链接时认 Sec-Fetch-Site）；档不够 403 forbidden；文件能被再解析', async () => {
  const db = makeD1();
  await addCat(db, { name: { zh: '工具', en: 'Tools' } });
  await addLink(db, { category_id: '1', url: 'https://a.example', name: 'A', use: false });
  const r = await call('/curio/api/links/export', { who: 'owner', db, origin: null, headers: { 'Sec-Fetch-Site': 'same-origin' } });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('Content-Disposition'), /^attachment; filename="curio-\d{8}\.html"$/);
  const parsed = N.parseBookmarks(await r.text());
  /* 2026-11-07：没带 lang 按英文（四站默认语言；前端导出链接总带 ?lang=） */
  assert.deepEqual(parsed.items.map((i) => [i.cat, i.url]), [['Tools', 'https://a.example/']]);
  const zh = N.parseBookmarks(await (await call('/curio/api/links/export?lang=zh', { who: 'owner', db })).text());
  assert.equal(zh.items[0].cat, '工具');
  const xx = N.parseBookmarks(await (await call('/curio/api/links/export?lang=xx', { who: 'owner', db })).text());
  assert.equal(xx.items[0].cat, 'Tools', '不认识的语言回退英文');
  const na = await call('/curio/api/links/export', { who: 'lock', db });
  assert.equal(na.status, 403);
  assert.equal((await na.json()).error.code, 'common.forbidden');
  /* 导出含未公开的 = root（Gray 2026-11-11）：站长也不够（/admin 经 GUI 单次票借 root，v6.5.5 第 17 条） */
  assert.equal((await call('/curio/api/links/export', { who: 'styrigx', db })).status, 403);
  assert.equal((await call('/curio/api/links/export', { who: null, db })).status, 401);
  const cs = await call('/curio/api/links/export', { who: 'owner', db, origin: null, headers: { 'Sec-Fetch-Site': 'cross-site' } });
  assert.equal(cs.status, 403);
  assert.equal((await cs.json()).error.code, 'common.origin_denied');
});

/* ================= 图标 ================= */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
function fakeFetch(map) {
  const calls = [];
  const f = async (url) => {
    calls.push(url);
    const r = map[url];
    if (!r) return new Response('nope', { status: 404 });
    return r();
  };
  f.calls = calls;
  return f;
}

test('图标：没缓存现抓（apple-touch-icon → favicon.ico），存 R2 按域名共用；命中直接回', async () => {
  const db = makeD1();
  const r2 = makeR2();
  await addCat(db, { name: 'x', use: true });
  await addLink(db, { category_id: '1', url: 'https://site.example/a', name: 'A', use: true });
  await addLink(db, { category_id: '1', url: 'https://site.example/b', name: 'B', use: true });
  const f = fakeFetch({ 'https://site.example/favicon.ico': () => new Response(PNG, { headers: { 'Content-Type': 'application/octet-stream' } }) });
  const ctxFetch = { waitUntil() {} };
  const req = (id) => new Request(ORIGIN + '/curio/api/links/' + id + '/icon', { headers: { Cookie: 'sgx-session=x' } });
  const env = (who) => ({ JANUS: auth(who), D1_FINDS: db, R2_PHOTOS: r2 });
  const r = await I.onRequestGet({ request: req(1), params: { id: '1' }, env: env('owner'), fetchImpl: f, ...ctxFetch });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('Content-Type'), 'image/x-icon');
  assert.equal(r.headers.get('Cache-Control'), 'private, no-cache');
  assert.equal(r.headers.get('Vary'), 'Cookie');
  assert.match(r.headers.get('ETag') || '', /^"r2-\d+"$/);
  assert.deepEqual(new Uint8Array(await r.arrayBuffer()), PNG);
  assert.deepEqual(f.calls, ['https://site.example/apple-touch-icon.png', 'https://site.example/favicon.ico']);
  assert.ok(r2.m.has('icons/h/site.example'));
  /* 同域名第二条：命中缓存，不再抓 */
  const r2b = await I.onRequestGet({ request: req(2), params: { id: '2' }, env: env('lock'), fetchImpl: f });
  assert.equal(r2b.status, 200);
  assert.equal(f.calls.length, 2);
});

test('图标：抓不到存「没有」标记，7 天内不再抓；账号未登录拿不到未公开收藏的图标；坏 id 400', async () => {
  const db = makeD1();
  const r2 = makeR2();
  await addCat(db, { name: 'x', use: true });
  await addLink(db, { category_id: '1', url: 'https://none.example/', name: 'N', use: true });
  await addLink(db, { category_id: '1', url: 'https://secret.example/', name: 'S', use: false });
  const f = fakeFetch({ 'https://none.example/favicon.ico': () => new Response('<html>', { headers: { 'Content-Type': 'text/html' } }) });
  const env = (who) => ({ JANUS: auth(who), D1_FINDS: db, R2_PHOTOS: r2 });
  const get = (id, who = 'owner') => I.onRequestGet({ request: new Request(ORIGIN + '/curio/api/links/' + id + '/icon'), params: { id: String(id) }, env: env(who), fetchImpl: f });
  const miss = await get(1);
  assert.equal(miss.status, 404);
  assert.deepEqual(await miss.json(), { ok: false, error: { code: 'common.not_found' } });
  assert.equal(f.calls.length, 2);
  assert.equal((await get(1)).status, 404);
  assert.equal(f.calls.length, 2);
  assert.equal((await get(2, 'lock')).status, 404);
  assert.equal((await get(99)).status, 404);
  assert.equal((await get('x')).status, 400);
});

test('图标：公开（v5 S3）——private, no-cache + ETag，304 只在可见性过了才给', async () => {
  const db = makeD1();
  const r2 = makeR2();
  await addCat(db, { name: 'x', use: true });
  await addLink(db, { category_id: '1', url: 'https://pub.example/', name: 'P', use: true });
  await addCat(db, { name: '未公开', use: false });
  await addLink(db, { category_id: '2', url: 'https://pub.example/2', name: 'Q', use: true }); /* 自己开、分类关 = 被分组隐藏 */
  const f = fakeFetch({ 'https://pub.example/apple-touch-icon.png': () => new Response(PNG, { headers: { 'Content-Type': 'image/png' } }) });
  const get = (id, who, inm) => call('/curio/api/links/' + id + '/icon', { who, headers: inm ? { 'If-None-Match': inm } : {}, db, r2 });
  /* 先由 handler 抓进 R2（call() 走 index.js 没法注入 fetchImpl） */
  const env = { JANUS: auth('owner'), D1_FINDS: db, R2_PHOTOS: r2 };
  const first = await I.onRequestGet({ request: new Request(ORIGIN + '/curio/api/links/1/icon'), params: { id: '1' }, env, fetchImpl: f });
  const etag = first.headers.get('ETag');
  assert.ok(etag);
  /* 有会话 + 带对的 If-None-Match → 304，不带正文，头一样 */
  const nm = await get(1, 'lock', etag);
  assert.equal(nm.status, 304);
  assert.equal(nm.headers.get('ETag'), etag);
  assert.equal(nm.headers.get('Cache-Control'), 'private, no-cache');
  assert.equal(nm.headers.get('Vary'), 'Cookie');
  assert.equal((await nm.arrayBuffer()).byteLength, 0);
  assert.equal((await get(1, 'owner', 'W/' + etag + ', "zzz"')).status, 304, '弱比较、多个值');
  assert.equal((await get(1, 'owner', '"other"')).status, 200, 'ETag 不对回整张图');
  /* 访客（没进门）：对外可见收藏的图标照给（304 / 200）；被分组隐藏的照样 404 */
  assert.equal((await get(1, null, etag)).status, 304);
  assert.equal((await get(2, null, etag)).status, 404);
  /* 未公开分类下的收藏和公开的同域名共用一份图标缓存：账号未登录带着同一个 ETag 也是 404 */
  assert.equal((await get(2, 'lock', etag)).status, 404);
  assert.equal((await get(2, 'owner', etag)).status, 304);
});

test('图标：内网 / 本机 / 自家域名 / SVG / 太大都不要；跳转每一跳都查地址', async () => {
  for (const u of ['http://127.0.0.1/x.png', 'https://10.0.0.1/x.png', 'https://sub.styrigx.com/curio/x.png', 'http://localhost/x.png']) {
    assert.equal(await I.fetchIcon(u, async () => { throw new Error('不该抓'); }), null, u);
  }
  const svg = await I.fetchIcon('https://a.example/i.svg', async () => new Response('<svg/>', { headers: { 'Content-Type': 'image/svg+xml' } }));
  assert.equal(svg, null);
  const big = await I.fetchIcon('https://a.example/i.png', async () => new Response(new Uint8Array(I.ICON_MAX_BYTES + 1), { headers: { 'Content-Type': 'image/png' } }));
  assert.equal(big, null);
  const hop = await I.fetchIcon('https://a.example/i.png', async () => new Response(null, { status: 302, headers: { Location: 'http://192.168.1.1/i.png' } }));
  assert.equal(hop, null);
  const plan = await I.iconPlan({ url: 'https://x.example/p', icon: 'https://cdn.example/i.png' });
  assert.match(plan.key, /^icons\/u\/[0-9a-f]{24}$/);
  assert.deepEqual(plan.urls, ['https://cdn.example/i.png']);
});

test('预览：内网、本机、自家域名、怪端口不抓；HTML 取 og 标题、简介、图标', () => {
  for (const u of ['http://localhost/', 'http://127.0.0.1/', 'http://10.0.0.1/', 'http://192.168.1.1/', 'http://169.254.169.254/', 'http://[::1]/', 'https://styrigx.com/', 'https://sub.styrigx.com/curio/', 'https://example.com:8080/']) {
    assert.equal(P.previewAllowed(u), false, u);
  }
  assert.equal(P.previewAllowed('https://github.com/'), true);
  const r = P.parseHtmlMeta('<title>F</title><meta property="og:title" content="Tom &amp; Jerry"><link rel="apple-touch-icon" href="/t.png">', 'https://ex.com/a/b');
  assert.deepEqual(r, { title: 'Tom & Jerry', desc: '', icon: 'https://ex.com/t.png' });
});

test('预览接口 POST /api/previews：没有身份 401、没 manage 组 403、非同源 403 common.origin_denied、坏网址 400；抓不到 502 curio.preview_failed（detail.reason）', async () => {
  const pv = (who, b, o = {}) => api('/previews', { who, method: 'POST', body: b, ...o });
  assert.equal((await pv(null, { url: 'https://x.com' })).status, 401);
  assert.equal((await pv('lock', { url: 'https://x.com' })).status, 403);
  assert.equal((await pv('noscope', { url: 'https://x.com' })).status, 403);
  const ev = await pv('owner', { url: 'https://x.com' }, { origin: 'https://evil.com' });
  assert.equal(ev.status, 403);
  assert.equal((await ev.json()).error.code, 'common.origin_denied');
  assert.equal((await pv('owner', { url: 'https://x.com' }, { origin: null })).status, 403, '写不认 Sec-Fetch-Site，要 Origin');
  const bu = await pv('owner', { url: 'javascript:1' });
  assert.equal(bu.status, 400);
  assert.deepEqual((await bu.json()).error, { code: 'common.bad_params', detail: { field: 'url' } });
  assert.equal((await pv('owner', ['x'])).status, 400);
  const blocked = await pv('owner', { url: 'http://127.0.0.1/' });
  assert.equal(blocked.status, 502);
  assert.deepEqual((await blocked.json()).error, { code: 'curio.preview_failed', detail: { reason: 'blocked' } });
  const PV = await import(W + '/api/previews.js');
  const ctx = (fetchImpl) => ({ request: new Request(ORIGIN + '/curio/api/previews', { method: 'POST', headers: { Origin: ORIGIN }, body: JSON.stringify({ url: 'https://ok.example/' }) }), fetchImpl });
  const h = await PV.onRequestPost(ctx(async () => new Response('nope', { status: 404 })));
  assert.deepEqual((await h.json()).error, { code: 'curio.preview_failed', detail: { reason: 'http_404' } });
  const ok = await PV.onRequestPost(ctx(async () => new Response('<title>T</title><meta name="description" content="D">', { headers: { 'Content-Type': 'text/html' } })));
  assert.equal(ok.status, 200);
  const d = (await ok.json()).data;
  assert.equal(d.url, 'https://ok.example/');
  assert.equal(d.title, 'T');
  assert.equal(d.desc, 'D');
});

/* ================= 迁移 / 配置 ================= */
