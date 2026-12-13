// 书库页面的纯逻辑：book-core.js（接口地址、阅读状态、格式化、排版封面）、shelf-core.js（书架过滤 / 排序 / 最近条）、reader-core.js（阅读器设置、进度、格式）。
// 没有 DOM，直接 import 源文件。运行：node --test tests/book/book-core.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';

const BASE = '../../space/web/assets/book/js/';
const C = await import(BASE + 'book-core.js');
const S = await import(BASE + 'shelf-core.js');
const R = await import(BASE + 'reader-core.js');

const book = (id, o = {}) => ({ id, title: 'T' + id, author: '', format: 'epub', created_at: id, in_shelf: 0, percent: null, progress_updated_at: null, ...o });

test('book-core：接口前缀；文件 / 封面只有一条地址 books/<id>/file|cover（权限不进路径）；换封面后封面地址带 updated_at', () => {
  assert.equal(C.API, '/book/api');
  assert.equal(C.fileUrl('a b'), '/book/api/books/a%20b/file');
  assert.equal(C.coverUrl({ id: 'x', cover_key: 'book/covers/k.webp' }), '/book/api/books/x/cover');
  assert.equal(C.coverUrl({ id: 'x', cover_key: 'book/covers/k.webp', updated_at: '2026-12-08T01:02:03.004Z' }), '/book/api/books/x/cover?v=2026-12-08T01%3A02%3A03.004Z');
  assert.equal(C.coverUrl({ id: 'x', cover_key: null }), '');
  assert.equal(C.msOf('1970-01-01T00:00:01.500Z'), 1500);
  assert.equal(C.msOf(42), 42);
  assert.equal(C.msOf(null), 0);
  assert.equal(C.msOf('nope'), 0);
});

/** 把全局 fetch 换成按地址回答的替身，跑完换回来 @param {(url: string, opts: any) => any} answer @param {() => Promise<void>} fn */
async function withFetch(answer, fn) {
  const orig = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, opts) => {
    seen.push(url);
    const [status, body] = answer(String(url), opts);
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  };
  try { await fn(); } finally { globalThis.fetch = orig; }
  return seen;
}

test('book-core：读信封（成功 data / page，失败 error.code，不是信封 HTTP <状态>）；probe 读 GET me；loadBooks 按 next_cursor 取完；status', async () => {
  const ok = await C.envelope(new Response(JSON.stringify({ ok: true, data: [1], page: { next_cursor: null } }), { status: 200 }));
  assert.deepEqual(ok, { ok: true, data: [1], page: { next_cursor: null } });
  assert.deepEqual(await C.envelope(new Response(JSON.stringify({ ok: false, error: { code: 'common.forbidden' } }), { status: 403 })), { ok: false, code: 'common.forbidden', detail: null });
  assert.equal((await C.envelope(new Response('<html>', { status: 502 }))).code, 'HTTP 502');

  /* v6.5.5 第 37 条：GET /book/api/me = {manage, book.catalog, book.cover, book.read}（旧形状 {use, manage} 不留） */
  const ME = { manage: false, 'book.catalog': true, 'book.cover': false, 'book.read': true };
  let seen = await withFetch((u) => (u === '/book/api/me' ? [200, { ok: true, data: ME }] : [404, {}]), async () => {
    assert.deepEqual(await C.probe(), { manage: false, catalog: true, cover: false, read: true });
  });
  assert.deepEqual(seen, ['/book/api/me'], '一个请求问全部');
  assert.equal(C.coverUrl({ id: 'x', cover_key: 'book/covers/k.webp' }), '', 'book.cover 关：不去取封面图（画排版封面）');
  await withFetch(() => [200, { ok: true, data: { use: true, manage: true } }], async () => assert.deepEqual(await C.probe(), { manage: true, catalog: false, cover: false, read: false }, '旧形状的 use 不认；变量缺 = 不能用'));
  await withFetch(() => [500, 'x'], async () => assert.deepEqual(await C.probe(), { manage: false, catalog: false, cover: false, read: false }, '取不到 = 全都没有（fail closed）'));
  await withFetch(() => [200, { ok: true, data: { ...ME, 'book.cover': true } }], async () => assert.equal((await C.probe()).cover, true));
  assert.equal(C.coverUrl({ id: 'x', cover_key: 'book/covers/k.webp' }), '/book/api/books/x/cover', 'book.cover 开：照常');

  const pages = { '': { data: [{ id: 'a' }, { id: 'b' }], next: 'C1' }, C1: { data: [{ id: 'c' }], next: null } };
  seen = await withFetch((u) => {
    const cur = new URL(u, 'https://x').searchParams.get('cursor') || '';
    const p = pages[cur];
    return [200, { ok: true, data: p.data, page: { next_cursor: p.next } }];
  }, async () => {
    assert.deepEqual((await C.loadBooks()).map((b) => b.id), ['a', 'b', 'c']);
  });
  assert.deepEqual(seen, ['/book/api/books?limit=' + C.PAGE_LIMIT, '/book/api/books?limit=' + C.PAGE_LIMIT + '&cursor=C1']);
  await withFetch(() => [503, { ok: false, error: { code: 'common.unavailable' } }], async () => {
    await assert.rejects(C.loadBooks(), /common\.unavailable/);
  });
  await withFetch(() => [200, { ok: true, data: { storage_enabled: false } }], async () => assert.equal(await C.storageEnabled(), false));
  await withFetch(() => [500, 'x'], async () => assert.equal(await C.storageEnabled(), true, '取不到按开着算'));
});

