// 游戏接口（space/workers/atlas/src/games，公开地址 /games/api/*；路径、信封、错误码、分页按 API 契约 A4 games，Gray 2026-12-09 定）：
// - 路由表与 src/games/api 接口文件一一对应（`:id` ↔ `[id]`）；访问表快照（product 都是 games）
// - 信封：成功 {ok, data, page?}，失败 {ok:false, error:{code, detail?}}；守卫、404 / 405 也回信封；封面图不套信封
// - 档：列表 / 封面 / me 公开；写访客 401 common.unauthorized、非同源 403 common.origin_denied、没组 / 只有 music-use 403 common.forbidden；
//   styrigx（默认组含 games-manage）、root 能写；删一款不走 sudo 票
// - list：pos、id 升序，limit 默认 50、上限 200，cursor 不透明；没有 games-use 的拿不到私密游戏、私密封面 404
// - 写只回这一条：POST 201、PATCH 改后的、DELETE {id}（连 R2 封面）、reorder {ids}；id 一律字符串；没有 device_id、时间、pos
// - 错误码：common.bad_params（detail.field）、common.not_found、games.limit_reached、games.order_mismatch、common.too_large、common.unsupported_type
// - 封面：只收 webp / jpeg / png（看字节）、≤ 3 MB；换封面删旧的；private, no-cache + ETag，304 排在可见性之后；换封面换 ETag
// SQL 用 node:sqlite 真跑（CI 用 Node 22）。运行：node --test tests/workers/atlas/games.test.mjs
import { migratedDb } from './_atlas-d1.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { whoAuth } from '../_v6who.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const SRC = REPO + '/space/workers/atlas/src';
const worker = (await import(SRC + '/curio/app.js')).default;
const GR = await import(SRC + '/games/routes.js');
const GS = await import(SRC + '/games/api/_store.js');

