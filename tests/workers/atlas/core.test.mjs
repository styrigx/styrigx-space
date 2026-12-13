// styrigx-atlas（space/workers/atlas，Atlas 后端合并 PR1，2026-11-14）：
// - 旧 space/workers/curio-core、space/workers/daymark-core 2026-11-14 下线后删目录；两边业务用例迁到本目录 curio*.test.mjs / daymark*.test.mjs
// - 分流：/curio/api/* 交奇趣、/daymark/api/* 交日刻、其他 404；两边真跑在同一个 SQLite 库上（同一个 D1）
// - 迁移账本 0001–0004 跑完的表清单 == space/workers/atlas/README.md「现状表」；代码不建表
// - HourlyJob：先奇趣后日刻，一边失败不拖另一边
// - wrangler.toml：挂 /curio/api/*、/daymark/api/*，不开 workers.dev、无 Cron；绑定名沿用旧两个 Worker 的，D1 / R2 各只一个
// 运行：node --test tests/workers/atlas/*.test.mjs（CI 用 Node 22，node:sqlite）
import '../account/_cf-workers.mjs'; /* cloudflare:workers 替身：日刻 index.js 再导出 HourlyJob、rpc/* 用 WorkerEntrypoint */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { whoAuth } from '../_v6who.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const A = REPO + '/space/workers/atlas';
const app = await import(A + '/src/app.js');
const worker = app.default;
const { HourlyJob } = await import(A + '/src/rpc/hourly-job.js');
const DR = await import(A + '/src/rpc/daymark-reader.js');

/** 按迁移文件建库，返回 { 表名: 建表语句 }（只看表和索引，去掉 sqlite 内部表） */
function schemaOf(files) {
  const db = new DatabaseSync(':memory:');
  for (const f of files) db.exec(readFileSync(f, 'utf8'));
  const rows = db.prepare("SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all();
  return Object.fromEntries(rows.map((r) => [r.type + ' ' + r.name, String(r.sql).replace(/\s+/g, ' ').replace(/IF NOT EXISTS /g, '').replace(/\( /g, '(').replace(/ (?=[),])/g, '')]));
}
const mig = (w) => readdirSync(REPO + '/space/workers/' + w + '/migrations').filter((n) => n.endsWith('.sql')).sort().map((n) => REPO + '/space/workers/' + w + '/migrations/' + n);


test('迁移账本：0001_curio + 0002_daymark + 0003_book + 0004_drop_legacy + 0005_daymark_use + 0006_drop_games + 0007_curio_use；空库终态 == README「现状表」；代码不建表', async () => {
  const atlas = mig('atlas');
  assert.deepEqual(atlas.map((f) => path.basename(f)), ['0001_curio.sql', '0002_daymark.sql', '0003_book.sql', '0004_drop_legacy.sql', '0005_daymark_use.sql', '0006_drop_games.sql', '0007_curio_use.sql']);
  /* 0004 只删线上早已手工删掉的两张表（docs/archive/ops/2026-11-23-drop-devices-movies@2026-11-23--2026-11-30.sql（历史）） */
  const drop = readFileSync(atlas[3], 'utf8').split('\n').filter((l) => l.trim() && !l.trim().startsWith('--'));
  assert.deepEqual(drop, ['DROP TABLE IF EXISTS devices;', 'DROP TABLE IF EXISTS movies;']);
  const fresh = schemaOf(atlas);
  const tables = Object.keys(fresh).filter((k) => k.startsWith('table ')).map((k) => k.slice(6)).sort();
  const md = readFileSync(A + '/README.md', 'utf8');
  const sec = md.split(/^#{2,3} /m).find((x) => x.startsWith('现状表'));
  assert.ok(sec, 'README 有「现状表」');
  const listed = sec.split('\n').filter((l) => /^\| `[a-z_]+` \|/.test(l)).map((l) => /^\| `([a-z_]+)`/.exec(l)[1]).sort();
  assert.deepEqual(listed, tables);
  for (const t of ['devices', 'movies']) assert.ok(!tables.includes(t), t);
  /* 0006 删游戏产品（Gray 2026-12-13）：games 表和 games_status 索引都没了；只有 DROP，不碰别的表 */
  assert.deepEqual(readFileSync(atlas[5], 'utf8').split('\n').filter((l) => l.trim() && !l.trim().startsWith('--')), ['DROP INDEX IF EXISTS games_status;', 'DROP TABLE IF EXISTS games;']);
  assert.ok(!tables.includes('games'), 'games 表已删');
  assert.equal(fresh['index games_status'], undefined, 'games_status 索引已删');
  /* 0005 前后台分离 U1（Gray 2026-12-10 批）：quotes、collections 加 use，删 quotes.visibility */
  assert.match(fresh['table quotes'], /\buse INTEGER NOT NULL DEFAULT 0\b/);
  assert.doesNotMatch(fresh['table quotes'], /visibility/);
  assert.match(fresh['table collections'], /\buse INTEGER NOT NULL DEFAULT 0\b/);
  /* 0007 前后台分离 U2（v1.4 §三、§七、§十二）：cats、links 加 use，删 private */
  for (const t of ['cats', 'links']) {
    assert.match(fresh['table ' + t], /\buse INTEGER NOT NULL DEFAULT 0\b/, t);
    assert.doesNotMatch(fresh['table ' + t], /\bprivate\b/, t);
  }
  /* 只有结构，不放数据（0005、0007 的 UPDATE 只改已有行的初值） */
  for (const f of atlas) assert.doesNotMatch(readFileSync(f, 'utf8'), /\bINSERT\b/i, path.basename(f));
  /* 代码不建表 */
  const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(d + '/' + e.name) : e.name.endsWith('.js') ? [d + '/' + e.name] : []);
  for (const f of walk(A + '/src')) assert.doesNotMatch(readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''), /\bCREATE\s+(TABLE|INDEX)\b/i, f);
});

