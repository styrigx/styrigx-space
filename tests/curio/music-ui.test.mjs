/* 打磨 6.2：音乐页的小部件 space/web/assets/music/js/music-ui.js（从奇趣 curio.js 拆来的确认框 / 提示条；浏览页 sudo 票 §十一第 11 条删了）的纯函数。
   界面行为（确认框开关、提示条）在 e2e。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const UI = require('../../space/web/assets/music/js/music-ui.js');

test('music-ui：常量同 curio.js；浏览页 root 写入口删了，没有 whoIsRoot / sudoTicketOf / SUDO_GRANT_KEY（§十一第 11 条）', () => {
  assert.equal(UI.TOAST_MS, 2400);
  assert.equal(UI.SUDO_GRANT_KEY, undefined);
  assert.equal(UI.whoIsRoot, undefined);
  assert.equal(UI.sudoTicketOf, undefined);
});
