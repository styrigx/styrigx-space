// 写入冻结开关（命名设计稿 0c，M1；space/workers/atlas/src/common/freeze.js）：
// - secret ATLAS_WRITE_FREEZE 不为空 = 冻结：Atlas 接口除 GET/HEAD 外一律 503 frozen + Retry-After，不进产品、不碰库；
//   每小时任务（HourlyJob.run / scheduled）整轮跳过；会顺手写库 / 写桶的读接口（今日一句、图标缓存）改成只读
// - 没设或为空：行为和没有这个开关时一样（同一批请求、同一个起始库，响应和库的终态逐项相同）
// 运行：node --test tests/workers/atlas/write-freeze.test.mjs
import '../account/_cf-workers.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { whoAuth } from '../_v6who.mjs';
import { migratedDb } from './_atlas-d1.mjs';

const A = new URL('../../../space/workers/atlas/src/', import.meta.url);
const app = await import(new URL('app.js', A).href);
const worker = app.default;
const F = await import(new URL('common/freeze.js', A).href);
const { HourlyJob } = await import(new URL('rpc/hourly-job.js', A).href);
const DR = await import(new URL('rpc/daymark-reader.js', A).href);
const I = await import(new URL('curio/api/links/[id]/icon.js', A).href);

const ORIGIN = 'https://styrigx.com';
const CTX = { waitUntil() {} };
const req = (p, init = {}) => new Request(ORIGIN + p, init);

