/**
 * 软键盘几何（space/web/assets/common/js/frame/term/view/kb-geometry.js；终端触屏附加键设计稿 v1.2 §十一之二第 1、3 条）：
 * 终端窗口与管理页登录卡同一条规则；终端输入框关自动纠正与键盘联想（只许两个写法，不许 type=search 之类）。
 * 运行：node --test tests/space/ui/shell/kb-geometry.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { kbBottom, KB_GAP, KB_ZERO_MS } from '../../../../space/web/assets/common/js/frame/term/view/kb-geometry.js';
import { KB_GAP as LOGIN_GAP } from '../../../../space/web/assets/common/js/frame/account/login/card.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const read = (p) => readFileSync(path.join(REPO, p), 'utf8');

test('下沿 = min(键盘上沿, 可视区底)；双指放大时只看键盘；间距 12px，登录卡与终端同一个值', () => {
  assert.equal(KB_GAP, 12);
  assert.equal(LOGIN_GAP, KB_GAP);
  assert.equal(kbBottom(400, { innerHeight: 915 }), 515);
  assert.equal(kbBottom(400, { innerHeight: 915, visualViewport: { scale: 1, offsetTop: 0, height: 915 } }), 515);
  /* 浏览器缩了可视区（比键盘上沿还小）：跟可视区底 */
  assert.equal(kbBottom(300, { innerHeight: 915, visualViewport: { scale: 1, offsetTop: 0, height: 435 } }), 435);
  /* 可视区被平移 */
  assert.equal(kbBottom(300, { innerHeight: 915, visualViewport: { scale: 1, offsetTop: 40, height: 500 } }), 540);
  assert.equal(kbBottom(300, { innerHeight: 915, visualViewport: { scale: 2, offsetTop: 0, height: 200 } }), 615);
});

test('终端与登录卡共用一份几何：admin.js、card.js 都调 mountKbGeometry；登录卡锁页面滚动、不再有 lift 封顶', () => {
  const admin = read('space/web/assets/common/js/frame/topbar/admin.js');
  const card = read('space/web/assets/common/js/frame/account/login/card.js');
  assert.match(admin, /mountKbGeometry\(doc, termDlg, \{/);
  assert.match(card, /mountKbGeometry\(doc, root, \{/);
  assert.match(card, /lockScroll: true/);
  assert.doesNotMatch(card, /--sgx-login-lift|r\.top \+ lift - 8/);
  const css = read('space/web/assets/common/css/input.css');
  assert.match(css, /\.sgx-login\[data-kb\] \.sgx-login-card \{ position: fixed;/);
  assert.match(css, /:root\[data-sgx-kb-lock\], :root\[data-sgx-kb-lock\] body \{ overflow: hidden;/);
  assert.doesNotMatch(css, /--sgx-login-lift/);
});

test('#585 重开：键盘弹着时不逐个 scroll 事件 scrollTo 钉回（只收尾滚回一次）；键盘高度报 0 要持续 KB_ZERO_MS 才收', () => {
  const src = read('space/web/assets/common/js/frame/term/view/kb-geometry.js');
  assert.doesNotMatch(src, /win\.addEventListener\('scroll'/);
  assert.equal(KB_ZERO_MS, 160);
  assert.match(src, /setTimeout\(function \(\) \{\n\s+zeroT = 0;/);
  assert.match(read('space/web/assets/common/js/ui/vk.js'), /return s > 0 \? h \/ s : h;/);
});

test('终端输入框关自动纠正与联想（§十一之二第 3 条）：标记全套 + writingsuggestions=false；命令类模式 setMode 同样写；秘密模式的 autocomplete 不动；不用 type=search', () => {
  const tb = read('space/web/layouts/partials/common/frame/topbar.html');
  const m = tb.match(/<input id="sgx-term-in"[^>]*>/);
  assert.ok(m);
  for (const a of ['type="text"', 'autocomplete="off"', 'autocapitalize="none"', 'autocorrect="off"', 'spellcheck="false"', 'writingsuggestions="false"']) assert.ok(m[0].includes(a), a);
  const il = read('space/web/assets/common/js/frame/term/view/input-line.js');
  assert.match(il, /input\.setAttribute\('autocomplete', m === 'pw' \|\| m === 'rkey' \? 'current-password' : m === 'newpw' \|\| m === 'newpw2' \? 'new-password' : 'off'\);/);
  assert.match(il, /if \(!secret\) \{\n\s+input\.setAttribute\('autocapitalize', 'none'\);\n\s+input\.setAttribute\('autocorrect', 'off'\);\n\s+input\.setAttribute\('spellcheck', 'false'\);\n\s+input\.setAttribute\('writingsuggestions', 'false'\);/);
  assert.doesNotMatch(il + tb, /type = 'search'|type="search"|'search'/);
});