function makeD1(db = migratedDb()) {
  const isRead = (sql) => /^\s*SELECT/i.test(sql);
  const runIt = (sql, args) => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; };
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    run: async () => runIt(sql, args),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async () => db.prepare(sql).get(...args) || null,
    _exec: () => (isRead(sql) ? { results: db.prepare(sql).all(...args) } : runIt(sql, args)),
  });
  return {
    raw: db,
    prepare: (sql) => stmt(sql),
    batch: async (list) => {
      db.exec('BEGIN');
      try { const out = list.map((s) => s._exec()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
}
function makeR2() {
  const m = new Map();
  return {
    m,
    async put(key, value, opt = {}) { m.set(key, { bytes: new Uint8Array(value), httpMetadata: opt.httpMetadata || {} }); },
    async get(key) { const o = m.get(key); return o ? { body: o.bytes, httpMetadata: o.httpMetadata } : null; },
    async delete(key) { m.delete(key); },
  };
}
const ORIGIN = 'https://styrigx.com';
/* 网关 v6 替身（../_v6who.mjs）：null 访客、'lock' 有身份没组、'owner' root、'styrigx' 站长（默认组）、'noscope' 只有 music-use */
function call(p, { who = null, db, r2, method = 'GET', body, origin = ORIGIN, type, inm } = {}) {
  const headers = { Cookie: 'sgx-session=x' };
  if (inm) headers['If-None-Match'] = inm;
  if (origin) headers.Origin = origin;
  if (body !== undefined) headers['Content-Type'] = type || 'application/json';
  const b = body === undefined ? undefined : body instanceof Uint8Array || typeof body === 'string' ? body : JSON.stringify(body);
  return worker.fetch(new Request(ORIGIN + p, { method, headers, body: b }), { JANUS: whoAuth(who), D1_FINDS: db, D1_GAMES: db, R2_PHOTOS: r2 }, { waitUntil() {} });
}
const env = () => ({ db: makeD1(), r2: makeR2() });
const json = async (r) => ({ status: r.status, body: await r.json() });
const add = async (e, body, who = 'styrigx') => (await (await call('/games/api/games', { ...e, who, method: 'POST', body })).json()).data;
const W = (e, method, p, body, who = 'styrigx', type) => call('/games/api' + p, { ...e, who, method, body, type });
const list = async (e, who = null, q = '') => (await (await call('/games/api/games' + q, { ...e, who })).json());
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x10, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1]);
const KEYS = ['cover', 'edition', 'id', 'platform', 'private', 'rating', 'review', 'status', 'title'];

/** src/games/api 下的接口文件 → 路由表路径（[id] ↔ :id；下划线开头的不是接口） */
function apiFiles(dir = SRC + '/games/api', base = '/api') {
  const out = [];
  for (const n of readdirSync(dir)) {
    if (n.startsWith('_')) continue;
    const full = dir + '/' + n;
    const seg = n.replace(/\.js$/, '').replace(/^\[(\w+)\]$/, ':$1');
    if (statSync(full).isDirectory()) out.push(...apiFiles(full, base + '/' + seg));
    else if (n.endsWith('.js')) out.push(base + '/' + seg);
  }
  return out.sort();
}

test('路由表与 src/games/api 接口文件一一对应；访问表快照（product 都是 games）', () => {
  assert.deepEqual([...GR.API_ROUTES.keys()].sort(), apiFiles());
  assert.deepEqual(GR.ROUTE_ACCESS.map((r) => r.method + ' ' + r.path + ' → ' + r.access + ' · ' + r.product), [
    'GET /api/me → public · games',
    'GET /api/games → public · games',
    'POST /api/games → entry · games',
    'POST /api/games/reorder → entry · games',
    'PATCH /api/games/:id → entry · games',
    'DELETE /api/games/:id → entry · games',
    'GET /api/games/:id/cover → public · games',
    'PUT /api/games/:id/cover → entry · games',
    'DELETE /api/games/:id/cover → entry · games',
  ]);
  for (const r of GR.ROUTE_ACCESS) assert.ok(GR.API_ROUTES.has(r.path), r.path);
  for (const [p, mod] of GR.API_ROUTES) {
    for (const k of Object.keys(mod)) {
      const m = /^onRequest(Get|Post|Put|Patch|Delete|Head)$/.exec(k);
      if (m) assert.ok(GR.ROUTE_ACCESS.some((r) => r.path === p && r.method === m[1].toUpperCase()), p + ' ' + m[1]);
    }
  }
  assert.equal(GR.accessOf('GET', '/api/games/'), 'public');
  assert.equal(GR.accessOf('GET', '/api/games/7/cover'), 'public');
  assert.equal(GR.accessOf('GET', '/api/games/7'), 'entry', '没有单条 GET');
  assert.equal(GR.accessOf('POST', '/api/games/reorder'), 'entry');
  assert.deepEqual(GR.matchRoute('/api/games/reorder'), { pattern: '/api/games/reorder', params: {} }, '字面路径优先');
  assert.equal(GR.accessOf('GET', '/api/cover'), 'entry', '旧 /api/cover 不在表里');
});

test('档：读公开；写访客 401、非同源 403、没组 / 只有 music-use 403（信封）；styrigx 与 root 能写；别的产品的接口与旧路径不能从 /games 前缀走', async () => {
  const e = env();
  assert.equal((await call('/games/api/games', e)).status, 200);
  const body = { title: 'Hades' };
  assert.deepEqual(await json(await call('/games/api/games', { ...e, method: 'POST', body })), { status: 401, body: { ok: false, error: { code: 'common.unauthorized' } } });
  assert.deepEqual(await json(await call('/games/api/games', { ...e, who: 'styrigx', method: 'POST', body, origin: 'https://evil.com' })), { status: 403, body: { ok: false, error: { code: 'common.origin_denied' } } });
  for (const who of ['lock', 'noscope']) {
    assert.deepEqual(await json(await W(e, 'POST', '/games', body, who)), { status: 403, body: { ok: false, error: { code: 'common.forbidden' } } }, who);
  }
  assert.equal((await W(e, 'POST', '/games', body)).status, 201, 'styrigx 默认组含 games-manage');
  assert.equal((await W(e, 'POST', '/games', { title: 'Celeste' }, 'owner')).status, 201, 'root');
  assert.equal((await W(e, 'PUT', '/games/1/cover', WEBP, 'noscope', 'image/webp')).status, 403);
  assert.equal((await call('/games/api/games/1/cover', { ...e, method: 'DELETE' })).status, 401);
  assert.equal((await call('/games/api/games/1', { ...e, method: 'DELETE' })).status, 401);
  assert.equal((await W(e, 'DELETE', '/games/1')).status, 200, '删一款不走 sudo 票');
  for (const [m, p] of [['GET', '/games/api/cover?id=1'], ['POST', '/games/api/cover?id=1'], ['DELETE', '/games/api/cover?id=1'], ['GET', '/games/api/items'], ['GET', '/games/api/links'], ['GET', '/games/api/nope'], ['GET', '/games/api/games/2']]) {
    const r = await call(p, { ...e, method: m });
    assert.equal(r.status, 401, m + ' ' + p);
    assert.deepEqual(await r.json(), { ok: false, error: { code: 'common.unauthorized' } }, m + ' ' + p);
    assert.equal((await call(p, { ...e, who: 'owner', method: m })).status, 401, m + ' ' + p + '（账号路由表里没有）');
  }
  assert.deepEqual(await json(await W(e, 'PUT', '/games', { title: 'x' })), { status: 401, body: { ok: false, error: { code: 'common.unauthorized' } } }, '表外方法 = entry，账号路由表里也没有');
});

test('me：{use, manage} 按 games-use / games-manage 分开问；没有身份两样都是 false', async () => {
  const e = env();
  for (const [who, want] of [[null, { use: false, manage: false }], ['lock', { use: false, manage: false }], ['noscope', { use: false, manage: false }], ['styrigx', { use: true, manage: true }], ['owner', { use: true, manage: true }]]) {
    assert.deepEqual(await (await call('/games/api/me', { ...e, who })).json(), { ok: true, data: want }, String(who));
  }
  assert.equal((await call('/games/api/me', { ...e, method: 'POST', who: 'owner', body: {} })).status, 401);
});

test('增改删、重排：写只回这一条（POST 201）；id 字符串；没有 device_id / 时间 / pos；字段校验与错误码', async () => {
  const e = env();
  let r = await json(await W(e, 'POST', '/games', { title: '塞尔达', platform: 'Switch', status: 'playing', device_id: 77 }));
  assert.equal(r.status, 201);
  assert.equal(r.body.ok, true);
  assert.deepEqual(Object.keys(r.body.data).sort(), KEYS);
  const zelda = r.body.data;
  assert.equal(typeof zelda.id, 'string');
  assert.deepEqual(zelda, { id: zelda.id, title: '塞尔达', platform: 'Switch', edition: '', status: 'playing', rating: 0, review: '', cover: false, private: false });
  assert.equal(e.db.raw.prepare('SELECT device_id FROM games WHERE id = ?').get(Number(zelda.id)).device_id, 0, '带 device_id 忽略，库里不写');
  const hades = await add(e, { title: 'Hades', status: 'done', rating: 5 });
  /* reorder：字符串 ids，回 {ids} */
  r = await json(await W(e, 'POST', '/games/reorder', { ids: [hades.id, zelda.id] }));
  assert.deepEqual(r, { status: 200, body: { ok: true, data: { ids: [hades.id, zelda.id] } } });
  assert.deepEqual((await list(e)).data.map((g) => g.title), ['Hades', '塞尔达']);
  assert.deepEqual(await json(await W(e, 'POST', '/games/reorder', { ids: [zelda.id] })), { status: 409, body: { ok: false, error: { code: 'games.order_mismatch' } } });
  assert.deepEqual(await json(await W(e, 'POST', '/games/reorder', { ids: [Number(hades.id), Number(zelda.id)] })), { status: 400, body: { ok: false, error: { code: 'common.bad_params', detail: { field: 'ids' } } } }, 'ids 要字符串');
  assert.equal((await W(e, 'POST', '/games/reorder', { ids: [hades.id, hades.id] })).status, 400, '重复');
  /* PATCH：只改给了的，回改后的这一条 */
  r = await json(await W(e, 'PATCH', '/games/' + zelda.id, { status: 'done', review: 'a\r\nb\u0007' }));
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.data, { ...zelda, status: 'done', review: 'a\nb' });
  assert.deepEqual(await json(await W(e, 'PATCH', '/games/' + zelda.id, { device_id: 3 })), { status: 400, body: { ok: false, error: { code: 'common.bad_params' } } }, '只带不认识的字段 = 没有要改的');
  assert.deepEqual(await json(await W(e, 'PATCH', '/games/999', { status: 'done' })), { status: 404, body: { ok: false, error: { code: 'common.not_found' } } });
  assert.deepEqual(await json(await W(e, 'PATCH', '/games/abc', { status: 'done' })), { status: 400, body: { ok: false, error: { code: 'common.bad_params', detail: { field: 'id' } } } });
  assert.equal((await W(e, 'PATCH', '/games/' + zelda.id, '{nope')).status, 400);
  /* 字段校验 → common.bad_params + detail.field */
  for (const [b, field] of [[{}, 'title'], [{ title: '  ' }, 'title'], [{ title: 'x', status: 'beaten' }, 'status'], [{ title: 'x', rating: 6 }, 'rating'], [{ title: 'x', rating: 1.5 }, 'rating']]) {
    assert.deepEqual(await json(await W(e, 'POST', '/games', b)), { status: 400, body: { ok: false, error: { code: 'common.bad_params', detail: { field } } } }, JSON.stringify(b));
  }
  r = await json(await W(e, 'POST', '/games', { title: 'Zel\nda ' + 'x'.repeat(100), platform: 'p'.repeat(200), private: true }));
  assert.equal(r.body.data.title.length, 80);
  assert.equal(r.body.data.title.startsWith('Zel da'), true);
  assert.equal(r.body.data.platform.length, 120);
  assert.equal(r.body.data.private, true);
  /* DELETE → {id}；再删 404 */
  assert.deepEqual(await json(await W(e, 'DELETE', '/games/' + r.body.data.id)), { status: 200, body: { ok: true, data: { id: r.body.data.id } } });
  assert.equal((await W(e, 'DELETE', '/games/' + r.body.data.id)).status, 404);
  assert.deepEqual(await json(await W(e, 'GET', '/games/' + hades.id + '/nope')), { status: 401, body: { ok: false, error: { code: 'common.unauthorized' } } });
});

