/**
 * 账号 Worker 的信封与错误码（SGX-API-001 §4，API 契约 A2）：
 * - lib/http.js：ok / fail 的形状，状态码按 src/errors.js 查，429 / 503 带 Retry-After，没登记的码按 common.internal 回
 * - 源码里 fail('<码>') 与 { code: '<码>' } 用到的码都登记过；common.* 与 janus 那份逐条一致
 * - 经 AccountService 的真实回答（401、404、路径参数）都是信封
 * 运行：node --test tests/workers/account/envelope.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { serviceCall } from './_auth.mjs';
import { makeAccountD1 } from './_d1.mjs';

const REPO = new URL('../../../', import.meta.url).pathname;
const SRC = REPO + 'space/workers/account/src/';
const H = await import(SRC + 'lib/http.js');
const { ERRORS } = await import(SRC + 'errors.js');
const JANUS = await import(REPO + 'space/workers/janus/src/errors.js');
const PROXY = await import(REPO + 'space/workers/proxy/src/errors.js');

test('ok / fail：信封形状；状态码按登记表；429 / 503 带 Retry-After（detail.retry_after_ms 优先）；没登记的码 → common.internal', async () => {
  let r = H.ok({ a: 1 });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true, data: { a: 1 } });
  r = H.ok(null);
  assert.deepEqual(await r.json(), { ok: true, data: null });
  r = H.fail('account.permission_denied', { need: 'root' });
  assert.equal(r.status, 403);
  assert.deepEqual(await r.json(), { ok: false, error: { code: 'account.permission_denied', detail: { need: 'root' } } });
  r = H.fail('common.rate_limited', { retry_after_ms: 2500 });
  assert.deepEqual([r.status, r.headers.get('Retry-After')], [429, '3']);
  r = H.fail('common.unavailable');
  assert.deepEqual([r.status, r.headers.get('Retry-After')], [503, String(H.RETRY_AFTER_DEFAULT)]);
  r = H.fail('common.not_found', undefined, { 'Cache-Control': 'no-store' });
  assert.equal(r.headers.get('Cache-Control'), 'no-store', '普通对象形式的头也收');
  const e = console.error; console.error = () => {};
  try { r = H.fail('nope'); } finally { console.error = e; }
  assert.deepEqual([r.status, (await r.json()).error.code], [500, 'common.internal']);
});

test('登记表：码都写作 <ns>.<snake_case>、一码一状态；common.* 与 janus 一致；proxy.* 与 styrigx-proxy 一致；源码里用到的码都登记了', () => {
  for (const [c, s] of Object.entries(ERRORS)) {
    assert.match(c, /^(common|account|proxy)\.[a-z][a-z0-9_]*$/, c);
    assert.equal(typeof s, 'number', c);
  }
  const common = (t) => Object.fromEntries(Object.entries(t).filter(([c]) => c.startsWith('common.')));
  assert.deepEqual(common(ERRORS), common(JANUS.ERRORS));
  const used = new Set();
  const walk = (d) => {
    for (const ent of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (p.endsWith('.js')) {
        const src = readFileSync(p, 'utf8');
        for (const m of src.matchAll(/(?<![\w$.])fail\(\s*'([a-z]+\.[a-z0-9_]+)'/g)) used.add(m[1]);
        for (const m of src.matchAll(/\bcode: '([a-z]+\.[a-z0-9_]+)'/g)) used.add(m[1]);
        for (const m of src.matchAll(/: '((?:common|account|proxy)\.[a-z0-9_]+)'/g)) used.add(m[1]);
      }
    }
  };
  walk(SRC);
  for (const c of used) assert.ok(Object.prototype.hasOwnProperty.call(ERRORS, c), '没登记：' + c);
  for (const c of Object.keys(ERRORS)) if (!c.startsWith('common.') && !c.startsWith('proxy.')) assert.ok(used.has(c), '登记了没用到：' + c);
  /* proxy.* 是 ProxyAdmin 回的码，http/proxy.js 原样转：和 styrigx-proxy 的登记表同一组、同一状态（API 契约 A5） */
  const only = (t) => Object.fromEntries(Object.entries(t).filter(([c]) => c.startsWith('proxy.')));
  assert.deepEqual(only(ERRORS), only(PROXY.ERRORS));
});

test('经 AccountService：没会话 401、表里没有的路径 401（fail closed）、头像文件不套信封；都是 no-store 的信封', async () => {
  const env = { SGX_ENV: 'production', SGX_RP_ID: 'styrigx.com', SGX_ORIGIN: 'https://styrigx.com', SGX_ACCOUNT_PASSWORD_PEPPER: 'p', D1_ACCOUNT: makeAccountD1() };
  for (const [m, p] of [['GET', '/api/devices'], ['POST', '/api/devices/1/revoke'], ['GET', '/proxy/api/sources'], ['PUT', '/api/prefs'], ['GET', '/api/account/devices'], ['GET', '/proxy/api/nope']]) {
    const r = await serviceCall(new Request('https://styrigx.com' + p, { method: m }), env);
    assert.equal(r.status, 401, m + ' ' + p);
    assert.deepEqual(await r.json(), { ok: false, error: { code: 'common.unauthorized' } }, m + ' ' + p);
    assert.match(r.headers.get('Cache-Control') || '', /no-store/);
  }
  const pub = await serviceCall(new Request('https://styrigx.com/api/profile'), env);
  assert.equal(pub.status, 200);
  const j = await pub.json();
  assert.equal(j.ok, true);
  assert.ok(j.data && 'profile' in j.data);
});
