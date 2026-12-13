/**
 * janus 的信封与错误码登记表（SGX-API-001 §4、§10.2；API 契约 A1）：
 * - lib/http.js json（默认头、Set-Cookie 原样）、clientIp（只认 CF-Connecting-IP）；ok / fail：成功 { ok: true, data, page? }，失败 { ok: false, error: { code, detail? } }，状态码按 src/errors.js 查；429 / 503 带 Retry-After
 * - src/errors.js：common.* 与 SGX-API-001 §4.6 的表、GUI 文案表的 errors.common 逐条一致；janus 没有自己的业务码
 * - 每个本 Worker 自己的接口至少一条信封外形断言（成功 ok + data，失败 ok:false + 已登记的 error.code）
 * - 源码里不再有旧写法（apiError、{ ok:false, error:'<码>' }）
 *
 * 运行：node --test tests/workers/janus/envelope.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { ok, fail, RETRY_AFTER_DEFAULT, NO_STORE } from '../../../space/workers/janus/src/lib/http.js';
import { ERRORS } from '../../../space/workers/janus/src/errors.js';
import { API_ROUTES, route } from '../../../space/workers/janus/src/router.js';
import { v6Space } from '../_v6admit.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SRC = join(ROOT, 'space/workers/janus/src');

/** 失败信封的外形：ok:false、error.code 已登记、状态码就是登记的那个 */
async function assertFail(res, code, msg) {
  assert.equal(res.status, ERRORS[code], msg);
  const j = await res.json();
  assert.equal(j.ok, false, msg);
  assert.equal(typeof j.error, 'object', msg);
  assert.equal(j.error.code, code, msg);
  assert.ok(Object.prototype.hasOwnProperty.call(ERRORS, j.error.code), msg);
  assert.deepEqual(Object.keys(j).sort(), ['error', 'ok'], msg);
  return j;
}

test('json()：默认头、Set-Cookie 原样保留（ok / fail 信封见 envelope.test.mjs）', async () => {
  const { json } = await import('../../../space/workers/janus/src/lib/http.js');
  const r = json(200, { ok: true });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('Content-Type'), 'application/json');
  assert.equal(r.headers.get('Cache-Control'), NO_STORE);
  assert.equal(await r.text(), '{"ok":true}');
  const h = new Headers();
  h.append('Set-Cookie', 'a=1; Path=/');
  h.append('Set-Cookie', 'b=2; Path=/');
  const r2 = json(200, { ok: true }, h);
  assert.deepEqual(r2.headers.getSetCookie(), ['a=1; Path=/', 'b=2; Path=/']);
});

test('clientIp()：只认 CF-Connecting-IP，不认 X-Forwarded-For', async () => {
  const { clientIp } = await import('../../../space/workers/janus/src/lib/http.js');
  assert.equal(clientIp(new Request('https://x/', { headers: { 'CF-Connecting-IP': '203.0.113.9', 'X-Forwarded-For': '1.2.3.4' } })), '203.0.113.9');
  assert.equal(clientIp(new Request('https://x/', { headers: { 'X-Forwarded-For': '1.2.3.4' } })), 'unknown');
  assert.equal(clientIp(new Request('https://x/')), 'unknown');
});

test('ok()：{ ok: true, data }；page 只在给了时出现；默认 200、no-store、JSON', async () => {
  const r = ok({ a: 1 });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('Content-Type'), 'application/json');
  assert.equal(r.headers.get('Cache-Control'), NO_STORE);
  assert.deepEqual(await r.json(), { ok: true, data: { a: 1 } });
  const l = ok([1, 2], { page: { next_cursor: null }, status: 201, headers: { 'Cache-Control': 'no-store' } });
  assert.equal(l.status, 201);
  assert.equal(l.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await l.json(), { ok: true, data: [1, 2], page: { next_cursor: null } });
});

