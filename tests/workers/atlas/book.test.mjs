// 书库接口（space/workers/atlas/src/book，公开地址 /book/api/*；设计稿 space-tasks「2026-11-28 书库并入 space 设计稿-v1.0」）：
// - 路由表与 src/book/api 接口文件一一对应；访问表快照（product 都是 book）；每一行在账号 Worker 路由表里都有
// - 权限两档：/private/* = book-use（访客 401、别的组 403、book-use / book-manage / 站长 / root 放行）；/admin/* = book-manage（book-use 403）
// - 私密 404：访客 / 没有 book-use 的拿不到私密书；私密书的文件、封面、书单封面 404，和不存在的回答一样
// - 公开读：书目、文件（Range 206 / 416）、封面、书单（read_url 只给公开书；缓存头）、状态
// - 阅读进度：读 / 写 / 钳到 0–100；书不存在 404；写要同源
// - 管理：改信息 / 可见性、删一本（R2 文件和封面、进度一起删）、写要同源
// 分片上传与补封面见 book-upload.test.mjs。SQL 用 node:sqlite 真跑（CI 用 Node 22）。运行：node --test tests/workers/atlas/book.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { SRC, REPO, bookEnv, call, seedBook, UUID } from './_book-env.mjs';

const BR = await import(SRC + '/book/routes.js');
const BA = await import(SRC + '/book/app.js');
const RA = await import(REPO + '/space/workers/account/src/access/route-access.js');

/** src/book/api 下的接口文件 → /api/<路径>（下划线开头不是接口） */
function apiFiles(dir = SRC + '/book/api', base = '/api') {
  const out = [];
  for (const n of readdirSync(dir)) {
    const full = path.join(dir, n);
    if (statSync(full).isDirectory()) out.push(...apiFiles(full, base + '/' + n));
    else if (n.endsWith('.js') && !n.startsWith('_')) out.push(base + '/' + n.slice(0, -3));
  }
  return out.sort();
}

test('路由表与 src/book/api 接口文件一一对应；访问表快照（product 都是 book）；每一行在账号 Worker 路由表里有、product 一致', () => {
  assert.deepEqual([...BR.API_ROUTES.keys()].sort(), apiFiles());
  assert.deepEqual(BR.ROUTE_ACCESS.map((r) => r.method + ' ' + r.path + ' → ' + r.access), [
    'GET /api/status → public',
    'GET /api/books → public',
    'GET /api/file → public',
    'GET /api/cover → public',
    'GET /api/shelf → public',
    'OPTIONS /api/shelf → public',
    'GET /api/shelf/cover → public',
    'OPTIONS /api/shelf/cover → public',
    'GET /api/private/books → entry',
    'GET /api/private/file → entry',
    'GET /api/private/cover → entry',
    'GET /api/private/me → entry',
    'GET /api/private/progress → entry',
    'PUT /api/private/progress → entry',
    'GET /api/admin/books → entry',
    'PUT /api/admin/book → entry',
    'DELETE /api/admin/book → entry',
    'POST /api/admin/books/backfill-covers → entry',
    'POST /api/admin/cover → entry',
    'POST /api/admin/upload/init → entry',
    'POST /api/admin/upload/part → entry',
    'POST /api/admin/upload/complete → entry',
    'POST /api/admin/upload/abort → entry',
  ]);
  for (const r of BR.ROUTE_ACCESS) {
    assert.equal(r.product, 'book');
    const mod = BR.API_ROUTES.get(r.path);
    assert.ok(mod, r.path);
    assert.equal(typeof mod['onRequest' + r.method.charAt(0) + r.method.slice(1).toLowerCase()], 'function', r.method + ' ' + r.path + ' 有处理函数');
    const acc = RA.ruleOf(r.method, '/book' + r.path);
    assert.ok(acc, '账号路由表有 ' + r.method + ' /book' + r.path);
    assert.equal(acc.product, 'book');
    assert.equal(acc.level === 'public' ? 'public' : 'entry', r.access, '两张表的档对得上：' + r.path);
  }
  /* 表里每个模块的方法都登记了（不在表里的方法 = entry，fail closed） */
  for (const [p, mod] of BR.API_ROUTES) {
    for (const m of ['Get', 'Post', 'Put', 'Delete', 'Options', 'Head']) {
      if (typeof mod['onRequest' + m] === 'function') assert.ok(BR.routeOf(m.toUpperCase(), p), m.toUpperCase() + ' ' + p + ' 在访问表里');
    }
  }
  assert.equal(BR.accessOf('GET', '/api/admin/nope'), 'entry', '表外路径 = entry');
  assert.equal(BR.routeOf('GET', '/api/books/'), BR.routeOf('GET', '/api/books'), '结尾 / 同一条');
  assert.equal(BA.apiPath('/book/api/books'), '/api/books');
  assert.equal(BA.apiPath('/book/books'), '');
});

