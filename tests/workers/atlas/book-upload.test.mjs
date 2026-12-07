// 书库分片上传与补封面（space/workers/atlas/src/book/api/uploads*、covers/backfill.js；API 契约 A4 book）：
// - 全链路 POST uploads → PUT uploads/<id>/parts/<n> → POST uploads/<id>/complete（EPUB、PDF、多分片），入库字段、键 book/files/<uuid>.<ext>、
//   书 id = 键里的 uuid，会话在 complete 后删；客户端只给 <id>（= uploadId），键由会话查
// - 续传：同一个 <id> 隔一会儿接着传剩下的分片照样放行；会话 2 小时过期 → 410 book.upload_expired
// - 会话核对：伪造 <id> → 404 book.upload_not_found；D1 出错 fail closed
// - 开上传校验：格式、大小（500 MB 上限 413 common.too_large）、sha256（400 common.bad_params + detail.field）、重复 409 book.exists；没绑 R2 → 503
// - 分片：魔数不对 400 book.bad_file_magic 并中止；空 body 400 book.empty_part 不中止（可重传）；R2 出错 500 book.storage_error（真实错误只进日志）并中止
// - complete：R2 合并失败 400 book.complete_failed；合并后对象不在 / 意外 500 common.internal；重复 409；坏 cover_key 400；封面不在 R2 置空
// - abort：幂等；权限：都要 book-manage + 同源
// - 补封面：cover_key 为空、R2 里有 book/covers/<id>.webp 的写回，只改这一列
// 运行：node --test tests/workers/atlas/book-upload.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SRC, bookEnv, call, seedBook } from './_book-env.mjs';

const S = await import(SRC + '/book/api/uploads/_sessions.js');
const L = await import(SRC + '/book/api/_lib.js');

const EPUB = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]);
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
const SHA = 'c'.repeat(64);
const U = '/book/api/uploads';
const at = (up) => U + '/' + encodeURIComponent(up.id);
const post = (e, p, body, o = {}) => call(p, { ...e, who: 'keeper', method: 'POST', body, ...o });

/** 失败信封 → 码 @param {Response} r */
const codeOf = async (r) => (await r.json()).error.code;

async function init(e, o = {}) {
  const r = await post(e, U, { filename: 'a.' + (o.format || 'epub'), size: 1000, sha256: o.sha || SHA, format: o.format || 'epub' });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.ok, true);
  return j.data;
}
const part = (e, up, n, bytes, o = {}) => call(at(up) + '/parts/' + n, { ...e, who: 'keeper', method: 'PUT', body: bytes, ...o });
const etagOf = async (r) => (await r.json()).data.etag;
const complete = (e, up, parts, extra = {}) => post(e, at(up) + '/complete', { parts, sha256: SHA, meta: { title: '一本书', author: '某人' }, ...extra });

test('EPUB 全链路：开上传 → 分片 → complete；回 {id = uploadId, key}；键 book/files/<uuid>.epub、书 id = uuid；入库字段；会话删掉', async () => {
  const e = bookEnv();
  const up = await init(e);
  assert.deepEqual(Object.keys(up).sort(), ['id', 'key']);
  assert.match(up.key, L.FILE_KEY_RE);
  assert.ok(up.key.startsWith('book/files/') && up.key.endsWith('.epub'));
  assert.equal(e.db.raw.prepare('SELECT upload_id FROM book_upload_sessions').get().upload_id, up.id, '会话按 uploadId 记');
  const p = await part(e, up, 1, EPUB);
  assert.equal(p.status, 200);
  const etag = await etagOf(p);
  const c = await complete(e, up, [{ part_number: 1, etag }], { meta: { title: ' 一本书 ', author: '某人', pages: 12, tags: ['t'], visibility: 'public', in_shelf: 1 } });
  assert.equal(c.status, 200);
  const book = (await c.json()).data;
  const id = book.id;
  assert.equal(id, L.idOfFileKey(up.key));
  assert.equal(book.title, '一本书');
  assert.match(book.created_at, /Z$/);
  const row = e.db.raw.prepare('SELECT * FROM book_items WHERE id = ?').get(id);
  assert.deepEqual({ title: row.title, author: row.author, format: row.format, size: row.size, sha256: row.sha256, r2_key: row.r2_key, pages: row.pages, tags: row.tags, visibility: row.visibility, in_shelf: row.in_shelf },
    { title: '一本书', author: '某人', format: 'epub', size: EPUB.length, sha256: SHA, r2_key: up.key, pages: 12, tags: '["t"]', visibility: 'public', in_shelf: 1 });
  assert.equal(e.db.raw.prepare('SELECT COUNT(*) AS n FROM book_upload_sessions').get().n, 0, 'complete 后删会话');
  assert.equal((await call('/book/api/books/' + id + '/file', { ...e })).status, 200, '公开书传完访客能读');
});

