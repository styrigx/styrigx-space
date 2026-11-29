// 阅读器第三方库（space/web/static/book/vendor/，space/scripts/gen/sync-book-vendor.mjs 按白名单从 node_modules 拷）：
// 版本写死、目录和白名单一致、阅读器 / 上传解析用到的模块都在白名单里（foliate-js 的 EPUB 依赖链、pdf.js 库 + worker）。
// 运行：node --test tests/book/vendor.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { VENDOR, OUT } = await import(path.join(REPO, 'space/scripts/gen/sync-book-vendor.mjs'));
const rd = (/** @type {string} */ p) => readFileSync(path.join(REPO, p), 'utf8');

/** @param {string} dir @param {string} [base] @returns {string[]} */
const list = (dir, base = dir) => readdirSync(dir).flatMap((n) => {
  const p = path.join(dir, n);
  return statSync(p).isDirectory() ? list(p, base) : [path.relative(base, p).split(path.sep).join('/')];
});

test('版本只在根 package.json 定，写死（不带 ^ / ~）', () => {
  const pkg = JSON.parse(rd('package.json'));
  assert.match(pkg.devDependencies['foliate-js'], /^\d+\.\d+\.\d+$/);
  assert.match(pkg.devDependencies['pdfjs-dist'], /^\d+\.\d+\.\d+$/);
  assert.deepEqual(Object.keys(VENDOR).sort(), ['foliate-js', 'pdfjs']);
});

test('vendor 目录 = 白名单（多一个少一个都不行），每个库带 LICENSE；pdf.js 的 build/ 拷到目录根', () => {
  const want = {
    'foliate-js': VENDOR['foliate-js'].files.slice().sort(),
    pdfjs: VENDOR.pdfjs.files.map((/** @type {string} */ f) => f.replace(/^build\//, '')).sort(),
  };
  for (const [dir, files] of Object.entries(want)) {
    assert.deepEqual(list(path.join(OUT, dir)).sort(), files, dir);
    assert.ok(files.includes('LICENSE'), dir + ' LICENSE');
  }
  assert.ok(want.pdfjs.includes('pdf.min.mjs') && want.pdfjs.includes('pdf.worker.min.mjs'));
});

test('foliate-js：view.js 打开 EPUB 要的模块（静态 import + EPUB 路径上的动态 import）都在白名单里；不拷别的格式', () => {
  const files = new Set(VENDOR['foliate-js'].files);
  const seen = new Set();
  const walk = (/** @type {string} */ f) => {
    if (seen.has(f)) return;
    seen.add(f);
    assert.ok(files.has(f), '缺 ' + f);
    const src = readFileSync(path.join(OUT, 'foliate-js', f), 'utf8');
    for (const [, rel] of src.matchAll(/^import\s[^'"]*['"](\.[^'"]+)['"]/gm)) walk(path.posix.normalize(path.posix.join(path.posix.dirname(f), rel)));
  };
  /* 阅读器 import view.js；view.js 打开 EPUB 时再动态 import 这几个（mobi / fb2 / comic-book 只给别的格式，不拷） */
  for (const f of ['view.js', 'epub.js', 'vendor/zip.js', 'paginator.js', 'fixed-layout.js', 'search.js']) walk(f);
  for (const f of ['mobi.js', 'fb2.js', 'comic-book.js', 'dict.js']) assert.ok(!files.has(f), f + ' 不拷');
});

test('页面只 import 白名单里的 vendor 模块（book-meta.js importVendor 的字面量地址）', () => {
  const all = new Set(Object.entries(VENDOR).flatMap(([dir, spec]) => spec.files.map((/** @type {string} */ f) => dir + '/' + f.replace(spec.flatten || '\u0000', ''))));
  const used = [];
  for (const f of ['book-meta.js', 'reader.js', 'shelf.js', 'upload-queue.js']) {
    for (const [, rel] of rd('space/web/assets/book/js/' + f).matchAll(/(?:importVendor|vendorUrl)\('([^']+)'\)/g)) used.push(rel);
  }
  assert.ok(used.includes('foliate-js/view.js') && used.includes('pdfjs/pdf.min.mjs') && used.includes('pdfjs/pdf.worker.min.mjs'), used.join(', '));
  for (const u of used) assert.ok(all.has(u), u);
});

test('sync-book-vendor.mjs --check 通过（node_modules 和仓库里的副本逐字节一致）', { skip: !existsSync(path.join(REPO, 'node_modules/pdfjs-dist')) && '没装依赖' }, () => {
  const out = execFileSync(process.execPath, [path.join(REPO, 'space/scripts/gen/sync-book-vendor.mjs'), '--check'], { encoding: 'utf8' });
  assert.match(out, /OK: book vendor in sync/);
});