test('不在表里的路径：一律 401（账号 Worker 也不认，不让人探路由表；路径换了方法也算表外）；回答带 X-Book-Runtime / X-Atlas-Runtime / nosniff / HSTS', async () => {
  const e = bookEnv();
  for (const p of ['/book/api/admin/nope', '/book/api/private', '/book/api/nope']) {
    const r = await call(p, { ...e });
    assert.equal(r.status, 401, p);
    assert.equal((await r.json()).error, 'unauthorized');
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

test('状态：公开；R2_BOOKS 绑了 → storage_enabled true，没绑 → false', async () => {
  const e = bookEnv();
  assert.deepEqual(await (await call('/book/api/status', { ...e })).json(), { storage_enabled: true });
  assert.deepEqual(await (await call('/book/api/status', { db: e.db })).json(), { storage_enabled: false });
});

test('权限两档：/private/* 要 book-use，/admin/* 要 book-manage（没有身份 401，档不够 403）；manage 包含 use', async () => {
  const e = bookEnv();
  const cases = [
    ['/book/api/private/books', 'GET'], ['/book/api/private/me', 'GET'], ['/book/api/private/progress?book_id=x', 'GET'],
  ];
  const admin = [['/book/api/admin/books', 'GET'], ['/book/api/admin/book?id=x', 'DELETE']];
  const st = async (p, method, who) => (await call(p, { ...e, method, who })).status;
  for (const [p, m] of cases) {
    assert.equal(await st(p, m, null), 401, p + ' 访客');
    for (const who of ['temp', 'alice']) assert.equal(await st(p, m, who), 403, p + ' ' + who);
    for (const who of ['reader', 'keeper', 'styrigx', 'root']) assert.equal(await st(p, m, who), 200, p + ' ' + who);
  }
  for (const [p, m] of admin) {
    assert.equal(await st(p, m, null), 401, p + ' 访客');
    for (const who of ['temp', 'alice', 'reader']) assert.equal(await st(p, m, who), 403, p + ' ' + who + '：book-use 管不了');
  }
  assert.deepEqual(await (await call('/book/api/private/me', { ...e, who: 'reader' })).json(), { role: 'owner' });
  for (const who of ['keeper', 'styrigx', 'root']) assert.equal(await st('/book/api/admin/books', 'GET', who), 200, who);
  for (const who of ['keeper', 'styrigx', 'root']) assert.equal(await st('/book/api/admin/book?id=x', 'DELETE', who), 404, who + '：过了门，书不存在');
});

test('私密 404：列表只给能看私密的；私密书的文件、封面、书单封面看不到 = 404，和不存在一样；公开书谁都能读', async () => {
  const e = bookEnv();
  const pub = await seedBook(e, 1, { visibility: 'public', in_shelf: true });
  const pri = await seedBook(e, 2, { visibility: 'private', in_shelf: true });
  const ids = async (who) => (await (await call('/book/api/books', { ...e, who })).json()).books.map((b) => b.id).sort();
  assert.deepEqual(await ids(null), [pub.id]);
  assert.deepEqual(await ids('alice'), [pub.id], '别的产品的组看不到书库的私密书');
  assert.deepEqual(await ids('reader'), [pub.id, pri.id].sort());
  assert.deepEqual(await ids('keeper'), [pub.id, pri.id].sort(), 'manage 包含 use');

  const missing = UUID(9);
  const pairs = [
    ['/book/api/file?id=' + pri.id, '/book/api/file?id=' + missing],
    ['/book/api/cover?key=' + pri.cover, '/book/api/cover?key=book/covers/' + missing + '.webp'],
    ['/book/api/shelf/cover?id=' + pri.id, '/book/api/shelf/cover?id=' + missing],
  ];
  for (const [hiddenPath, missingPath] of pairs) {
    for (const who of [null, 'temp', 'alice']) {
      const a = await call(hiddenPath, { ...e, who });
      const b = await call(missingPath, { ...e, who });
      assert.equal(a.status, 404, hiddenPath + ' ' + who);
      assert.equal(b.status, 404, missingPath);
      assert.deepEqual(await a.json(), await b.json(), '私密 = 不存在，回答一样');
      assert.equal(a.headers.get('Content-Type'), b.headers.get('Content-Type'));
      assert.equal(a.headers.get('Cache-Control'), b.headers.get('Cache-Control'));
    }
    const ok = await call(hiddenPath, { ...e, who: 'reader' });
    assert.equal(ok.status, 200, hiddenPath + ' reader');
    assert.equal(ok.headers.get('Cache-Control'), 'private, no-store', '私密书的内容不进共享缓存');
  }
  for (const p of ['/book/api/file?id=' + pub.id, '/book/api/cover?key=' + pub.cover, '/book/api/shelf/cover?id=' + pub.id]) {
    const r = await call(p, { ...e });
    assert.equal(r.status, 200, p);
  }
  const f = await call('/book/api/file?id=' + pub.id, { ...e });
  assert.equal(f.headers.get('Content-Type'), 'application/epub+zip');
  assert.equal(f.headers.get('Cache-Control'), null, '公开书不加缓存头');
  assert.equal((await call('/book/api/file', { ...e })).status, 400, '缺 id');
  assert.equal((await call('/book/api/cover?key=covers/x.webp', { ...e })).status, 404, 'key 格式不对 = 404');
});

test('私密判断只在私密条目上问 v6：公开书的文件 / 封面不问网关', async () => {
  const e = bookEnv();
  const pub = await seedBook(e, 1);
  const calls = [];
  await call('/book/api/file?id=' + pub.id, { ...e, calls });
  await call('/book/api/cover?key=' + pub.cover, { ...e, calls });
  assert.equal(calls.length, 0);
  const pri = await seedBook(e, 2, { visibility: 'private' });
  await call('/book/api/file?id=' + pri.id, { ...e, calls, who: 'reader' });
  assert.deepEqual(calls.map((c) => c.path + ' ' + c.opts.action), ['/book/api/file private'], '私密条目只问一次 private');
});

test('文件 Range：bytes=a-b → 206；bytes=-n → 尾部；越界 416；没有 Range → 200 整个文件', async () => {
  const e = bookEnv();
  const bytes = new TextEncoder().encode('0123456789');
  const b = await seedBook(e, 1, { bytes, format: 'pdf' });
  const get = (range) => call('/book/api/file?id=' + b.id, { ...e, headers: range ? { Range: range } : {} });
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
  r = await get(null);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('Content-Length'), '10');
});

test('书单：只列 in_shelf 的书；访客只见公开书；read_url 只给公开书；缓存头按内容分；OPTIONS 204 带 CORS', async () => {
  const e = bookEnv();
  const pub = await seedBook(e, 1, { in_shelf: true });
  const pri = await seedBook(e, 2, { visibility: 'private', in_shelf: true });
  await seedBook(e, 3, { in_shelf: false });
  let r = await call('/book/api/shelf', { ...e });
  assert.equal(r.headers.get('Cache-Control'), 'public, max-age=300');
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), 'https://styrigx.com');
  assert.equal(r.headers.get('Vary'), 'Cookie');
  let books = (await r.json()).books;
  assert.deepEqual(books, [{ id: pub.id, title: '书1', author: '', format: 'epub', cover_url: '/book/api/shelf/cover?id=' + pub.id, added_at: 1001, read_url: '/book/read/?id=' + pub.id }]);
  r = await call('/book/api/shelf', { ...e, who: 'reader' });
  assert.equal(r.headers.get('Cache-Control'), 'private, no-store', '含私密书的回答不进共享缓存');
  books = (await r.json()).books;
  assert.deepEqual(books.map((b) => b.id), [pri.id, pub.id]);
  assert.equal('read_url' in books[0], false, '私密书不带阅读地址');
  for (const p of ['/book/api/shelf', '/book/api/shelf/cover']) {
    const o = await call(p, { ...e, method: 'OPTIONS' });
    assert.equal(o.status, 204, p);
    assert.equal(o.headers.get('Access-Control-Allow-Methods'), 'GET, OPTIONS');
  }
  const notShelf = await seedBook(e, 4, { in_shelf: false });
  assert.equal((await call('/book/api/shelf/cover?id=' + notShelf.id, { ...e })).status, 404, '不在书单上的书走不了书单封面');
  const nocover = await seedBook(e, 5, { in_shelf: true, cover: false });
  assert.equal((await call('/book/api/shelf/cover?id=' + nocover.id, { ...e })).status, 404, '没封面 404');
  const c = await call('/book/api/shelf/cover?id=' + pub.id, { ...e });
  assert.equal(c.headers.get('Content-Type'), 'image/webp');
  assert.equal(c.headers.get('Cache-Control'), 'public, max-age=300');
});

