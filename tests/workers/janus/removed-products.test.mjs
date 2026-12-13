/**
 * 删掉的产品（gate.js REMOVED_PRODUCTS / isRemovedProductPath）：旧地址由网关在回源前直接 404，取主站自己的 404 页。
 * 这是删产品后的路由收尾，不是墓碑兼容（Gray 2026-12-14 01:45）：不 410、不 301，以后删页面同法，把一级路径段加进表、这里补用例。
 *
 * 线上事故（2026-12-13 删 /games/ 之后）：新产物里已没有 games，但 Cloudflare 回源链路上某层清不到的旧 HTML 副本
 * 把 /games/zh/ 回成 200（Age 8 万秒以上；Custom Purge、Purge Everything、回源 cache: no-store 都清不掉），部署冒烟回滚四次。
 * 这里用 ASSETS 桩模拟「回源 /games/… 还能拿到旧页」：修复前 200 旧页，修复后一律 404、不回源取 /games 地址。
 *
 * 运行：node --test tests/workers/janus/removed-products.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { v6Space } from '../_v6admit.mjs';
import { makeAuthD1 } from '../_harness.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '../../..');
const worker = (await import(REPO + '/space/workers/janus/src/handler.js')).default;
const { isRemovedProductPath, REMOVED_PRODUCTS } = await import(REPO + '/space/workers/janus/src/gate.js');

const CTX = { waitUntil() {} };
const STALE_GAMES = '<!DOCTYPE html><html lang="en" data-sgx-build="3dec2f3"><head><title>Games | Styrigx</title></head><body><main class="games">old games</main></body></html>';
const NOT_FOUND_PAGE = '<!DOCTYPE html><html lang="en"><head><title>404 Page not found | Styrigx</title></head><body><section class="sgx-404">Page not found</section></body></html>';

function env() {
  const seen = [];
  return {
    seen,
    SGX_ENV: 'production', SGX_SITE: 'space', ACCOUNT_VERIFIER: v6Space({}),
    KV_LOCK_DOOR: { async get() { return null; }, async put() {}, async delete() {} },
    D1_JANUS: makeAuthD1(),
    ASSETS: {
      async fetch(req) {
        const p = new URL(req.url).pathname;
        seen.push(p);
        const html = (body, status = 200) => new Response(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
        if (/^\/games(\/|$)/i.test(p)) return html(STALE_GAMES);
        if (p === '/gamesx/') return html('<!DOCTYPE html><html><body>gamesx</body></html>');
        return html(NOT_FOUND_PAGE, 404);
      },
    },
  };
}

const get = (e, p, cookie) => worker.fetch(new Request('https://styrigx.com' + p, { headers: cookie ? { Cookie: cookie } : {} }), e, CTX);

const GAMES_PATHS = ['/games', '/games/', '/games/zh/', '/games/zh', '/games/snake/', '/GAMES/', '/Games/zh/', '/%67ames/', '//games/', '/games/index.html', '/games/?x=1'];

test('表里只有 games', () => {
  assert.deepEqual([...REMOVED_PRODUCTS], ['games']);
});

test('isRemovedProductPath：/games、/games/… 及大小写 / 编码 / 多斜杠都算；/gamesx/、/zh/games/、/blog/games/ 不算', () => {
  for (const p of ['/games', '/games/', '/games/zh/', '/GAMES/', '/%67ames/', '//games/', '/games/a.js']) assert.equal(isRemovedProductPath(p), true, p);
  for (const p of ['/', '/zh/', '/gamesx/', '/game/', '/zh/games/', '/blog/games/', '/api/games']) assert.equal(isRemovedProductPath(p), false, p);
});

for (const cookie of [null, 'sgx-session=styrigx']) {
  test(`${cookie ? '有效会话' : '没会话'}：/games、/games/… 一律 404 主站 404 页，不 301、不回源取 /games 地址，no-store`, async () => {
    for (const p of GAMES_PATHS) {
      const e = env();
      const res = await get(e, p, cookie);
      assert.equal(res.status, 404, p);
      assert.equal(res.headers.get('Location'), null, p);
      assert.match(res.headers.get('Cache-Control') || '', /no-store/, p);
      const body = await res.text();
      assert.doesNotMatch(body, /old games/, p);
      assert.ok(e.seen.every((s) => !/^\/games/i.test(s)), p + ' 回源了 ' + e.seen.join(','));
    }
  });
}

test('不受影响：/gamesx/ 照常回源 200', async () => {
  const e = env();
  const res = await get(e, '/gamesx/');
  assert.equal(res.status, 200);
  assert.deepEqual(e.seen, ['/gamesx/']);
});
