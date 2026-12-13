// 书库接口（space/workers/atlas/src/book，公开地址 /book/api/*；设计稿 space-tasks「2026-11-28 书库并入 space 设计稿-v1.0」；
// 路径、信封、错误码、分页、时间按 API 契约 A4 book，SGX-API-001）：
// - 路由表与 src/book/api 接口文件一一对应（`:名` ↔ `[名]`）；访问表快照（product 都是 book）；每一行在账号 Worker 路由表里都有
// - 信封：成功 {ok:true, data[, page]}，失败 {ok:false, error:{code[, detail]}}，码都在 src/errors.js 登记；书文件 / 封面不套信封，出错前回信封
// - 权限：进度 = book-use（访客 401、别的组 403）；计数 / 改 / 删 / 封面 / 补封面 = book-manage（book-use 403）；me 公开回 {use, manage}
// - 私密 404：访客 / 没有 book-use 的拿不到私密书；私密书的文件、封面 404，和不存在的回答一样
// - 公开读：书目（分页、游标、时间 ISO、id 字符串、能看私密的带进度）、文件（Range 206 / 416）、封面、状态
// - 阅读进度：读 / 写 / 钳到 0–100；书不存在 404；写要同源
// - 管理：改信息 / 可见性 / 封面（换下来的旧封面没人用就删）、删一本（R2 文件和封面、进度一起删）、写要同源；封面上传键由服务端生成
// 分片上传与补封面见 book-upload.test.mjs。SQL 用 node:sqlite 真跑（CI 用 Node 22）。运行：node --test tests/workers/atlas/book.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { SRC, REPO, bookEnv, call, seedBook, UUID } from './_book-env.mjs';

const BR = await import(SRC + '/book/routes.js');
const BA = await import(SRC + '/book/app.js');
const { ERRORS } = await import(SRC + '/errors.js');
const RA = await import(REPO + '/space/workers/account/src/access/route-access.js');

/** src/book/api 下的接口文件 → /api/<路径>（下划线开头不是接口；[名] → :名） */
function apiFiles(dir = SRC + '/book/api', base = '/api') {
  const out = [];
  for (const n of readdirSync(dir)) {
    const full = path.join(dir, n);
    const seg = n.replace(/^\[(\w+)\](\.js)?$/, ':$1$2');
    if (statSync(full).isDirectory()) out.push(...apiFiles(full, base + '/' + seg));
    else if (n.endsWith('.js') && !n.startsWith('_')) out.push(base + '/' + seg.slice(0, -3));
  }
  return out.sort();
}

/** 失败信封：断言外形并回码 @param {Response} r */
async function codeOf(r) {
  const j = await r.json();
  assert.equal(j.ok, false);
  assert.equal(typeof j.error.code, 'string');
  assert.ok(Object.prototype.hasOwnProperty.call(ERRORS, j.error.code), '已登记：' + j.error.code);
  assert.equal(ERRORS[j.error.code], r.status, '一码一状态：' + j.error.code);
  return j.error.code;
}

/** 成功信封：断言外形并回 data @param {Response} r */
async function dataOf(r) {
  const j = await r.json();
  assert.equal(j.ok, true, JSON.stringify(j));
  assert.ok('data' in j);
  return j.data;
}

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

