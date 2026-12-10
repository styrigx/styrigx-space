/**
 * atlas 公用 visibility（space/workers/atlas/src/common/visibility.js，组权限重设计 v1.1 §八）：
 * - visibility(context)：产品取 context.data.route（命中的本 Worker 路由行）的 product，分别问 action private / manage，回 { showPrivate, canManage }；
 *   没有命中行 / 行上没有 product / 没有 ask → 两样都 false（fail closed）；ask 抛错 → 两样都 false
 * - 两份 _auth.js 里的 readAccess 已删；奇趣 / 音乐的公开读接口都只经 visibility 判，日刻（前后台分离 v1.1 §四）只经 canManage 判
 * - canManage：只问 manage 一档，fail closed
 * - privateNotFound：附件看不到 = 产品自己的 404（同不存在），公开条目不问 v6
 * - 两张 atlas 路由表每一行都有 product，且与账号 Worker 路由表同一条路由的 product 一致
 * 运行：node --test tests/workers/atlas/visibility.test.mjs
 */
import '../account/_cf-workers.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const SRC = REPO + '/space/workers/atlas/src/';
const V = await import(SRC + 'common/visibility.js');
const CR = await import(SRC + 'curio/routes.js');
const DR = await import(SRC + 'daymark/routes.js');
const MR = await import(SRC + 'music/routes.js');
const GR = await import(SRC + 'games/routes.js');
const BR = await import(SRC + 'book/routes.js');
const RA = await import(REPO + '/space/workers/account/src/access/route-access.js');

const ctxOf = (route, answers, log = []) => ({
  data: { route, ask: async (_c, action) => { log.push(action); if (answers === 'throw') throw new Error('down'); return { allowed: !!answers[action] }; } },
});

test('visibility：private、manage 两档分开问；结果原样分开（use 不给 canManage）', async () => {
  const log = [];
  assert.deepEqual(await V.visibility(ctxOf({ product: 'curio' }, { private: true, manage: false }, log)), { showPrivate: true, canManage: false });
  assert.deepEqual(log.sort(), ['manage', 'private']);
  assert.deepEqual(await V.visibility(ctxOf({ product: 'music' }, { private: true, manage: true })), { showPrivate: true, canManage: true });
  assert.deepEqual(await V.visibility(ctxOf({ product: 'daymark' }, {})), { showPrivate: false, canManage: false });
});

test('canManage：只问 manage 一档；fail closed', async () => {
  const log = [];
  assert.equal(await V.canManage(ctxOf({ product: 'daymark' }, { private: true, manage: true }, log)), true);
  assert.deepEqual(log, ['manage']);
  assert.equal(await V.canManage(ctxOf({ product: 'daymark' }, { private: true })), false);
  assert.equal(await V.canManage(ctxOf(null, { manage: true })), false);
  assert.equal(await V.canManage(ctxOf({ product: 'daymark' }, 'throw')), false);
  assert.equal(await V.canManage({}), false);
});

test('visibility：fail closed——没有命中行、行上没有 product、没有 ask、ask 抛错，都两样 false，且不问', async () => {
  const log = [];
  assert.deepEqual(await V.visibility(ctxOf(null, { private: true, manage: true }, log)), V.NO_VISIBILITY);
  assert.deepEqual(await V.visibility(ctxOf({ product: '' }, { private: true, manage: true }, log)), V.NO_VISIBILITY);
  assert.deepEqual(log, [], '没有产品不问');
  assert.deepEqual(await V.visibility({ data: { route: { product: 'curio' } } }), V.NO_VISIBILITY);
  assert.deepEqual(await V.visibility({}), V.NO_VISIBILITY);
  assert.deepEqual(await V.visibility(null), V.NO_VISIBILITY);
  assert.deepEqual(await V.visibility(ctxOf({ product: 'curio' }, 'throw')), V.NO_VISIBILITY);
  assert.equal(await V.canSeePrivate(ctxOf({ product: 'curio' }, 'throw')), false);
});

test('privateNotFound：公开条目不问；私密且看不到 → 产品自己的 404（respond）；看得到 → null', async () => {
  const log = [];
  const mine = () => new Response('{"ok":false,"error":{"code":"common.not_found"}}', { status: 404 });
  assert.equal(await V.privateNotFound(ctxOf({ product: 'curio' }, {}, log), false, mine), null);
  assert.deepEqual(log, [], '公开的不问');
  const r = await V.privateNotFound(ctxOf({ product: 'curio' }, { private: false }, log), true, mine);
  assert.equal(r.status, 404);
  assert.deepEqual(await r.json(), { ok: false, error: { code: 'common.not_found' } });
  assert.deepEqual(log, ['private'], '附件只问 private 一档');
  assert.equal(await V.privateNotFound(ctxOf({ product: 'curio' }, { private: true }), true, mine), null);
  assert.equal((await V.privateNotFound({}, true, mine)).status, 404, '没有产品 = 看不到');
  assert.equal('filterPrivate' in V, false, '列表的私密过滤各产品写在 SQL 里');
});