test('PDF 多分片 + 续传：同一个 <id> 分几次传，complete 按顺序拼；默认私密、不上书单', async () => {
  const e = bookEnv();
  const up = await init(e, { format: 'pdf' });
  assert.ok(up.key.endsWith('.pdf'));
  const e1 = await etagOf(await part(e, up, 1, PDF));
  /* 断开后接着传：同一个 <id>，会话还在 */
  const e2 = await etagOf(await part(e, up, 2, new Uint8Array([9, 9, 9])));
  const c = await complete(e, up, [{ part_number: 1, etag: e1 }, { part_number: 2, etag: e2 }]);
  assert.equal(c.status, 200);
  const { id } = (await c.json()).data;
  const row = e.db.raw.prepare('SELECT * FROM book_items WHERE id = ?').get(id);
  assert.equal(row.format, 'pdf');
  assert.equal(row.size, PDF.length + 3);
  assert.equal(row.visibility, 'private');
  assert.equal(row.in_shelf, 0);
  assert.equal((await call('/book/api/books/' + id + '/file', { ...e })).status, 404, '私密书访客 404');
});

test('开上传校验：格式 / 大小 / sha256 → 400 common.bad_params（detail.field）；500 MB 上限 413；sha256 已有 409 book.exists；没绑 R2 503', async () => {
  const e = bookEnv();
  const bad = async (body, status, error) => {
    const r = await post(e, U, body);
    assert.equal(r.status, status, JSON.stringify(body));
    assert.deepEqual((await r.json()).error, error);
  };
  await bad({ size: 1, sha256: SHA, format: 'mobi' }, 400, { code: 'common.bad_params', detail: { field: 'format' } });
  await bad({ size: 0, sha256: SHA, format: 'epub' }, 400, { code: 'common.bad_params', detail: { field: 'size' } });
  await bad({ size: 1.5, sha256: SHA, format: 'epub' }, 400, { code: 'common.bad_params', detail: { field: 'size' } });
  await bad({ size: 1, sha256: 'xyz', format: 'epub' }, 400, { code: 'common.bad_params', detail: { field: 'sha256' } });
  assert.equal(L.MAX_UPLOAD_BYTES, 500 * 1024 * 1024);
  await bad({ size: L.MAX_UPLOAD_BYTES + 1, sha256: SHA, format: 'epub' }, 413, { code: 'common.too_large', detail: { max: L.MAX_UPLOAD_BYTES } });
  assert.equal((await post(e, U, { size: L.MAX_UPLOAD_BYTES, sha256: SHA, format: 'pdf' })).status, 200, '正好 500 MB 可以');
  const b = await seedBook(e, 1, { sha: 'd'.repeat(64), title: '已有' });
  const r = await post(e, U, { size: 1, sha256: 'D'.repeat(64), format: 'epub' });
  assert.equal(r.status, 409);
  assert.deepEqual(await r.json(), { ok: false, error: { code: 'book.exists', detail: { id: b.id, title: '已有' } } }, 'sha256 不分大小写');
  const n = await call(U, { db: e.db, who: 'keeper', method: 'POST', body: { size: 1, sha256: SHA, format: 'epub' } });
  assert.equal(n.status, 503);
  assert.equal(await codeOf(n), 'book.storage_unavailable');
  assert.equal(await codeOf(await post(e, U, '{bad')), 'common.bad_json');
});

test('权限：上传四步都要 book-manage（访客 401，book-use 403）+ 同源（403 common.origin_denied）', async () => {
  const e = bookEnv();
  const up = await init(e);
  const steps = [
    ['POST', U, { size: 1, sha256: SHA, format: 'epub' }],
    ['PUT', at(up) + '/parts/1', EPUB],
    ['POST', at(up) + '/complete', { parts: [{ part_number: 1, etag: 'x' }], sha256: SHA, meta: { title: 't' } }],
    ['POST', at(up) + '/abort', undefined],
  ];
  for (const [method, p, body] of steps) {
    const o = { ...e, method, body };
    assert.equal(await codeOf(await call(p, { ...o, who: null })), 'common.unauthorized', p);
    assert.equal(await codeOf(await call(p, { ...o, who: 'reader' })), 'common.forbidden', p);
    const r = await call(p, { ...o, who: 'keeper', origin: 'https://evil.example' });
    assert.equal(r.status, 403, p);
    assert.equal(await codeOf(r), 'common.origin_denied', p);
  }
  assert.equal(e.r2.calls.uploadPart, 0, '没过门的请求不碰 R2');
  assert.equal((await call(at(up) + '/parts/1', { ...e, who: 'keeper', method: 'POST', body: EPUB })).status, 401, '分片只认 PUT（POST = 表外）');
});