test('上限：满 2000 个再加 409 games.limit_reached', async () => {
  const e = env();
  const ins = e.db.raw.prepare("INSERT INTO games (title, pos) VALUES ('g', ?)");
  for (let i = 0; i < GS.GAME_LIMITS.games; i++) ins.run(i);
  assert.deepEqual(await json(await W(e, 'POST', '/games', { title: 'one more' })), { status: 409, body: { ok: false, error: { code: 'games.limit_reached', detail: { limit: 2000 } } } });
});

test('list：pos、id 升序分页（limit 默认 50、上限 200，cursor 不透明）；私密游戏只给 games-use', async () => {
  const e = env();
  const ins = e.db.raw.prepare('INSERT INTO games (title, pos, private) VALUES (?, ?, ?)');
  for (let i = 0; i < 130; i++) ins.run('g' + i, i < 5 ? 0 : i, i % 10 === 3 ? 1 : 0);
  let j = await list(e, 'styrigx');
  assert.equal(j.data.length, 50);
  assert.equal(typeof j.page.next_cursor, 'string');
  const seen = [...j.data];
  while (j.page.next_cursor) { j = await list(e, 'styrigx', '?limit=50&cursor=' + encodeURIComponent(j.page.next_cursor)); seen.push(...j.data); }
  assert.equal(seen.length, 130);
  assert.deepEqual(seen.map((g) => g.title), Array.from({ length: 130 }, (_, i) => 'g' + i), 'pos 一样按 id');
  assert.ok(seen.every((g) => typeof g.id === 'string' && !('device_id' in g) && !('pos' in g) && !('created_at' in g)));
  const pub = [];
  let q = '?limit=200';
  for (;;) { const p = await list(e, null, q); pub.push(...p.data); if (!p.page.next_cursor) break; q = '?limit=200&cursor=' + p.page.next_cursor; }
  assert.equal(pub.length, 117, '访客拿不到私密的 13 个');
  for (const who of ['lock', 'noscope']) assert.equal((await list(e, who, '?limit=200')).data.length, 117, who);
  for (const bad of ['?limit=0', '?limit=201', '?limit=x']) assert.deepEqual(await list(e, null, bad), { ok: false, error: { code: 'common.bad_params', detail: { field: 'limit' } } }, bad);
  assert.deepEqual(await list(e, null, '?cursor=@@'), { ok: false, error: { code: 'common.bad_params', detail: { field: 'cursor' } } });
  assert.deepEqual(await list(env(), null), { ok: true, data: [], page: { next_cursor: null } });
});

