/**
 * v6.5 权限设计稿 v6.5.5 第 40 条「验收重点（测试证明）」①–⑤，一个文件一条条证明（Gray 2026-12-13）：
 *   ① 私密行（奇趣、书库、日刻）在任何变量组合下都不给访客；
 *   ② 变量关 → 访客 404，成员能用且响应 no-store；
 *   ③ 写操作只给成员；
 *   ④ 旧组名不再被认；
 *   ⑤ daymark.today 的缓存顺序（变量判断先于内部缓存）。
 * 判断用真的账号代码（路由表 route-access.js、permits、switch-defs.js），经 ../_v6who.mjs / ../_v6admit.mjs 的网关替身接到真的 atlas（src/app.js，
 * 四个产品一个入口）与网关接口（/api/status、/api/answers、/api/models）。SQL 用 node:sqlite 真跑。
 * 运行：node --test tests/workers/atlas/v655-clause40.test.mjs
 */
import { migratedDb } from './_atlas-d1.mjs';
import '../account/_cf-workers.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { whoAuth } from '../_v6who.mjs';
import { admitFor, SWITCH_DEFAULTS, IDENTITIES } from '../_v6admit.mjs';

const REPO = new URL('../../../', import.meta.url).pathname;
const atlas = (await import(REPO + 'space/workers/atlas/src/app.js')).default;
const G = await import(REPO + 'space/workers/account/src/access/groups.js');
const RA = await import(REPO + 'space/workers/account/src/access/route-access.js');
const SD = await import(REPO + 'space/workers/account/src/access/switch-defs.js');
const SW = await import(REPO + 'space/workers/account/src/access/switches.js');
const AD = await import(REPO + 'space/workers/account/src/access/admit.js');
const Q = await import(REPO + 'space/workers/atlas/src/daymark/api/_quotes.js');
const TODAY = await import(REPO + 'space/workers/atlas/src/daymark/api/today.js');
const janus = (await import(REPO + 'space/workers/janus/src/handler.js')).default;

const ORIGIN = 'https://styrigx.com';
const CTX = { waitUntil() {} };

/** node:sqlite 包成 D1（同 curio.test.mjs） */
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
      try { const out = list.map((s) => s._exec()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
}
function makeR2() {
  const m = new Map();
  return {
    m,
    async put(key, value) { m.set(key, typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value)); return { key, httpEtag: '"x"' }; },
    async get(key) { const b = m.get(key); return b ? { body: b, httpMetadata: {}, customMetadata: {}, httpEtag: '"x"' } : null; },
    async head(key) { return m.has(key) ? { size: m.get(key).length, httpEtag: '"x"' } : null; },
  };
}

/** 一个环境：一个库（奇趣 / 日刻 / 书库的表都在 atlas 迁移里）、两个 R2 */
function env0() {
  const db = makeD1();
  return { db, r2p: makeR2(), r2b: makeR2() };
}
/**
 * 发一个请求到 atlas。who：null 访客 · 'owner' root · 'styrigx' 站长（全部 manage 组）· 'noscope' alice（已登录，只带旧组名 music-use）。
 * @param {any} e @param {string} p @param {{who?: string|null, method?: string, body?: any, switches?: Record<string, boolean>, ctx?: any}} [o]
 */