test('book-core：进度百分比钳到 0–100；未读 / 在读 / 已读（≥ 99 算读完）', () => {
  assert.equal(C.pctOf({ percent: null }), null);
  assert.equal(C.pctOf({ percent: 'x' }), null);
  assert.equal(C.pctOf({ percent: 120 }), 100);
  assert.equal(C.pctOf({ percent: -3 }), 0);
  assert.equal(C.readState({ percent: null }), 'unread');
  assert.equal(C.readState({ percent: 0 }), 'unread');
  assert.equal(C.readState({ percent: 42 }), 'reading');
  assert.equal(C.readState({ percent: 99 }), 'read');
  assert.equal(C.READ_DONE, 99);
});

test('book-core：大小 / 日期格式；排版封面转义、按调色板前景 1–6 取色、小尺寸不断行', () => {
  assert.equal(C.fmtSize(512), '512 B');
  assert.equal(C.fmtSize(1536), '1.5 KB');
  assert.equal(C.fmtSize(5 * 1048576), '5.0 MB');
  assert.equal(C.fmtDate(null, 'en'), '');
  assert.equal(C.fmtDate('nope', 'en'), '');
  assert.ok(C.fmtDate(Date.UTC(2026, 10, 28), 'en').includes('2026'));
  for (const t of ['a', '书', '一本很长很长的书名']) { const n = C.genTone(t); assert.ok(n >= 1 && n <= 6, t); }
  assert.equal(C.genTone('同一本'), C.genTone('同一本'));
  const md = C.genCoverHTML('<b>书</b>', 'A&B', 'md');
  assert.match(md, /^<span class="bo-gen bo-gen-c[1-6]" aria-hidden="true">/);
  assert.ok(md.includes('&lt;b&gt;') && md.includes('A&amp;B'));
  const sm = C.genCoverHTML('一二三四五六七八九十', '作者', 'sm');
  assert.doesNotMatch(sm, /<wbr>/);
  assert.doesNotMatch(sm, /bo-gen-a/, '小尺寸不出作者');
  assert.equal(C.coverTitleHTML('三体（全集）'), '三体<wbr>（全集）', '括号前给断行机会，括号里不断');
  assert.equal(C.coverTitleHTML('A：B'), 'A：<wbr>B');
  /* 封面块：有封面是 <img>（失败回落靠 data-*，不写内联 onerror），没有封面是排版封面；角标拼在里面 */
  const box = C.coverBoxHTML({ id: 'a', title: 'x"y', author: '', cover_key: 'book/covers/a.webp' }, 'md', '<i>%</i>');
  assert.match(box, /^<span class="bo-cover"><img class="bo-cover-img" src="\/book\/api\/books\/a\/cover"/);
  assert.doesNotMatch(box, /onerror/);
  assert.ok(box.includes('data-bo-cover-t="x&quot;y"') && box.endsWith('<i>%</i></span>'));
  assert.match(C.coverBoxHTML({ id: 'b', title: 'x', cover_key: '' }), /bo-gen/);
});

test('shelf-core：分组（在读 = 有进度未读完；书单 = in_shelf）、计数、筛选生效判断', () => {
  const list = [book(1, { percent: 50 }), book(2, { percent: 100, in_shelf: 1 }), book(3, { in_shelf: 1 })];
  assert.deepEqual(S.groupCounts(list), { all: 3, reading: 1, shelf: 2 });
  const st = { group: 'all', statuses: new Set(), formats: new Set(), words: [], sort: 'added' };
  assert.equal(S.filtersActive(st), false);
  assert.equal(S.filtersActive({ ...st, words: ['x'] }), true);
  assert.equal(S.filtersActive({ ...st, group: 'shelf' }), true);
  assert.deepEqual(S.visibleBooks(list, { ...st, group: 'reading' }).map((b) => b.id), [1]);
  assert.deepEqual(S.visibleBooks(list, { ...st, group: 'shelf' }).map((b) => b.id), [3, 2]);
});

