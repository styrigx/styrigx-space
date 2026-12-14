/**
 * 割接（v6 cutover）：奇趣接口 Worker 认 v6 会话（旧进站 / 账号结论随应用授权删除，定稿 v5.3 §十二）。
 * 判断经网关 JanusVerifier.admit 问账号 Worker（这里的替身 ../_v6admit.mjs 用真的 ROUTE_ACCESS + permits）：
 * - 每条新接上的路由：v6 身份在对的档放行、访客 / 档不够被拒（401 / 403 forbidden）
 * - export / import = root（styrigx 也被拒，要 su root）；root 的这些操作经 createAudits 留痕
 * - 读（前后台分离 U2，v1.4 §四）：列表的未公开行与 /me 的 manage 都只按 action manage（= curio-manage）；图标对外不可见时问 action private（同 = curio-manage）；/me = {manage, <本产品变量>}（第 37 条）
 * - 没带 sgx-session 不问 admit（变量路由除外：访客也问，v6.5.5 第 36 条）；网关出错 / 旧版本不认 action → 当没有 v6（fail closed）
 * 运行：node --test tests/workers/atlas/curio-v6-cutover.test.mjs
 */
import { migratedDb } from './_atlas-d1.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { v6Space } from '../_v6admit.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const W = REPO + '/space/workers/atlas/src/curio';
const worker = (await import(W + '/app.js')).default;
const A = await import(W + '/api/_auth.js');