test('私密封面：没有 games-use 的 404（同不存在）；删游戏连封面一起删', async () => {
  const e = env();
  const pub = (await add(e, { title: '公开游戏' })).id;
  const sec = (await add(e, { title: '私密游戏', private: true })).id;
  assert.deepEqual(await json(await call('/games/api/games/0/cover', e)), { status: 400, body: { ok: false, error: { code: 'common.bad_params', detail: { field: 'id' } } } });
  assert.deepEqual(await json(await call(`/games/api/games/${pub}/cover`, e)), { status: 404, body: { ok: false, error: { code: 'common.not_found' } } }, '没封面');
  for (const id of [pub, sec]) {
    const r = await json(await W(e, 'PUT', `/games/${id}/cover`, WEBP, 'styrigx', 'image/webp'));
    assert.equal(r.status, 200, id);
    assert.equal(r.body.data.id, id);
    assert.equal(r.body.data.cover, true);
  }
  assert.ok([...e.r2.m.keys()].every((k) => k.startsWith('photos/game/')), '同一个前缀（照片清扫只扫 photos/game/、认 games.cover）');
  assert.equal((await call(`/games/api/games/${pub}/cover`, e)).status, 200);
  for (const who of [null, 'noscope']) {
    assert.deepEqual(await json(await call(`/games/api/games/${sec}/cover`, { ...e, who })), { status: 404, body: { ok: false, error: { code: 'common.not_found' } } }, String(who));
  }
  assert.equal((await call(`/games/api/games/${sec}/cover`, { ...e, who: 'styrigx' })).status, 200);
  const before = e.r2.m.size;
  assert.equal((await W(e, 'DELETE', '/games/' + sec)).status, 200);
  assert.equal(e.r2.m.size, before - 1, '删游戏连 R2 封面');
});

