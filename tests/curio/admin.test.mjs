// /admin 奇趣的纯函数（space/web/assets/curio/js/cu-lib.js）：列表标题、状态（公开 / 未公开 / 被分组隐藏）、「未公开」标记、编辑页地址里的 id、导出文件名
// （前后台分离 v1.4 §三、§五、§六、§十二 U2 定案）；单次票的出错归一（GUI 通行密钥单次票，v6.5.5 第 17 条，§十二第 8、9 条）。
// 运行：node --test tests/curio/admin.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const src = readFileSync(new URL('../../space/web/assets/curio/js/cu-lib.js', import.meta.url), 'utf8');
const box = { module: { exports: {} }, console, URL };
vm.createContext(box);
vm.runInContext(src, box);
const L = box.module.exports;
const plain = (v) => JSON.parse(JSON.stringify(v));

test('linkStatus：自己关 = 未公开；自己开、分类关（或分类不在）= 被分组隐藏；都开 = 公开（一条收藏只属于一个分类，不需要 OR）', () => {
  assert.equal(L.linkStatus({ use: false }, { use: true }), 'hidden');
  assert.equal(L.linkStatus({}, { use: true }), 'hidden', '没有 use（不是布尔 true）按关');
  assert.equal(L.linkStatus({ use: false }, { use: false }), 'hidden', '自己关时就是未公开，不看分类');
  assert.equal(L.linkStatus({ use: true }, { use: false }), 'groupHidden');
  assert.equal(L.linkStatus({ use: true }, null), 'groupHidden', '分类不在 = 对外不可见');
  assert.equal(L.linkStatus({ use: true }, { use: true }), 'public');
  assert.equal(L.categoryStatus({ use: true }), 'public');
  assert.equal(L.categoryStatus({ use: false }), 'hidden');
  assert.equal(L.categoryStatus({}), 'hidden');
});

test('hiddenMark：浏览页「未公开」标记 = 对外不可见（自己关，或被分类隐藏）', () => {
  assert.equal(L.hiddenMark({ use: false }, { use: true }), true);
  assert.equal(L.hiddenMark({ use: true }, { use: false }), true, '被分组隐藏的浏览页同标「未公开」');
  assert.equal(L.hiddenMark({ use: true }, { use: true }), false);
});

test('linkTitle：名字 · 域名（取页面语言那份，没有名字只出域名）', () => {
  const l = { url: 'https://www.github.com/x', name: { zh: '代码', en: 'Code' } };
  assert.equal(L.linkTitle(l, 'zh'), '代码 · github.com');
  assert.equal(L.linkTitle(l, 'en'), 'Code · github.com');
  assert.equal(L.linkTitle({ url: 'https://ip.sb/', name: { zh: '', en: '' } }, 'zh'), 'ip.sb');
  assert.equal(L.linkTitle(null, 'zh'), '');
});

test('adminRoute：编辑页地址 → {res, id}；new = 新建；中文 /zh/ 前缀；id 是正整数；认不出 null', () => {
  assert.deepEqual(plain(L.adminRoute('/admin/curio/categories/12/')), { res: 'categories', id: '12' });
  assert.deepEqual(plain(L.adminRoute('/zh/admin/curio/links/345')), { res: 'links', id: '345' });
  assert.deepEqual(plain(L.adminRoute('/admin/curio/links/new/')), { res: 'links', id: '' });
  assert.deepEqual(plain(L.adminRoute('/zh/admin/curio/categories/new/')), { res: 'categories', id: '' });
  for (const p of ['/admin/curio/', '/admin/curio/links/', '/admin/curio/links/0/', '/admin/curio/links/01/', '/admin/curio/links/abc/', '/admin/curio/tags/1/',
    '/curio/zh/admin/curio/links/new/', '/admin/curio/links/1/extra/', '/admin/curio/links/%E0%A4%A/', '/admin/daymark/quotes/new/']) {
    assert.equal(L.adminRoute(p), null, p);
  }
});