test('路由表与 src/book/api 接口文件一一对应；访问表快照（product 都是 book）；每一行在账号 Worker 路由表里有、product 一致', () => {
  assert.deepEqual([...BR.API_ROUTES.keys()].sort(), apiFiles());
  assert.deepEqual(BR.ROUTE_ACCESS.map((r) => r.method + ' ' + r.path + ' → ' + r.access), [
    'GET /api/status → public',
    'GET /api/me → public',
    'GET /api/books → switch',
    'GET /api/books/count → entry',
    'PATCH /api/books/:id → entry',
    'DELETE /api/books/:id → entry',
    'GET /api/books/:id/file → switch',
    'GET /api/books/:id/cover → switch',
    'GET /api/books/:id/progress → entry',
    'PUT /api/books/:id/progress → entry',
    'POST /api/covers → entry',
    'POST /api/covers/backfill → entry',
    'POST /api/uploads → entry',
    'PUT /api/uploads/:id/parts/:n → entry',
    'POST /api/uploads/:id/complete → entry',
    'POST /api/uploads/:id/abort → entry',
  ]);
  for (const r of BR.ROUTE_ACCESS) {
    assert.equal(r.product, 'book');
    const mod = BR.API_ROUTES.get(r.path);
    assert.ok(mod, r.path);
    assert.equal(typeof mod['onRequest' + r.method.charAt(0) + r.method.slice(1).toLowerCase()], 'function', r.method + ' ' + r.path + ' 有处理函数');
    const acc = RA.ruleOf(r.method, '/book' + r.path);
    assert.ok(acc, '账号路由表有 ' + r.method + ' /book' + r.path);
    assert.equal(acc.path, '/book' + r.path, '两张表的参数名一致');
    assert.equal(acc.product, 'book');
    assert.equal(acc.switch ? 'switch' : acc.level === 'public' ? 'public' : 'entry', r.access, '两张表的档对得上：' + r.path);
    assert.equal(acc.switch, r.switch, '两张表的变量对得上：' + r.path);
  }
  /* 表里每个模块的方法都登记了（不在表里的方法 = entry，fail closed） */
  for (const [p, mod] of BR.API_ROUTES) {
    for (const m of ['Get', 'Post', 'Put', 'Patch', 'Delete', 'Options', 'Head']) {
      if (typeof mod['onRequest' + m] === 'function') assert.ok(BR.routeOf(m.toUpperCase(), p), m.toUpperCase() + ' ' + p + ' 在访问表里');
    }
  }
  assert.equal(BR.accessOf('GET', '/api/nope'), 'entry', '表外路径 = entry');
  assert.equal(BR.routeOf('GET', '/api/books/'), BR.routeOf('GET', '/api/books'), '结尾 / 同一条');
  assert.equal(BR.routeOf('GET', '/api/books/count').access, 'entry', '字面路径优先：count 不当成 :id');
  assert.equal(BR.routeOf('GET', '/api/books/abc/file').path, '/api/books/:id/file');
  assert.equal(BR.routeOf('GET', '/api/books//file'), null, '参数段不能为空');
  assert.deepEqual(BR.matchRoute('/api/uploads/a%2Fb/parts/3'), { pattern: '/api/uploads/:id/parts/:n', params: { id: 'a/b', n: '3' } }, '参数段解码');
  assert.equal(BA.apiPath('/book/api/books'), '/api/books');
  assert.equal(BA.apiPath('/book/books'), '');
});