test('shelf-core：状态 / 格式多选、grep 每个词都要命中书名或作者（不分大小写）、不改原数组', () => {
  const list = [book(1, { title: 'Dune', author: 'Frank Herbert', format: 'epub' }), book(2, { title: '三体', author: '刘慈欣', format: 'pdf', percent: 30 }), book(3, { title: 'Dune Messiah', author: 'Herbert', format: 'PDF' })];
  const st = { group: 'all', statuses: new Set(), formats: new Set(['pdf']), words: [], sort: 'added' };
  assert.deepEqual(S.visibleBooks(list, st).map((b) => b.id), [3, 2], '格式不分大小写');
  assert.deepEqual(S.visibleBooks(list, { ...st, formats: new Set(), statuses: new Set(['reading']) }).map((b) => b.id), [2]);
  assert.deepEqual(S.visibleBooks(list, { ...st, formats: new Set(), statuses: new Set(['unread', 'read']) }).map((b) => b.id), [3, 1]);
  assert.deepEqual(S.grepWords('  Dune   HERBERT '), ['dune', 'herbert']);
  assert.deepEqual(S.visibleBooks(list, { ...st, formats: new Set(), words: S.grepWords('dune herbert') }).map((b) => b.id), [3, 1]);
  assert.deepEqual(S.visibleBooks(list, { ...st, formats: new Set(), words: S.grepWords('刘') }).map((b) => b.id), [2]);
  assert.deepEqual(list.map((b) => b.id), [1, 2, 3], '原数组不动');
});

test('shelf-core：排序（添加时间新的在前 / 书名 / 作者 / 最近阅读：没读过的排后面）', () => {
  const list = [book(1, { title: 'b', author: 'z' }), book(2, { title: 'a', author: 'y', progress_updated_at: 10, percent: 5 }), book(3, { title: 'c', author: 'x', progress_updated_at: 20, percent: 9 })];
  const st = { group: 'all', statuses: new Set(), formats: new Set(), words: [] };
  assert.deepEqual(S.visibleBooks(list, { ...st, sort: 'added' }).map((b) => b.id), [3, 2, 1]);
  assert.deepEqual(S.visibleBooks(list, { ...st, sort: 'title' }, 'en').map((b) => b.id), [2, 1, 3]);
  assert.deepEqual(S.visibleBooks(list, { ...st, sort: 'author' }, 'en').map((b) => b.id), [3, 2, 1]);
  assert.deepEqual(S.visibleBooks(list, { ...st, sort: 'recent' }).map((b) => b.id), [3, 2, 1]);
  /* 接口给的是 ISO 时间（API 契约 A4 book）：照样按时间排 */
  const iso = (ms) => new Date(ms).toISOString();
  const isoList = [book('x', { created_at: iso(3000) }), book('y', { created_at: iso(9000), progress_updated_at: iso(50), percent: 3 }), book('z', { created_at: iso(1000), progress_updated_at: iso(70), percent: 3 })];
  assert.deepEqual(S.visibleBooks(isoList, { ...st, sort: 'added' }).map((b) => b.id), ['y', 'x', 'z']);
  assert.deepEqual(S.visibleBooks(isoList, { ...st, sort: 'recent' }).map((b) => b.id), ['z', 'y', 'x']);
  assert.deepEqual(S.stripOf(isoList, true, false).books.map((b) => b.id), ['z', 'y']);
});

test('shelf-core：最近条（book-use 最近阅读最多 5 本；访客最近添加要 ≥ 8 本公开书；筛选时都没有）、随机、阅读器地址', () => {
  const read = Array.from({ length: 7 }, (_, i) => book(i + 1, { percent: 10, progress_updated_at: 100 + i }));
  const s1 = S.stripOf(read.concat([book(20)]), true, false);
  assert.equal(s1.kind, 'recent');
  assert.deepEqual(s1.books.map((b) => b.id), [7, 6, 5, 4, 3]);
  assert.equal(S.stripOf([book(1)], true, false), null, '没读过的不进最近阅读');
  assert.equal(S.stripOf(read, true, true), null);
  assert.equal(S.stripOf(Array.from({ length: 7 }, (_, i) => book(i)), false, false), null, '公开书不到 8 本');
  const s2 = S.stripOf(Array.from({ length: 9 }, (_, i) => book(i)), false, false);
  assert.equal(s2.kind, 'added');
  assert.deepEqual(s2.books.map((b) => b.id), [8, 7, 6, 5, 4]);
  assert.equal(S.ADDED_STRIP_MIN, 8);
  assert.equal(S.pickRandom([], () => 0), null);
  assert.equal(S.pickRandom([1, 2, 3], () => 0.99), 3);
  assert.equal(S.readHref('/book/zh/read/', 'a&b'), '/book/zh/read/?id=a%26b');
});

