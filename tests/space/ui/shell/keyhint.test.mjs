/**
 * 终端窗口底部的按键提示行（Gray 2026-11-09 细节 1，space/web/assets/common/js/frame/term/view/keyhint.js）+ 一行输出式的加载提示（细节 3，站内终端 cat daymark/today）。
 * 运行：node --test tests/space/ui/shell/keyhint.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { KH_EN, khKeyFor, khKeysFor, KH_KEYS, KH_FACE } from '../../../../space/web/assets/common/js/frame/term/view/keyhint.js';
import { createShell, TERM_EN } from '../../../../space/web/assets/common/js/frame/term/terminal.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const read = (p) => readFileSync(path.join(REPO, p), 'utf8');

const FE_AT = { 'terminal.js': 'frame/term/terminal.js', 'ai/panel.js': 'frame/ai/panel.js' };
test('状态 → 提示键：命令行由宿主给；选择 / 秘密 / 起名 / 能中断的等待各一句；不能中断的等待和进站完成不显示', () => {
  assert.equal(khKeyFor('cmd', 'cmdDrawer'), 'cmdDrawer');
  assert.equal(khKeyFor('cmd', 'cmdLayer'), 'cmdLayer');
  assert.equal(khKeyFor('pick', 'cmd'), 'pick');
  for (const m of ['pw', 'rkey', 'newpw', 'newpw2', 'suburl']) assert.equal(khKeyFor(m, 'cmd'), 'secret', m);
  assert.equal(khKeyFor('pkname', 'cmd'), 'name');
  assert.equal(khKeyFor('busy', 'cmd', true), 'busy');
  assert.equal(khKeyFor('busy', 'cmd', false), '');
  assert.equal(khKeyFor('done', 'cmd'), '');
});

test('触屏键排（终端触屏附加键设计稿 v1.2 §四）：状态 → 键位一一对应；身份与路径不影响键位', () => {
  assert.deepEqual(KH_KEYS, ['esc', 'tab', 'up', 'down', 'cc', 'cl']);
  assert.deepEqual(KH_FACE, { esc: 'esc', tab: 'tab', up: '↑', down: '↓', cc: '^C', cl: '^L' });
  assert.deepEqual(khKeysFor('cmd'), ['esc', 'tab', 'up', 'down', 'cc', 'cl']);
  /* 选择只给 esc（§十一第 2 条：与 ^C 效果相同，留两个是噪音） */
  assert.deepEqual(khKeysFor('pick'), ['esc']);
  assert.deepEqual(khKeysFor('pkname'), ['esc', 'cc']);
  for (const m of ['pw', 'rkey', 'newpw', 'newpw2', 'suburl']) assert.deepEqual(khKeysFor(m), ['esc', 'cc'], m);
  assert.deepEqual(khKeysFor('busy', true), ['cc']);
  assert.deepEqual(khKeysFor('busy', false), []);
  assert.deepEqual(khKeysFor('done'), []);
  /* 返回的是新数组：调用方过滤不会改到表 */
  const a = khKeysFor('cmd');
  a.pop();
  assert.equal(khKeysFor('cmd').length, 6);
});

test('键排文案（§八）：en / zh 都有整行与每个键的读屏名，和 KH_EN 对齐；标题栏 hintShort 不再含「全站 / anywhere」', () => {
  const en = yaml.load(read('space/web/data/common/frame/i18n/en.yaml'));
  const zh = yaml.load(read('space/web/data/common/frame/i18n/zh.yaml'));
  const want = { keysAria: ['Terminal keys', '终端快捷键'], escAria: ['Escape', '退出'], tabAria: ['Complete', '补全'], upAria: ['Previous command', '上一条'],
    downAria: ['Next command', '下一条'], ccAria: ['Interrupt', '中断'], clAria: ['Clear screen', '清屏'] };
  for (const [k, [e, z]] of Object.entries(want)) {
    assert.equal(KH_EN[k], e, 'KH_EN.' + k);
    assert.equal(en.kh[k], e, 'en.kh.' + k);
    assert.equal(zh.kh[k], z, 'zh.kh.' + k);
  }
  for (const k of KH_KEYS) assert.ok(KH_EN[k + 'Aria'], k + ' 有读屏名');
  /* back / backAria 保留：man 阅读页和 AI 窗口还在用 */
  assert.equal(KH_EN.back, '‹ back');
  for (const s of [TERM_EN.hintShort, TERM_EN.hint, en.term.hintShort, en.term.hint, zh.term.hintShort, zh.term.hint]) assert.doesNotMatch(s, /全站|anywhere/);
  assert.equal(zh.term.hintShort, 'Ctrl K');
  assert.equal(en.term.hintShort, 'Ctrl K');
});