test('不在表里的路径：一律 401 common.unauthorized（不让人探路由表；路径换了方法也算表外）；回答带 X-Book-Runtime / X-Atlas-Runtime / nosniff / HSTS', async () => {
  const e = bookEnv();
  for (const p of ['/book/api/nope', '/book/api/private/books', '/book/api/admin/books', '/book/api/shelf', '/book/api/file?id=x', '/book/api/cover?key=x']) {
    const r = await call(p, { ...e });
    assert.equal(r.status, 401, p);
    assert.equal(await codeOf(r), 'common.unauthorized');
  }
  const signed = await call('/book/api/nope', { ...e, who: 'styrigx' });
  assert.equal(signed.status, 401, '表外路径账号 Worker 回 not-listed（不带 uid），有身份也一样 401');
  const wrongMethod = await call('/book/api/status', { ...e, method: 'DELETE', who: 'root' });
  assert.equal(wrongMethod.status, 401, '表里路径换了方法 = 表外，同样 401');
  const s = await call('/book/api/status', { ...e });
  assert.equal(s.headers.get('X-Book-Runtime'), 'worker');
  assert.equal(s.headers.get('X-Atlas-Runtime'), 'worker');
  assert.equal(s.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(s.headers.get('Strict-Transport-Security'), 'max-age=31536000');
});

test('状态：公开；R2_BOOKS 绑了 → storage_enabled true，没绑 → false；信封', async () => {
  const e = bookEnv();
  assert.deepEqual(await (await call('/book/api/status', { ...e })).json(), { ok: true, data: { storage_enabled: true } });
  assert.deepEqual(await dataOf(await call('/book/api/status', { db: e.db })), { storage_enabled: false });
});

test('me（v6.5.5 第 37 条）：公开；回 {manage, book.catalog, book.cover, book.read}，变量 = 当前调用者能不能用；旧形状 {use, manage} 不留', async () => {
  const e = bookEnv();
  const me = async (who, switches) => dataOf(await call('/book/api/me', { ...e, who, switches }));
  const on = { manage: false, 'book.catalog': true, 'book.cover': true, 'book.read': true };
  assert.deepEqual(await me(null), on, '默认三个变量都开：访客都能用');
  for (const who of ['alice', 'temp', 'reader']) assert.deepEqual(await me(who), on, who + '：旧组名 book-use 不认');
  for (const who of ['keeper', 'styrigx', 'root']) assert.deepEqual(await me(who), { ...on, manage: true }, who);
  const off = { 'book.catalog': false };
  assert.deepEqual(await me(null, off), { manage: false, 'book.catalog': false, 'book.cover': false, 'book.read': false }, '父关：子跟着关（子 && 父）');
  assert.deepEqual(await me('keeper', off), { manage: true, 'book.catalog': true, 'book.cover': true, 'book.read': true }, '成员恒为 true');
  assert.deepEqual(await me(null, { 'book.read': false }), { manage: false, 'book.catalog': true, 'book.cover': true, 'book.read': false });
});

test('权限：进度要 book-manage（D4），计数 / 改 / 删要 book-manage（没有身份 401 common.unauthorized，档不够 403 common.forbidden）；旧组名 book-use 不认', async () => {
  const e = bookEnv();
  const st = async (p, method, who) => {
    const r = await call(p, { ...e, method, who, body: method === 'PATCH' || method === 'PUT' ? { title: 'x' } : undefined });
    return [r.status, r.ok ? '' : await codeOf(r)];
  };
  for (const [p, m] of [['/book/api/books/x/progress', 'GET']]) {
    assert.deepEqual(await st(p, m, null), [401, 'common.unauthorized'], p + ' 访客');
    for (const who of ['temp', 'alice', 'reader']) assert.deepEqual(await st(p, m, who), [403, 'common.forbidden'], p + ' ' + who);
    for (const who of ['keeper', 'styrigx', 'root']) assert.equal((await st(p, m, who))[0], 200, p + ' ' + who);
  }
  for (const [p, m] of [['/book/api/books/count', 'GET'], ['/book/api/books/x', 'DELETE'], ['/book/api/books/x', 'PATCH']]) {
    assert.deepEqual(await st(p, m, null), [401, 'common.unauthorized'], p + ' 访客');
    for (const who of ['temp', 'alice', 'reader']) assert.deepEqual(await st(p, m, who), [403, 'common.forbidden'], m + ' ' + p + ' ' + who + '：不是 book-manage 成员管不了');
  }
  for (const who of ['keeper', 'styrigx', 'root']) assert.equal((await st('/book/api/books/count', 'GET', who))[0], 200, who);
  for (const who of ['keeper', 'styrigx', 'root']) assert.deepEqual(await st('/book/api/books/' + UUID(9), 'DELETE', who), [404, 'common.not_found'], who + '：过了门，书不存在');
});

test('私密 404：列表只给能看私密的；私密书的文件、封面看不到 = 404 common.not_found，和不存在一样；公开书谁都能读', async () => {
  const e = bookEnv();
  const pub = await seedBook(e, 1, { visibility: 'public' });
  const pri = await seedBook(e, 2, { visibility: 'private' });
  const ids = async (who) => (await dataOf(await call('/book/api/books', { ...e, who }))).map((b) => b.id).sort();
  assert.deepEqual(await ids(null), [pub.id]);
  assert.deepEqual(await ids('alice'), [pub.id], '别的产品的组看不到书库的私密书');
  assert.deepEqual(await ids('reader'), [pub.id], '旧组名 book-use 不认（v6.5.5 第 29 条）');
  assert.deepEqual(await ids('keeper'), [pub.id, pri.id].sort(), '私密书只给 book-manage（第 30 条）');

  const missing = UUID(9);
  for (const sub of ['file', 'cover']) {
    const hiddenPath = '/book/api/books/' + pri.id + '/' + sub;
    const missingPath = '/book/api/books/' + missing + '/' + sub;
    for (const who of [null, 'temp', 'alice', 'reader']) {
      const a = await call(hiddenPath, { ...e, who });
      const b = await call(missingPath, { ...e, who });
      assert.equal(a.status, 404, hiddenPath + ' ' + who);
      assert.equal(b.status, 404, missingPath);
      const ja = await a.json();
      assert.deepEqual(ja, { ok: false, error: { code: 'common.not_found' } });
      assert.deepEqual(ja, await b.json(), '私密 = 不存在，回答一样');
      assert.equal(a.headers.get('Content-Type'), b.headers.get('Content-Type'));
      assert.equal(a.headers.get('Cache-Control'), b.headers.get('Cache-Control'));
    }
    const ok = await call(hiddenPath, { ...e, who: 'keeper' });
    assert.equal(ok.status, 200, hiddenPath + ' keeper');
    assert.equal(ok.headers.get('Cache-Control'), 'private, no-store', '私密书的内容不进共享缓存');
    assert.equal(ok.headers.get('Access-Control-Allow-Origin'), null, '不带 CORS');
  }
  for (const p of ['/book/api/books/' + pub.id + '/file', '/book/api/books/' + pub.id + '/cover']) {
    const r = await call(p, { ...e });
    assert.equal(r.status, 200, p);
    assert.equal(r.headers.get('Cache-Control'), null, '公开书不加缓存头');
  }
  const f = await call('/book/api/books/' + pub.id + '/file', { ...e });
  assert.equal(f.headers.get('Content-Type'), 'application/epub+zip');
  const c = await call('/book/api/books/' + pub.id + '/cover', { ...e });
  assert.equal(c.headers.get('Content-Type'), 'image/webp');
  const nocover = await seedBook(e, 5, { cover: false });
  assert.equal(await codeOf(await call('/book/api/books/' + nocover.id + '/cover', { ...e })), 'common.not_found', '没封面 404');
  const notInShelf = await seedBook(e, 6, { in_shelf: false });
  assert.equal((await call('/book/api/books/' + notInShelf.id + '/cover', { ...e })).status, 200, '不在书单上的书照样有封面（书单限制取消）');
});

test('私密判断只在私密条目上问 v6：公开书的文件 / 封面只问一次变量（switch 守卫），不问 private', async () => {
  const e = bookEnv();
  const pub = await seedBook(e, 1);
  const calls = [];
  await call('/book/api/books/' + pub.id + '/file', { ...e, calls });
  await call('/book/api/books/' + pub.id + '/cover', { ...e, calls });
  assert.deepEqual(calls.map((c) => c.path + ' ' + JSON.stringify(c.opts)), ['/book/api/books/' + pub.id + '/file {"switch":true}', '/book/api/books/' + pub.id + '/cover {"switch":true}'],
    '变量路由：每个请求问一次路由档（带 switch），公开条目不问 private');
  calls.length = 0;
  const pri = await seedBook(e, 2, { visibility: 'private' });
  await call('/book/api/books/' + pri.id + '/file', { ...e, calls, who: 'keeper' });
  assert.deepEqual(calls.map((c) => c.path + ' ' + (c.opts.action || 'switch')), ['/book/api/books/' + pri.id + '/file switch', '/book/api/books/' + pri.id + '/file private'], '私密条目另问一次 private');
});

test('文件 Range：bytes=a-b → 206；bytes=-n → 尾部；越界 416 book.range_not_satisfiable（信封 + Content-Range）；没有 Range → 200 整个文件', async () => {
  const e = bookEnv();
  const bytes = new TextEncoder().encode('0123456789');
  const b = await seedBook(e, 1, { bytes, format: 'pdf' });
  const get = (range) => call('/book/api/books/' + b.id + '/file', { ...e, headers: range ? { Range: range } : {} });
  let r = await get('bytes=2-4');
  assert.equal(r.status, 206);
  assert.equal(r.headers.get('Content-Range'), 'bytes 2-4/10');
  assert.equal(r.headers.get('Accept-Ranges'), 'bytes');
  assert.equal(r.headers.get('Content-Type'), 'application/pdf');
  assert.equal(await r.text(), '234');
  r = await get('bytes=-3');
  assert.equal(await r.text(), '789');
  r = await get('bytes=20-');
  assert.equal(r.status, 416);
  assert.equal(r.headers.get('Content-Range'), 'bytes */10');
  assert.deepEqual(await r.json(), { ok: false, error: { code: 'book.range_not_satisfiable', detail: { size: 10 } } });
  r = await get(null);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('Content-Length'), '10');
});

