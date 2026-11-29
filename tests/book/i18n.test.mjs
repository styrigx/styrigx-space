// 书库字符串表（data/book/i18n/<语言>.yaml）：中文表和英文表键一一对应；模板用到的 $tr.<组>.<键> 和页面脚本的 tx('<键>') 在英文表里都有；
// 没有阅读器主题那组文案（配色跟共享外壳调色板）。运行：node --test tests/book/i18n.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { REPO, rawTable, tableLangs, strings, flatKeys } from '../fixtures/strings.mjs';

const rd = (/** @type {string} */ p) => readFileSync(path.join(REPO, p), 'utf8');
const EN = strings('book', 'en');
/** @param {any} o @param {string} dotted */
const has = (o, dotted) => dotted.split('.').reduce((a, k) => (a && typeof a === 'object' ? a[k] : undefined), o) != null;

test('中英两份表，键一一对应（品牌名 site.name 以外都有译文）', () => {
  assert.deepEqual(tableLangs('book'), ['en', 'zh']);
  const en = flatKeys(rawTable('book', 'en')).sort();
  const zh = flatKeys(rawTable('book', 'zh')).sort();
  assert.deepEqual(zh, en);
  for (const k of en) assert.notEqual(String(has(rawTable('book', 'zh'), k) ? k.split('.').reduce((a, x) => a[x], rawTable('book', 'zh')) : '').trim(), '', 'zh ' + k);
});

test('模板用到的 $tr.<组>.<键>、(index $tr.js "<表>").<键> 在英文表里都有', () => {
  const dir = path.join(REPO, 'space/web/layouts/book');
  const missing = [];
  for (const f of readdirSync(dir)) {
    const src = rd('space/web/layouts/book/' + f);
    for (const [, k] of src.matchAll(/\$tr\.((?!frame\b)[\w]+(?:\.[\w]+)+)/g)) if (!has(EN, k)) missing.push(f + ': ' + k);
    for (const [, t, k] of src.matchAll(/\(index \$tr\.js "(\w+)"\)\.(\w+)/g)) if (!has(EN, 'js.' + t + '.' + k)) missing.push(f + ': js.' + t + '.' + k);
  }
  assert.deepEqual(missing, []);
});

test("页面脚本：i18nTable('<表>') 的 tx('<键>') 在英文表 js.<表> 里都有（上传队列拿上传页传进来的 tx）", () => {
  const files = [['shelf.js', 'book'], ['reader.js', 'bookReader'], ['admin.js', 'bookUpload'], ['upload-queue.js', 'bookUpload']];
  const missing = [];
  for (const [f, table] of files) {
    const src = rd('space/web/assets/book/js/' + f);
    const m = /i18nTable\('(\w+)'\)/.exec(src);
    if (m) assert.equal(m[1], table, f);
    for (const [, k] of src.matchAll(/\btx\('(\w+)'/g)) if (!has(EN, `js.${table}.${k}`)) missing.push(`${f}: js.${table}.${k}`);
  }
  /* upload-core.js 的错误键（UploadError.key）也在 js.bookUpload 里 */
  for (const [, k] of rd('space/web/assets/book/js/upload-core.js').matchAll(/'(err[A-Z]\w+)'/g)) if (!has(EN, 'js.bookUpload.' + k)) missing.push('upload-core.js: ' + k);
  assert.deepEqual(missing, []);
});

test('没有阅读器自己的主题文案（浅色 / 护眼 / 深色、主题说明）：配色跟共享外壳调色板', () => {
  for (const l of ['en', 'zh']) {
    const r = rawTable('book', l).read || {};
    for (const k of ['theme', 'light', 'sepia', 'dark', 'themeNote']) assert.equal(r[k], undefined, l + ' read.' + k);
  }
});

test('占位符：中文表和英文表的 {名} 一致', () => {
  const ph = (/** @type {string} */ s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
  const zh = rawTable('book', 'zh');
  for (const k of flatKeys(rawTable('book', 'en'))) {
    const get = (/** @type {any} */ o) => k.split('.').reduce((a, x) => (a ? a[x] : undefined), o);
    assert.equal(ph(get(zh)), ph(get(rawTable('book', 'en'))), k);
  }
});
