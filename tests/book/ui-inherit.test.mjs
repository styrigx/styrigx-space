// 书库继承主站外观和语言：外观交给共享读端 ui-cookie-read.js（契约见 tests/space/ui/shell/ui-cookie-contract.test.mjs），
// 语言是四站同一份首帧跳转 lang-boot.js。这里测本站接线、ui-inherit-run.js 的行为和 /book/ 的语言地址。
// 运行：node --test tests/book/ui-inherit.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { langBootTarget } from '../../space/web/assets/common/js/i18n/lang-boot.js';

const read = (/** @type {string} */ p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
const go = (/** @type {string} */ pref, /** @type {string} */ pathname, /** @type {any} */ extra = {}) =>
  langBootTarget({ pref, loc: { pathname, ...extra }, nav: extra.nav || { language: 'en-US' }, ua: 'Mozilla/5.0' });

test('页面接线：<html data-sgx-langs> 来自 hugo.yaml；baseof 先内联 lang-boot，再内联共享读端和 ui-inherit-run.js、布局规则，都在样式前', () => {
  const base = read('space/web/layouts/book/baseof.html');
  assert.ok(base.includes('data-sgx-langs="{{ range $i, $s := hugo.Sites }}{{ if $i }} {{ end }}{{ $s.Language.Lang }}{{ end }}"'));
  const iBoot = base.indexOf('resources.Get "common/js/i18n/lang-boot.js" | js.Build');
  const iReader = base.indexOf('resources.Get "common/js/prefs/ui-cookie-read.js" | minify');
  const iRun = base.indexOf('resources.Get "book/js/sgx/ui-inherit-run.js"');
  const iLayout = base.indexOf('resources.Get "common/js/ui/layout-mode.js"');
  const iCss = base.indexOf('resources.Get "book/css/main.css"');
  assert.ok(iBoot > 0 && iBoot < iReader && iReader < iRun && iRun < iLayout && iLayout < iCss);
  /* 默认 terra 的 color-scheme / theme-color 来自调色板表（首帧读端再按 cookie 改） */
  assert.match(base, /index site\.Data\.common "palette-list"\)\.presets \}\}\{\{ if eq \.id "terra" \}\}/);
});

test('ui-inherit-run.js：只调 SgxUI.apply(<html>)；lang-boot 已决定要跳就不落外观；没有自己的外观开关 / 语言跳转', () => {
  const src = read('space/web/assets/book/js/sgx/ui-inherit-run.js');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(code, /location\.replace|langTarget|cookieLang|localStorage|prefers-color-scheme/);
  const run = (/** @type {any} */ win) => vm.runInNewContext(src, { window: win, document: { documentElement: { tag: 'html' } } });
  const calls = [];
  run({ SgxUI: { apply: (/** @type {any} */ el) => calls.push(el.tag) } });
  assert.deepEqual(calls, ['html']);
  run({ __sgxLangGo: '/book/zh/', SgxUI: { apply: () => calls.push('again') } });
  assert.deepEqual(calls, ['html'], '要跳语言时不落外观');
  run({});
});

test('语言地址：/book/ ↔ /book/zh/（子站前缀在站名后），阅读器的 ?id= 跟着走；跟随系统在子站不跳', () => {
  assert.equal(go('zh', '/book/'), '/book/zh/');
  assert.equal(go('zh', '/book/read/', { search: '?id=abc' }), '/book/zh/read/?id=abc');
  assert.equal(go('en', '/book/zh/admin/'), '/book/admin/');
  assert.equal(go('zh', '/book/zh/'), '');
  assert.equal(go('system', '/book/', { nav: { language: 'zh-CN', languages: ['zh-CN'] } }), '');
});

test('顶栏宿主：外观写端用共享外壳 prefs-write.js（写 sgx-ui cookie，主站同步生效），语言行只写偏好', () => {
  const host = read('space/web/assets/book/js/sgx/topbar-host.js');
  assert.match(host, /import \* as prefs from '\.\.\/\.\.\/\.\.\/common\/js\/prefs\/prefs-write\.js';/);
  assert.match(host, /setLang: function \(v\) \{\s*prefs\.setLangPref\(v\);\s*return '';\s*\}/);
});