test('书目：新的在前；id 字符串、时间 ISO；能看私密的带进度（percent / progress_updated_at，没读过 null），访客不带；不暴露 r2_key', async () => {
  const e = bookEnv();
  const a = await seedBook(e, 1);
  const b = await seedBook(e, 2, { visibility: 'private' });
  e.db.raw.prepare('INSERT INTO book_progress (book_id, location, percent, updated_at) VALUES (?, ?, ?, ?)').run(a.id, 'epubcfi(/6/2)', 42.5, 5000);
  const r = await call('/book/api/books', { ...e, who: 'keeper' });
  const j = await r.json();
  assert.equal(j.ok, true);
  assert.deepEqual(j.page, { next_cursor: null }, '一页装下 → next_cursor null；不给 total');
  assert.deepEqual(j.data.map((x) => [x.id, x.percent, x.progress_updated_at]), [[b.id, null, null], [a.id, 42.5, new Date(5000).toISOString()]]);
  for (const x of j.data) {
    assert.equal(typeof x.id, 'string');
    assert.match(x.created_at, ISO_RE);
    assert.match(x.updated_at, ISO_RE);
    assert.equal('r2_key' in x, false, '不暴露 R2 键');
  }
  assert.equal(j.data[1].created_at, new Date(1001).toISOString());
  const pub = await dataOf(await call('/book/api/books', { ...e }));
  assert.deepEqual(pub.map((x) => x.id), [a.id]);
  for (const x of pub) assert.equal('percent' in x || 'progress_updated_at' in x, false, '访客不带进度');
});

