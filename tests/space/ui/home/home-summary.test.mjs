/**
 * 主页的纯函数（apps/index.js）：statusSummary（外壳六格状态的摘要：up/n、平均延迟、检查时间；首屏胶囊用 up/n）。
 * 运行：node --test tests/space/ui/home/home-summary.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installI18nDom } from '../../../fixtures/i18n-dom.mjs';

installI18nDom('zh');
const mod = await import('../../../../space/web/assets/common/js/frame/apps/index.js');
const { statusSummary } = mod;

test('apps/index.js 只剩首屏的导出：没有各节「最新几条」的取数函数', () => {
  for (const k of ['curioLatest', 'gamesLatest', 'bookLatest', 'musicLatest', 'CURIO_LATEST_N', 'GAMES_LATEST_N', 'BOOK_LATEST_N', 'MUSIC_LATEST_N', 'GAME_STATUS']) {
    assert.equal(k in mod, false, k + ' 已删');
  }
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