test('0007_curio_use 迁移初值（v1.4 §七：迁完任何人的可见范围不变）：use = NOT private，分类、收藏各自按自己的 private 算；行数不变', () => {
  const files = mig('atlas');
  const db = new DatabaseSync(':memory:');
  for (const f of files.slice(0, 6)) db.exec(readFileSync(f, 'utf8'));
  db.exec("INSERT INTO cats (id, name_zh, name_en, private, pos, created_at) VALUES (1, '公开', '', 0, 0, 0), (2, '私密', '', 1, 1, 0)");
  db.exec("INSERT INTO links (id, cat_id, url, name_zh, private, pos, created_at, updated_at) VALUES " +
    "(11, 1, 'https://a/', 'a', 0, 0, 0, 0), (12, 1, 'https://b/', 'b', 1, 1, 0, 0), (21, 2, 'https://c/', 'c', 0, 0, 0, 0), (22, 2, 'https://d/', 'd', 1, 1, 0, 0)");
  db.exec(readFileSync(files[6], 'utf8'));
  assert.deepEqual(db.prepare('SELECT id, use FROM cats ORDER BY id').all().map((r) => [r.id, r.use]), [[1, 1], [2, 0]]);
  assert.deepEqual(db.prepare('SELECT id, use FROM links ORDER BY id').all().map((r) => [r.id, r.use]), [[11, 1], [12, 0], [21, 1], [22, 0]]);
  /* 访客可见的集合和迁移前（private = 0 且分类 private = 0）一样：只有 11 */
  assert.deepEqual(db.prepare('SELECT l.id FROM links l JOIN cats c ON c.id = l.cat_id WHERE l.use = 1 AND c.use = 1').all().map((r) => r.id), [11]);
  for (const t of ['cats', 'links']) assert.ok(!db.prepare('PRAGMA table_info(' + t + ')').all().some((c) => c.name === 'private'), t + ' 没有 private 列');
});

