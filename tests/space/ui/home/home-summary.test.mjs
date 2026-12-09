/**
 * 2026-11 对齐 PR-B（设计稿 tb4.html）：主页的纯函数（[04] 旷野小卡 2026-11-12 删除，statusSummary 只给首屏状态胶囊用）。
 * （lib/wb-view.js 的 fmtShort / charBar / termRows / renderWbTerm 用例 v6 P4 随数字健康整套删除，定稿 v5.5 §四）
 * - apps/index.js：musicLatest（[03] 音乐 最新 4 张专辑，2026-11-21）、curioLatest（[04] 奇趣 最新 4 条收藏，分类、收藏两张列表；奇趣重组 PR 2 前是三个目录卡的 curioSummary）、
 *   gamesLatest（[05] 游戏 最新 4 个，奇趣重组 PR 2）、bookLatest（[06] 书库 最新 4 本）、statusSummary（外壳六格状态的摘要：up/n、平均延迟、检查时间；首屏胶囊用 up/n）
 * 运行：node --test tests/space/ui/home/home-summary.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installI18nDom } from '../../../fixtures/i18n-dom.mjs';

installI18nDom('zh');
const { curioLatest, CURIO_LATEST_N, gamesLatest, GAMES_LATEST_N, bookLatest, BOOK_LATEST_N, statusSummary, musicLatest, MUSIC_LATEST_N } = await import('../../../../space/web/assets/common/js/frame/apps/index.js');

test('curioLatest：分类、收藏两张列表 → 收藏按 id 从新到旧取前 4 条；名字 / 分类名按语言取（缺了回退另一种，收藏名再缺用域名）；链接 = 奇趣首页这个分类 #c/<分类 id>', () => {
  assert.equal(CURIO_LATEST_N, 4);
  const cats = [
    { id: '1', name: { zh: '工具', en: 'Tools' } },
    { id: '2', name: { zh: '', en: 'Reading' } },
    { id: '4', name: { zh: '空' } },
    null,
    { id: '6', name: { zh: '新', en: 'New' } },
  ];
  const links = [
    { id: '3', category_id: '1', name: { zh: '三', en: 'Three' }, url: 'https://a.com' },
    { id: '9', category_id: '1', name: { en: 'Nine' }, url: 'https://b.com' },
    { id: '5', category_id: '2', name: '', url: 'https://c.example.org/x' },
    null,
    { id: '1', category_id: '2', name: { zh: '一' }, url: 'https://d.com' },
    { id: '12', category_id: '6', name: { zh: '十二', en: 'Twelve' }, url: 'not a url' },
    { id: '99', category_id: '77', name: { zh: '孤儿' }, url: 'https://e.com' },
  ];
  const zh = curioLatest(cats, links, '/curio/zh/', 'zh');
  assert.deepEqual(zh.map((x) => x.id), ['12', '9', '5', '3'], '最旧的 1 挤掉；对不上分类的 99 不要');
  assert.deepEqual(zh[0], { id: '12', name: '十二', cat: '新', href: '/curio/zh/#c/6' });
  assert.deepEqual(zh[1], { id: '9', name: 'Nine', cat: '工具', href: '/curio/zh/#c/1' }, '缺中文名回退英文');
  assert.deepEqual(zh[2], { id: '5', name: 'c.example.org', cat: 'Reading', href: '/curio/zh/#c/2' }, '没名字用域名；分类缺中文回退英文');
  const en = curioLatest(cats, links, '/curio/', 'en', 2);
  assert.deepEqual(en, [{ id: '12', name: 'Twelve', cat: 'New', href: '/curio/#c/6' }, { id: '9', name: 'Nine', cat: 'Tools', href: '/curio/#c/1' }]);
  assert.equal(curioLatest([{ id: '1', name: {} }], [{ id: '1', category_id: '1', url: 'not a url' }], '/curio/', 'en')[0].name, '', '没名字、网址也坏 → 空名（页面写「—」）');
});

test('curioLatest：任一张取不到 → null；空 → []', () => {
  assert.equal(curioLatest(null, [], '/curio/', 'zh'), null);
  assert.equal(curioLatest([], null, '/curio/', 'zh'), null);
  assert.equal(curioLatest({ ok: true }, [], '/curio/', 'zh'), null);
  assert.deepEqual(curioLatest([], [], '/curio/', 'en'), []);
  assert.deepEqual(curioLatest([{ id: '1' }], [], '/curio/', 'en'), []);
});

test('gamesLatest：GET /games/api/games 全部页的 data；不分状态、按 id 从新到旧取前 4 个；有封面才给 /games/api/games/<id>/cover；链接 = 游戏页直达 ?game=<id>；状态只认四种', () => {
  assert.equal(GAMES_LATEST_N, 4);
  const games = [
    { id: '1', title: 'Zelda', status: 'done', cover: true },
    { id: '8', title: 'Hades II', status: 'playing', cover: true },
    { id: '4', title: 'Balatro', status: 'shelved', cover: false },
    { id: '6', title: '', status: 'weird', cover: false },
    { id: '2', title: 'Celeste', status: 'want', cover: false },
    null,
    { id: '0', title: 'bad', status: 'want' },
  ];
  const r = gamesLatest(games, '/games/zh/');
  assert.deepEqual(r.map((x) => x.id), ['8', '6', '4', '2'], '最旧的 1 挤掉；id 0 不进；id 是字符串');
  assert.deepEqual(r[0], { id: '8', title: 'Hades II', status: 'playing', cover: '/games/api/games/8/cover', href: '/games/zh/?game=8' });
  assert.deepEqual(r[1], { id: '6', title: '', status: '', cover: '', href: '/games/zh/?game=6' }, '不认识的状态给空串');
  assert.deepEqual(gamesLatest(games, '/games/', 2).map((x) => x.href), ['/games/?game=8', '/games/?game=6']);
  assert.deepEqual(gamesLatest(games.concat({ id: '10', title: 'Tunic', status: 'done', cover: false }), '/games/').map((x) => x.id), ['10', '8', '6', '4'], '按数值比，不按字符串比');
});

test('gamesLatest：拿不到（null）→ null；空列表 → []', () => {
  assert.equal(gamesLatest(null, '/games/'), null);
  assert.equal(gamesLatest(/** @type {any} */ ({ ok: true, data: [] }), '/games/'), null, '要的是拉完的数组，不是信封');
  assert.deepEqual(gamesLatest([], '/games/'), []);
});

