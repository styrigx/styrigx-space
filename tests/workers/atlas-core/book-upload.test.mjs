// 书库分片上传与补封面（workers/atlas-core/src/book/api/admin/upload/*、admin/books/backfill-covers.js）：
// - 全链路 init → part → complete（EPUB、PDF、多分片），入库字段、键 book/files/<uuid>.<ext>、id = 键里的 uuid，会话在 complete 后删
// - 续传：同一个 uploadId 隔一会儿接着传剩下的分片照样放行；会话 2 小时过期 → 403 upload-session-expired
// - 会话核对：伪造 uploadId / uploadId 与键不符 → 403 upload-session-invalid；D1 出错 fail closed
// - init 校验：格式、大小（500 MB 上限 413）、sha256、重复 409；没绑 R2 → 503 storage
// - part：魔数不对 400 并中止；空 body 400 不中止（可重传）；R2 出错 500 part-r2-error（真实错误只进日志）并中止
// - complete：R2 合并失败 400 complete-failed；合并后对象不在 500 upload-not-found；意外 500；重复 409；坏 coverKey 400；封面不在 R2 置空
// - abort：幂等；权限：都要 book-manage + 同源
// - 补封面：cover_key 为空、R2 里有 book/covers/<id>.webp 的写回，只改这一列
// 运行：node --test tests/workers/atlas-core/book-upload.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SRC, bookEnv, call, seedBook, UUID } from './_book-env.mjs';

const S = await import(SRC + '/book/api/admin/upload/_sessions.js');
const L = await import(SRC + '/book/api/_lib.js');

const EPUB = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]);
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
const SHA = 'c'.repeat(64);
const post = (e, p, body, o = {}) => call('/book/api/admin/upload/' + p, { ...e, who: 'keeper', method: 'POST', body, ...o });

async function init(e, o = {}) {
  const r = await post(e, 'init', { filename: 'a.' + (o.format || 'epub'), size: 1000, sha256: o.sha || SHA, format: o.format || 'epub' });
  assert.equal(r.status, 200);
  return r.json();
}
const part = (e, up, n, bytes, o = {}) => post(e, `part?uploadId=${encodeURIComponent(up.uploadId)}&key=${encodeURIComponent(up.key)}&partNumber=${n}`, bytes, o);
const complete = (e, up, parts, extra = {}) => post(e, 'complete', { uploadId: up.uploadId, key: up.key, parts, sha256: SHA, meta: { title: '一本书', author: '某人' }, ...extra });

test('EPUB 全链路：init → part → complete；键 book/files/<uuid>.epub、id = uuid；入库字段；会话删掉', async () => {
  const e = bookEnv();
  const up = await init(e);
  assert.match(up.key, L.FILE_KEY_RE);
  assert.ok(up.key.startsWith('book/files/') && up.key.endsWith('.epub'));
  assert.equal(e.db.raw.prepare('SELECT COUNT(*) AS n FROM book_upload_sessions').get().n, 1, 'init 记会话');
  const p = await part(e, up, 1, EPUB);
  assert.equal(p.status, 200);
  const { etag } = await p.json();
  const c = await complete(e, up, [{ partNumber: 1, etag }], { meta: { title: ' 一本书 ', author: '某人', pages: 12, tags: ['t'], visibility: 'public', in_shelf: 1 } });
  assert.equal(c.status, 200);
  const { id } = await c.json();
  assert.equal(id, L.idOfFileKey(up.key));
  const row = e.db.raw.prepare('SELECT * FROM book_items WHERE id = ?').get(id);
  assert.deepEqual({ title: row.title, author: row.author, format: row.format, size: row.size, sha256: row.sha256, r2_key: row.r2_key, pages: row.pages, tags: row.tags, visibility: row.visibility, in_shelf: row.in_shelf },
    { title: '一本书', author: '某人', format: 'epub', size: EPUB.length, sha256: SHA, r2_key: up.key, pages: 12, tags: '["t"]', visibility: 'public', in_shelf: 1 });
  assert.equal(e.db.raw.prepare('SELECT COUNT(*) AS n FROM book_upload_sessions').get().n, 0, 'complete 后删会话');
  assert.equal((await call('/book/api/file?id=' + id, { ...e })).status, 200, '公开书传完访客能读');
});

