/**
 * GET /api/audits（space/workers/janus/src/http/audits.js）：
 * - 门是 v6 会话的路由档 root（账号 Worker 判）：没身份 401 common.unauthorized，有身份不是 root 403 common.forbidden，都不问 listAudits
 * - 数据只来自 ACCOUNT_VERIFIER.listAudits（账号侧 su / sudo），新的在前、最多 50 条；会话 cookie 原样交过去
 * - 成功信封 { ok: true, data: [条目…] }；listAudits 失败 → 503 common.unavailable；没绑 / 没有 listAudits → 500 common.internal；本 Worker 不碰自己 D1 的审计行；响应不缓存
 *
 * 运行：node --test tests/workers/janus/audits.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { onRequestGet, AUDIT_SHOW } from '../../../space/workers/janus/src/http/audits.js';
import { v6Space } from '../_v6admit.mjs';

const NOW = Date.now();
const item = (i, extra = {}) => ({ ts: NOW - i * 60000, ipPrefix: 'p' + i, ok: i % 2 === 0, uid: 1000, command: 'su root', ...extra });

function envWith(items) {
  const seen = [];
  const verifier = v6Space({});
  verifier.listAudits = async (cookie) => { seen.push(cookie); return typeof items === 'function' ? items() : { ok: true, items }; };
  return { env: { ACCOUNT_VERIFIER: verifier }, seen };
}
const req = (cookie) => new Request('https://styrigx.com/api/audits', cookie ? { headers: { Cookie: cookie } } : {});

test('root：listAudits 的行按时间倒序、截到 50 条；cookie 原样交给账号 Worker', async () => {
  const shuffled = Array.from({ length: 60 }, (_, i) => item(i)).sort((a, b) => (a.ipPrefix < b.ipPrefix ? 1 : -1));
  const { env, seen } = envWith(shuffled);
  const res = await onRequestGet({ request: req('sgx-session=root'), env });
  assert.equal(res.status, 200);
  const { ok, data: items } = await res.json();
  assert.equal(ok, true);
  assert.equal(items.length, AUDIT_SHOW);
  assert.equal(items[0].ipPrefix, 'p0');
  for (let i = 1; i < items.length; i++) assert.ok(items[i - 1].ts > items[i].ts);
  assert.deepEqual(Object.keys(items[0]).sort(), ['command', 'ipPrefix', 'ok', 'ts', 'uid']);
  assert.deepEqual(seen, ['sgx-session=root']);
  assert.match(res.headers.get('Cache-Control') || '', /no-store/);
});

test('没身份 / 坏令牌 / 旧会话 → 401 common.unauthorized；有 v6 身份不是 root → 403 common.forbidden；都不问 listAudits', async () => {
  const U = 'common.unauthorized';
  const F = 'common.forbidden';
  const cases = [['', 401, U], ['sgx-session=nobody', 401, U], ['sgx-space-session=password.0.9999999999999.sig', 401, U],
    ['sgx-session=styrigx', 403, F], ['sgx-session=alice', 403, F], ['sgx-session=rescue', 403, F]];
  for (const [cookie, status, error] of cases) {
    const { env, seen } = envWith([item(0)]);
    const res = await onRequestGet({ request: req(cookie), env });
    assert.equal(res.status, status, cookie || '(无 cookie)');
    assert.deepEqual(await res.json(), { ok: false, error: { code: error } });
    assert.deepEqual(seen, []);
  }
});

test('listAudits 回错 / 抛错 → 503 common.unavailable；没绑 ACCOUNT_VERIFIER 或没有 listAudits → 500 common.internal', async () => {
  for (const bad of [() => ({ ok: false, error: 'server' }), () => { throw new Error('x'); }, () => ({ ok: true })]) {
    const { env } = envWith(bad);
    const res = await onRequestGet({ request: req('sgx-session=root'), env });
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { ok: false, error: { code: 'common.unavailable' } });
    assert.ok(Number(res.headers.get('Retry-After')) >= 1, '503 带 Retry-After');
  }
  assert.deepEqual(await (await onRequestGet({ request: req('sgx-session=root'), env: {} })).json(), { ok: false, error: { code: 'common.internal' } });
  const v = v6Space({});
  assert.equal((await onRequestGet({ request: req('sgx-session=root'), env: { ACCOUNT_VERIFIER: v } })).status, 500);
});

test('源码：本接口不碰 D1（不读写 audit 表）', () => {
  const src = fs.readFileSync(new URL('../../../space/workers/janus/src/http/audits.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /D1_JANUS|onAuthDb|FROM audit|INTO audit/);
  assert.equal(fs.existsSync(new URL('../../../space/workers/janus/src/core/space-audit.js', import.meta.url)), false);
});

test('API_ROUTES 有 /api/audits；/api/space-audit、/api/space-auth、/api/root-auth、/api/root-audit 回 404（不留兼容层，SGX-API-001 §1.3） common.not_found', async () => {
  const { API_ROUTES, route } = await import('../../../space/workers/janus/src/router.js');
  assert.ok(API_ROUTES.has('/api/audits'));
  for (const old of ['/api/space-audit', '/api/space-auth', '/api/root-auth', '/api/root-audit']) {
    assert.equal(API_ROUTES.has(old), false, old);
    for (const method of ['GET', 'POST']) {
      const res = await route(new Request('https://styrigx.com' + old, { method }), {}, {}, {});
      assert.equal(res.status, 404, method + ' ' + old);
      assert.deepEqual((await res.json()).error, { code: 'common.not_found' });
    }
  }
});