test('fileNameOf：导出的 Content-Disposition → 文件名；坏的 / 没有回 curio.html', () => {
  assert.equal(L.fileNameOf('attachment; filename="curio-20261214.html"'), 'curio-20261214.html');
  assert.equal(L.fileNameOf(null), 'curio.html');
  assert.equal(L.fileNameOf('attachment; filename="../x y.html"'), 'curio.html');
});

test('web(admin).sudoTicket：只走 window.SgxSudoPass；取消 → sgxCancelled（什么都不发）；没有通行密钥 → sgxUnavailable；没身份 → 会话过期；其余带 code', async () => {
  const events = [];
  const fetched = [];
  const G = {
    document: { dispatchEvent: (e) => events.push(e.type), getElementById: () => null },
    fetch: (u, o) => { fetched.push([u, o]); return Promise.resolve({ status: 200, ok: true, json: () => Promise.resolve({ ok: true, data: { added: 1 } }) }); },
    CustomEvent: class { constructor(t) { this.type = t; } },
  };
  box.CustomEvent = G.CustomEvent;
  const W = L.web(G, { admin: true });
  const grant = { method: 'GET', path: '/curio/api/links/export' };
  await assert.rejects(W.sudoTicket(grant), (e) => e.sgxUnavailable === true, '页面上没有 SgxSudoPass（不是管理页）');
  for (const [rej, check] of [
    [{ cancelled: true }, (e) => e.sgxCancelled === true],
    [{ unavailable: true }, (e) => e.sgxUnavailable === true],
    [{ code: 'common.unauthorized' }, (e) => e.sgxLocked === true],
    [{ code: 'account.passkey_unverified' }, (e) => e.code === 'account.passkey_unverified'],
  ]) {
    G.SgxSudoPass = { ticket: () => Promise.reject(rej) };
    await assert.rejects(W.sudoTicket(grant), check, JSON.stringify(rej));
  }
  assert.deepEqual(events, ['sgx:expired'], '只有没身份时发会话过期');
  /* 取消时导入不发真请求 */
  G.SgxSudoPass = { ticket: () => Promise.reject({ cancelled: true }) };
  await assert.rejects(W.importFile('<!DOCTYPE NETSCAPE-Bookmark-file-1>', true), (e) => e.sgxCancelled === true);
  assert.equal(fetched.length, 0, '取消 = 什么都不发');
  /* 领到票：带 X-Sgx-Sudo 头、?use=1、原文作 body，票绑的是不带查询串的路径 */
  let asked = null;
  G.SgxSudoPass = { ticket: (g) => { asked = g; return Promise.resolve('T1'); } };
  const d = await W.importFile('<html>', true);
  assert.deepEqual(plain(asked), { method: 'POST', path: '/curio/api/links/import' });
  assert.equal(fetched[0][0], '/curio/api/links/import?use=1');
  assert.equal(fetched[0][1].headers['X-Sgx-Sudo'], 'T1');
  assert.equal(fetched[0][1].body, '<html>');
  assert.equal(d.added, 1);
  /* 不勾「导入为公开」= 不带参数（服务端默认未公开） */
  await W.importFile('<html>', false);
  assert.equal(fetched[1][0], '/curio/api/links/import');
  /* root：票是空串，不带 X-Sgx-Sudo 头 */
  G.SgxSudoPass = { ticket: () => Promise.resolve('') };
  await W.importFile('<html>', false);
  assert.equal(fetched[2][1].headers['X-Sgx-Sudo'], undefined);
});

test('web()（浏览页）只有读：没有 send / sudoTicket / importFile / exportFile', () => {
  const W = L.web({ document: { getElementById: () => null }, fetch: () => Promise.reject(new Error('x')) });
  for (const k of ['send', 'sudoTicket', 'importFile', 'exportFile']) assert.equal(W[k], undefined, k);
  for (const k of ['getJSON', 'getAll', 'toast']) assert.equal(typeof W[k], 'function', k);
});