test('PDF 多分片 + 续传：同一个 uploadId 分几次传，complete 按顺序拼；默认私密、不上书单', async () => {
  const e = bookEnv();
  const up = await init(e, { format: 'pdf' });
  assert.ok(up.key.endsWith('.pdf'));
  const e1 = (await (await part(e, up, 1, PDF)).json()).etag;
  /* 断开后接着传：同一个 uploadId、同一个键，会话还在 */
  const e2 = (await (await part(e, up, 2, new Uint8Array([9, 9, 9]))).json()).etag;
  const c = await complete(e, up, [{ partNumber: 1, etag: e1 }, { partNumber: 2, etag: e2 }]);
  assert.equal(c.status, 200);
  const { id } = await c.json();
  const row = e.db.raw.prepare('SELECT * FROM book_items WHERE id = ?').get(id);
  assert.equal(row.format, 'pdf');
  assert.equal(row.size, PDF.length + 3);
  assert.equal(row.visibility, 'private');
  assert.equal(row.in_shelf, 0);
  assert.equal((await call('/book/api/file?id=' + id, { ...e })).status, 404, '私密书访客 404');
});

test('init 校验：格式 / 大小 / sha256；500 MB 上限 413；sha256 已有 409；没绑 R2 503', async () => {
  const e = bookEnv();
  const bad = async (body, status, code) => {
    const r = await post(e, 'init', body);
    assert.equal(r.status, status, JSON.stringify(body));
    assert.equal((await r.json()).error, code);
  };
  await bad({ size: 1, sha256: SHA, format: 'mobi' }, 400, 'invalid-format');
  await bad({ size: 0, sha256: SHA, format: 'epub' }, 400, 'invalid-size');
  await bad({ size: 1.5, sha256: SHA, format: 'epub' }, 400, 'invalid-size');
  await bad({ size: 1, sha256: 'xyz', format: 'epub' }, 400, 'invalid-sha256');
  assert.equal(L.MAX_UPLOAD_BYTES, 500 * 1024 * 1024);
  await bad({ size: L.MAX_UPLOAD_BYTES + 1, sha256: SHA, format: 'epub' }, 413, 'too-large');
  assert.equal((await post(e, 'init', { size: L.MAX_UPLOAD_BYTES, sha256: SHA, format: 'pdf' })).status, 200, '正好 500 MB 可以');
  const b = await seedBook(e, 1, { sha: 'd'.repeat(64), title: '已有' });
  const r = await post(e, 'init', { size: 1, sha256: 'D'.repeat(64), format: 'epub' });
  assert.equal(r.status, 409);
  assert.deepEqual(await r.json(), { ok: false, exists: true, book: { id: b.id, title: '已有' } }, 'sha256 不分大小写');
  const n = await call('/book/api/admin/upload/init', { db: e.db, who: 'keeper', method: 'POST', body: { size: 1, sha256: SHA, format: 'epub' } });
  assert.equal(n.status, 503);
  assert.equal((await post(e, 'init', '{bad')).status, 400);
});

test('权限：上传四步都要 book-manage（访客 401，book-use 403）+ 同源（403 origin）', async () => {
  const e = bookEnv();
  const up = await init(e);
  const steps = [
    ['init', { size: 1, sha256: SHA, format: 'epub' }],
    [`part?uploadId=${up.uploadId}&key=${up.key}&partNumber=1`, EPUB],
    ['complete', { uploadId: up.uploadId, key: up.key, parts: [{ partNumber: 1, etag: 'x' }], sha256: SHA, meta: { title: 't' } }],
    ['abort', { uploadId: up.uploadId, key: up.key }],
  ];
  for (const [p, body] of steps) {
    assert.equal((await post(e, p, body, { who: null })).status, 401, p);
    assert.equal((await post(e, p, body, { who: 'reader' })).status, 403, p);
    const r = await post(e, p, body, { origin: 'https://evil.example' });
    assert.equal(r.status, 403, p);
    assert.equal((await r.json()).error, 'origin', p);
  }
  assert.equal(e.r2.calls.uploadPart, 0, '没过门的请求不碰 R2');
});