test('两份 _auth.js 的 readAccess 已删，公开读接口都只调 common/visibility.js；atlas 不写组名', () => {
  for (const p of ['curio/api/_auth.js', 'daymark/api/_auth.js']) assert.doesNotMatch(readFileSync(SRC + p, 'utf8'), /readAccess/, p);
  /* curio/api/items.js、movies.js 奇趣重组 PR 3 删了 */
  for (const p of ['curio/api/me.js', 'music/api/me.js', 'music/api/albums.js', 'games/api/me.js']) {
    assert.match(readFileSync(SRC + p, 'utf8'), /import \{[^}]*\bvisibility\b[^}]*\} from '\.\.\/\.\.\/common\/visibility\.js'/, p);
  }
  for (const p of ['daymark/api/me.js', 'daymark/api/quotes.js', 'daymark/api/collections.js']) {
    assert.match(readFileSync(SRC + p, 'utf8'), /import \{ canManage \} from '\.\.\/\.\.\/common\/visibility\.js'/, p);
  }
  for (const p of ['games/api/games/[id]/cover.js', 'curio/api/links/[id]/icon.js']) assert.match(readFileSync(SRC + p, 'utf8'), /privateNotFound/, p);
  /* 奇趣、游戏：列表按 canSeePrivate 过滤（API 契约 A4 curio、A4 games） */
  for (const p of ['curio/api/categories.js', 'curio/api/links.js', 'games/api/games.js']) assert.match(readFileSync(SRC + p, 'utf8'), /import \{[^}]*\bcanSeePrivate\b[^}]*\} from '\.\.\/\.\.\/common\/visibility\.js'/, p);
  /* 书库：列表按 canSeePrivate 过滤，文件 / 封面看不到 = 404（privateNotFound，书库传自己的信封 404）；me 按 visibility 回两档 */
  assert.match(readFileSync(SRC + 'book/api/books.js', 'utf8'), /import \{[^}]*\bcanSeePrivate\b[^}]*\} from '\.\.\/\.\.\/common\/visibility\.js'/);
  assert.match(readFileSync(SRC + 'book/api/me.js', 'utf8'), /import \{[^}]*\bvisibility\b[^}]*\} from '\.\.\/\.\.\/common\/visibility\.js'/);
  for (const p of ['book/api/books/[id]/file.js', 'book/api/books/[id]/cover.js']) assert.match(readFileSync(SRC + p, 'utf8'), /privateNotFound\(context, isPrivateBook\(row\), notFound\)/, p);
  /* 组名只在账号 Worker（permits 唯一判断）；atlas 代码（去掉注释）不出现任何组名 */
  const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const G = /'(?:[a-z]+-(?:use|manage)|wheel|sudoers|listen|curio-write|daymark-write)'/;
  for (const p of ['common/visibility.js', 'curio/api/_auth.js', 'daymark/api/_auth.js', 'curio/app.js', 'daymark/index.js', 'curio/routes.js', 'daymark/routes.js', 'music/routes.js', 'music/api/_store.js', 'music/api/albums.js', 'music/api/me.js', 'games/routes.js', 'games/api/games.js', 'games/api/me.js', 'games/api/_store.js', 'games/api/games/[id]/cover.js', 'curio/api/me.js', 'curio/api/links.js', 'curio/api/categories.js', 'book/app.js', 'book/routes.js', 'book/api/_lib.js', 'book/api/books.js', 'book/api/me.js']) {
    assert.doesNotMatch(strip(readFileSync(SRC + p, 'utf8')), G, p);
  }
});

test('atlas 路由表每一行都有 product，与账号 Worker 路由表同一条路由的 product 一致（音乐搬家第 4 步：音乐只在 /music/api/*，product 是 music；奇趣表只有 curio）', () => {
  for (const [base, R] of [['/curio', CR], ['/daymark', DR], ['/music', MR], ['/games', GR], ['/book', BR]]) {
    for (const r of R.ROUTE_ACCESS) {
      assert.ok(typeof r.product === 'string' && r.product, base + r.path);
      const acc = RA.ruleOf(r.method, base + r.path);
      assert.ok(acc, '账号路由表有 ' + r.method + ' ' + base + r.path);
      assert.equal(acc.product, r.product, r.method + ' ' + base + r.path);
      assert.equal(R.routeOf(r.method, r.path + '/'), R.routeOf(r.method, r.path), '结尾 / 同一条');
    }
    assert.equal(R.routeOf('GET', '/api/nope'), null);
  }
  assert.ok(MR.ROUTE_ACCESS.length === 19 && MR.ROUTE_ACCESS.every((r) => r.product === 'music'), 'A4 music：19 行');
  assert.ok(CR.ROUTE_ACCESS.every((r) => r.product === 'curio'), '奇趣表里没有音乐的行了');
  assert.ok(GR.ROUTE_ACCESS.length === 9 && GR.ROUTE_ACCESS.every((r) => r.product === 'games'), 'A4 games：游戏表 9 行，只有 games');
  assert.ok(BR.ROUTE_ACCESS.length === 16 && BR.ROUTE_ACCESS.every((r) => r.product === 'book'), '书库表只有 book（API 契约 A4 book：16 行）');
});