test('fail()：状态码按登记表查；detail 只在非空时出现；429 / 503 带 Retry-After', async () => {
  const r = fail('common.forbidden');
  assert.equal(r.status, 403);
  assert.equal(r.headers.get('Cache-Control'), NO_STORE);
  assert.equal(await r.text(), '{"ok":false,"error":{"code":"common.forbidden"}}');
  assert.equal(r.headers.has('Retry-After'), false);
  const d = fail('common.bad_params', { field: 'q' });
  assert.deepEqual(await d.json(), { ok: false, error: { code: 'common.bad_params', detail: { field: 'q' } } });
  const e = fail('common.bad_request', {});
  assert.deepEqual(await e.json(), { ok: false, error: { code: 'common.bad_request' } });
  /* 429：按 detail.retry_after_ms 向上取整到秒；调用方给了头就不动 */
  assert.equal(fail('common.rate_limited', { retry_after_ms: 1500 }).headers.get('Retry-After'), '2');
  assert.equal(fail('common.busy', { retry_after_ms: 50000 }, { 'Retry-After': '7' }).headers.get('Retry-After'), '7');
  /* 503：没给就用默认秒数 */
  const u = fail('common.unavailable');
  assert.equal(u.status, 503);
  assert.equal(u.headers.get('Retry-After'), String(RETRY_AFTER_DEFAULT));
  /* 没登记的码不漏出去：按 common.internal 回 */
  const orig = console.error;
  console.error = () => {};
  try { await assertFail(fail('janus.nope'), 'common.internal'); } finally { console.error = orig; }
});

test('errors.js：common.* 与 SGX-API-001 §4.6 一致；只有 common.* 和 janus.*；一码一个整数状态', () => {
  const doc = readFileSync(join(ROOT, 'docs/architecture/api-contract.md'), 'utf8');
  const sec = doc.slice(doc.indexOf('4.6 '), doc.indexOf('4.7 '));
  /** @type {Record<string, number>} */
  const spec = {};
  for (const m of sec.matchAll(/`(common\.[a-z_]+)`\s*\|\s*(\d{3})/g)) spec[m[1]] = Number(m[2]);
  assert.equal(Object.keys(spec).length, 15, '§4.6 应有 15 个 common.*');
  const common = Object.fromEntries(Object.entries(ERRORS).filter(([c]) => c.startsWith('common.')));
  assert.deepEqual(common, spec);
  for (const [c, s] of Object.entries(ERRORS)) {
    assert.match(c, /^(common|janus)\.[a-z][a-z0-9_]*$/, c);
    assert.ok(Number.isInteger(s) && s >= 400 && s < 600, c);
  }
});

test('GUI 文案表（中英）的 errors 节覆盖 janus 登记的全部码', () => {
  for (const lang of ['zh', 'en']) {
    const y = /** @type {any} */ (yaml.load(readFileSync(join(ROOT, 'space/web/data/common/frame/i18n', lang + '.yaml'), 'utf8')));
    for (const c of Object.keys(ERRORS)) {
      const [ns, k] = c.split('.');
      assert.equal(typeof (y.errors && y.errors[ns] && y.errors[ns][k]), 'string', lang + '：' + c);
    }
  }
});

test('源码：janus 不再用旧错误写法（apiError、error: \'<码>\'）', () => {
  const files = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (p.endsWith('.js')) files.push(p);
    }
  };
  walk(SRC);
  for (const f of files) {
    const src = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(src, /\bapiError\s*\(/, f);
    assert.doesNotMatch(src, /\berror\s*:\s*'[a-z]/, f);
    for (const m of src.matchAll(/\bfail\(\s*'([^']+)'/g)) assert.ok(Object.prototype.hasOwnProperty.call(ERRORS, m[1]), f + '：' + m[1] + ' 未登记');
  }
});

/* ---------- 每个接口一条信封断言（SGX-API-001 §10.2） ---------- */

test('路由表：不在表里 404 common.not_found；方法不支持 405 common.method_not_allowed', async () => {
  await assertFail(await route(new Request('https://styrigx.com/api/nope'), {}, {}, {}), 'common.not_found');
  await assertFail(await route(new Request('https://styrigx.com/api/find', { method: 'PATCH' }), {}, {}, {}), 'common.method_not_allowed');
});

test('GET /api/geo：成功信封 { ok: true, data: { city, latitude, longitude, timezone } }', async () => {
  const req = new Request('https://styrigx.com/api/geo');
  Object.defineProperty(req, 'cf', { value: { city: 'Osaka', latitude: '34.69', longitude: '135.50', timezone: 'Asia/Tokyo' } });
  const r = await API_ROUTES.get('/api/geo').onRequest({ request: req, env: {} });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true, data: { city: 'Osaka', latitude: '34.69', longitude: '135.50', timezone: 'Asia/Tokyo' } });
});