test('会话核对：伪造 <id> → 404 book.upload_not_found；超过 2 小时 → 410 book.upload_expired 并删会话；D1 出错 fail closed', async () => {
  const e = bookEnv();
  const up = await init(e);
  let r = await part(e, { id: 'forged' }, 1, EPUB);
  assert.equal(r.status, 404);
  assert.equal(await codeOf(r), 'book.upload_not_found');
  e.db.raw.prepare('UPDATE book_upload_sessions SET created_at = ?').run(Date.now() - S.SESSION_TTL_MS - 1000);
  r = await part(e, up, 1, EPUB);
  assert.equal(r.status, 410);
  assert.equal(await codeOf(r), 'book.upload_expired');
  assert.equal(e.db.raw.prepare('SELECT COUNT(*) AS n FROM book_upload_sessions').get().n, 0);
  const quiet = console.error;
  console.error = () => {};
  try {
    const broken = { D1_BOOKS: { prepare() { throw new Error('db down'); } } };
    const v = await S.lookupUploadSession(broken, 'x');
    assert.equal(v.response.status, 404);
    assert.equal(await codeOf(v.response), 'book.upload_not_found');
  } finally {
    console.error = quiet;
  }
});

test('分片：n 校验；魔数不对 400 book.bad_file_magic（附字节数）并中止；空 body 400 book.empty_part 不中止；R2 出错 500 book.storage_error，响应不带真实错误', async () => {
  const e = bookEnv();
  let up = await init(e);
  for (const n of ['0', '10001', 'x', '1.5']) {
    const r = await part(e, up, n, EPUB);
    assert.equal(r.status, 400, n);
    assert.deepEqual((await r.json()).error, { code: 'common.bad_params', detail: { field: 'n' } });
  }
  const quiet = console.error;
  console.error = () => {};
  let r;
  try {
    r = await part(e, up, 1, new Uint8Array(0));
  } finally { console.error = quiet; }
  assert.equal(r.status, 400);
  assert.equal(await codeOf(r), 'book.empty_part');
  assert.equal(e.r2.calls.abort, 0, '空 body 不中止');
  assert.equal((await part(e, up, 1, EPUB)).status, 200, '会话还在，可重传');
  console.error = () => {};
  try { r = await part(e, up, 1, PDF); } finally { console.error = quiet; }
  assert.equal(r.status, 400);
  assert.deepEqual(await r.json(), { ok: false, error: { code: 'book.bad_file_magic', detail: { bytes: PDF.length } } });
  assert.equal(e.r2.calls.abort, 1);
  assert.equal(e.db.raw.prepare('SELECT COUNT(*) AS n FROM book_upload_sessions').get().n, 0, '中止后删会话');

  const f = bookEnv({ uploadPart: 'boom-secret' });
  up = await init(f);
  const logs = [];
  console.error = (...a) => logs.push(a.join(' '));
  try { r = await part(f, up, 1, EPUB); } finally { console.error = quiet; }
  assert.equal(r.status, 500);
  const text = await r.text();
  assert.equal(JSON.parse(text).error.code, 'book.storage_error');
  assert.doesNotMatch(text, /boom-secret/, '真实错误不进响应');
  assert.ok(logs.some((l) => l.includes('boom-secret')), '真实错误进日志');
  assert.equal(f.r2.calls.abort, 1);
  assert.equal(f.db.raw.prepare('SELECT COUNT(*) AS n FROM book_upload_sessions').get().n, 0);
});

test('complete：校验；合并失败 400 book.complete_failed；合并后对象不在 / 意外 500 common.internal；重复 409；都中止上传、删会话', async () => {
  const quiet = console.error;
  console.error = () => {};
  try {
    const e = bookEnv();
    let up = await init(e);
    const etag = await etagOf(await part(e, up, 1, EPUB));
    for (const [extra, field] of [[{ parts: [] }, 'parts'], [{ parts: [{ part_number: 0, etag }] }, 'parts'], [{ parts: [{ partNumber: 1, etag }] }, 'parts'],
      [{ sha256: 'x' }, 'sha256'], [{ meta: { title: '  ' } }, 'title'], [{ cover_key: 'covers/x.webp' }, 'cover_key']]) {
      const r = await complete(e, up, extra.parts || [{ part_number: 1, etag }], extra);
      assert.equal(r.status, 400, JSON.stringify(extra));
      assert.deepEqual((await r.json()).error, { code: 'common.bad_params', detail: { field } });
    }
    assert.equal(e.r2.calls.abort, 0, '校验不过不中止，可改了再交');

    /* 合并失败（分片不全） */
    let r = await complete(e, up, [{ part_number: 1, etag }, { part_number: 2, etag: 'missing' }]);
    assert.equal(r.status, 400);
    assert.equal(await codeOf(r), 'book.complete_failed');
    assert.equal(e.db.raw.prepare('SELECT COUNT(*) AS n FROM book_upload_sessions').get().n, 0);

    /* 合并后 head 抛错 = 意外 → 500 common.internal */
    const h = bookEnv();
    up = await init(h);
    const t = await etagOf(await part(h, up, 1, EPUB));
    h.r2.head = async () => { throw new Error('head down'); };
    r = await complete(h, up, [{ part_number: 1, etag: t }]);
    assert.equal(r.status, 500);
    assert.equal(await codeOf(r), 'common.internal');

    /* 合并后对象不在 */
    const g = bookEnv();
    up = await init(g);
    const t2 = await etagOf(await part(g, up, 1, EPUB));
    g.r2.head = async () => null;
    r = await complete(g, up, [{ part_number: 1, etag: t2 }]);
    assert.equal(r.status, 500);
    assert.equal(await codeOf(r), 'common.internal');

    /* 并发重复：开上传之后别人先传完了同一本 */
    const d = bookEnv();
    up = await init(d);
    const t3 = await etagOf(await part(d, up, 1, EPUB));
    const b = await seedBook(d, 1, { sha: SHA });
    r = await complete(d, up, [{ part_number: 1, etag: t3 }]);
    assert.equal(r.status, 409);
    assert.deepEqual(await r.json(), { ok: false, error: { code: 'book.exists', detail: { id: b.id } } });
    assert.equal(d.r2.calls.abort, 1);
  } finally {
    console.error = quiet;
  }
});