test('会话核对：伪造 uploadId、uploadId 与键不符 → 403 upload-session-invalid；超过 2 小时 → 403 upload-session-expired 并删会话；D1 出错 fail closed', async () => {
  const e = bookEnv();
  const up = await init(e);
  let r = await part(e, { uploadId: 'forged', key: up.key }, 1, EPUB);
  assert.equal(r.status, 403);
  assert.equal((await r.json()).error, 'upload-session-invalid');
  r = await part(e, { uploadId: up.uploadId, key: 'book/files/' + UUID(7) + '.epub' }, 1, EPUB);
  assert.equal((await r.json()).error, 'upload-session-invalid');
  e.db.raw.prepare('UPDATE book_upload_sessions SET created_at = ?').run(Date.now() - S.SESSION_TTL_MS - 1000);
  r = await part(e, up, 1, EPUB);
  assert.equal(r.status, 403);
  assert.equal((await r.json()).error, 'upload-session-expired');
  assert.equal(e.db.raw.prepare('SELECT COUNT(*) AS n FROM book_upload_sessions').get().n, 0);
  const broken = { D1_BOOKS: { prepare() { throw new Error('db down'); } } };
  const v = await S.verifyUploadSession(broken, 'x', 'y');
  assert.equal(v.response.status, 403);
  assert.equal((await v.response.json()).error, 'upload-session-invalid');
});

test('part：校验参数；魔数不对 400 invalid-file-magic（附字节数）并中止；空 body 400 不中止；R2 出错 500 part-r2-error，响应不带真实错误', async () => {
  const e = bookEnv();
  let up = await init(e);
  for (const [q, code] of [[`part?key=${up.key}&partNumber=1`, 'missing-upload-id'], [`part?uploadId=${up.uploadId}&key=books/x.epub&partNumber=1`, 'invalid-key'],
    [`part?uploadId=${up.uploadId}&key=${up.key}&partNumber=0`, 'invalid-part-number'], [`part?uploadId=${up.uploadId}&key=${up.key}&partNumber=10001`, 'invalid-part-number']]) {
    const r = await post(e, q, EPUB);
    assert.equal(r.status, 400, q);
    assert.equal((await r.json()).error, code);
  }
  let r = await part(e, up, 1, new Uint8Array(0));
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error, 'part-body-empty');
  assert.equal(e.r2.calls.abort, 0, '空 body 不中止');
  assert.equal((await part(e, up, 1, EPUB)).status, 200, '会话还在，可重传');
  r = await part(e, up, 1, PDF);
  assert.equal(r.status, 400);
  assert.deepEqual(await r.json(), { ok: false, error: 'invalid-file-magic', detail: { bytes: PDF.length } });
  assert.equal(e.r2.calls.abort, 1);
  assert.equal(e.db.raw.prepare('SELECT COUNT(*) AS n FROM book_upload_sessions').get().n, 0, '中止后删会话');

  const f = bookEnv({ uploadPart: 'boom-secret' });
  up = await init(f);
  const logs = [];
  const orig = console.error;
  console.error = (...a) => logs.push(a.join(' '));
  try { r = await part(f, up, 1, EPUB); } finally { console.error = orig; }
  assert.equal(r.status, 500);
  const text = await r.text();
  assert.match(text, /part-r2-error/);
  assert.doesNotMatch(text, /boom-secret/, '真实错误不进响应');
  assert.ok(logs.some((l) => l.includes('boom-secret')), '真实错误进日志');
  assert.equal(f.r2.calls.abort, 1);
  assert.equal(f.db.raw.prepare('SELECT COUNT(*) AS n FROM book_upload_sessions').get().n, 0);
});

test('complete：校验；合并失败 400 complete-failed；合并后对象不在 500 upload-not-found；重复 409；都中止上传、删会话', async () => {
  const quiet = console.error;
  console.error = () => {};
  try {
    const e = bookEnv();
    let up = await init(e);
    const etag = (await (await part(e, up, 1, EPUB)).json()).etag;
    for (const [extra, code] of [[{ parts: [] }, 'invalid-parts'], [{ parts: [{ partNumber: 0, etag }] }, 'invalid-parts'], [{ sha256: 'x' }, 'invalid-sha256'],
      [{ meta: { title: '  ' } }, 'missing-title'], [{ coverKey: 'covers/x.webp' }, 'invalid-cover-key']]) {
      const r = await complete(e, up, extra.parts || [{ partNumber: 1, etag }], extra);
      assert.equal(r.status, 400, JSON.stringify(extra));
      assert.equal((await r.json()).error, code);
    }
    assert.equal(e.r2.calls.abort, 0, '校验不过不中止，可改了再交');

    /* 合并失败（分片不全） */
    let r = await complete(e, up, [{ partNumber: 1, etag }, { partNumber: 2, etag: 'missing' }]);
    assert.equal(r.status, 400);
    assert.equal((await r.json()).error, 'complete-failed');
    assert.equal(e.db.raw.prepare('SELECT COUNT(*) AS n FROM book_upload_sessions').get().n, 0);

    /* 合并后 head 抛错 = 意外 → 500 complete-failed */
    const h = bookEnv();
    up = await init(h);
    const t = (await (await part(h, up, 1, EPUB)).json()).etag;
    h.r2.head = async () => { throw new Error('head down'); };
    r = await complete(h, up, [{ partNumber: 1, etag: t }]);
    assert.equal(r.status, 500);
    assert.equal((await r.json()).error, 'complete-failed');

    /* 合并后对象不在 */
    const g = bookEnv();
    up = await init(g);
    const t2 = (await (await part(g, up, 1, EPUB)).json()).etag;
    g.r2.head = async () => null;
    r = await complete(g, up, [{ partNumber: 1, etag: t2 }]);
    assert.equal(r.status, 500);
    assert.equal((await r.json()).error, 'upload-not-found');

    /* 并发重复：init 之后别人先传完了同一本 */
    const d = bookEnv();
    up = await init(d);
    const t3 = (await (await part(d, up, 1, EPUB)).json()).etag;
    const b = await seedBook(d, 1, { sha: SHA });
    r = await complete(d, up, [{ partNumber: 1, etag: t3 }]);
    assert.equal(r.status, 409);
    assert.deepEqual(await r.json(), { ok: false, exists: true, book: { id: b.id } });
    assert.equal(d.r2.calls.abort, 1);
  } finally {
    console.error = quiet;
  }
});