test('书目分页：limit（默认 50、上限 200）+ cursor（不透明，排序键 + id）；同一毫秒按 id 排；坏参数 400 common.bad_params', async () => {
  const e = bookEnv();
  for (let i = 1; i <= 7; i++) await seedBook(e, i, { visibility: i === 4 ? 'private' : 'public' });
  /* 两本同一毫秒：按 id 降序 */
  e.db.raw.prepare('UPDATE book_items SET created_at = 1005 WHERE id = ?').run(UUID(6));
  const page = async (q, who) => (await call('/book/api/books' + q, { ...e, who })).json();
  const seen = [];
  let q = '?limit=2';
  for (let n = 0; n < 10; n++) {
    const j = await page(q, null);
    assert.ok(j.data.length <= 2);
    seen.push(...j.data.map((x) => x.id));
    if (!j.page.next_cursor) break;
    assert.match(j.page.next_cursor, /^[A-Za-z0-9_-]+$/, 'base64url');
    q = '?limit=2&cursor=' + j.page.next_cursor;
  }
  assert.deepEqual(seen, [UUID(7), UUID(6), UUID(5), UUID(3), UUID(2), UUID(1)], '访客：先过滤私密再分页，不重不漏');
  const all = (await page('', 'keeper')).data.map((x) => x.id);
  assert.deepEqual(all, [UUID(7), UUID(6), UUID(5), UUID(4), UUID(3), UUID(2), UUID(1)]);
  for (const bad of ['?limit=0', '?limit=201', '?limit=x', '?cursor=***', '?cursor=' + Buffer.from('"x"').toString('base64url'), '?cursor=' + Buffer.from('[1]').toString('base64url')]) {
    const r = await call('/book/api/books' + bad, { ...e });
    assert.equal(r.status, 400, bad);
    const j = await r.json();
    assert.equal(j.error.code, 'common.bad_params');
    assert.equal(j.error.detail.field, bad.startsWith('?limit') ? 'limit' : 'cursor');
  }
  assert.equal((await page('?limit=200', null)).data.length, 6);
});

test('计数：book-manage → {count, bytes}（含私密书）', async () => {
  const e = bookEnv();
  await seedBook(e, 1);
  await seedBook(e, 2, { visibility: 'private' });
  const d = await dataOf(await call('/book/api/books/count', { ...e, who: 'keeper' }));
  const sizes = e.db.raw.prepare('SELECT SUM(size) AS s FROM book_items').get().s;
  assert.deepEqual(d, { count: 2, bytes: sizes });
});