function makeD1(db, log) {
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    run: async () => { log.push(sql); const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async () => db.prepare(sql).get(...args) || null,
    raw: async () => db.prepare(sql).all(...args).map((r) => Object.values(r)),
    _exec: () => { log.push(sql); return { meta: { changes: Number(db.prepare(sql).run(...args).changes) } }; },
  });
  return {
    prepare: (sql) => stmt(sql),
    exec: async (sql) => { log.push(sql); db.exec(sql); return { count: 1 }; },
    batch: async (list) => {
      db.exec('BEGIN');
      try { const out = list.map((s) => s._exec()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
}
function makeR2(log) {
  const m = new Map();
  return {
    m,
    async get(k) { return m.has(k) ? { body: m.get(k).body, customMetadata: m.get(k).customMetadata || {}, httpMetadata: {}, uploaded: new Date(0), etag: 'e', size: 1 } : null; },
    async put(k, body, o = {}) { log.push('r2.put ' + k); m.set(k, { body, customMetadata: o.customMetadata }); return { etag: 'e', uploaded: new Date(0) }; },
    async delete(k) { log.push('r2.delete ' + k); m.delete(k); },
    async list() { return { objects: [], truncated: false }; },
  };
}
/** Atlas 的 env；freeze 为 undefined 时不放这个键 */
function atlasEnv({ who = null, freeze } = {}) {
  const db = migratedDb();
  const log = [];
  const d1 = makeD1(db, log);
  const r2 = makeR2(log);
  const kv = new Map();
  const env = {
    JANUS: whoAuth(who),
    D1_FINDS: d1, D1_GAMES: d1, D1_MUSIC: d1, D1_QUOTES: d1, D1_BOOKS: d1,
    R2_PHOTOS: r2, R2_MUSIC: r2, R2_BOOKS: r2,
    KV_SEARCH_INDEX: { async get(k) { return kv.has(k) ? kv.get(k) : null; }, async put(k, v) { log.push('kv.put ' + k); kv.set(k, v); } },
  };
  if (freeze !== undefined) env.ATLAS_WRITE_FREEZE = freeze;
  return { db, env, log, kv, r2 };
}
/** 碰任何绑定就抛：证明冻结时请求没进产品 */
function untouchable(freeze) {
  return new Proxy({ ATLAS_WRITE_FREEZE: freeze }, {
    get(t, k) { if (k in t || typeof k === 'symbol' || k === 'then') return t[k]; throw new Error('touched env.' + String(k)); },
  });
}

test('isFrozen：只认非空字符串；没设、空串、空白、非字符串都不冻结', () => {
  assert.equal(F.isFrozen(undefined), false);
  assert.equal(F.isFrozen({}), false);
  assert.equal(F.isFrozen({ ATLAS_WRITE_FREEZE: '' }), false);
  assert.equal(F.isFrozen({ ATLAS_WRITE_FREEZE: '   ' }), false);
  assert.equal(F.isFrozen({ ATLAS_WRITE_FREEZE: 1 }), false);
  assert.equal(F.isFrozen({ ATLAS_WRITE_FREEZE: '1' }), true);
  assert.equal(F.isFrozen({ ATLAS_WRITE_FREEZE: 'on' }), true);
});

test('冻结：五个产品前缀的非 GET/HEAD 一律 503 + Retry-After（书库、奇趣、日刻 common.unavailable 信封，其余旧形状 frozen），不进产品、不碰任何绑定', async () => {
  const env = untouchable('1');
  const paths = ['/curio/api/links', '/curio/api/links/import', '/daymark/api/quotes', '/daymark/api/today', '/music/api/music-play',
    '/music/api/music-upload', '/games/api/games', '/book/api/uploads', '/book/api/books/x/progress'];
  for (const p of paths) {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
      const r = await worker.fetch(req(p, { method, headers: { Origin: ORIGIN } }), env, CTX);
      assert.equal(r.status, 503, method + ' ' + p);
      assert.equal(r.headers.get('Retry-After'), String(F.FREEZE_RETRY_AFTER));
      assert.equal(r.headers.get('X-Atlas-Runtime'), 'worker');
      if (p.startsWith('/book/') || p.startsWith('/curio/') || p.startsWith('/daymark/')) {
        /* API 契约 A4 book、curio、daymark：已套信封 → common.unavailable，detail.reason 'write_freeze' */
        assert.equal(r.headers.get('Cache-Control'), 'private, no-store');
        assert.deepEqual(await r.json(), { ok: false, error: { code: 'common.unavailable', detail: { reason: 'write_freeze', retry_after_ms: F.FREEZE_RETRY_AFTER * 1000 } } });
      } else {
        assert.equal(r.headers.get('Cache-Control'), 'no-store');
        assert.deepEqual(await r.json(), { ok: false, error: 'frozen', retryAfter: F.FREEZE_RETRY_AFTER });
      }
    }
  }
  /* 不是 Atlas 的路径照旧 404，不因冻结变 503 */
  assert.equal((await worker.fetch(req('/nope', { method: 'POST' }), env, CTX)).status, 404);
});

test('冻结：GET / HEAD 照常放行（读接口不受影响）', async () => {
  const { env, db } = atlasEnv({ freeze: '1' });
  db.exec("INSERT INTO quotes (id, text, trans, author, source, visibility, note) VALUES ('q1', '公开一句', '', '', '', 'public', '')");
  const r = await worker.fetch(req('/daymark/api/today'), env, CTX);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).data.quote.id, 'q1');
  const h = await worker.fetch(req('/daymark/api/today', { method: 'HEAD' }), env, CTX);
  assert.notEqual(h.status, 503);
});

test('冻结：每小时任务整轮跳过——HourlyJob.run 和 scheduled 都不读不写', async () => {
  const env = untouchable('1');
  assert.deepEqual(await new HourlyJob({}, env).run(Date.UTC(2026, 10, 14, 3)), { ok: true, curio: true, daymark: true });
  assert.deepEqual(await app.runHourly(env, Date.now()), { curio: true, daymark: true, frozen: true });
  await worker.scheduled({ scheduledTime: Date.now() }, env, CTX);
  /* 对照：不冻结时同一轮会去碰绑定（证明上面是真跳过） */
  const touched = [];
  const spy = new Proxy({ ATLAS_WRITE_FREEZE: '' }, { get(t, k) { if (typeof k === 'string' && !(k in t) && k !== 'then') touched.push(k); return t[k]; } });
  const r = await app.runHourly(spy, Date.now());
  assert.equal(r.frozen, undefined);
  assert.ok(touched.length > 0, '不冻结时读了绑定');
});