test('GET /api/audits：成功 { ok: true, data: [...] }；失败信封', async () => {
  const verifier = Object.assign(v6Space({}), { listAudits: async () => ({ ok: true, items: [{ ts: 1, ipPrefix: 'p', ok: true, uid: 0, command: 'su root' }] }) });
  const mod = API_ROUTES.get('/api/audits');
  const r = await mod.onRequestGet({ request: new Request('https://styrigx.com/api/audits', { headers: { Cookie: 'sgx-session=root' } }), env: { ACCOUNT_VERIFIER: verifier } });
  const j = await r.json();
  assert.equal(j.ok, true);
  assert.ok(Array.isArray(j.data));
  assert.deepEqual(Object.keys(j).sort(), ['data', 'ok']);
  await assertFail(await mod.onRequestGet({ request: new Request('https://styrigx.com/api/audits'), env: { ACCOUNT_VERIFIER: verifier } }), 'common.unauthorized');
});

test('GET /api/find：网关自己的错误是信封（400 common.bad_params）', async () => {
  const j = await assertFail(await API_ROUTES.get('/api/find').onRequestGet({ request: new Request('https://styrigx.com/api/find?q='), env: {} }), 'common.bad_params');
  assert.deepEqual(j.error.detail, { field: 'q' });
});

test('GET /api/status：网关自己的错误是信封（没绑 STATUS → 503 common.unavailable；变量 status.summary 不能用 → 404 common.not_found）', async () => {
  const data = { sw: { allowed: true, switchOn: true } };
  const r = await API_ROUTES.get('/api/status').onRequestGet({ request: new Request('https://styrigx.com/api/status'), env: {}, data });
  await assertFail(r, 'common.unavailable');
  assert.ok(Number(r.headers.get('Retry-After')) >= 1);
  const g = await API_ROUTES.get('/api/status').onRequestGet({ request: new Request('https://styrigx.com/api/status'), env: {}, data: { sw: { allowed: false, switchOn: false } } });
  await assertFail(g, 'common.not_found');
});

test('GET /api/status：上游 /summary 的信封和状态码原样转（A6；200 与 503 都不改写），上游抛错 → 502 common.upstream', async () => {
  const data = { sw: { allowed: true, switchOn: true } };
  const call = (svc) => API_ROUTES.get('/api/status').onRequestGet({ request: new Request('https://styrigx.com/api/status'), env: { STATUS: svc }, data });
  const okBody = { ok: true, data: { now: 1, today: '2026-12-10', all_up: true, sites: [], incidents: [] } };
  let r = await call({ fetch: async () => new Response(JSON.stringify(okBody), { status: 200 }) });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(await r.json(), okBody);
  r = await call({ fetch: async () => new Response('{"ok":false,"error":{"code":"common.unavailable"}}', { status: 503, headers: { 'Retry-After': '60' } }) });
  assert.equal(r.status, 503);
  assert.equal(r.headers.get('Retry-After'), '60');
  assert.deepEqual(await r.json(), { ok: false, error: { code: 'common.unavailable' } });
  const err = console.error; console.error = () => {};
  try { r = await call({ fetch: async () => { throw new Error('down'); } }); } finally { console.error = err; }
  await assertFail(r, 'common.upstream');
});

test('/api/answers：网关自己的错误是信封（跨源 POST → 403 common.origin_denied）', async () => {
  const req = new Request('https://styrigx.com/api/answers', { method: 'POST', headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: '{}' });
  await assertFail(await API_ROUTES.get('/api/answers').onRequestPost({ request: req, env: {} }), 'common.origin_denied');
});