test('bookLatest：信封 data → 按添加时间（ISO）从新到旧取前 4 本；有封面才给 /book/api/books/<id>/cover（带 ?v=updated_at）；链接 = 阅读器 ?id=<id>', () => {
  assert.equal(BOOK_LATEST_N, 4);
  const at = (ms) => new Date(ms).toISOString();
  const j = { ok: true, page: { next_cursor: null }, data: [
    { id: 'a1', title: 'Old', author: 'X', cover_key: null, created_at: at(100), updated_at: at(100) },
    { id: 'b2', title: '三体', author: '刘慈欣', cover_key: 'book/covers/k2.webp', created_at: at(500), updated_at: at(600) },
    { id: 'c3', title: 'Dune', author: '', cover_key: 'book/covers/k3.webp', created_at: at(400) },
    { id: 'd4', title: '', author: 'Y', cover_key: null, created_at: at(300), updated_at: at(300) },
    { id: 'e 5', title: 'Spaced', author: 'Z', cover_key: null, created_at: at(200), updated_at: at(200) },
    null,
    { id: '', title: 'bad', created_at: at(999) },
  ] };
  const r = bookLatest(j, '/book/zh/read/');
  assert.deepEqual(r.map((x) => x.id), ['b2', 'c3', 'd4', 'e 5'], '最旧的 a1 挤掉；空 id 不进');
  assert.deepEqual(r[0], { id: 'b2', title: '三体', author: '刘慈欣', cover: '/book/api/books/b2/cover?v=' + encodeURIComponent(at(600)), href: '/book/zh/read/?id=b2' });
  assert.equal(r[1].cover, '/book/api/books/c3/cover', '没有 updated_at 不带 v');
  assert.equal(r[2].cover, '', '没封面给空串');
  assert.equal(r[3].href, '/book/zh/read/?id=e%205');
  assert.deepEqual(bookLatest(j, '/book/read/', 2).map((x) => x.href), ['/book/read/?id=b2', '/book/read/?id=c3']);
});