test('阅读进度：book-manage 读写（D4）；percent 钳到 0–100；书不存在 404；写要同源；没有记录回 data null；时间 ISO', async () => {
  const e = bookEnv();
  const b = await seedBook(e, 1, { visibility: 'private' });
  const url = '/book/api/books/' + b.id + '/progress';
  assert.deepEqual(await (await call(url, { ...e, who: 'keeper' })).json(), { ok: true, data: null });
  const put = (body, o = {}) => call(url, { ...e, who: 'keeper', method: 'PUT', body, ...o });
  let r = await put({ location: 'loc', percent: 150 });
  assert.equal(r.status, 200);
  const j = await dataOf(r);
  assert.equal(j.percent, 100);
  assert.equal(j.location, 'loc');
  assert.equal(j.book_id, b.id);
  assert.match(j.updated_at, ISO_RE);
  r = await put({ location: 'loc2', percent: -5 });
  assert.equal((await dataOf(r)).percent, 0, '负数钳到 0');
  const g = await dataOf(await call(url, { ...e, who: 'keeper' }));
  assert.equal(g.location, 'loc2');
  assert.equal(g.percent, 0);
  assert.match(g.updated_at, ISO_RE);
  r = await call('/book/api/books/' + UUID(9) + '/progress', { ...e, who: 'keeper', method: 'PUT', body: { percent: 1 } });
  assert.equal(await codeOf(r), 'common.not_found');
  assert.equal(await codeOf(await put('{bad')), 'common.bad_json');
  r = await put({ percent: 1 }, { origin: 'https://evil.example' });
  assert.equal(await codeOf(r), 'common.origin_denied');
  assert.equal((await put({ percent: 1 }, { origin: null })).status, 403, '没有 Origin 也拒');
  assert.equal(await codeOf(await put({ percent: 1 }, { who: 'alice' })), 'common.forbidden');
  assert.equal(await codeOf(await put({ percent: 1 }, { who: 'reader' })), 'common.forbidden', '旧组名 book-use 不认');
});

