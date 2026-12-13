/**
 * 割接（v6 cutover）：日刻接口 Worker 认 v6 会话（旧进站 / 账号结论随应用授权删除，定稿 v5.3 §十二）。
 * - 写（daymark-manage）：styrigx 放行，alice / 临时用户 403 forbidden，访客 401
 * - DELETE /daymark/api/collections/<id> = root（结构删除）：styrigx 403，root 200 并经 createAudits 留痕 rm-bulk
 * - 公开读的私密句子与 GET /api/me 的 {use, manage}：action private（= daymark-use）、manage（= daymark-manage）（组权限 v1.1 §八）
 * 替身 ../_v6admit.mjs 用真的 ROUTE_ACCESS + permits。
 * 运行：node --test tests/workers/atlas/daymark-v6-cutover.test.mjs
 */
import { migratedDb } from './_atlas-d1.mjs';
import '../account/_cf-workers.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { v6Space } from '../_v6admit.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const worker = (await import(REPO + '/space/workers/atlas/src/daymark/index.js')).default;

function makeD1(db = migratedDb()) {
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async () => db.prepare(sql).get(...args) || null,
    _exec: () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  });
  return { raw: db, prepare: (sql) => stmt(sql), batch: async (list) => { db.exec('BEGIN'); try { const out = list.map((s) => s._exec()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
}
const ORIGIN = 'https://styrigx.com';
function bench() { return { db: makeD1(), calls: [], audits: [] }; }
function call(b, p, o = {}) {
  const h = { Origin: ORIGIN, 'CF-Connecting-IP': '203.0.113.5' };
  const ck = [];
  if (o.v6) ck.push('sgx-session=' + o.v6);
  if (ck.length) h.Cookie = ck.join('; ');
  if (o.body !== undefined) h['Content-Type'] = 'application/json';
  const JANUS = v6Space({}, { calls: b.calls, audits: b.audits });
  return worker.fetch(new Request(ORIGIN + p, { method: o.method || 'GET', headers: h, body: o.body === undefined ? undefined : JSON.stringify(o.body) }),
    { JANUS, D1_QUOTES: b.db, KV_SEARCH_INDEX: { async put() {} } }, { waitUntil() {} });
}

test('写（daymark-manage）：styrigx 的 v6 会话放行；alice / 临时用户 403 forbidden；访客 401', async () => {
  const b = bench();
  const add = (v6, text) => call(b, '/daymark/api/quotes', { v6, method: 'POST', body: { text } });
  assert.equal((await add('styrigx', '一句')).status, 201);
  for (const who of ['alice', 'temp']) {
    const r = await add(who, 'x');
    assert.equal(r.status, 403, who);
    assert.equal((await r.json()).error.code, 'common.forbidden');
  }
  assert.equal((await add(undefined, 'x')).status, 401);
  assert.equal((await add('expired', 'x')).status, 401);
  assert.equal((await call(b, '/daymark/api/collections', { v6: 'styrigx', method: 'POST', body: { name: '专题' } })).status, 201);
  assert.equal((await call(b, '/daymark/api/collections', { v6: 'alice', method: 'POST', body: { name: '专题' } })).status, 403);
});

test('DELETE /daymark/api/collections/<id> = root（结构删除）：styrigx 403；root 200 并留痕 rm-bulk', async () => {
  const b = bench();
  const c = await (await call(b, '/daymark/api/collections', { v6: 'styrigx', method: 'POST', body: { name: '专题' } })).json();
  const id = c.data.id;
  const del = (o) => call(b, '/daymark/api/collections/' + id, Object.assign({ method: 'DELETE' }, o));
  const no = await del({ v6: 'styrigx' });
  assert.equal(no.status, 403);
  assert.equal((await no.json()).error.code, 'common.forbidden');
  assert.equal(b.audits.length, 0);
  assert.equal((await del({ v6: 'root' })).status, 200);
  assert.deepEqual(b.audits.map((a) => [a.command, a.ok, a.ip]), [['rm-bulk daymark collection ' + id, true, '203.0.113.5']]);
  /* 单条删除归 manage 组：styrigx 能删一句 */
  const q = await (await call(b, '/daymark/api/quotes', { v6: 'styrigx', method: 'POST', body: { text: '删我' } })).json();
  assert.equal((await call(b, '/daymark/api/quotes/' + q.data.id, { v6: 'styrigx', method: 'DELETE' })).status, 200);
});

test('读（前后台分离 v1.1 §四）：关掉的句子与 /api/me 的 manage 都只按 action manage（= daymark-manage）', async () => {
  const b = bench();
  await call(b, '/daymark/api/quotes', { v6: 'styrigx', method: 'POST', body: { text: '私密', use: false } });
  await call(b, '/daymark/api/quotes', { v6: 'styrigx', method: 'POST', body: { text: '公开', use: true } });
  const view = async (v6) => (await (await call(b, '/daymark/api/quotes', { v6 })).json()).data;
  const me = async (v6) => (await (await call(b, '/daymark/api/me', { v6 })).json()).data;
  for (const who of ['styrigx', 'root']) {
    assert.deepEqual(await me(who), { manage: true, 'daymark.list': true, 'daymark.collections': true, 'daymark.days': true, 'daymark.today': true }, who);
    assert.equal((await view(who)).length, 2, who);
  }
  for (const who of ['alice', 'temp', 'viewer', undefined]) {
    assert.deepEqual(await me(who), { manage: false, 'daymark.list': true, 'daymark.collections': true, 'daymark.days': true, 'daymark.today': true }, String(who));
    assert.deepEqual((await view(who)).map((x) => x.text), ['公开'], String(who));
  }
  /* 设为今日（daymark-manage） */
  assert.equal((await call(b, '/daymark/api/today', { v6: 'alice', method: 'PUT', body: { quote_id: 'x' } })).status, 403);
  assert.notEqual((await call(b, '/daymark/api/today', { v6: 'styrigx', method: 'PUT', body: { quote_id: 'x' } })).status, 403);
});

test('日刻（前后台分离 v1.1；v6.5.5 删 use 组）：访客 / alice / viewer 都看不到关掉的句子、写 403；keeper（只有 daymark-manage）、styrigx、root 看全部、能写', async () => {
  const b = bench();
  await call(b, '/daymark/api/quotes', { v6: 'styrigx', method: 'POST', body: { text: '私密一句', use: false } });
  const pub = await (await call(b, '/daymark/api/quotes', { v6: 'styrigx', method: 'POST', body: { text: '公开一句', use: true } })).json();
  const col = await (await call(b, '/daymark/api/collections', { v6: 'styrigx', method: 'POST', body: { name: '专题', use: true } })).json();
  const all = (await (await call(b, '/daymark/api/quotes', { v6: 'styrigx' })).json()).data;
  const secId = all.find((q) => q.text === '私密一句').id;
  assert.equal((await call(b, '/daymark/api/collections/' + col.data.id, { v6: 'styrigx', method: 'PATCH', body: { quote_ids: [secId] } })).status, 200);
  const look = async (who) => {
    const q = (await (await call(b, '/daymark/api/quotes', { v6: who })).json()).data;
    const c = (await (await call(b, '/daymark/api/collections', { v6: who })).json()).data;
    const m = (await (await call(b, '/daymark/api/me', { v6: who })).json()).data;
    return { q, c, m };
  };
  for (const who of [undefined, 'alice', 'temp', 'viewer']) {
    const { q, c, m } = await look(who);
    assert.deepEqual(q.map((x) => x.text), ['公开一句'], String(who) + ' 看不到私密句子');
    assert.deepEqual(m, { manage: false, 'daymark.list': true, 'daymark.collections': true, 'daymark.days': true, 'daymark.today': true }, String(who));
    assert.equal(c.length, 0, String(who) + ' 只含关掉句子的专题不给');
  }
  for (const [p, method, body] of [['/daymark/api/quotes', 'POST', { text: 'v' }], ['/daymark/api/quotes/' + pub.data.id, 'PATCH', { trans: 'x' }], ['/daymark/api/quotes/' + pub.data.id, 'DELETE'],
    ['/daymark/api/collections', 'POST', { name: 'v' }], ['/daymark/api/today', 'PUT', { quote_id: pub.data.id }], ['/daymark/api/collections/reorder', 'POST', { ids: [] }]]) {
    const r = await call(b, p, { v6: 'viewer', method, body });
    assert.equal(r.status, 403, 'viewer ' + method + ' ' + p);
    assert.equal((await r.json()).error.code, 'common.forbidden');
  }
  for (const who of ['keeper', 'styrigx', 'root']) {
    const { q, m } = await look(who);
    assert.equal(q.length >= 2, true, who);
    assert.deepEqual(m, { manage: true, 'daymark.list': true, 'daymark.collections': true, 'daymark.days': true, 'daymark.today': true }, who);
    assert.equal((await call(b, '/daymark/api/quotes', { v6: who, method: 'POST', body: { text: 'w-' + who } })).status, 201, who + ' 写');
  }
});