test('封面 PUT / DELETE：只收 webp / jpeg / png、≤ 3 MB；换封面删旧的；回这一条游戏', async () => {
  const e = env();
  const id = (await add(e, { title: 'Hades' })).id;
  const up = (i, body, type = 'image/webp') => W(e, 'PUT', `/games/${i}/cover`, body, 'styrigx', type);
  assert.deepEqual(await json(await up(id, new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/svg+xml')), { status: 415, body: { ok: false, error: { code: 'common.unsupported_type' } } });
  assert.deepEqual(await json(await up(id, new Uint8Array(GS.GAME_LIMITS.coverBytes + 1))), { status: 413, body: { ok: false, error: { code: 'common.too_large' } } });
  assert.equal((await up(999, WEBP)).status, 404);
  assert.equal((await up(id, WEBP)).status, 200);
  assert.equal(e.r2.m.size, 1);
  const first = [...e.r2.m.keys()][0];
  assert.match(first, new RegExp('^photos/game/' + id + '-\\d+\\.webp$'));
  await new Promise((r) => setTimeout(r, 2));
  assert.equal((await up(id, JPEG, 'image/jpeg')).status, 200);
  assert.equal(e.r2.m.size, 1, '旧封面删了');
  assert.ok(!e.r2.m.has(first));
  const g = await call(`/games/api/games/${id}/cover`, { ...e, who: 'lock' });
  assert.equal(g.status, 200);
  assert.equal(g.headers.get('Content-Type'), 'image/jpeg');
  assert.equal((await list(e)).data[0].cover, true);
  const d = await json(await W(e, 'DELETE', `/games/${id}/cover`));
  assert.equal(d.status, 200);
  assert.deepEqual(d.body.data, { id, title: 'Hades', platform: '', edition: '', status: 'want', rating: 0, review: '', cover: false, private: false });
  assert.equal(e.r2.m.size, 0);
  assert.equal((await list(e)).data[0].cover, false);
  assert.equal((await W(e, 'DELETE', '/games/999/cover')).status, 404);
  /* R2 写失败 → 503 common.unavailable（detail.reason storage） */
  e.r2.put = async () => { throw new Error('down'); };
  const f = await up(id, WEBP);
  assert.equal(f.status, 503);
  assert.deepEqual(await f.json(), { ok: false, error: { code: 'common.unavailable', detail: { reason: 'storage' } } });
});

test('封面 GET：private, no-cache + ETag；304 排在可见性之后；换封面换 ETag', async () => {
  const e = env();
  const id = (await add(e, { title: 'Hades' })).id;
  const pid = (await add(e, { title: '私', private: true })).id;
  const up = (i) => W(e, 'PUT', `/games/${i}/cover`, WEBP, 'styrigx', 'image/webp');
  assert.equal((await up(id)).status, 200);
  assert.equal((await up(pid)).status, 200);
  const g = await call(`/games/api/games/${id}/cover`, { ...e, who: 'lock' });
  assert.equal(g.status, 200);
  assert.equal(g.headers.get('Cache-Control'), 'private, no-cache');
  assert.equal(g.headers.get('Vary'), 'Cookie');
  const etag = g.headers.get('ETag');
  assert.match(etag || '', /^"[0-9a-f]{32}"$/);
  assert.doesNotMatch(etag, /photos|game/, 'ETag 不露 R2 key');
  let reads = 0;
  const realGet = e.r2.get;
  e.r2.get = async (k) => { reads++; return realGet(k); };
  const nm = await call(`/games/api/games/${id}/cover`, { ...e, who: 'lock', inm: etag });
  assert.equal(nm.status, 304);
  assert.equal(nm.headers.get('ETag'), etag);
  assert.equal(reads, 0, '304 不读 R2');
  e.r2.get = realGet;
  assert.equal((await call(`/games/api/games/${id}/cover`, { ...e, inm: etag })).status, 304);
  const pe = (await call(`/games/api/games/${pid}/cover`, { ...e, who: 'styrigx' })).headers.get('ETag');
  assert.equal((await call(`/games/api/games/${pid}/cover`, { ...e, who: 'lock', inm: pe })).status, 404);
  assert.equal((await call(`/games/api/games/${pid}/cover`, { ...e, who: 'styrigx', inm: pe })).status, 304);
  await new Promise((r) => setTimeout(r, 2));
  assert.equal((await up(id)).status, 200);
  const after = await call(`/games/api/games/${id}/cover`, { ...e, who: 'lock', inm: etag });
  assert.equal(after.status, 200);
  assert.notEqual(after.headers.get('ETag'), etag);
});

test('表外方法、旧 /curio/api/items、/curio/api/photo 不在表里（401）', async () => {
  const e = env();
  const r = await call('/games/api/me', { ...e, who: 'owner', method: 'PUT', body: {} });
  assert.equal(r.status, 401, 'PUT /api/me 不在访问表 = entry，账号路由表里也没有');
  for (const [m, p] of [['GET', '/curio/api/items'], ['POST', '/curio/api/items'], ['GET', '/curio/api/photo?kind=game&id=1']]) {
    assert.equal((await call(p, { ...e, who: 'owner', method: m, body: m === 'POST' ? { title: 'x' } : undefined })).status, 401, m + ' ' + p);
  }
});