function makeD1(db = migratedDb()) {
  const isRead = (sql) => /^\s*SELECT/i.test(sql);
  const runIt = (sql, args) => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; };
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    run: async () => runIt(sql, args),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async () => db.prepare(sql).get(...args) || null,
    _exec: () => (isRead(sql) ? { results: db.prepare(sql).all(...args) } : runIt(sql, args)),
  });
  return { raw: db, prepare: (sql) => stmt(sql), batch: async (list) => { db.exec('BEGIN'); try { const out = list.map((s) => s._exec()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
}
function makeR2() {
  const m = new Map();
  return { m, async put(k, v) { m.set(k, v); }, async get(k) { return m.has(k) ? { body: m.get(k), httpMetadata: {} } : null; }, async head() { return null; }, async delete(keys) { for (const k of [].concat(keys)) m.delete(k); }, async list() { return { objects: [], truncated: false }; } };
}
const ORIGIN = 'https://styrigx.com';
function bench() {
  const db = makeD1();
  const calls = []; const audits = [];
  return { db, calls, audits, r2: makeR2(), r2m: makeR2() };
}
/** @param {any} b @param {string} p @param {{v6?: string, method?: string, body?: any, type?: string, throws?: boolean}} [o] */
function call(b, p, o = {}) {
  const h = { Origin: ORIGIN };
  const ck = [];
  if (o.v6) ck.push('sgx-session=' + o.v6);
  if (ck.length) h.Cookie = ck.join('; ');
  if (o.body !== undefined) h['Content-Type'] = o.type || 'application/json';
  h['CF-Connecting-IP'] = '203.0.113.9';
  const body = o.body === undefined ? undefined : typeof o.body === 'string' ? o.body : JSON.stringify(o.body);
  const JANUS = v6Space({}, { calls: b.calls, audits: b.audits, throws: o.throws });
  const env = { JANUS, D1_FINDS: b.db, D1_MUSIC: b.db, R2_PHOTOS: b.r2, R2_MUSIC: b.r2m, KV_SEARCH_INDEX: { async put() {}, async get() { return null; } } };
  return worker.fetch(new Request(ORIGIN + p, { method: o.method || 'GET', headers: h, body }), env, { waitUntil() {} });
}
const j = async (r) => ({ status: r.status, json: await r.json().catch(() => null) });

test('写接口（curio-manage 档）：styrigx 的 v6 会话放行；alice（只有 music-use）/ 临时用户 403 forbidden；坏令牌 / 没 cookie 401 unauthorized', async () => {
  const b = bench();
  const add = (v6, name) => call(b, '/curio/api/categories', { v6, method: 'POST', body: { name } });
  assert.equal((await add('styrigx', '一')).status, 200);
  for (const who of ['alice', 'temp']) {
    const r = await j(await add(who, 'x'));
    assert.equal(r.status, 403, who);
    assert.equal(r.json.error.code, 'common.forbidden');
  }
  assert.equal((await add('expired', 'x')).status, 401, '坏 / 过期令牌 = 没有身份');
  assert.equal((await add(undefined, 'x')).status, 401);
  /* 其余 curio-manage 路由走同一套守卫 */
  /* 奇趣重组 PR 3：/curio/api/items、/curio/api/movies 删了——谁来都是表外路径 401（styrigx 也是） */
  for (const p of ['/curio/api/items', '/curio/api/movies']) assert.equal((await call(b, p, { v6: 'styrigx', method: 'POST', body: { op: 'game.add', title: 'G' } })).status, 401, p);
  assert.equal((await call(b, '/curio/api/previews', { v6: 'styrigx', method: 'POST', body: { url: 'javascript:1' } })).status, 400, 'previews 归 curio-manage：过了门，网址不合格');
  assert.equal((await call(b, '/curio/api/previews', { v6: 'alice', method: 'POST', body: { url: 'javascript:1' } })).status, 403);
});

test('root：curio-manage 档也放（permits 第 2 步）；救援会话一律拒（不在白名单）', async () => {
  const b = bench();
  assert.equal((await call(b, '/curio/api/categories', { v6: 'root', method: 'POST', body: { name: 'R' } })).status, 200);
  assert.equal((await call(b, '/curio/api/categories', { v6: 'rescue', method: 'POST', body: { name: 'R' } })).status, 403);
  assert.equal((await call(b, '/curio/api/links/export', { v6: 'rescue', headers: {} })).status, 403);
});

test('导出 GET /curio/api/links/export = root：root 200 并留痕 export；styrigx（manage 组）也 403；访客 401', async () => {
  const b = bench();
  const r = await call(b, '/curio/api/links/export', { v6: 'root' });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('Content-Disposition') || '', /attachment/);
  assert.deepEqual(b.audits.map((a) => [a.command, a.ok]), [['export curio bookmarks', true]]);
  assert.equal(b.audits[0].ip, '203.0.113.9');
  assert.equal((await call(b, '/curio/api/links/export', { v6: 'styrigx' })).status, 403);
  assert.equal((await call(b, '/curio/api/links/export', {})).status, 401);
  assert.equal(b.audits.length, 1, '没放行的不留痕');
});

test('导入 POST /curio/api/links/import = root（v6 的「每次重验」= su root，不要旧 reauth 票）：root 过了守卫；styrigx 403；成功时留痕 import', async () => {
  const b = bench();
  const bad = await j(await call(b, '/curio/api/links/import', { v6: 'root', method: 'POST', body: 'x', type: 'text/html' }));
  assert.equal(bad.status, 400, '过了权限，内容不是书签');
  assert.equal(bad.json.error.code, 'curio.not_bookmarks');
  assert.equal((await call(b, '/curio/api/links/import', { v6: 'styrigx', method: 'POST', body: 'x', type: 'text/html' })).status, 403);
  const html = '<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p><DT><A HREF="https://a.example/">A</A></DL>';
  const ok = await j(await call(b, '/curio/api/links/import', { v6: 'root', method: 'POST', body: html, type: 'text/html' }));
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.deepEqual(b.audits.map((a) => a.command), ['import curio bookmarks']);
});

test('音乐（A4 music）：删专辑 = root（结构删除，留痕 rm-bulk）；建 / 改 = music-manage；听歌 = 变量 music.listen（默认关：只有 music-manage，别人 404）', async () => {
  const b = bench();
  const add = await j(await call(b, '/music/api/albums', { v6: 'styrigx', method: 'POST', body: { title: 'A' } }));
  assert.equal(add.status, 201, JSON.stringify(add.json));
  const id = add.json.data.id;
  const del = (v6) => call(b, '/music/api/albums/' + id, { v6, method: 'DELETE' });
  const no = await j(await del('styrigx'));
  assert.equal(no.status, 403, 'styrigx 删整张专辑要 su root');
  assert.equal(no.json.error.code, 'common.forbidden');
  assert.equal((await call(b, '/music/api/albums', { v6: 'alice', method: 'POST', body: { title: 'B' } })).status, 403);
  assert.equal((await del('root')).status, 200);
  assert.deepEqual(b.audits.map((a) => a.command), ['rm-bulk curio album ' + id]);
  /* 听歌：变量 music.listen 默认关——alice（旧组名 music-use 不认）、临时用户、访客都 404；styrigx（music-manage）过了门 */
  const id2 = (await j(await call(b, '/music/api/albums', { v6: 'styrigx', method: 'POST', body: { title: 'C' } }))).json.data.id;
  const play = (v6) => call(b, '/music/api/albums/' + id2 + '/play', { v6, method: 'POST' });
  for (const who of ['alice', 'temp', undefined]) assert.equal((await play(who)).status, 404, String(who));
  assert.equal((await play('styrigx')).status, 200);
  assert.equal((await call(b, '/music/api/albums/1/tracks', { v6: 'alice', method: 'POST', body: 'x' })).status, 403, '上传归 music-manage');
});

test('读（前后台分离 U2，v1.4 §四）：未公开的行与 /me 的 manage 都只按 action manage（= curio-manage）——styrigx / root 看得到，alice / 访客只拿对外可见的', async () => {
  const b = bench();
  await call(b, '/curio/api/categories', { v6: 'styrigx', method: 'POST', body: { name: '私密', use: false } });
  await call(b, '/curio/api/categories', { v6: 'styrigx', method: 'POST', body: { name: '公开', use: true } });
  await call(b, '/curio/api/links', { v6: 'styrigx', method: 'POST', body: { category_id: '2', url: 'https://pub.example/', name: 'P', use: true } });
  const cats = async (v6) => (await (await call(b, '/curio/api/categories', { v6 })).json()).data;
  const me = async (v6) => (await (await call(b, '/curio/api/me', { v6 })).json()).data;
  for (const who of ['styrigx', 'root']) {
    assert.deepEqual(await me(who), { manage: true, 'curio.links': true, 'curio.icon': true }, who);
    assert.ok((await cats(who)).some((c) => JSON.stringify(c.name).includes('私密')), who);
  }
  for (const who of ['alice', 'temp', 'expired', undefined]) {
    assert.deepEqual(await me(who), { manage: false, 'curio.links': true, 'curio.icon': true }, String(who));
    assert.ok(!(await cats(who)).some((c) => JSON.stringify(c.name).includes('私密')), String(who));
  }
  assert.deepEqual((await (await call(b, '/music/api/me', { v6: 'styrigx' })).json()).data, { manage: true, 'music.playlist': true, 'music.artists': true, 'music.listen': true });
  assert.deepEqual((await (await call(b, '/music/api/me', { v6: 'alice' })).json()).data, { manage: false, 'music.playlist': true, 'music.artists': true, 'music.listen': false }, '旧组名 music-use 不认');
  /* /me 只问 action manage（公用 canManage）；变量走 JanusVerifier.switches，不按路由问（v6.5.5 第 37 条） */
  const asked = b.calls.filter((c) => c.path === '/curio/api/me' && c.method === 'GET');
  assert.ok(asked.length > 0 && asked.every((c) => c.opts && c.opts.action === 'manage'));
  /* 列表问 action manage（U2 起读接口只分两种状态：curio-manage 成员拿全部，同日刻 U1），不再问 private */
  assert.ok(b.calls.some((c) => c.path === '/curio/api/categories' && c.method === 'GET' && c.opts && c.opts.action === 'manage'));
  assert.ok(!b.calls.some((c) => c.path === '/curio/api/categories' && c.method === 'GET' && c.opts && c.opts.action === 'private'));
});

test('没带 sgx-session 不问 admit（变量路由只问一次路由档）；网关出错 / 回答里 action 对不上 → 当没有 v6（不抛错、不 500）', async () => {
  const b = bench();
  await call(b, '/curio/api/links');
  await call(b, '/curio/api/categories', { method: 'POST', body: { name: 'x' } });
  assert.deepEqual(b.calls.map((c) => c.method + ' ' + c.path + ' ' + JSON.stringify(c.opts)), ['GET /curio/api/links {"switch":true}'],
    '访客的变量路由问一次路由档（v6.5.5 第 36 条），不问 manage；写接口没 cookie 不问');
  assert.equal(b.calls[0].cookie, '', '访客不带会话');
  const down = await call(b, '/curio/api/categories', { v6: 'styrigx', method: 'POST', body: { name: 'z' }, throws: true });
  assert.equal(down.status, 401);
  /* 旧版本账号 Worker：不认 action，回路由档（没有 action 字段）→ 不当 action 的结论 */
  assert.equal(A.normalizeAdmit({ allowed: true, uid: 1000, root: false }, 'manage').allowed, false);
  assert.equal(A.normalizeAdmit({ allowed: true, uid: 1000, root: false, action: 'manage' }, 'manage').allowed, true);
  assert.equal(A.normalizeAdmit({ allowed: true, uid: null }).allowed, false, '没有 uid（public 档的访客）不算 v6 放行');
  assert.equal(A.normalizeAdmit({ allowed: true, uid: 0, root: true, rescue: true }).root, false, '救援不算 root（审计）');
  assert.equal(A.normalizeAdmit('junk').allowed, false);
});

/* ---------- 组权限 v1.1 §八「以后加一样东西，固定四步」第 4 步的测试模板：访客看不到私密行；只有 use 的看得到私密行、canManage 为 false、写接口 403；有 manage 的都行 ---------- */

test('组权限模板（v6.5.5）· 奇趣：访客 / alice / viewer 看不到私密行、写 403；keeper（只有 curio-manage）、styrigx、root 都行', async () => {
  const b = bench();
  const sec = (await j(await call(b, '/curio/api/categories', { v6: 'styrigx', method: 'POST', body: { name: '私密', use: false } }))).json.data;
  const pub = (await j(await call(b, '/curio/api/categories', { v6: 'styrigx', method: 'POST', body: { name: '公开', use: true } }))).json.data;
  assert.equal((await call(b, '/curio/api/links', { v6: 'styrigx', method: 'POST', body: { category_id: pub.id, url: 'https://pub.example/', name: '公开收藏', use: true } })).status, 200);
  assert.equal((await call(b, '/curio/api/links', { v6: 'styrigx', method: 'POST', body: { category_id: sec.id, url: 'https://sec.example/', name: '私密收藏', use: true } })).status, 200);
  const look = async (who) => {
    const links = (await j(await call(b, '/curio/api/links', { v6: who }))).json.data;
    const me = (await j(await call(b, '/curio/api/me', { v6: who }))).json.data;
    return { links, me, seesPrivate: JSON.stringify(links).includes('私密收藏') };
  };
  for (const who of [undefined, 'alice', 'temp']) {
    const v = await look(who);
    assert.equal(v.seesPrivate, false, String(who) + ' 看不到私密行');
    assert.ok(JSON.stringify(v.links).includes('公开收藏'), String(who) + ' 公开的照常');
    assert.deepEqual(v.me, { manage: false, 'curio.links': true, 'curio.icon': true }, String(who));
  }
  const viewer = await look('viewer');
  assert.equal(viewer.seesPrivate, false, 'viewer：use 组删了，私密行只给 manage 成员（v6.5.5 第 29、30 条）');
  assert.deepEqual(viewer.me, { manage: false, 'curio.links': true, 'curio.icon': true });
  const vw = await j(await call(b, '/curio/api/categories', { v6: 'viewer', method: 'POST', body: { name: 'v' } }));
  assert.equal(vw.status, 403, 'viewer 写');
  assert.equal(vw.json.error.code, 'common.forbidden');
  assert.equal((await call(b, '/curio/api/previews', { v6: 'viewer', method: 'POST', body: { url: 'javascript:1' } })).status, 403, 'viewer 抓预览（管理）403');
  for (const who of ['keeper', 'styrigx', 'root']) {
    const v = await look(who);
    assert.equal(v.seesPrivate, true, who + ' 看得到私密行（manage 成员）');
    assert.deepEqual(v.me, { manage: true, 'curio.links': true, 'curio.icon': true }, who);
    const w = await j(await call(b, '/curio/api/categories', { v6: who, method: 'POST', body: { name: 'w-' + who } }));
    assert.equal(w.status, 200, who + ' 写');
  }
});

test('组权限模板（v6.5.5）· 音乐（A4 music 路径）：viewer 听不了（music.listen 关 → 404）、manage false、上传 / 管理 403；keeper（music-manage）能听能管；curio-manage 管不了音乐', async () => {
  const b = bench();
  const add = await j(await call(b, '/music/api/albums', { v6: 'styrigx', method: 'POST', body: { title: 'A' } }));
  assert.equal(add.status, 201, JSON.stringify(add.json));
  for (const who of [undefined, 'alice', 'temp', 'viewer']) {
    const r = (await j(await call(b, '/music/api/me', { v6: who }))).json;
    assert.equal(r.data.manage, false, String(who));
    const list = (await j(await call(b, '/music/api/albums', { v6: who }))).json;
    assert.equal(list.canManage, undefined, 'A4 music：回答里不再有 canManage');
    assert.equal(list.data[0].tracks.length, 0);
  }
  const play = (v6) => call(b, '/music/api/albums/' + add.json.data.id + '/play', { v6, method: 'POST' });
  assert.equal((await play('viewer')).status, 404, 'viewer 签不了播放令牌（music.listen 关，非成员 404）');
  assert.equal((await call(b, '/music/api/albums', { v6: 'viewer', method: 'POST', body: { title: 'B' } })).status, 403, 'viewer 管不了');
  assert.equal((await call(b, '/music/api/albums/1/tracks', { v6: 'viewer', method: 'POST', body: 'x' })).status, 403, 'viewer 传不了');
  assert.equal((await j(await call(b, '/music/api/me', { v6: 'keeper' }))).json.data.manage, true, 'keeper（music-manage）');
  assert.equal((await play('keeper')).status, 200, 'music-manage 成员变量关也能听');
  const k = await j(await call(b, '/music/api/albums', { v6: 'keeper', method: 'POST', body: { title: 'K' } }));
  assert.equal(k.status, 201);
  assert.equal((await call(b, '/music/api/albums/' + k.json.data.id, { v6: 'keeper', method: 'DELETE' })).status, 403, '删专辑仍只属 root');
  /* 只有 curio-manage 的身份：管得了奇趣、管不了音乐（音乐的写权限从 curio-write 拆出，v1.1 §三） */
  const only = { uid: 1000, name: 'styrigx', groups: ['curio-manage'], rescue: false };
  const AD = await import(REPO + '/space/workers/account/src/access/admit.js');
  const RA = await import(REPO + '/space/workers/account/src/access/route-access.js');
  assert.equal(AD.admitDecision(only, RA.levelOf('POST', '/curio/api/links'), {}), true);
  assert.equal(AD.admitDecision(only, RA.levelOf('POST', '/music/api/albums'), {}), false);
  assert.equal(AD.admitDecision(only, RA.levelOf('POST', '/music/api/albums/1/tracks'), {}), false);
  assert.equal(AD.admitDecision(only, RA.levelOf('POST', '/music/api/albums/1/play'), { switch: { group: 'music-manage', on: false } }), false);
  assert.equal(AD.admitDecision(only, RA.levelOf('POST', '/music/api/albums/1/play'), { switch: { group: 'music-manage', on: true } }), true, '变量开：谁都能听');
});
