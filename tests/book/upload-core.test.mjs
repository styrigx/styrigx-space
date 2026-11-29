// 书库分片上传流程（space/web/assets/book/js/upload-core.js）对着真的接口代码跑：atlas-core 书库（workers/atlas-core/src/book/）
// + 内存 D1 / R2（tests/workers/atlas-core/_book-env.mjs），身份 keeper = 只有 book-manage。
// - EPUB、PDF 各一本：多片 + 封面 + 元数据入库；进度回调到 1
// - 中途断网：同一片网络错误按次数重试后成功；重试用完 → networkOnly 失败、保留 uploadId / 已传分片，再调一次从断开那片续传（不重新 init、不重传已传的片）
// - 会话没了（接口 403 upload-session-invalid）→ 自动从 init 重来一次；不是网络错误的失败清掉续传状态
// - 已有（409）→ exists；没有 book-manage → errNoManage；取消 → 接口 abort、清状态
// 运行：node --test tests/book/upload-core.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REPO, worker, bookSpace, makeD1, makeR2, ORIGIN, CTX } from '../workers/atlas-core/_book-env.mjs';

const U = await import(REPO + '/space/web/assets/book/js/upload-core.js');

const EPUB = (n) => { const b = new Uint8Array(n); b.set([0x50, 0x4b, 0x03, 0x04]); for (let i = 4; i < n; i++) b[i] = i % 251; return b; };
const PDF = (n) => { const b = new Uint8Array(n); b.set([0x25, 0x50, 0x44, 0x46]); for (let i = 4; i < n; i++) b[i] = (i * 7) % 253; return b; };
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 1, 2, 3]);

/** 一套接口：api(path, opts) 走真 worker；fault(path, nth) 返回 'net' 时这次当断网 */
function harness(who = 'keeper', fault) {
  const db = makeD1(), r2 = makeR2();
  const log = [];
  const api = async (path, opts = {}) => {
    const url = new URL('/book/api/' + path, ORIGIN);
    log.push((opts.method || 'GET') + ' ' + url.pathname + (url.searchParams.get('partNumber') ? '#' + url.searchParams.get('partNumber') : ''));
    if (fault && fault(url) === 'net') throw new TypeError('Failed to fetch');
    const headers = { Cookie: 'sgx-session=x', Origin: ORIGIN, ...(opts.headers || {}) };
    return worker.fetch(new Request(url, { method: opts.method || 'GET', headers, body: opts.body }), { SPACE: bookSpace(who), D1_BOOKS: db, R2_BOOKS: r2 }, CTX);
  };
  return { db, r2, api, log };
}

const item = (bytes, name, format, extra = {}) => ({
  file: new File([bytes], name), format, sha256: (format === 'pdf' ? 'b' : 'a').repeat(64), title: '书 ' + name, author: '某人', lang: 'zh',
  tags: '小说，科幻, ', visibility: 'public', inShelf: true, coverBlob: new Blob([WEBP]), pages: 7, ...extra,
});
const deps = (h, o = {}) => ({ api: h.api, chunk: 1024, retryBase: 0, sleep: async () => {}, ...o });
const parts = (log) => log.filter((l) => l.includes('/upload/part'));