test('reader-core：设置缺键 / 类型不对 → 默认值；钳到范围；页边距换算 foliate gap 4%–14%', () => {
  assert.deepEqual(R.sanitizeSettings(null), { fontSize: 18, lineHeight: 1.8, margin: 48, flow: 'paginated', pdfMode: 'width', pdfScale: 1 });
  assert.deepEqual(R.sanitizeSettings({ fontSize: '99', lineHeight: 0.5, margin: 'x', flow: 'scrolled', pdfMode: 'page', pdfScale: 9 }),
    { fontSize: 26, lineHeight: 1.4, margin: 48, flow: 'scrolled', pdfMode: 'page', pdfScale: 4 });
  assert.equal(R.sanitizeSettings({ pdfMode: 'zoom', flow: 'x' }).pdfMode, 'width');
  assert.equal(R.marginToGap(16), '4.0%');
  assert.equal(R.marginToGap(120), '14.0%');
  assert.equal(R.marginToGap(999), '14.0%');
  assert.equal(R.CHROME_MARGIN, '32px', 'foliate 的长度属性要带单位');
  assert.equal(R.LS_SETTINGS, 'sgx-book-reader');
  assert.equal(R.lsProgressKey('x'), 'sgx-book-progress-x');
});

test('reader-core：本地 / 接口进度取新的（接口没有记录回 {}）；EPUB 位置是 CFI、PDF 位置是页码（钳到 1–n）', () => {
  const l = { location: 'epubcfi(/6/2)', percent: 10, updated_at: 1000 };
  const r = { location: 'epubcfi(/6/8)', percent: 30, updated_at: 2000 };
  assert.equal(R.pickProgress(l, r), r);
  assert.equal(R.pickProgress({ ...l, updated_at: 3000 }, r).percent, 10);
  assert.equal(R.pickProgress(l, {}), l);
  assert.equal(R.pickProgress(null, null), null);
  assert.equal(R.pickProgress({ location: '' }, r), r);
  assert.equal(R.pickProgress({ ...l, updated_at: '2026-01-01T00:00:00Z' }, { ...r, updated_at: 1 }).percent, 10, 'ISO 时间也认');
  assert.equal(R.epubLocation(l), 'epubcfi(/6/2)');
  assert.equal(R.epubLocation({ location: '12' }), null);
  assert.equal(R.pdfLocation({ location: '7' }, 10), 7);
  assert.equal(R.pdfLocation({ location: 70 }, 10), 10);
  assert.equal(R.pdfLocation({ location: 'epubcfi(/1)' }, 10), 1);
  assert.equal(R.pdfLocation(null, 10), 1);
});

test('reader-core：格式（书目优先，再看文件头）、轻触分区、EPUB 样式表带字号 / 行距 / 调色板色', () => {
  assert.equal(R.detectFormat('EPUB', new Uint8Array([0x25, 0x50, 0x44, 0x46])), 'epub');
  assert.equal(R.detectFormat('', new Uint8Array([0x25, 0x50, 0x44, 0x46]).buffer), 'pdf');
  assert.equal(R.detectFormat('', new Uint8Array([0x50, 0x4b, 3, 4])), 'epub');
  assert.equal(R.detectFormat('', new Uint8Array([1, 2, 3, 4])), '');
  assert.equal(R.tapZone(10, 0, 100), 'prev');
  assert.equal(R.tapZone(50, 0, 100), 'mid');
  assert.equal(R.tapZone(90, 0, 100), 'next');
  assert.equal(R.tapZone(120, 100, 100, 0.25), 'prev');
  assert.equal(R.tapZone(130, 100, 100, 0.25), 'mid', 'PDF 两边各 25%');
  assert.equal(R.tapZone(5, 0, 0), 'mid');
  const css = R.epubCss({ fontSize: 20, lineHeight: 2 }, { bg: '#111', fg: '#eee', link: '#0af', dark: true });
  assert.match(css, /html\{font-size:20px;background:#111;color:#eee;color-scheme:dark\}/);
  assert.match(css, /line-height:2;/);
  assert.match(css, /a:link,a:visited\{color:#0af\}/);
});