test('complete 的封面：coverKey 顶层或 meta 里（顶层优先）；R2 里没有就置空、照样入库', async () => {
  const run = async (extra, putCover) => {
    const e = bookEnv();
    if (putCover) await e.r2.put(putCover, new Uint8Array([1]));
    const up = await init(e);
    const etag = (await (await part(e, up, 1, EPUB)).json()).etag;
    const r = await complete(e, up, [{ partNumber: 1, etag }], extra);
    assert.equal(r.status, 200);
    const { id } = await r.json();
    return e.db.raw.prepare('SELECT cover_key FROM book_items WHERE id = ?').get(id).cover_key;
  };
  const k1 = 'book/covers/' + UUID(1) + '.webp';
  const k2 = 'book/covers/' + UUID(2) + '.webp';
  assert.equal(await run({ coverKey: k1 }, k1), k1);
  assert.equal(await run({ meta: { title: 't', coverKey: k1 } }, k1), k1, 'meta 里的也认');
  assert.equal(await run({ coverKey: k2, meta: { title: 't', coverKey: k1 } }, k2), k2, '顶层优先');
  assert.equal(await run({ coverKey: k1 }, null), null, 'R2 里没有 → 置空');
});

test('abort：幂等（R2 里已经没了也 200），删会话；校验参数', async () => {
  const quiet = console.error;
  console.error = () => {};
  try {
    const e = bookEnv();
    const up = await init(e);
    e.r2.uploads.clear();
    const r = await post(e, 'abort', { uploadId: up.uploadId, key: up.key });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true });
    assert.equal(e.db.raw.prepare('SELECT COUNT(*) AS n FROM book_upload_sessions').get().n, 0);
    assert.equal((await post(e, 'abort', { uploadId: up.uploadId, key: up.key })).status, 403, '会话已删 → 403');
    assert.equal((await post(e, 'abort', { key: up.key })).status, 400);
    assert.equal((await post(e, 'abort', { uploadId: 'x', key: 'books/x.epub' })).status, 400);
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
  const go = (o = {}) => call('/book/api/admin/books/backfill-covers', { ...e, who: 'keeper', method: 'POST', ...o });
  assert.equal((await go({ who: null })).status, 401);
  assert.equal((await go({ who: 'reader' })).status, 403);
  assert.equal((await go({ origin: 'https://evil.example' })).status, 403);
  const r = await go();
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { checked: 2, fixed: 1 });
  const after = e.db.raw.prepare('SELECT * FROM book_items WHERE id = ?').get(a.id);
  assert.deepEqual({ ...after }, { ...before, cover_key: 'book/covers/' + a.id + '.webp' }, '只改 cover_key（updated_at 也不动）');
  assert.equal(e.db.raw.prepare('SELECT cover_key FROM book_items WHERE id = ?').get(b.id).cover_key, '');
  assert.equal(e.db.raw.prepare('SELECT cover_key FROM book_items WHERE id = ?').get(c.id).cover_key, c.cover);
  assert.equal((await call('/book/api/admin/books/backfill-covers', { db: e.db, who: 'keeper', method: 'POST' })).status, 503, '没绑 R2');
});