test('/private/books：全部书 + 进度（percent / progress_updated_at，没读过 null）；公开列表不带进度', async () => {
  const e = bookEnv();
  const a = await seedBook(e, 1);
  const b = await seedBook(e, 2, { visibility: 'private' });
  e.db.raw.prepare('INSERT INTO book_progress (book_id, location, percent, updated_at) VALUES (?, ?, ?, ?)').run(a.id, 'epubcfi(/6/2)', 42.5, 5000);
  const books = (await (await call('/book/api/private/books', { ...e, who: 'reader' })).json()).books;
  assert.deepEqual(books.map((x) => [x.id, x.percent, x.progress_updated_at]), [[b.id, null, null], [a.id, 42.5, 5000]]);
  assert.equal('r2_key' in books[0], false, '不暴露 R2 键');
  const pub = (await (await call('/book/api/books', { ...e, who: 'reader' })).json()).books;
  for (const x of pub) assert.equal('percent' in x, false);
  const f = await call('/book/api/private/file?id=' + b.id, { ...e, who: 'reader' });
  assert.equal(f.status, 200);
  assert.equal(f.headers.get('Cache-Control'), 'private, no-store');
  assert.equal((await call('/book/api/private/cover?key=' + b.cover, { ...e, who: 'reader' })).status, 200);
  assert.equal((await call('/book/api/private/cover?key=covers/x.webp', { ...e, who: 'reader' })).status, 400);
});

