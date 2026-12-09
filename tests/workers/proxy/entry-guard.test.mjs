/**
 * proxy 入口兜底：handler 抛错 → 500，不泄栈。/s/ 下回信封 common.internal（API 契约 A5），其余（规则集、坏 URL）纯文本。
 * 运行：node --test tests/workers/proxy/entry-guard.test.mjs
 */
import '../account/_cf-workers.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const { default: app } = await import('../../../space/workers/proxy/src/handler.js'); /* 动态导入：先装好 cloudflare:workers 替身 */

/** @param {() => Promise<void>} fn */
async function quiet(fn) {
  const err = console.error; const seen = [];
  console.error = (...a) => seen.push(a);
  try { await fn(); } finally { console.error = err; }
  return seen;
}

test('proxy：坏 URL 抛错 → 500 纯文本，不带栈', async () => {
  const seen = await quiet(async () => {
    const res = await app.fetch(/** @type {any} */ ({ url: 'not a url' }), {}, { waitUntil() {} });
    assert.equal(res.status, 500);
    assert.match(res.headers.get('content-type'), /text\/plain/);
    const body = await res.text();
    assert.equal(body, 'Internal Server Error');
  });
  assert.equal(seen.length, 1);
});

test('proxy：/s/ 下抛错 → 500 信封 common.internal，不带栈', async () => {
  const boom = { prepare() { throw new Error('boom at x'); } };
  const seen = await quiet(async () => {
    const tok = 'a'.repeat(43);
    const res = await app.fetch(new Request('https://proxy.styrigx.com/s/' + tok + '/A'), { D1_PROXY: boom }, { waitUntil() {} });
    assert.equal(res.status, 500);
    assert.match(res.headers.get('content-type'), /application\/json/);
    const body = await res.text();
    assert.deepEqual(JSON.parse(body), { ok: false, error: { code: 'common.internal' } });
    assert.doesNotMatch(body, /at |Error/);
  });
  assert.equal(seen.length, 1);
});