/** node:sqlite 包成 D1 的样子（同 daymark.test.mjs） */
function makeD1(db) {
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async () => db.prepare(sql).get(...args) || null,
    raw: async () => db.prepare(sql).all(...args).map((r) => Object.values(r)),
    _exec: () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  });
  return {
    prepare: (sql) => stmt(sql),
    exec: async (sql) => { db.exec(sql); return { count: 1 }; },
    batch: async (list) => {
      db.exec('BEGIN');
      try { const out = list.map((s) => s._exec()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
}

/** Atlas 的 env：所有 D1 绑定名指同一个库（线上同一个 D1 styrigx-atlas） */
function atlasEnv(who = null) {
  const db = new DatabaseSync(':memory:');
  for (const f of mig('atlas')) db.exec(readFileSync(f, 'utf8'));
  const d1 = makeD1(db);
  const kv = new Map();
  return {
    db,
    env: {
      JANUS: whoAuth(who),
      D1_FINDS: d1, D1_MUSIC: d1, D1_QUOTES: d1, D1_BOOKS: d1,
      R2_PHOTOS: { async get() { return null; }, async put() {}, async delete() {}, async list() { return { objects: [], truncated: false }; } },
      R2_MUSIC: { async get() { return null; }, async put() {}, async delete() {}, async list() { return { objects: [], truncated: false }; } },
      KV_SEARCH_INDEX: { async get(k) { return kv.has(k) ? kv.get(k) : null; }, async put(k, v) { kv.set(k, v); } },
    },
    kv,
  };
}
const CTX = { waitUntil() {} };
const req = (p, init = {}) => new Request('https://styrigx.com' + p, init);

test('分流：前缀定产品；奇趣、日刻读在同一个库上照常工作，运行标记各自不变，另加 X-Atlas-Runtime', async () => {
  assert.equal(app.productOf('/curio/api/links'), 'curio');
  assert.equal(app.productOf('/daymark/api/today'), 'daymark');
  assert.equal(app.productOf('/music/api/albums'), 'music');
  assert.equal(app.productOf('/games/api/games'), '', '游戏 2026-12-13 删了：/games/api/* 不再是 atlas 的产品');
  assert.equal(app.productOf('/book/api/books'), 'book', '书库');
  for (const p of ['/', '/curio', '/curio/api', '/daymark/x', '/blog/api/x', '/atlas/api/x', '/book', '/book/api', '/book/read/']) assert.equal(app.productOf(p), '', p);

  const { env } = atlasEnv();
  const c = await worker.fetch(req('/curio/api/links'), env, CTX);
  assert.equal(c.status, 200);
  assert.equal(c.headers.get('X-Curio-Runtime'), 'worker');
  assert.equal(c.headers.get('X-Atlas-Runtime'), 'worker', '切换后外部靠这个头认出走了 atlas');
  for (const p of ['/daymark/api/quotes', '/daymark/api/collections', '/daymark/api/days']) {
    const d = await worker.fetch(req(p), env, CTX);
    assert.equal(d.status, 200, p);
    assert.equal(d.headers.get('X-Daymark-Runtime'), 'worker', p);
    assert.equal(d.headers.get('X-Atlas-Runtime'), 'worker', p);
  }
  const m = await worker.fetch(req('/music/api/albums'), env, CTX);
  assert.equal(m.status, 200);
  assert.deepEqual(await m.json(), { ok: true, data: [], page: { next_cursor: null } }, 'A4 music：信封 + 分页');
  for (const [m, p] of [['GET', '/games/api/games'], ['GET', '/games/api/me'], ['POST', '/games/api/games'], ['GET', '/games/api/games/1/cover']]) {
    const g = await worker.fetch(req(p, { method: m }), env, CTX);
    assert.equal(g.status, 404, m + ' ' + p + '：游戏已删，不进任何产品');
    assert.equal(g.headers.get('X-Atlas-Runtime'), 'worker');
    assert.equal(g.headers.get('X-Curio-Runtime'), null, '没有交给 curio/app.js');
    assert.equal((await g.json()).error.code, 'common.not_found');
  }
  const b = await worker.fetch(req('/book/api/books'), env, CTX);
  assert.equal(b.status, 200, '书库：/book/api/books 交给 book/app.js，和别的产品同一个库');
  assert.equal(b.headers.get('X-Book-Runtime'), 'worker');
  assert.equal(b.headers.get('X-Atlas-Runtime'), 'worker');
  assert.deepEqual(await b.json(), { ok: true, data: [], page: { next_cursor: null } }, '上线时书架为空（API 契约 A4 book：信封 + 分页）');
});

test('分流：不是两个产品的路径 404，带 Atlas 运行标记和安全头，不问网关', async () => {
  let asked = 0;
  const env = { JANUS: { async admit() { asked++; return null; } } };
  for (const p of ['/', '/api/links', '/blog/api/x', '/curio/links', '/daymark']) {
    const r = await worker.fetch(req(p), env, CTX);
    assert.equal(r.status, 404, p);
    assert.equal(r.headers.get('X-Atlas-Runtime'), 'worker');
    assert.equal(r.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(r.headers.get('Strict-Transport-Security'), 'max-age=31536000');
    assert.deepEqual(await r.json(), { ok: false, error: { code: 'common.not_found' } });
  }
  assert.equal(asked, 0);
});

test('分流：守卫照旧——写接口访客 401（奇趣、日刻都一样）', async () => {
  const { env } = atlasEnv();
  for (const p of ['/curio/api/links', '/daymark/api/quotes', '/book/api/uploads']) {
    const r = await worker.fetch(req(p, { method: 'POST', headers: { Origin: 'https://styrigx.com', 'Content-Type': 'application/json' }, body: '{}' }), env, CTX);
    assert.equal(r.status, 401, p);
  }
});

test('HourlyJob：一轮写两个产品的搜索索引；一边失败另一边照跑', async () => {
  const { env, kv } = atlasEnv();
  const r = await new HourlyJob({}, env).run(Date.UTC(2026, 10, 14, 3));
  assert.deepEqual(r, { ok: true, curio: true, daymark: true });
  const keys = [...kv.keys()];
  assert.ok(keys.some((k) => k.includes('curio')), keys.join());
  assert.ok(keys.some((k) => k.includes('daymark')), keys.join());

  const bad = atlasEnv();
  const broken = { prepare() { throw new Error('boom'); } };
  bad.env.D1_FINDS = broken; bad.env.D1_MUSIC = broken;
  const r2 = await new HourlyJob({}, bad.env).run(Date.UTC(2026, 10, 14, 3));
  assert.equal(r2.daymark, true);
  assert.ok([...bad.kv.keys()].some((k) => k.includes('daymark')));
});

test('入口：index.js 只接线，导出 default / CurioReader / DaymarkReader / HourlyJob', () => {
  const src = readFileSync(A + '/src/index.js', 'utf8').split('\n').filter((l) => l.startsWith('export')).sort();
  assert.deepEqual(src, [
    "export { CurioReader } from './curio/rpc/reader.js';",
    "export { DaymarkReader } from './rpc/daymark-reader.js';",
    "export { HourlyJob } from './rpc/hourly-job.js';",
    "export { default } from './app.js';",
  ]);
});

/** wrangler.toml 里某类块的 binding = 值 */
function bindings(toml, block) {
  const out = [];
  for (const part of toml.split(/\n(?=\[)/)) {
    if (!part.startsWith('[[' + block + ']]')) continue;
    const kv = Object.fromEntries([...part.matchAll(/^(\w+)\s*=\s*"([^"]*)"/gm)].map((m) => [m[1], m[2]]));
    out.push(kv);
  }
  return out;
}

test('wrangler.toml：挂 /curio/api/*、/daymark/api/*、/music/api/*（music 搬家第 2 步）、/book/api/*（书库）四条路由（/games/api/* 随游戏 2026-12-13 删） / 不开 workers.dev / 无 Cron；绑定名沿用旧两个 Worker 的，D1、R2 各一个叫 styrigx-atlas（命名稿二 0c）', () => {
  const t = readFileSync(A + '/wrangler.toml', 'utf8');
  assert.match(t, /^name = "styrigx-atlas"$/m);
  assert.match(t, /^main = "src\/index.js"$/m);
  assert.match(t, /^workers_dev = false$/m);
  assert.match(t, /^preview_urls = false$/m);
  assert.deepEqual([...t.matchAll(/^pattern = "([^"]+)"$/gm)].map((m) => m[1]), ['styrigx.com/curio/api/*', 'styrigx.com/daymark/api/*', 'styrigx.com/music/api/*', 'styrigx.com/book/api/*']);
  assert.equal([...t.matchAll(/^zone_name = "styrigx\.com"$/gm)].length, 4);
  assert.match(t, /^crons = \[\]$/m);

  /* 绑定名沿用旧两个 Worker 的（业务代码按这些名字取） */
  const want = {
    d1_databases: ['D1_BOOKS', 'D1_FINDS', 'D1_MUSIC', 'D1_QUOTES'], /* D1_DEVICES、D1_MOVIES 奇趣重组 PR 3 删；D1_GAMES 随游戏 2026-12-13 删；D1_BOOKS 书库 */
    r2_buckets: ['R2_BOOKS', 'R2_MUSIC', 'R2_PHOTOS'], services: ['JANUS'], kv_namespaces: ['KV_SEARCH_INDEX'],
  };
  for (const [block, names] of Object.entries(want)) assert.deepEqual(bindings(t, block).map((b) => b.binding).sort(), names, block);
  assert.equal(bindings(t, 'd1_databases').filter((b) => b.migrations_dir).length, 1, 'migrations_dir 只配一次');
  assert.deepEqual([...new Set(bindings(t, 'd1_databases').map((b) => b.database_name))], ['styrigx-atlas']);
  assert.deepEqual([...new Set(bindings(t, 'd1_databases').map((b) => b.database_id))], ['5d86b612-b1a4-4d96-bb61-8abd83c1ed0a']);
  assert.deepEqual([...new Set(bindings(t, 'r2_buckets').map((b) => b.bucket_name))], ['styrigx-atlas']);
  assert.deepEqual(bindings(t, 'services'), [{ binding: 'JANUS', service: 'styrigx-janus', entrypoint: 'JanusVerifier' }]);
  assert.equal(bindings(t, 'kv_namespaces')[0].id, '4bcdb84f205541b9b6c8d230bc2b106f', '全站搜索索引 KV（styrigx-search），ai 读的同一个');
  assert.doesNotMatch(t, /secret|api_key|token/i, '不持钥匙');
});

test('DaymarkReader.today（R-35，给 styrigx-ai）：和 GET /daymark/api/today 同一句；只出对外可见的句子，不带 note / use；没绑库 → ok:false 不抛', async () => {
  const { db, env } = atlasEnv();
  let r = await DR.todayPick(env);
  assert.equal(r.ok, true);
  assert.equal(r.quote, null, '一句都没有 → null');
  db.exec("INSERT INTO quotes (id, text, trans, author, source, use, note) VALUES ('q1', '公开一句', 'one', '甲', '书', 1, '秘密笔记'), ('q2', '关掉的一句', '', '', '', 0, 'n')");
  r = await DR.todayPick(env);
  assert.equal(r.ok, true);
  assert.match(r.day, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(r.quote.id, 'q1');
  assert.equal(r.quote.text, '公开一句');
  assert.equal('note' in r.quote, false);
  assert.equal('use' in r.quote, false);
  const g = await (await worker.fetch(req('/daymark/api/today'), env, CTX)).json();
  assert.equal(g.data.quote.id, r.quote.id, '同 GET 接口锁住的那句');
  assert.deepEqual(await DR.todayPick({}), { ok: false, reason: 'db-binding-missing' });
  assert.equal(typeof DR.DaymarkReader, 'function');
});