test('bookLatest：取不到 / ok:false / 没有列表 → null；空列表 → []', () => {
  assert.equal(bookLatest(null, '/book/read/'), null);
  assert.equal(bookLatest({ ok: false, error: { code: 'common.unavailable' } }, '/book/read/'), null);
  assert.equal(bookLatest({}, '/book/read/'), null);
  assert.equal(bookLatest({ books: [] }, '/book/read/'), null, '旧形状（没有信封）不认');
  assert.deepEqual(bookLatest({ ok: true, data: [], page: { next_cursor: null } }, '/book/read/'), []);
});

test('statusSummary：up / n、有数格子的平均延迟（四舍五入）、检查时间按北京时间 HH:MM', () => {
  const t = Date.parse('2026-11-08T04:05:00Z'); /* 北京 12:05 */
  const v = { t, cells: { space: { up: true, ms: 100 }, blog: { up: true, ms: 101 }, ai: { up: false, ms: null }, auth: { up: true, ms: 50 } } };
  assert.deepEqual(statusSummary(v), { up: 3, n: 4, avg: 84, at: '12:05' });
  const late = Date.parse('2026-11-08T16:30:00Z'); /* 北京次日 00:30 */
  assert.equal(statusSummary({ t: late, cells: {} }).at, '00:30');
  assert.deepEqual(statusSummary({ t: 0, cells: { a: { up: false, ms: null } } }), { up: 0, n: 1, avg: null, at: '' });
  assert.deepEqual(statusSummary(/** @type {any} */ (null)), { up: 0, n: 0, avg: null, at: '' });
});

test('musicLatest：GET /music/api/albums 拉完的全部记录 → 只要专辑（单曲不进）、按 id 从新到旧取前 4 张；有封面才给封面地址；链接 = 音乐页直达专辑 ?album=<专辑 id>（有没有歌手都一样）', () => {
  assert.equal(MUSIC_LATEST_N, 4);
  const albums = [
    { id: '1', kind: 'album', title: 'Blue', artist: 'Joni Mitchell', artist_id: '2', cover: true },
    { id: '7', kind: 'album', title: 'Court and Spark', artist: 'Joni Mitchell', artist_id: '2', cover: false },
    { id: '3', kind: 'album', title: 'Ammonia Avenue', artist: 'APP', artist_id: '4', cover: true },
    { id: '41', kind: 'single', title: 'River', artist: 'Joni Mitchell', artist_id: '2', cover: true },
    { id: '5', kind: 'album', title: '无名', artist: '', artist_id: null, cover: false },
    { id: '2', kind: 'album', title: 'Old', artist: 'X', artist_id: '9', cover: false },
    null,
  ];
  const r = musicLatest(albums, '/music/zh/');
  assert.deepEqual(r.map((x) => x.id), ['7', '5', '3', '2'], '单曲 41 不进；最旧的 1 挤掉；按数值比（不是字符串序）');
  assert.deepEqual(r[0], { id: '7', title: 'Court and Spark', artist: 'Joni Mitchell', cover: '', href: '/music/zh/?album=7' });
  assert.deepEqual(r[1], { id: '5', title: '无名', artist: '', cover: '', href: '/music/zh/?album=5' }, '没歌手也直达专辑');
  assert.equal(r[2].cover, '/music/api/albums/3/cover');
  assert.deepEqual(musicLatest(albums, '/music/', 2).map((x) => x.href), ['/music/?album=7', '/music/?album=5']);
});

test('musicLatest：取不到（null / 不是数组）→ null；空列表 → []', () => {
  assert.equal(musicLatest(null, '/music/'), null);
  assert.equal(musicLatest(/** @type {any} */ ({ ok: true, data: [] }), '/music/'), null, '收的是 data 数组，不是整个信封');
  assert.deepEqual(musicLatest([], '/music/'), []);
  assert.deepEqual(musicLatest([{ id: '1', kind: 'single', title: 'S' }], '/music/'), [], '只有单曲 = 空');
});