test('键排接线（§二、§三、§五、§六）：keyhint 触屏分支画一排真按钮（pointerdown 不夺焦点、click 触发）；input-line 有 C.press、物理键盘只认 isTrusted、键排与输入行下 ^C 同一个判断；新会话复位', () => {
  const kh = read('space/web/assets/common/js/frame/term/view/keyhint.js');
  assert.match(kh, /el\.addEventListener\('pointerdown', keep\);/);
  assert.match(kh, /el\.setAttribute\('role', 'toolbar'\);/);
  assert.match(kh, /b\.type = 'button';/);
  assert.doesNotMatch(kh, /data-kh-back/, '终端触屏分支的「‹ 返回」退役，由 esc 承担');
  const il = read('space/web/assets/common/js/frame/term/view/input-line.js');
  assert.match(il, /C\.press = function \(name\)/);
  assert.match(il, /if \(!e\.isTrusted \|\| C\.kbSeen/);
  assert.match(il, /const keysShown = function \(\) \{ return !!kh && isTouch\(\) && !C\.kbSeen; \};/);
  assert.match(il, /const cc = want && !keysShown\(\);/);
  assert.doesNotMatch(il, /localStorage|sessionStorage\.setItem|document\.cookie/, '收起状态不持久化');
  assert.match(read('space/web/assets/common/js/frame/term/terminal.js'), /C\.resetKeys\(\);/);
});

test('文案：外壳字符串表 en / zh 都有 kh 节，键和英文底一一对应；英文表 = 英文底；触屏出口是「‹ 返回」', () => {
  const en = yaml.load(read('space/web/data/common/frame/i18n/en.yaml')).kh;
  const zh = yaml.load(read('space/web/data/common/frame/i18n/zh.yaml')).kh;
  assert.deepEqual(Object.keys(en).sort(), Object.keys(KH_EN).sort());
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(KH_EN).sort());
  for (const k of Object.keys(KH_EN)) assert.equal(en[k], KH_EN[k], 'en.' + k);
  assert.equal(zh.back, '‹ 返回');
  assert.equal(zh.pick, '[n] 选择 · enter 默认项 · esc 返回 · ^C 退出');
  /* 终端统一 T1：terminal.js / ai/panel.js 不再抄英文底，和 keyhint.js 同用 shell/term/core/strings.js 的 KH_EN */
  for (const f of ['terminal.js', 'ai/panel.js']) {
    const src = read('space/web/assets/common/js/' + (FE_AT[f] || f));
    assert.match(src, /^import \{ KH_EN, frameSection(, flatStrings)? \} from '(?:\.\/|\.\.\/term\/)core\/strings\.js';$/m, f + ' 用公共件');
    assert.doesNotMatch(src, /cmdHome: '|ai: 'enter send/, f + ' 不再抄英文底');
  }
});

test('每个终端窗口都有提示行（v5 S5：锁屏 / 盾牌的终端并进全站终端；S9 账号卡片只展示、没有命令行）：终端窗口 / AI 窗口', () => {
  for (const f of ['space/entry.js', 'space/shield.js', 'space/term.js']) assert.ok(!existsSync(path.join(REPO, 'space/web/assets/common/js/shell', f)), f + ' 删了');
  const aw = read('space/web/assets/common/js/frame/account/window.js');
  assert.doesNotMatch(aw, /data-at-kh|createInputLine/, 'S9：账号卡片没有命令行和提示行');
  /* v5 S7：主页首屏不再嵌终端（换成 neofetch about 卡），主页也用终端窗口 #sgx-term */
  assert.doesNotMatch(read('space/web/layouts/index.html'), /data-sgx-term="home"|data-term-kh/);
  const tb = read('space/web/layouts/partials/common/frame/topbar.html');
  assert.match(tb, /<p class="sgx-kh sgx-term-kh" data-term-kh hidden><\/p>\n  <\/div>\n<\/dialog>/);
  assert.match(tb, /<p class="sgx-kh sgx-ai-kh" data-ai-kh hidden><\/p>\n    <p class="sgx-ai-foot">/);
  /* 出口：终端窗口的「‹ 返回」= esc 同一条路（先退出当前命令 / reset 层），最外层关窗口 */
  const tj = read('space/web/assets/common/js/frame/term/terminal.js');
  assert.match(tj, /onBack: function \(\) \{ C\.refocus = true; if \(!C\.interrupt\(\) && o\.onBack\) o\.onBack\(\); \}/);
});

test('站内终端 cat daymark/today：返回的 Promise 带 pending = daymark（视图先打「› fetching daymark…」）', async () => {
  const sh = createShell({ storage: null, act: { cd: () => null, sudo: () => ({}), theme: () => {}, lock: () => {}, ask: () => {}, today: () => Promise.resolve({ text: 'x', by: '' }), daymarkHref: () => '/daymark/' } });
  const r = sh.exec('cat daymark/today');
  assert.equal(typeof r.then, 'function');
  assert.equal(r.pending, 'daymark');
  assert.equal(sh.str.fetching, 'fetching {x}…');
  await r;
});

test('选择的高亮跟着输入走（Gray 2026-11-09 手机截图：打了 2 还亮着 [1]）：空 = 默认项、打了哪项亮哪项、不是选项都不亮；锁屏 / 盾牌 / 账号都接 input 事件', async () => {
  const { pickKeyOf } = await import('../../../../space/web/assets/common/js/frame/term/view/pick.js');
  assert.equal(pickKeyOf('', ['1', '2'], '1'), '1');
  assert.equal(pickKeyOf('2', ['1', '2'], '1'), '2');
  assert.equal(pickKeyOf(' [2] ', ['1', '2'], '1'), '2');
  assert.equal(pickKeyOf('9', ['1', '2'], '1'), '');
  assert.equal(pickKeyOf('', ['1', '2'], ''), '');
  /* 终端统一 T2：锁屏 / 盾牌 / 账号同一个输入行（shell/term/view/input-line.js），属性名按 attr 取（data-term-pick / data-at-pick） */
  const il = read('space/web/assets/common/js/frame/term/view/input-line.js');
  assert.match(il, /if \(C\.mode === 'pick'\) paintPick\(d\.log, PICK, input\.value, Object\.keys\(picks\), pickDefault\);/);
  assert.match(il, /const PICK = 'data-' \+ attr \+ '-pick';/);
  /* v5 S5：全站终端（锁屏 / 主页 / 盾牌合一）用同一个输入行 */
  assert.match(read('space/web/assets/common/js/frame/term/terminal.js'), /createInputLine\(/);
  assert.doesNotMatch(read('space/web/assets/common/js/frame/account/window.js'), /createInputLine/);
});