test('管理：改信息 / 可见性 / 书单 / 封面（回改后的书目）；校验 400 common.bad_params + detail.field；删一本连 R2 文件、封面、进度；写要同源', async () => {
  const e = bookEnv();
  const a = await seedBook(e, 1);
  const b = await seedBook(e, 2, { visibility: 'private' });

  const patch = (id, body, o = {}) => call('/book/api/books/' + id, { ...e, who: 'keeper', method: 'PATCH', body, ...o });
  let r = await patch(b.id, { visibility: 'public', title: ' 新名 ', tags: ['x'], in_shelf: 1 });
  assert.equal(r.status, 200);
  const d = await dataOf(r);
  assert.equal(d.id, b.id);
  assert.equal(d.title, '新名');
  assert.match(d.updated_at, ISO_RE);
  const row = e.db.raw.prepare('SELECT * FROM book_items WHERE id = ?').get(b.id);
  assert.equal(row.visibility, 'public');
  assert.equal(row.title, '新名');
  assert.equal(row.tags, '["x"]');
  assert.equal(row.in_shelf, 1);
  assert.equal((await call('/book/api/books/' + b.id + '/file', { ...e })).status, 200, '改成公开后访客能读');
  for (const [body, field] of [[{ title: '' }, 'title'], [{ tags: 'x' }, 'tags'], [{ visibility: 'secret' }, 'visibility'],
    [{ cover_key: 'covers/x.webp' }, 'cover_key'], [{ in_shelf: 2 }, 'in_shelf']]) {
    r = await patch(b.id, body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.deepEqual((await r.json()).error, { code: 'common.bad_params', detail: { field } });
  }
  assert.equal(await codeOf(await patch(b.id, {})), 'common.bad_request', '一项都没给');
  assert.equal(await codeOf(await patch(b.id, { coverKey: null })), 'common.bad_request', '旧字段名 coverKey 不认（JSON 字段 snake_case）');
  assert.equal(await codeOf(await patch(UUID(9), { title: 'x' })), 'common.not_found');
  assert.equal(await codeOf(await patch(b.id, { title: 'x' }, { origin: 'https://evil.example' })), 'common.origin_denied');
  assert.equal((await patch(b.id, { title: 'x' }, { who: 'reader' })).status, 403);

  /* 换封面：新键写进去，旧键没别的书在用 → 从 R2 删；cover_key null = 去掉封面 */
  const newKey = 'book/covers/' + UUID(42) + '.webp';
  await e.r2.put(newKey, new Uint8Array([1]));
  assert.equal((await dataOf(await patch(b.id, { cover_key: newKey }))).cover_key, newKey);
  assert.equal(e.r2.m.has(b.cover), false, '旧封面删了');
  e.db.raw.prepare('UPDATE book_items SET cover_key = ? WHERE id = ?').run(newKey, a.id);
  assert.equal((await dataOf(await patch(b.id, { cover_key: null }))).cover_key, null);
  assert.equal(e.r2.m.has(newKey), true, '别的书还在用的封面不删');

  e.db.raw.prepare('INSERT INTO book_progress (book_id, location, percent, updated_at) VALUES (?, ?, ?, ?)').run(a.id, 'l', 3, 1);
  assert.equal((await call('/book/api/books/' + a.id, { ...e, who: 'keeper', method: 'DELETE', origin: 'https://evil.example' })).status, 403);
  const before = e.r2.calls.deleted.length;
  const del = await call('/book/api/books/' + a.id, { ...e, who: 'keeper', method: 'DELETE' });
  assert.deepEqual(await dataOf(del), { id: a.id });
  assert.deepEqual(e.r2.calls.deleted.slice(before).sort(), [newKey, a.key].sort());
  assert.equal(e.r2.m.has(a.key), false);
  assert.equal(e.db.raw.prepare('SELECT COUNT(*) AS n FROM book_items WHERE id = ?').get(a.id).n, 0);
  assert.equal(e.db.raw.prepare('SELECT COUNT(*) AS n FROM book_progress WHERE book_id = ?').get(a.id).n, 0);
  /* 没绑 R2：只删 D1 */
  const c = await seedBook(e, 3);
  assert.equal((await call('/book/api/books/' + c.id, { db: e.db, who: 'keeper', method: 'DELETE' })).status, 200);
  assert.equal(e.r2.m.has(c.key), true);
});

test('封面上传：manage + 同源；键由服务端生成 book/covers/<uuid>.webp；webp 魔数校验 415；没绑 R2 → 503 book.storage_unavailable + Retry-After', async () => {
  const e = bookEnv();
  const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56]);
  const post = (body, o = {}) => call('/book/api/covers', { ...e, who: 'keeper', method: 'POST', body, ...o });
  let r = await post(WEBP);
  assert.equal(r.status, 200);
  const { key } = await dataOf(r);
  assert.match(key, /^book\/covers\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/);
  assert.equal(e.r2.m.get(key).httpMetadata.contentType, 'image/webp');
  const k2 = (await dataOf(await post(WEBP))).key;
  assert.notEqual(k2, key, '每次一个新键');
  r = await post(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]));
  assert.deepEqual((await r.json()).error, { code: 'common.unsupported_type', detail: { expected: 'image/webp' } });
  assert.equal(r.status, 415);
  assert.equal(await codeOf(await post(WEBP, { origin: 'https://evil.example' })), 'common.origin_denied');
  assert.equal((await post(WEBP, { who: 'reader' })).status, 403);
  r = await call('/book/api/covers', { db: e.db, who: 'keeper', method: 'POST', body: WEBP });
  assert.equal(r.status, 503);
  assert.equal(await codeOf(r), 'book.storage_unavailable');
  assert.equal(r.headers.get('Retry-After'), '60');
});

test('方法不对：405 common.method_not_allowed 带 Allow（handler 的通用 onRequest；表外的方法先被当 entry 拦）；没绑 D1 → 503 common.unavailable', async () => {
  const res = await call('/book/api/books', { db: null, who: null });
  assert.equal(res.status, 503);
  assert.equal(await codeOf(res), 'common.unavailable');
  const mod = BR.API_ROUTES.get('/api/books');
  const m = mod.onRequest();
  assert.equal(m.status, 405);
  assert.equal(m.headers.get('Allow'), 'GET');
  assert.equal(await codeOf(m), 'common.method_not_allowed');
});