test('阅读进度：book-use 读写；percent 钳到 0–100；书不存在 404；写要同源；没有记录回 {}', async () => {
  const e = bookEnv();
  const b = await seedBook(e, 1, { visibility: 'private' });
  assert.deepEqual(await (await call('/book/api/private/progress?book_id=' + b.id, { ...e, who: 'reader' })).json(), {});
  const put = (body, o = {}) => call('/book/api/private/progress', { ...e, who: 'reader', method: 'PUT', body, ...o });
  let r = await put({ book_id: b.id, location: 'loc', percent: 150 });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.percent, 100);
  assert.equal(j.location, 'loc');
  r = await put({ id: b.id, location: 'loc2', percent: -5 });
  assert.equal((await r.json()).percent, 0, '?id 别名，负数钳到 0');
  const g = await (await call('/book/api/private/progress?id=' + b.id, { ...e, who: 'reader' })).json();
  assert.equal(g.location, 'loc2');
  assert.equal(g.percent, 0);
  assert.equal((await put({ book_id: UUID(9), percent: 1 })).status, 404);
  assert.equal((await put({ percent: 1 })).status, 400);
  assert.equal((await put('{bad', {})).status, 400);
  r = await put({ book_id: b.id, percent: 1 }, { origin: 'https://evil.example' });
  assert.equal(r.status, 403);
  assert.equal((await r.json()).error, 'origin');
  assert.equal((await put({ book_id: b.id, percent: 1 }, { origin: null })).status, 403, '没有 Origin 也拒');
  assert.equal((await put({ book_id: b.id, percent: 1 }, { who: 'alice' })).status, 403);
});

