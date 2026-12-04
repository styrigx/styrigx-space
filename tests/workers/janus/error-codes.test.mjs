/**
 * 网关 lib/http.js 的小工具（json 默认头、clientIp）。
 * 错误码：A1 起 janus、A2 起 account 的码都走信封、登记在各自的 src/errors.js，由 space/scripts/check/check-error-codes.mjs 核对（SGX-API-001 §4.8）；
 * 原来核对账号 Worker 旧码的登记表 ERROR_CODES 随 A2 删除。
 *
 * 运行：node --test tests/workers/janus/error-codes.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');


test('json()：默认头、Set-Cookie 原样保留（ok / fail 信封见 envelope.test.mjs）', async () => {
  const { json, NO_STORE } = await import(join(ROOT, 'space/workers/janus/src/lib/http.js'));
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
  const { clientIp } = await import(join(ROOT, 'space/workers/janus/src/lib/http.js'));
  assert.equal(clientIp(new Request('https://x/', { headers: { 'CF-Connecting-IP': '203.0.113.9', 'X-Forwarded-For': '1.2.3.4' } })), '203.0.113.9');
  assert.equal(clientIp(new Request('https://x/', { headers: { 'X-Forwarded-For': '1.2.3.4' } })), 'unknown');
  assert.equal(clientIp(new Request('https://x/')), 'unknown');
});