test('EPUB 三片 + 封面：init → part ×3 → cover → complete；入库字段、文件按序拼回、进度到 1、续传状态清空', async () => {
  const h = harness();
  const it = item(EPUB(2500), 'a.epub', 'epub');
  const seen = [];
  const r = await U.uploadBook(it, deps(h, { onProgress: (x) => seen.push(x.progress) }));
  assert.equal(r.status, 'done');
  const row = h.db.raw.prepare('SELECT * FROM book_items WHERE id = ?').get(r.id);
  assert.deepEqual({ title: row.title, author: row.author, lang: row.lang, format: row.format, size: row.size, pages: row.pages, tags: row.tags, visibility: row.visibility, in_shelf: row.in_shelf, cover_key: row.cover_key },
    { title: '书 a.epub', author: '某人', lang: 'zh', format: 'epub', size: 2500, pages: 7, tags: '["小说","科幻"]', visibility: 'public', in_shelf: 1, cover_key: 'book/covers/' + r.id + '.webp' });
  assert.deepEqual([...h.r2.m.get(row.r2_key).bytes], [...EPUB(2500)], '三片按顺序拼回原文件');
  assert.deepEqual(parts(h.log), ['POST /book/api/admin/upload/part#1', 'POST /book/api/admin/upload/part#2', 'POST /book/api/admin/upload/part#3']);
  assert.equal(seen[seen.length - 1], 1);
  assert.equal(it.uploadId, null);
  assert.equal(h.db.raw.prepare('SELECT COUNT(*) AS n FROM book_upload_sessions').get().n, 0);
});

test('PDF：第 2 片断网两次后成功（同一片按次数重试，不重新 init）；私密、不上书单、没封面', async () => {
  let n = 0;
  const h = harness('keeper', (u) => (u.searchParams.get('partNumber') === '2' && n++ < 2 ? 'net' : ''));
  const it = item(PDF(2100), 'b.pdf', 'pdf', { visibility: 'private', inShelf: false, coverBlob: null });
  const r = await U.uploadBook(it, deps(h));
  assert.equal(r.status, 'done');
  assert.deepEqual(parts(h.log).map((l) => l.split('#')[1]), ['1', '2', '2', '2', '3']);
  assert.equal(h.log.filter((l) => l.endsWith('/init')).length, 1);
  const row = h.db.raw.prepare('SELECT * FROM book_items WHERE id = ?').get(r.id);
  assert.deepEqual({ format: row.format, size: row.size, visibility: row.visibility, in_shelf: row.in_shelf, cover_key: row.cover_key }, { format: 'pdf', size: 2100, visibility: 'private', in_shelf: 0, cover_key: null });
  assert.deepEqual([...h.r2.m.get(row.r2_key).bytes], [...PDF(2100)]);
});

for (const [name, mk, format] of [['a.epub', EPUB, 'epub'], ['b.pdf', PDF, 'pdf']]) {
  test(format + '：断网把重试用完 → 失败但保留续传状态；再传从断开那片接着传，前面的片不重传', async () => {
    let down = true;
    const h = harness('keeper', (u) => (down && u.searchParams.get('partNumber') === '3' ? 'net' : ''));
    const it = item(mk(4000), name, format);
    await assert.rejects(U.uploadBook(it, deps(h)), (e) => e instanceof U.UploadError && e.networkOnly && e.key === 'errNetwork' && e.retries === U.MAX_NET_TRIES - 1);
    assert.ok(U.canResume(it), '保留 uploadId / key / parts');
    assert.equal(it.parts.length, 2);
    const up = it.uploadId;
    down = false;
    h.log.length = 0;
    const r = await U.uploadBook(it, deps(h));
    assert.equal(r.status, 'done');
    assert.deepEqual(parts(h.log).map((l) => l.split('#')[1]), ['3', '4'], '续传只传剩下的');
    assert.equal(h.log.filter((l) => l.endsWith('/init')).length, 0, '续传不重新 init');
    const row = h.db.raw.prepare('SELECT * FROM book_items WHERE id = ?').get(r.id);
    assert.equal(row.r2_key.split('/').pop().split('.')[0], r.id);
    assert.ok(up.startsWith('mpu-'));
    assert.deepEqual([...h.r2.m.get(row.r2_key).bytes], [...mk(4000)], '续传后文件完整');
  });
}

