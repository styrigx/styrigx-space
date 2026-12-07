// atlas 的 API 契约公用件（space/workers/atlas/src/errors.js、src/common/http.js、page.js、time.js、route-path.js；SGX-API-001 §4–§6）：
// - 登记表：common.* 与其他模块（janus、account、ai）逐条一致；码都是 <ns>.<snake_case>，ns 是 common 或 atlas 宿主的五个产品域
// - ok / fail：信封外形、状态码按登记表、没登记的码按 common.internal、429 / 503 带 Retry-After
// - 分页：limit 默认 50、上限 200；游标 base64url 往返，坏的回 null
// - 时间：毫秒 → ISO 带毫秒和 Z；路径参数：字面优先、逐段、解码
// 运行：node --test tests/workers/atlas/contract.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REPO, SRC } from './_book-env.mjs';

const { ERRORS } = await import(SRC + '/errors.js');
const H = await import(SRC + '/common/http.js');
const P = await import(SRC + '/common/page.js');
const T = await import(SRC + '/common/time.js');
const RP = await import(SRC + '/common/route-path.js');

test('登记表：common.* 与 janus / account / ai 一致；码的写法与命名空间', async () => {
  const common = (e) => Object.fromEntries(Object.entries(e).filter(([k]) => k.startsWith('common.')));
  for (const mod of ['janus', 'account', 'ai']) {
    const other = (await import(REPO + '/space/workers/' + mod + '/src/errors.js')).ERRORS;
    assert.deepEqual(common(ERRORS), common(other), mod);
  }
  for (const [code, status] of Object.entries(ERRORS)) {
    assert.match(code, /^(common|book|curio|daymark|games|music)\.[a-z][a-z0-9_]*$/, code);
    assert.ok(Number.isInteger(status) && status >= 400 && status < 600, code);
  }
});

test('ok / fail：信封外形、状态码按登记表、没登记的码按 common.internal、429 / 503 带 Retry-After、默认不缓存', async () => {
  let r = H.ok({ a: 1 });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true, data: { a: 1 } });
  assert.equal(r.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(r.headers.get('X-Content-Type-Options'), 'nosniff');
  r = H.ok([], { page: { next_cursor: null } });
  assert.deepEqual(await r.json(), { ok: true, data: [], page: { next_cursor: null } });
  assert.deepEqual(await H.ok(undefined).json(), { ok: true, data: null });
  r = H.fail('common.bad_params', { field: 'x' });
  assert.equal(r.status, 400);
  assert.deepEqual(await r.json(), { ok: false, error: { code: 'common.bad_params', detail: { field: 'x' } } });
  assert.deepEqual(await H.fail('common.not_found', {}).json(), { ok: false, error: { code: 'common.not_found' } }, '空 detail 不带');
  const quiet = console.error;
  console.error = () => {};
  try { r = H.fail('nope'); } finally { console.error = quiet; }
  assert.equal(r.status, 500);
  assert.equal((await r.json()).error.code, 'common.internal');
  assert.equal(H.fail('common.unavailable').headers.get('Retry-After'), String(H.RETRY_AFTER_DEFAULT));
  assert.equal(H.fail('common.rate_limited', { retry_after_ms: 1500 }).headers.get('Retry-After'), '2');
  assert.equal(H.fail('common.not_found').headers.get('Retry-After'), null);
  r = H.methodNotAllowed('GET, PUT');
  assert.equal(r.status, 405);
  assert.equal(r.headers.get('Allow'), 'GET, PUT');
});

test('分页：limit 默认 50、1–200；游标往返；坏游标 null、没给 undefined', () => {
  const sp = (q) => new URLSearchParams(q);
  assert.equal(P.limitOf(sp('')), 50);
  assert.equal(P.limitOf(sp('limit=1')), 1);
  assert.equal(P.limitOf(sp('limit=200')), 200);
  for (const bad of ['limit=0', 'limit=201', 'limit=-1', 'limit=1.5', 'limit=abc']) assert.equal(P.limitOf(sp(bad)), null, bad);
  const c = P.encodeCursor([1700000000000, '书-id/1']);
  assert.match(c, /^[A-Za-z0-9_-]+$/);
  assert.deepEqual(P.decodeCursor(c, ['number', 'string']), [1700000000000, '书-id/1']);
  assert.equal(P.decodeCursor(null, ['number']), undefined);
  assert.equal(P.decodeCursor('', ['number']), undefined);
  assert.equal(P.decodeCursor(c, ['number']), null, '长度不对');
  assert.equal(P.decodeCursor(c, ['string', 'string']), null, '类型不对');
  assert.equal(P.decodeCursor('!!', ['number']), null);
  assert.equal(P.decodeCursor(Buffer.from('{"a":1}').toString('base64url'), ['number']), null, '不是数组');
});

test('时间：毫秒 → ISO（带毫秒、Z）；空 → null', () => {
  assert.equal(T.isoOf(0), '1970-01-01T00:00:00.000Z');
  assert.equal(T.isoOf(1733616000123), '2024-12-08T00:00:00.123Z');
  assert.equal(T.isoOf('5000'), '1970-01-01T00:00:05.000Z');
  for (const v of [null, undefined, '', 'x', NaN]) assert.equal(T.isoOf(v), null, String(v));
});

test('路径参数：字面路径优先、逐段比对、参数段不为空、解码；结尾 / 同一条', () => {
  const m = RP.makeMatcher(['/api/books', '/api/books/count', '/api/books/:id', '/api/books/:id/file', '/api/up/:id/parts/:n']);
  assert.deepEqual(m('/api/books/count'), { pattern: '/api/books/count', params: {} });
  assert.deepEqual(m('/api/books/abc/'), { pattern: '/api/books/:id', params: { id: 'abc' } });
  assert.deepEqual(m('/api/books/a%20b/file'), { pattern: '/api/books/:id/file', params: { id: 'a b' } });
  assert.deepEqual(m('/api/up/x/parts/7'), { pattern: '/api/up/:id/parts/:n', params: { id: 'x', n: '7' } });
  assert.equal(m('/api/books//file'), null);
  assert.equal(m('/api/books/x/y'), null);
  assert.equal(m('/api/books/%E0%A4%A/file'), null, '解码失败 = 对不上');
  assert.equal(RP.trimSlash('/'), '/');
  assert.deepEqual(RP.paramsOf('/a/:x', '/a/1'), { x: '1' });
});
