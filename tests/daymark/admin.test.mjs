// /admin 日刻的纯函数（space/web/assets/daymark/js/dm-lib.js）：列表标题、状态（公开 / 未公开 / 被分组隐藏）、编辑页地址里的 id（前后台分离 v1.2 §三、§六、§十一第 9 条）。
// 运行：node --test tests/daymark/admin.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const src = readFileSync(new URL('../../space/web/assets/daymark/js/dm-lib.js', import.meta.url), 'utf8');
const box = { module: { exports: {} }, console };
vm.createContext(box);
vm.runInContext(src, box);
const L = box.module.exports;
const plain = (v) => JSON.parse(JSON.stringify(v));

test('quoteTitle：正文前 20 字（超出加省略号）+「——作者」，单行；作者空时不加', () => {
  assert.equal(L.quoteTitle({ text: '人生如逆旅', author: '苏轼' }), '人生如逆旅——苏轼');
  assert.equal(L.quoteTitle({ text: '人生如逆旅', author: '  ' }), '人生如逆旅', '作者空 → 不加（同 shareText）');
  const long = '一二三四五六七八九十一二三四五六七八九十多出来';
  assert.equal(L.quoteTitle({ text: long, author: '某' }), '一二三四五六七八九十一二三四五六七八九十……——某');
  assert.equal(L.quoteTitle({ text: '一二三四五六七八九十一二三四五六七八九十', author: '' }), '一二三四五六七八九十一二三四五六七八九十', '正好 20 字不加省略号');
  assert.equal(L.quoteTitle({ text: '第一行\n第二行', author: '' }), '第一行 第二行', '换行压成空格，单行');
  assert.equal(L.quoteTitle({ text: '😀'.repeat(21), author: '' }), '😀'.repeat(20) + '……', '按字（码点）数，不按 UTF-16');
  assert.equal(L.quoteTitle(null), '');
});

test('quoteStatus：自己关 = 未公开；自己开且所属专题全关 = 被分组隐藏；任一专题开或不属于专题 = 公开', () => {
  const cols = [{ id: 'c1', use: true }, { id: 'c2', use: false }, { id: 'c3', use: false }];
  assert.equal(L.quoteStatus({ use: false, collections: ['c1'] }, cols), 'hidden');
  assert.equal(L.quoteStatus({ collections: [] }, cols), 'hidden', '没有 use（不是布尔 true）按关');
  assert.equal(L.quoteStatus({ use: true, collections: [] }, cols), 'public', '不属于任何专题只看自己');
  assert.equal(L.quoteStatus({ use: true }, cols), 'public');
  assert.equal(L.quoteStatus({ use: true, collections: ['c2', 'c3'] }, cols), 'groupHidden');
  assert.equal(L.quoteStatus({ use: true, collections: ['c2', 'c1'] }, cols), 'public', '多专题按 OR');
  assert.equal(L.quoteStatus({ use: true, collections: ['gone'] }, cols), 'public', '不认识的专题 id 不算');
  assert.equal(L.collectionStatus({ use: true }), 'public');
  assert.equal(L.collectionStatus({ use: false }), 'hidden');
  assert.equal(L.collectionStatus({}), 'hidden');
});

test('adminRoute：编辑页地址 → {res, id}；new = 新建；中文 /zh/ 前缀；认不出 null', () => {
  assert.deepEqual(plain(L.adminRoute('/admin/daymark/quotes/0123456789ab/')), { res: 'quotes', id: '0123456789ab' });
  assert.deepEqual(plain(L.adminRoute('/zh/admin/daymark/collections/abcdefabcdef')), { res: 'collections', id: 'abcdefabcdef' });
  assert.deepEqual(plain(L.adminRoute('/admin/daymark/quotes/new/')), { res: 'quotes', id: '' });
  assert.deepEqual(plain(L.adminRoute('/zh/admin/daymark/collections/new/')), { res: 'collections', id: '' });
  for (const p of ['/admin/daymark/', '/admin/daymark/quotes/', '/admin/daymark/quotes/xyz/', '/admin/daymark/tags/0123456789ab/',
    '/daymark/zh/admin/daymark/quotes/new/', '/admin/daymark/quotes/0123456789ab/extra/', '/admin/daymark/quotes/%E0%A4%A/']) {
    assert.equal(L.adminRoute(p), null, p);
  }
});