test('冻结：今日一句（GET /daymark/api/today、DaymarkReader）照常挑，但不写 daily_pick', async () => {
  const { env, db, log } = atlasEnv({ freeze: '1' });
  db.exec("INSERT INTO quotes (id, text, trans, author, source, visibility, note) VALUES ('q1', '公开一句', '', '', '', 'public', '')");
  const r = await DR.todayPick(env);
  assert.equal(r.quote.id, 'q1');
  const g = await (await worker.fetch(req('/daymark/api/today'), env, CTX)).json();
  assert.equal(g.data.quote.id, 'q1');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM daily_pick').get().n, 0);
  assert.deepEqual(log, []);
  /* 对照：不冻结会锁住这一天 */
  const u = atlasEnv();
  u.db.exec("INSERT INTO quotes (id, text, trans, author, source, visibility, note) VALUES ('q1', '公开一句', '', '', '', 'public', '')");
  await DR.todayPick(u.env);
  assert.equal(u.db.prepare('SELECT COUNT(*) AS n FROM daily_pick').get().n, 1);
});

test('冻结：图标照常现抓现回，但不写 R2 缓存、不记 miss', async () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const run = async (freeze) => {
    const s = atlasEnv({ who: 'owner', freeze });
    s.db.exec("INSERT INTO cats (name_zh, name_en, private, pos, created_at) VALUES ('x', 'x', 0, 0, 0)");
    s.db.exec("INSERT INTO links (cat_id, url, name_zh, private, pos, created_at, updated_at) VALUES (1, 'https://site.example/a', 'A', 0, 0, 0, 0), (1, 'https://none.example/', 'N', 0, 0, 0, 0)");
    const fetchImpl = async (url) => url === 'https://site.example/favicon.ico'
      ? new Response(PNG, { headers: { 'Content-Type': 'application/octet-stream' } })
      : new Response('nope', { status: 404 });
    const get = (id) => I.onRequestGet({ request: req('/curio/api/links/' + id + '/icon', { headers: { Cookie: 'sgx-session=x' } }), params: { id: String(id) }, env: s.env, fetchImpl, waitUntil() {} });
    const hit = await get(1);
    const miss = await get(2);
    return { s, hit, miss };
  };
  const f = await run('1');
  assert.equal(f.hit.status, 200);
  assert.deepEqual(new Uint8Array(await f.hit.arrayBuffer()), PNG);
  assert.equal(f.miss.status, 404);
  assert.deepEqual(f.s.log, [], '冻结时 R2 一次都不写');
  const u = await run(undefined);
  assert.equal(u.hit.status, 200);
  assert.equal(u.miss.status, 404);
  assert.deepEqual(u.s.log.filter((x) => x.startsWith('r2.put')).length, 2, '对照：不冻结时存图、记 miss');
});

test('没设 secret / 设成空串：同一批请求与每小时任务，响应和库、桶、KV 的终态与没有开关时逐项相同', async () => {
  const script = async (freeze) => {
    const s = atlasEnv({ who: 'owner', freeze });
    s.db.exec("INSERT INTO quotes (id, text, trans, author, source, visibility, note) VALUES ('q1', '公开一句', '', '', '', 'public', '')");
    const out = [];
    const send = async (p, init) => {
      const r = await worker.fetch(req(p, init), s.env, CTX);
      out.push([p, init && init.method || 'GET', r.status, (await r.text()).replace(/"(created_at|updated_at)":"[^"]*"/g, '"$1":0')]);
    };
    const post = (p, body) => ({ method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json', Cookie: 'sgx-session=x' }, body: JSON.stringify(body) });
    await send('/curio/api/categories', post('/curio/api/categories', { name: 'x' }));
    await send('/curio/api/links', post('/curio/api/links', { category_id: '1', url: 'https://a.example/', name: 'A' }));
    await send('/daymark/api/today');
    await send('/curio/api/links');
    out.push(['hourly', await new HourlyJob({}, s.env).run(Date.UTC(2026, 10, 14, 3))]);
    const dump = (t) => JSON.stringify(s.db.prepare('SELECT * FROM ' + t).all()).replace(/"(created_at|updated_at|set_at)":\d+/g, '"$1":0');
    out.push(['db', ['cats', 'links', 'daily_pick'].map(dump)]);
    out.push(['kv', [...s.kv.keys()].sort()]);
    out.push(['writes', s.log.length > 0]);
    return out;
  };
  const base = await script(undefined);
  assert.equal(base.find((x) => x[0] === 'writes')[1], true, '基准里确实有写入');
  assert.deepEqual(await script(''), base, '空串');
  assert.deepEqual(await script('  '), base, '空白');
});