function call(e, p, o = {}) {
  const headers = { Cookie: 'sgx-session=x', Origin: ORIGIN };
  if (o.body !== undefined) headers['Content-Type'] = 'application/json';
  const req = new Request(ORIGIN + p, { method: o.method || 'GET', headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
  const env = { JANUS: whoAuth(o.who || null, { switches: o.switches }), D1_FINDS: e.db, D1_MUSIC: e.db, D1_QUOTES: e.db, D1_BOOKS: e.db, R2_PHOTOS: e.r2p, R2_BOOKS: e.r2b, KV_SEARCH_INDEX: { async put() {}, async get() { return null; } } };
  return atlas.fetch(req, env, o.ctx || CTX);
}
const dataOf = async (r) => (await r.json()).data;

/** 某个产品的变量全部组合（2^n 个）：[{ 'curio.links': true, 'curio.icon': false }, …] @param {string} product */
function combos(product) {
  const names = SD.SWITCHES.filter((s) => s.product === product).map((s) => s.name);
  const out = [];
  for (let m = 0; m < (1 << names.length); m++) out.push(Object.fromEntries(names.map((n, i) => [n, !!(m & (1 << i))])));
  return out;
}

/* ---------- 种子：每个产品一条公开、一条私密 ---------- */
async function seedCurio(e) {
  /* 前后台分离 U2：私密行 = use 关（新建不给 use 就是关），公开的显式 use: true；私密分类里的收藏自己开着（被分组隐藏） */
  const cat = await dataOf(await call(e, '/curio/api/categories', { who: 'owner', method: 'POST', body: { name: { zh: '公开分类', en: 'Pub' }, use: true } }));
  const pcat = await dataOf(await call(e, '/curio/api/categories', { who: 'owner', method: 'POST', body: { name: { zh: '私密分类', en: 'Priv' }, use: false } }));
  const pub = await dataOf(await call(e, '/curio/api/links', { who: 'owner', method: 'POST', body: { category_id: cat.id, url: 'https://pub.example', name: { zh: '公开', en: 'Pub' }, use: true } }));
  const priv = await dataOf(await call(e, '/curio/api/links', { who: 'owner', method: 'POST', body: { category_id: cat.id, url: 'https://priv.example', name: { zh: '私密', en: 'Priv' }, use: false } }));
  const inPriv = await dataOf(await call(e, '/curio/api/links', { who: 'owner', method: 'POST', body: { category_id: pcat.id, url: 'https://inpriv.example', name: { zh: '私密分类里', en: 'InPriv' }, use: true } }));
  assert.ok(pub && priv && inPriv && cat && pcat, '奇趣种子建好');
  return { pub: String(pub.id), priv: [String(priv.id), String(inPriv.id)], pcat: String(pcat.id) };
}
function seedBooks(e) {
  const row = (id, vis) => e.db.raw.prepare(`INSERT INTO book_items (id,title,author,lang,format,size,sha256,r2_key,cover_key,pages,tags,visibility,in_shelf,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, vis + '书', '', '', 'epub', 10, id.replace(/-/g, '').padEnd(64, '0'), 'book/files/' + id + '.epub', 'book/covers/' + id + '.webp', 0, '[]', vis, 0, 1000, 1000);
  const pub = '00000001-0000-4000-8000-000000000000';
  const priv = '00000002-0000-4000-8000-000000000000';
  row(pub, 'public');
  row(priv, 'private');
  for (const id of [pub, priv]) {
    e.r2b.m.set('book/files/' + id + '.epub', new TextEncoder().encode('BOOK'));
    e.r2b.m.set('book/covers/' + id + '.webp', new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]));
  }
  return { pub, priv };
}
async function seedDaymark(e) {
  const add = async (b) => dataOf(await call(e, '/daymark/api/quotes', { who: 'owner', method: 'POST', body: b }));
  const pub = await add({ text: '公开的一句', use: true });
  const priv = await add({ text: '私密的一句', use: false, note: '随手一笔' });
  const pcol = await dataOf(await call(e, '/daymark/api/collections', { who: 'owner', method: 'POST', body: { name: '私密专题', use: false } }));
  assert.ok(pub && priv && pcol, '日刻种子建好');
  return { pub: String(pub.id), priv: String(priv.id), pcol: String(pcol.id) };
}

/* ================= ① 私密行在任何变量组合下都不给访客 ================= */

test('① 奇趣：curio.links × curio.icon 四种组合，访客要么 404、要么只拿到公开行；私密收藏的图标一律 404', async () => {
  const e = env0();
  const s = await seedCurio(e);
  for (const sw of combos('curio')) {
    for (const p of ['/curio/api/links?limit=200', '/curio/api/categories?limit=200']) {
      const r = await call(e, p, { switches: sw });
      if (r.status === 404) { assert.equal(sw['curio.links'], false, p + ' 只有变量关才 404'); continue; }
      assert.equal(r.status, 200, p + ' ' + JSON.stringify(sw));
      const d = await dataOf(r);
      const ids = d.map((x) => String(x.id));
      for (const id of s.priv) assert.ok(!ids.includes(id), '私密收藏不给访客：' + JSON.stringify(sw));
      if (p.includes('categories')) assert.ok(!ids.includes(s.pcat), '私密分类不给访客');
      assert.ok(d.every((x) => !('use' in x) && !('private' in x)), '访客的行不带 use（U2，v1.4 §四），也没有旧的 private');
      if (p.includes('links')) assert.ok(ids.includes(s.pub), '公开收藏照给（种子不是全关）');
    }
    for (const id of s.priv) assert.equal((await call(e, '/curio/api/links/' + id + '/icon', { switches: sw })).status, 404, '私密图标 404：' + JSON.stringify(sw));
  }
});

test('① 书库：book.catalog × book.cover × book.read 八种组合，访客要么 404、要么只拿到公开书；私密书的封面 / 文件一律 404', async () => {
  const e = env0();
  const s = seedBooks(e);
  for (const sw of combos('book')) {
    const r = await call(e, '/book/api/books?limit=200', { switches: sw });
    if (r.status === 404) assert.equal(sw['book.catalog'], false);
    else {
      assert.equal(r.status, 200, JSON.stringify(sw));
      const ids = (await dataOf(r)).map((b) => String(b.id));
      assert.ok(!ids.includes(s.priv), '私密书不给访客：' + JSON.stringify(sw));
      assert.ok(ids.includes(s.pub));
    }
    assert.equal((await call(e, '/book/api/books/' + s.priv + '/cover', { switches: sw })).status, 404, '私密封面 404：' + JSON.stringify(sw));
    assert.equal((await call(e, '/book/api/books/' + s.priv + '/file', { switches: sw })).status, 404, '私密文件 404：' + JSON.stringify(sw));
  }
});

test('① 日刻：list × collections × days × today 十六种组合，访客要么 404、要么只拿到公开行（不带 use / note）；今日一句只从公开里挑', async () => {
  const e = env0();
  const s = await seedDaymark(e);
  for (const sw of combos('daymark')) {
    const q = await call(e, '/daymark/api/quotes?limit=200', { switches: sw });
    if (q.status === 404) assert.equal(sw['daymark.list'], false);
    else {
      const d = await dataOf(q);
      assert.ok(!d.some((x) => String(x.id) === s.priv), '私密句子不给访客：' + JSON.stringify(sw));
      assert.ok(d.every((x) => !('use' in x) && !('note' in x)), '访客的行不带 use / note');
    }
    const c = await call(e, '/daymark/api/collections?limit=200', { switches: sw });
    if (c.status === 404) assert.equal(sw['daymark.collections'], false);
    else assert.ok(!(await dataOf(c)).some((x) => String(x.id) === s.pcol), '私密专题不给访客：' + JSON.stringify(sw));
    const t = await call(e, '/daymark/api/today', { switches: sw });
    if (t.status === 404) assert.equal(sw['daymark.today'], false);
    else {
      const d = await dataOf(t);
      assert.ok(!d.quote || String(d.quote.id) === s.pub, '今日一句只出公开的：' + JSON.stringify(sw));
      assert.ok(!d.quote || !('note' in d.quote));
    }
    const day = Q.dayInShanghai();
    const ds = await call(e, '/daymark/api/days?from=' + day + '&to=' + day, { switches: sw });
    if (ds.status === 404) assert.equal(sw['daymark.days'], false);
    else assert.ok(!JSON.stringify(await dataOf(ds)).includes(s.priv), '往前几天不出私密句子：' + JSON.stringify(sw));
  }
});

/* ================= ② 变量关 → 访客 404，成员能用且 no-store ================= */

/** 每个变量一条代表路由（atlas 的 GET；网关的三条另测） */
const ATLAS_PROBES = Object.freeze({
  'music.playlist': '/music/api/albums',
  'music.artists': '/music/api/artists',
  'curio.links': '/curio/api/links',
  'book.catalog': '/book/api/books',
  'daymark.list': '/daymark/api/quotes',
  'daymark.collections': '/daymark/api/collections',
  'daymark.days': '/daymark/api/days?from=2026-12-01&to=2026-12-02',
  'daymark.today': '/daymark/api/today',
});

test('② atlas：每个变量关时访客 404（信封 common.not_found，不出锁卡、不回 401 / 403）；成员 200 且 Cache-Control: private, no-store；变量开时访客照常', async () => {
  const e = env0();
  for (const [name, p] of Object.entries(ATLAS_PROBES)) {
    const off = { [name]: false };
    const v = await call(e, p, { switches: off });
    assert.equal(v.status, 404, name + ' 关：访客 404');
    assert.deepEqual((await v.json()).error, { code: 'common.not_found' }, name);
    const a = await call(e, p, { who: 'noscope', switches: off });
    assert.equal(a.status, 404, name + ' 关：已登录的非成员也 404');
    const m = await call(e, p, { who: 'styrigx', switches: off });
    assert.equal(m.status, 200, name + ' 关：成员照常用');
    assert.equal(m.headers.get('Cache-Control'), 'private, no-store', name + ' 关：成员的响应 no-store');
    const on = await call(e, p, { switches: { [name]: true } });
    assert.equal(on.status, 200, name + ' 开：访客能用（缓存头照旧，第 34 条 (a)）');
  }
});

test('② 父子：子变量的实际值 = 子 && 父——父关时子路由一律按关（访客 404），不看子在库里的值', async () => {
  const e = env0();
  const s = seedBooks(e);
  assert.equal((await call(e, '/book/api/books/' + s.pub + '/cover', { switches: { 'book.catalog': false, 'book.cover': true } })).status, 404);
  assert.equal((await call(e, '/book/api/books/' + s.pub + '/file', { switches: { 'book.catalog': false, 'book.read': true } })).status, 404);
  assert.equal((await call(e, '/book/api/books/' + s.pub + '/file', { switches: { 'book.catalog': true, 'book.read': true } })).status, 200);
  for (const d of SD.SWITCHES.filter((x) => x.parent)) {
    const eff = SD.effectiveSwitches({ ...SWITCH_DEFAULTS, [d.parent]: false, [d.name]: true });
    assert.equal(eff[d.name], false, d.name + '：父 ' + d.parent + ' 关 → 子按关');
  }
});

/** 网关：带 v6 替身的 env（/api/status、/api/answers、/api/models 的门在网关 gate.js） */
function janusEnv(switches) {
  const values = { ...SWITCH_DEFAULTS, ...(switches || {}) };
  return {
    SGX_ENV: 'production', SGX_SITE: 'space',
    ACCOUNT_VERIFIER: { async admit(c, m, p, o) { return admitFor(c, m, p, o, values); } },
    STATUS: { async fetch() { return new Response(JSON.stringify({ ok: true, data: { sites: [] } }), { headers: { 'Content-Type': 'application/json' } }); } },
    AI_SERVICE: { async fetch(req) { return new URL(req.url).pathname === '/models' ? Response.json({ ok: true, data: { models: [], can_choose: false } }) : new Response('data: {}\n\n', { headers: { 'Content-Type': 'text/event-stream' } }); } },
    ASSETS: { async fetch() { return new Response('<html></html>', { headers: { 'Content-Type': 'text/html' } }); } },
    AI_LIMITER: { async limit() { return { success: true }; } },
  };
}

test('② 网关：status.summary / ai.ask / ai.models 关时访客与非成员 404，成员（status-manage / ai-manage）照常用；网关接口一律 no-store', async () => {
  const cases = [['GET', '/api/status', 'status.summary'], ['GET', '/api/models', 'ai.models']];
  for (const [method, p, name] of cases) {
    const off = janusEnv({ [name]: false });
    for (const ck of ['', 'sgx-session=alice', 'sgx-session=garbage']) {
      const r = await janus.fetch(new Request(ORIGIN + p, { method, headers: ck ? { Cookie: ck } : {} }), off, CTX);
      assert.equal(r.status, 404, name + ' 关：' + (ck || '访客') + ' 404');
    }
    const m = await janus.fetch(new Request(ORIGIN + p, { method, headers: { Cookie: 'sgx-session=styrigx' } }), off, CTX);
    assert.equal(m.status, 200, name + ' 关：成员 200');
    assert.match(m.headers.get('Cache-Control') || '', /no-store/, name + '：no-store');
  }
  /* ai.ask：POST /api/answers 同源 */
  const ask = (ck, sw) => janus.fetch(new Request(ORIGIN + '/api/answers', { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json', ...(ck ? { Cookie: ck } : {}) }, body: '{"q":"hi"}' }), janusEnv(sw), CTX);
  assert.equal((await ask('', { 'ai.ask': false })).status, 404);
  assert.equal((await ask('sgx-session=bob', { 'ai.ask': false })).status, 404);
  assert.notEqual((await ask('sgx-session=styrigx', { 'ai.ask': false })).status, 404, 'ai-manage 成员照常问');
  /* 账号 Worker 出错 → 404（fail closed） */
  const broken = { ...janusEnv(), ACCOUNT_VERIFIER: { async admit() { throw new Error('down'); } } };
  assert.equal((await janus.fetch(new Request(ORIGIN + '/api/status', { headers: { Cookie: 'sgx-session=styrigx' } }), broken, CTX)).status, 404, '问不到账号 Worker：switch 路由 404');
});

test('② 账号侧：15 个变量每个都在路由表里挂着；关时访客 / 非成员不放行、成员放行；救援会话一律不放行；root 照旧', () => {
  assert.equal(SD.SWITCHES.length, 15);
  const alice = { uid: 1001, name: 'alice', groups: ['music-use'], rescue: false };
  for (const d of SD.SWITCHES) {
    for (const r of d.routes) {
      const [m, p] = r.split(' ');
      assert.equal(RA.switchOf(m, p.replace(/:id/g, '00000001-0000-4000-8000-000000000000')), d.name, r + ' 声明 switch ' + d.name);
    }
    const offOpt = SW.switchOpt(d.name, SD.effectiveSwitches({ ...SWITCH_DEFAULTS, [d.name]: false }));
    assert.equal(G.permits(null, 'public', { switch: offOpt }), false, d.name + ' 关：访客拒');
    assert.equal(G.permits(alice, 'public', { switch: offOpt }), false, d.name + ' 关：非成员拒');
    assert.equal(G.permits(IDENTITIES.styrigx, 'public', { switch: offOpt }), true, d.name + ' 关：成员放行');
    assert.equal(G.permits(IDENTITIES.root, 'public', { switch: offOpt }), true, d.name + ' 关：root 放行');
    assert.equal(G.permits(IDENTITIES.rescue, 'public', { switch: offOpt }), false, d.name + '：救援会话不放行');
    const onOpt = SW.switchOpt(d.name, SD.effectiveSwitches(Object.fromEntries(SD.SWITCH_NAMES.map((n) => [n, true]))));
    assert.equal(G.permits(null, 'public', { switch: onOpt }), true, d.name + ' 开：访客放行');
  }
});

/* ================= ③ 写操作只给成员 ================= */

test('③ 写操作只给该产品 manage 成员（变量全开也一样）：访客 401、已登录的非成员 403、成员成功；写接口都不挂变量', async () => {
  const allOn = Object.fromEntries(SD.SWITCH_NAMES.map((n) => [n, true]));
  const e = env0();
  const writes = [
    ['POST', '/curio/api/categories', { name: { zh: '新', en: 'New' } }],
    ['POST', '/daymark/api/quotes', { text: '新句子', use: true }],
    ['POST', '/daymark/api/collections', { name: '新专题' }],
  ];
  for (const [method, p, body] of writes) {
    assert.equal((await call(e, p, { method, body, switches: allOn })).status, 401, p + '：访客');
    assert.equal((await call(e, p, { who: 'noscope', method, body, switches: allOn })).status, 403, p + '：非成员');
    assert.ok([200, 201].includes((await call(e, p, { who: 'styrigx', method, body, switches: allOn })).status), p + '：成员');
  }
  /* 账号路由表：写方法（POST / PUT / PATCH / DELETE）的行没有一条挂 switch */
  for (const r of RA.ROUTE_ACCESS) {
    if (r.method !== 'GET' && r.method !== 'HEAD' && r.method !== 'POST') assert.ok(!r.switch, r.method + ' ' + r.path + ' 写接口不挂变量');
  }
  const switched = RA.ROUTE_ACCESS.filter((r) => r.switch).map((r) => r.method + ' ' + r.path);
  assert.deepEqual(switched.filter((x) => x.startsWith('POST')).sort(), ['POST /api/answers', 'POST /music/api/albums/:id/play'].sort(), '挂变量的 POST 只有问 AI 与签播放令牌（都是「用」，不是写内容）');
  /* 书库阅读进度（D4）：档 book-manage，不标本人，不挂变量 */
  assert.equal(RA.levelOf('PUT', '/book/api/books/00000001-0000-4000-8000-000000000000/progress'), 'book-manage');
  assert.ok(!RA.switchOf('PUT', '/book/api/books/00000001-0000-4000-8000-000000000000/progress'), '进度不挂变量');
});

/* ================= ④ 旧组名不再被认 ================= */

test('④ 旧组名（全部 *-use、games-*）不在组表、不被 permits 认：带着旧组名的人看不到私密行、听不了歌、进不了 AI 私密召回', async () => {
  for (const g of G.GROUPS) assert.ok(!/-use$/.test(g) && !/^games-/.test(g), '组表里没有 ' + g);
  assert.equal(G.GROUPS.length, 10, '第四节 4.1 的表：3 个特殊组 + 6 个产品 manage + site-manage');
  for (const old of ['music-use', 'curio-use', 'daymark-use', 'status-use', 'ai-use', 'games-use', 'book-use', 'games-manage']) {
    const id = { uid: 1000, name: 'styrigx', groups: [old], rescue: false };
    assert.equal(G.permits(id, old), false, old + ' 当不认识的组（fail closed）');
    for (const g of G.GROUPS.filter((x) => x.endsWith('-manage'))) assert.equal(G.permits(id, g), false, old + ' 不顶 ' + g);
  }
  for (const r of RA.ROUTE_ACCESS) {
    assert.ok(!/-use$/.test(r.level || ''), r.method + ' ' + r.path + ' 档不是 use 组');
    for (const lv of Object.values(r.actions || {})) assert.ok(!/-use$/.test(String(lv)), r.path + ' 的 action 档不是 use 组');
  }
  assert.ok(!('USE_GROUPS' in G) && !('useGroupOf' in G), 'USE_GROUPS / useGroupOf 删除');
  /* alice 只带旧组名 music-use：music.listen 关时听不了（404），私密收藏看不到 */
  const e = env0();
  const s = await seedCurio(e);
  assert.equal((await call(e, '/music/api/albums/1/play', { who: 'noscope', method: 'POST' })).status, 404, 'music-use 不再能听');
  const ids = (await dataOf(await call(e, '/curio/api/links?limit=200', { who: 'noscope' }))).map((x) => String(x.id));
  for (const id of s.priv) assert.ok(!ids.includes(id), '带旧组名也看不到私密收藏');
  assert.equal(AD.admitDecision({ uid: 1000, name: 'styrigx', groups: ['ai-use'], rescue: false }, RA.levelOf('POST', '/api/answers', { action: 'private' }), {}), false, 'ai-use 不能私密召回');
});

/* ================= ⑤ daymark.today：变量判断先于内部缓存 ================= */

/** 假 caches.default：记下 match / put；预先放一份「下毒」的今日一句，用来证明变量关时没读它 */
function poisonedCaches(day) {
  const log = { match: 0, put: 0 };
  const store = new Map([[ORIGIN + '/daymark/api/today?day=' + day, JSON.stringify({ ok: true, data: { picked_on: day, quote: { id: 'zzzzzzzzzzzz', text: 'CACHED' } } })]]);
  return {
    log,
    caches: {
      default: {
        async match(req) { log.match++; const b = store.get(new URL(req.url).toString()); return b ? new Response(b, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60' } }) : undefined; },
        async put(req, res) { log.put++; store.set(req.url, await res.text()); },
        async delete(req) { return store.delete(req.url); },
      },
    },
  };
}

test('⑤ daymark.today 关：访客 404 且一次都不碰 caches.default；成员拿到现算的一句（不读、不写内部缓存），响应 private, no-store；开：照常读缓存', async () => {
  if (TODAY.cacheSeconds() === 0) return; /* 正好卡在北京零点前最后一秒：本来就不读缓存，没法区分 */
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'caches');
  const old = globalThis.caches;
  try {
    const e = env0();
    const s = await seedDaymark(e);
    const day = Q.dayInShanghai();
    let f = poisonedCaches(day);
    globalThis.caches = f.caches;
    const v = await call(e, '/daymark/api/today', { switches: { 'daymark.today': false } });
    assert.equal(v.status, 404, '访客 404');
    assert.deepEqual(f.log, { match: 0, put: 0 }, '变量判断在读内部缓存之前：访客的请求没碰缓存');
    const pending = [];
    const m = await call(e, '/daymark/api/today', { who: 'styrigx', switches: { 'daymark.today': false }, ctx: { waitUntil: (x) => pending.push(x) } });
    await Promise.all(pending);
    assert.equal(m.status, 200);
    assert.equal(m.headers.get('Cache-Control'), 'private, no-store', '成员：no-store');
    const d = await dataOf(m);
    assert.notEqual(d.quote && d.quote.text, 'CACHED', '成员拿到的不是缓存里那份');
    assert.equal(String(d.quote.id), s.pub, '现算：只从公开里挑');
    assert.deepEqual(f.log, { match: 0, put: 0 }, '变量关时成员也不读、不写内部缓存');
    /* 对照：变量开时照常命中缓存（证明上面的 0 次不是因为缓存没接上） */
    f = poisonedCaches(day);
    globalThis.caches = f.caches;
    const on = await call(e, '/daymark/api/today', { switches: { 'daymark.today': true } });
    assert.equal(on.status, 200);
    assert.equal((await dataOf(on)).quote.text, 'CACHED', '变量开：读内部缓存');
    assert.equal(f.log.match, 1);
  } finally {
    if (had) globalThis.caches = old;
    else delete globalThis.caches;
  }
});