test('续传时会话没了（403 upload-session-invalid）→ 自动从 init 重来一次，整本重传成功', async () => {
  let down = true;
  const h = harness('keeper', (u) => (down && u.searchParams.get('partNumber') === '2' ? 'net' : ''));
  const it = item(EPUB(2500), 'a.epub', 'epub');
  await assert.rejects(U.uploadBook(it, deps(h)));
  down = false;
  h.db.raw.prepare('DELETE FROM book_upload_sessions').run();
  h.log.length = 0;
  const r = await U.uploadBook(it, deps(h));
  assert.equal(r.status, 'done');
  assert.equal(h.log.filter((l) => l.endsWith('/init')).length, 1, '重来一次 init');
  assert.deepEqual(parts(h.log).map((l) => l.split('#')[1]), ['2', '1', '2', '3']);
});

test('不能重试的错误：文件头不对 → errBadMagic，不重试、清掉续传状态（接口已中止）', async () => {
  const h = harness();
  const bad = EPUB(1500); bad[0] = 0;
  const it = item(bad, 'a.epub', 'epub');
  await assert.rejects(U.uploadBook(it, deps(h)), (e) => e.key === 'errBadMagic' && !e.networkOnly && e.retries === 0);
  assert.equal(it.uploadId, null);
  assert.equal(parts(h.log).length, 1);
});

test('已有同一本（sha256）→ exists；没有 book-manage（book-use）→ errNoManage', async () => {
  const h = harness();
  const a = await U.uploadBook(item(EPUB(900), 'a.epub', 'epub'), deps(h));
  const again = await U.uploadBook(item(EPUB(900), 'a2.epub', 'epub'), deps(h));
  assert.deepEqual(again, { status: 'exists', book: { id: a.id, title: '书 a.epub' } });
  const reader = harness('reader');
  await assert.rejects(U.uploadBook(item(EPUB(900), 'a.epub', 'epub'), deps(reader)), (e) => e.key === 'errNoManage');
  const nobody = harness(null);
  await assert.rejects(U.uploadBook(item(EPUB(900), 'a.epub', 'epub'), deps(nobody)), (e) => e.key === 'errNoManage');
});

test('取消：中止请求、请接口 abort（R2 分片和会话删掉）、清状态', async () => {
  let down = true;
  const h = harness('keeper', (u) => (down && u.searchParams.get('partNumber') === '2' ? 'net' : ''));
  const it = item(EPUB(2500), 'a.epub', 'epub');
  await assert.rejects(U.uploadBook(it, deps(h)));
  assert.equal(h.r2.uploads.size, 1);
  await U.cancelUpload(it, h.api, new AbortController());
  assert.equal(h.r2.uploads.size, 0);
  assert.equal(h.db.raw.prepare('SELECT COUNT(*) AS n FROM book_upload_sessions').get().n, 0);
  assert.equal(it.uploadId, null);
  down = false;
});

test('分片错误分类：part-body-empty / 5xx 可重试；会话类 / 404 / 410 是 sessionGone；接口已中止的不重试', async () => {
  const res = (status, error) => new Response(JSON.stringify({ ok: false, error }), { status, headers: { 'Content-Type': 'application/json' } });
  assert.deepEqual(await U.describePartError(res(400, 'part-body-empty')), { code: 'part-body-empty', key: 'errEmptyPart', retryable: true, sessionGone: false });
  assert.equal((await U.describePartError(res(502, 'x'))).retryable, true);
  for (const c of ['part-r2-error', 'part-failed']) assert.equal((await U.describePartError(res(500, c))).retryable, false, c);
  assert.equal((await U.describePartError(res(503, 'storage'))).key, 'errStorage');
  for (const [s, c] of [[403, 'upload-session-invalid'], [403, 'upload-session-expired'], [404, ''], [410, '']]) assert.equal((await U.describePartError(res(s, c))).sessionGone, true, s + c);
  assert.equal((await U.describePartError(res(400, 'invalid-file-magic'))).retryable, false);
  assert.deepEqual(U.splitTags(' a，b,, c '), ['a', 'b', 'c']);
  assert.equal(U.idOfKey('book/files/1234-ab.pdf'), '1234-ab');
});
