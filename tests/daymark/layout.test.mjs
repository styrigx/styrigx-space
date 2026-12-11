// 页面模板（space/web/layouts/daymark）：沉浸式 app 顶栏、三页签、没有搜索 / 快捷面板 / 标签筛选、抽屉只有四个应用。
// 只读模板源码，不用构建；构建后的行为在手机 E2E（tests/daymark/e2e）。
// 运行：node --test tests/daymark/layout.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strings } from '../fixtures/strings.mjs';
import yaml from 'js-yaml';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => readFileSync(path.join(REPO, p), 'utf8');
const base = read('space/web/layouts/daymark/baseof.html');
const index = read('space/web/layouts/daymark/section.html');
const css = read('space/web/assets/daymark/css/input.css');

test('顶栏（2026-11-04 P5-1，四站同一个）：共享外壳 frame/topbar.html；中间 = 页名胶囊（首页 = 站名）；右边九宫格 · 快捷设置 · AI（PR-4b，头像在 AI 窗口头部）；没有抽屉、右圆分享', () => {
  assert.match(base, /\{\{ partial "common\/frame\/topbar\.html" \(dict\n/);
  assert.match(base, /"site" "daymark"/);
  /* P4-3 PR-4b 定稿：页名胶囊只显示页名——首页 = 站名（data-sgx-titles = [站名, 后两个分区名]，脚本按 hash 换），其他页（404）= 页名；顶栏没有分段滑块 */
  assert.match(base, /\{\{ if \$isHome \}\}\n\{\{ \$titles := slice \(\$tr\.site\.name\) \(\$tr\.baseof\.trove\) \(\$tr\.baseof\.flavors\) \}\}/);
  { const en = strings('daymark', 'en'); const zh = strings('daymark', 'zh');
    assert.deepEqual([en.site.name, en.baseof.trove, en.baseof.flavors], ['Daymark', 'Trove', 'Flavors']);
    assert.deepEqual([zh.site.name, zh.baseof.trove, zh.baseof.flavors], ['日刻', '拾录', '百味']); }
  assert.match(base, /<span class=\\"sgx-tb-title\\" data-sgx-titles=\\"%s\\">%s<\/span>/);
  assert.match(base, /\{\{ else \}\}\n\{\{ \$center = printf "<span class=\\"sgx-tb-title\\">%s<\/span>" \(htmlEscape \$pageName\) \}\}/);
  assert.doesNotMatch(base, /sgx-seg|data-dm-seg|role=\\"tab/);
  /* 九宫格、导航抽屉、右圆分享和它们的脚本都删了（标记在共享外壳，本站模板里不再手写顶栏） */
  assert.doesNotMatch(base, /sgx-tb-nav|sgx-drawer|sgx-tb-end|sgx-tb-share|<header|apps-grid|sgx-tb-end-group|sgx-tb-gbtn|guestbook/);
  const code = base.replace(/\{\{\/\*[\s\S]*?\*\/\}\}/g, ''); /* 去掉模板注释（注释里会提到被取代的旧文件） */
  assert.doesNotMatch(code, /share-host\.js|js\/topbar\.js|search-host\.js|shell-nav-href/);
  assert.equal(existsSync(path.join(REPO, 'space/web/assets/daymark/js/sgx/share-host.js')), false);
  assert.equal(existsSync(path.join(REPO, 'space/web/assets/daymark/js/topbar.js')), false);
  assert.equal(existsSync(path.join(REPO, 'space/web/layouts/partials/daymark/shell-nav-href.html')), false);
  /* 浏览页 topbar-host.js（不挂终端），/admin 日刻页 admin-host.js（加终端、账号卡，§十一第 11 条） */
  assert.match(base, /resources\.Get \(cond \$isAdmin "daymark\/js\/sgx\/admin-host\.js" "daymark\/js\/sgx\/topbar-host\.js"\) \| js\.Build/);
  assert.match(base, /"admin" \$isAdmin\n/);
  /* P4-3 PR-4b：快捷面板四站同一套（分享本页、立即锁定、布局都有），不再按站传 tiles */
  assert.doesNotMatch(base, /"tiles" /);
  const host = read('space/web/assets/daymark/js/sgx/topbar-host.js');
  /* 合站：直接引主站的共享外壳源文件（没有 js/sgx/shell/ 副本） */
  for (const m of ['../../../common/js/frame/topbar/panel.js', '../../../common/js/ui/modal-sheet.js', '../../../common/js/frame/ai/panel.js', '../../../common/js/ui/vk.js', '../../../common/js/prefs/prefs-write.js']) {
    assert.match(host, new RegExp("from '" + m.replace(/[.\/]/g, '\\$&') + "'"), m);
  }
  assert.doesNotMatch(host, /share-button|mountShare/, 'v6 P4：分享本页磁贴拿掉');
});

test('没有搜索；快捷面板只来自共享外壳（本站不自己写）；首页长条不放页名（页名只在 404）；也没有标签筛选条', () => {
  const code = base.replace(/\{\{\/\*[\s\S]*?\*\/\}\}/g, '');
  for (const s of [code, index]) {
    assert.doesNotMatch(s, /sgx-tb-search|bk-cap|type="search"|role="search"/);
  }
  /* 2026-11-04 P5-1：快捷面板（#sgx-qp）只在共享外壳 partial 里，本站模板 / 首页不手写 */
  assert.doesNotMatch(code, /sgx-qp|sgx-tb-quick/);
  assert.doesNotMatch(index, /sgx-qp|sgx-tb-quick/);
  assert.doesNotMatch(index, /sgx-tb-title/);
  assert.doesNotMatch(index, /sgx-entries|sgx-segtabs/, '平铺入口 / 段式标签退役（对齐 PR-C2）');
  assert.match(index, /<a href="#\{\{ \$w \}\}">/, '窗标题进拾录 / 百味');
  assert.doesNotMatch(index, /id="dm-tags"/);
  assert.equal(existsSync(path.join(REPO, 'space/web/layouts/partials/daymark/sgx-qp.html')), false);
  assert.equal(existsSync(path.join(REPO, 'space/web/assets/daymark/js/sgx/shell/capsule-kb.js')), false);
  /* 快捷面板样式只在 @sgx-frame 同步段里（共享外壳 frame.css），本站自己的段不写 */
  const own = css.slice(css.indexOf('@import "../../common/css/frame.css";'));
  assert.ok(css.indexOf('@import "../../common/css/frame.css";') > 0);
  assert.doesNotMatch(css, /\.bk-cap/);
  assert.doesNotMatch(own, /\.sgx-qp/);
});

test('没有版权页脚（© / Powered by），样式也删干净', () => {
  assert.doesNotMatch(base, /<footer|©|Powered by/);
  assert.doesNotMatch(css.slice(css.indexOf('@import "../../common/css/frame.css";')), /(^|[\s,}])footer\b|sgx-powered|sgx-tb-me/);
});

test('留言板撤了（2026-10-24）：没有 /guestbook/ 页面、模板、脚本、Giscus 配置和样式', async () => {
  const { existsSync } = await import('node:fs');
  for (const f of ['space/web/layouts/daymark/guestbook.html', 'space/web/content/daymark/guestbook.md', 'space/web/content/daymark/en/guestbook.md', 'space/web/assets/daymark/js/guestbook.js']) {
    assert.equal(existsSync(new URL('../../' + f, import.meta.url)), false, f);
  }
  assert.doesNotMatch(read('space/web/hugo.yaml'), /guestbook|giscus/i);
  assert.doesNotMatch(css.slice(css.indexOf('@import "../../common/css/frame.css";')), /dm-gb-|giscus|guestbook/);
});

test('导航：九宫格导航面板（PR-4b；原快捷面板第 1 页）用主站共享外壳的 nav.json（顶栏 v3：主页 / 博客 / 日刻 / 音乐 / 奇趣 / 游戏 / 书库；旧 05 旷野 2026-11-12 删除，奇趣重组 PR 2 追加 05 游戏，06 书库接在最后），模板不写死项；日刻是当前项；主站项走 https://styrigx.com', () => {
  const nav = JSON.parse(readFileSync(path.join(REPO, 'space/web/data/common/frame/nav.json'), 'utf8'));
  /* 语言包化（2026-11-07）：nav.json 只有 id / 图标 / 地址，站名在外壳字符串表（sync-shell 同步到 data/common/frame/i18n/<语言>.yaml） */
  const trZh = /** @type {any} */ (yaml.load(readFileSync(path.join(REPO, 'space/web/data/common/frame/i18n/zh.yaml'), 'utf8')));
  assert.deepEqual(nav.items.map((i) => trZh.nav[i.id].title), ['主页', '博客', '日刻', '音乐', '奇趣', '游戏', '书库']); /* 顶栏 v3 NAVIGATE 00–06（Gray 2026-11-21：加音乐、重排，编号从 00 起；奇趣重组 PR 2 追加 05 游戏；06 书库接在最后） */
  assert.deepEqual(nav.footer, []);
  assert.equal(nav.me.href, undefined, '账号页地址删了（§十一第 11 条）');
  assert.match(base, /\{\{ \$frameNav := hugo\.Data\.common\.frame\.nav \}\}/); /* 合站：直接读主站 data/common/frame/nav.json，没有副本 */
  assert.match(base, /"nav" \$frameNav\n/);
  assert.match(base, /"mainOrigin" "https:\/\/styrigx\.com"/);
  /* 2026-11-12：logo 四站统一回主站首页（同主站 sgx-lang-path，英文 /、中文 /zh/），不再回本站首页 */
  assert.match(base, /"home" \(partial "common\/lang-path\.html" \(dict "path" "\/" "lang" \.Lang\)\)/);
  assert.doesNotMatch(base, /"home" \(site\.GetPage/);
  /* 项、页脚、当前项高亮都在共享外壳 partial 里（range .nav.items / with .nav.footer / eq .id $.site） */
  const tb = read('space/web/layouts/partials/common/frame/topbar.html');
  assert.match(tb, /range \.nav\.items/);
  assert.match(tb, /if eq \.id \$\.site \}\} aria-current="page"/);
  /* 导航页不放搜索框（定案第 2 条） */
  assert.doesNotMatch(tb, /type="search"|role="search"|sgx-drawer-search|nav\.search/);
  assert.doesNotMatch(base, /主页|书库/);
});

test('首页三块面板的各个部件都在；余响是稿的居中一屏（命令行 · 日期行 · 引句 · 命令链 · 13 格日期条 · 三窗 · 前后日卡）；写控件不在浏览页（前后台分离 v1.2 §五）', () => {
  for (const id of ['dm-pane-echo', 'dm-pane-trove', 'dm-pane-flavors', 'dm-draw', 'dm-back-today',
    'dm-cmd-day', 'dm-echo-day', 'dm-echo-body', 'dm-dcal', 'dm-nx',
    'dm-cols', 'dm-authors', 'dm-fl-back']) {
    assert.match(index, new RegExp('id="' + id + '"'), id);
  }
  /* 浏览页只管看：记一句、set today、专题的新建 / 排序 / 删除、编辑与新建专题浮层、确认框都搬到 /admin/daymark/（layouts/daymark/admin*.html） */
  for (const id of ['dm-set-today', 'dm-fab', 'dm-g-tools', 'dm-g-edit', 'dm-g-del', 'edit-wrap', 'col-wrap', 'confirm-wrap', 'edit-form', 'f-public']) {
    assert.doesNotMatch(index, new RegExp('id="' + id + '"'), id);
  }
  assert.doesNotMatch(index, /set today|touch trove\//);
  /* 「su 登录后可编辑」两处（余响命令链、拾录）删了，连同文案（v1.2 §十一第 10 条） */
  assert.doesNotMatch(index, /dm-signin|data-signin-text|signInToYour/);
  const quote = read('space/web/layouts/daymark/admin-quote.html');
  for (const id of ['ed-preview', 'f-text', 'f-trans-toggle', 'f-author-ac', 'f-author-recent', 'f-stype', 'f-source-ac', 'f-cols', 'f-col-new-row',
    'f-tagbox', 'f-tag-sugg', 'f-note', 'f-use', 'edit-today', 'edit-save', 'edit-del', 'confirm-wrap']) {
    assert.match(quote, new RegExp('id="' + id + '"'), 'admin-quote ' + id);
  }
  for (const w of ['echo', 'trove', 'flavors']) assert.match(index, /id="dm-w-\{\{ \$w \}\}"/) && assert.match(index, /id="dm-n-\{\{ \$w \}\}"/);
  assert.match(index, /range \$w := slice "echo" "trove" "flavors"/, '三窗顺序 余响 / 拾录 / 百味');
  assert.match(index, /<section class="sgx-term sgx-term--static dm-win"/);
  assert.match(index, /<span class="sgx-cmd-k" translate="no">shuf -n1 ↻<\/span><i>\{\{ \$tr\.index\.drawAnother \}\}<\/i>/);
  /* 旧形式删除：右上分享图标、实心 / 描边按钮组、浮动按钮、页底提示、段式标签 */
  assert.doesNotMatch(index, /id="dm-share"|dm-btn|class="dm-fab|dm-echo-actions|sgx-segtabs/);
  assert.doesNotMatch(css, /\.dm-share|\.dm-btn\b|\.dm-fab|\.dm-echo-actions/);
  assert.match(css, /\.dm-dc \{[^}]*width: 30px; height: 38px;[^}]*border-radius: 7px;/, '日期格 30×38 圆角 7');
  assert.match(css, /\.dm-dc\.is-today \{ border-color: var\(--sgx-primary\);/);
  assert.match(css, /:root\[data-sgx-layout="desktop"\] \.dm-dcol \{ grid-template-columns: repeat\(3, minmax\(0, 1fr\)\); \}/);
  assert.match(css, /:root\[data-sgx-layout="desktop"\] \.dm-echo-body \.dm-text \{ font-size: 34px; \}/);
  assert.match(css, /\.dm-echo-body \.dm-text \{[^}]*font-size: 24px;/);
  assert.match(css, /\.dm-today \{ max-width: 720px;/);
  /* 百味只按作者自动分组：没有出处 / 标签分组 */
  assert.doesNotMatch(index, /dm-sources|dm-tags-sec|意境/);
});

test('外观和语言跟主站：baseof 在样式前内联 ui-inherit-run', () => {
  assert.ok(base.indexOf('ui-inherit-run.js') < base.indexOf('css/main.css'));
});

test('robots.txt 只在图志根（root/robots.txt；R-23 起放开收录，挡 /daymark/api/、列本站 sitemap）：本站不生成（Hugo 内置 robots 模板关掉），space/web/static/daymark 里也不放', () => {
  /* 合站后只有一份 hugo.yaml（space/web/hugo.yaml），robots.txt 只出在根上：本站没有自己的 robots 模板 */
  assert.equal(existsSync(path.join(REPO, 'space/web/layouts/daymark/robots.txt')), false);
  assert.equal(existsSync(path.join(REPO, 'space/web/static/daymark/robots.txt')), false);
  const robots = read('space/web/static/robots.txt');
  assert.match(robots, /^Disallow: \/daymark\/api\/$/m);
  assert.match(robots, /^Sitemap: https:\/\/styrigx\.com\/daymark\/sitemap\.xml$/m);
});

test('head 内联脚本不打包整份 palette-list.json（预设表 / 深套表在共享读端里；自定义色引擎 2026-11-12 删除）', () => {
  for (const f of ['space/web/assets/daymark/js/sgx/ui-inherit-run.js', 'space/web/assets/daymark/js/sgx/topbar-host.js']) {
    const src = read(f);
    assert.doesNotMatch(src, /^import .*palette-list\.json/m, f);
    assert.doesNotMatch(src, /@params/, f);
  }
  /* 2026-11-04 P5-1：快捷设置页的调色板色块在构建时从 palette-list.json 算出 CSS 变量（只进 style 属性），
     不进 <head>、不进任何 <script>，也不整份输出（不 jsonify） */
  const head = base.slice(0, base.indexOf('</head>'));
  assert.doesNotMatch(head, /palette-list\.json/);
  const uses = [...base.matchAll(/[^\n]*palette-list\.json[^\n]*/g)].map((m) => m[0]).filter((l) => !/^\{\{\/\*/.test(l));
  /* 合站：色块直接读主站 data/common/palette-list.json（hugo.Data），模板里不再 resources.Get 副本 */
  assert.deepEqual(uses, []);
  /* 调色板 v4：<head> 里的 color-scheme / theme-color 默认值取默认调色板 terra 的 mode / 底色（只读两项，不整份输出） */
  assert.deepEqual([...base.matchAll(/[^\n]*index hugo\.Data\.common "palette-list"[^\n]*/g)].map((m) => m[0]), ['{{- range (index hugo.Data.common "palette-list").presets }}{{ if eq .id "terra" }}', '{{ range (index hugo.Data.common "palette-list").presets }}']);
  assert.doesNotMatch(base, /palette-list\.json[^\n]*jsonify/);
  assert.match(base, /<script>\{\{ \(resources\.Get "common\/js\/prefs\/ui-cookie-read\.js" \| minify\)\.Content \| safeJS \}\}<\/script>/);
  assert.match(base, /js\/sgx\/ui-inherit-run\.js" \| js\.Build \(dict "format" "iife" "minify" true "target" "es2018"\)\)/);
});

test('测试构建不问 /api/days（对齐 PR-C2）：SGX_TEST_NO_WEATHER=1 时 <html data-sgx-test-no-api>，daymark.js ensureDays 不问（e2e 设 __sgxDaymarkApi 才问）；生产构建不加属性', () => {
  const b = readFileSync(path.join(REPO, 'space/web/layouts/daymark/baseof.html'), 'utf8');
  assert.match(b, /\{\{ if eq \(getenv "SGX_TEST_NO_WEATHER"\) "1" \}\} data-sgx-test-no-api\{\{ end \}\}>/);
  const js = readFileSync(path.join(REPO, 'space/web/assets/daymark/js/daymark.js'), 'utf8');
  assert.match(js, /hasAttribute\('data-sgx-test-no-api'\) && !G\.__sgxDaymarkApi\) return;/);
});