test('管理：列表 + 统计；改信息 / 可见性 / 书单 / 封面；校验；删一本连 R2 文件、封面、进度；写要同源', async () => {
  const e = bookEnv();
  const a = await seedBook(e, 1);
  const b = await seedBook(e, 2, { visibility: 'private' });
  const list = await (await call('/book/api/admin/books', { ...e, who: 'keeper' })).json();
  assert.equal(list.total, 2);
  assert.equal(list.bytes, list.books.reduce((s, x) => s + x.size, 0));

  const put = (id, body, o = {}) => call('/book/api/admin/book?id=' + id, { ...e, who: 'keeper', method: 'PUT', body, ...o });
  assert.equal((await put(b.id, { visibility: 'public', title: ' 新名 ', tags: ['x'], in_shelf: 1 })).status, 200);
  const row = e.db.raw.prepare('SELECT * FROM book_items WHERE id = ?').get(b.id);
  assert.equal(row.visibility, 'public');
  assert.equal(row.title, '新名');
  assert.equal(row.tags, '["x"]');
  assert.equal(row.in_shelf, 1);
  assert.equal((await call('/book/api/file?id=' + b.id, { ...e })).status, 200, '改成公开后访客能读');
  for (const [body, code] of [[{ title: '' }, 'invalid-title'], [{ tags: 'x' }, 'invalid-tags'], [{ visibility: 'secret' }, 'invalid-visibility'],
    [{ coverKey: 'covers/x.webp' }, 'invalid-cover-key'], [{ in_shelf: 2 }, 'invalid-in-shelf'], [{}, 'nothing-to-update']]) {
    const r = await put(b.id, body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal((await r.json()).error, code);
  }
  assert.equal((await put(b.id, { coverKey: null })).status, 200, 'coverKey null = 去掉封面');
  assert.equal((await put(UUID(9), { title: 'x' })).status, 404);
  assert.equal((await put(b.id, { title: 'x' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await put(b.id, { title: 'x' }, { who: 'reader' })).status, 403);

  e.db.raw.prepare('INSERT INTO book_progress (book_id, location, percent, updated_at) VALUES (?, ?, ?, ?)').run(a.id, 'l', 3, 1);
  assert.equal((await call('/book/api/admin/book?id=' + a.id, { ...e, who: 'keeper', method: 'DELETE', origin: 'https://evil.example' })).status, 403);
  const d = await call('/book/api/admin/book?id=' + a.id, { ...e, who: 'keeper', method: 'DELETE' });
  assert.equal(d.status, 200);
  assert.deepEqual(e.r2.calls.deleted.sort(), [a.cover, a.key].sort());
  assert.equal(e.r2.m.has(a.key), false);
  assert.equal(e.db.raw.prepare('SELECT COUNT(*) AS n FROM book_items WHERE id = ?').get(a.id).n, 0);
  assert.equal(e.db.raw.prepare('SELECT COUNT(*) AS n FROM book_progress WHERE book_id = ?').get(a.id).n, 0);
  assert.equal((await call('/book/api/admin/book', { ...e, who: 'keeper', method: 'DELETE' })).status, 400, '缺 id');
  /* 没绑 R2：只删 D1 */
  const c = await seedBook(e, 3);
  assert.equal((await call('/book/api/admin/book?id=' + c.id, { db: e.db, who: 'keeper', method: 'DELETE' })).status, 200);
  assert.equal(e.r2.m.has(c.key), true);
});

test('封面上传：manage + 同源；key 格式、webp 魔数校验；没绑 R2 → 503 storage', async () => {
  const e = bookEnv();
  const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56]);
  const key = 'book/covers/' + UUID(1) + '.webp';
  const post = (k, body, o = {}) => call('/book/api/admin/cover?key=' + k, { ...e, who: 'keeper', method: 'POST', body, ...o });
  let r = await post(key, WEBP);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { key });
  assert.equal(e.r2.m.get(key).httpMetadata.contentType, 'image/webp');
  assert.equal((await post('covers/x.webp', WEBP)).status, 400);
  assert.equal((await post(key, new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]))).status, 400);
  assert.equal((await post(key, WEBP, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await post(key, WEBP, { who: 'reader' })).status, 403);
  r = await call('/book/api/admin/cover?key=' + key, { db: e.db, who: 'keeper', method: 'POST', body: WEBP });
  assert.equal(r.status, 503);
  assert.equal((await r.json()).error, 'storage');
});