test('complete 的封面：cover_key（POST /api/covers 回的键）；R2 里没有就置空、照样入库', async () => {
  const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56]);
  const run = async (withCover) => {
    const e = bookEnv();
    let key = 'book/covers/00000000-0000-4000-8000-0000000000aa.webp';
    if (withCover) key = (await (await post(e, '/book/api/covers', WEBP)).json()).data.key;
    const up = await init(e);
    const etag = await etagOf(await part(e, up, 1, EPUB));
    const r = await complete(e, up, [{ part_number: 1, etag }], { cover_key: key });
    assert.equal(r.status, 200);
    const book = (await r.json()).data;
    return [key, book.cover_key];
  };
  const [k1, got1] = await run(true);
  assert.equal(got1, k1);
  const [, got2] = await run(false);
  assert.equal(got2, null, 'R2 里没有 → 置空');
});

test('abort：幂等（R2 里已经没了也 200），删会话；会话已删 404', async () => {
  const quiet = console.error;
  console.error = () => {};
  try {
    const e = bookEnv();
    const up = await init(e);
    e.r2.uploads.clear();
    const r = await post(e, at(up) + '/abort');
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true, data: { id: up.id } });
    assert.equal(e.db.raw.prepare('SELECT COUNT(*) AS n FROM book_upload_sessions').get().n, 0);
    const again = await post(e, at(up) + '/abort');
    assert.equal(again.status, 404, '会话已删 → 404');
    assert.equal(await codeOf(again), 'book.upload_not_found');
  } finally {
    console.error = quiet;
  }
});

test('补封面：cover_key 为空且 R2 有 book/covers/<id>.webp → 写回；R2 没有保持空；已有封面不动；只改 cover_key；要 manage + 同源', async () => {
  const e = bookEnv();
  const a = await seedBook(e, 1, { cover: false });
  const b = await seedBook(e, 2, { cover: false });
  const c = await seedBook(e, 3);
  e.db.raw.prepare("UPDATE book_items SET cover_key = '' WHERE id = ?").run(b.id);
  await e.r2.put('book/covers/' + a.id + '.webp', new Uint8Array([1]));
  const before = e.db.raw.prepare('SELECT * FROM book_items WHERE id = ?').get(a.id);
  const go = (o = {}) => call('/book/api/covers/backfill', { ...e, who: 'keeper', method: 'POST', ...o });
  assert.equal((await go({ who: null })).status, 401);
  assert.equal((await go({ who: 'reader' })).status, 403);
  assert.equal(await codeOf(await go({ origin: 'https://evil.example' })), 'common.origin_denied');
  const r = await go();
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true, data: { checked: 2, fixed: 1 } });
  const after = e.db.raw.prepare('SELECT * FROM book_items WHERE id = ?').get(a.id);
  assert.deepEqual({ ...after }, { ...before, cover_key: 'book/covers/' + a.id + '.webp' }, '只改 cover_key（updated_at 也不动）');
  assert.equal(e.db.raw.prepare('SELECT cover_key FROM book_items WHERE id = ?').get(b.id).cover_key, '');
  assert.equal(e.db.raw.prepare('SELECT cover_key FROM book_items WHERE id = ?').get(c.id).cover_key, c.cover);
  const n = await call('/book/api/covers/backfill', { db: e.db, who: 'keeper', method: 'POST' });
  assert.equal(n.status, 503, '没绑 R2');
  assert.equal(await codeOf(n), 'book.storage_unavailable');
});
