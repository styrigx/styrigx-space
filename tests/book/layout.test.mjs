// 书库页面接线（不构建，读源文件）：模板里有脚本要的元素、共享外壳只引用不复制、阅读器没有页脚、内容文件的地址和收录、样式只用调色板角色。
// 运行：node --test tests/book/layout.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const rd = (/** @type {string} */ p) => readFileSync(path.join(REPO, p), 'utf8');
const W = 'space/web/';
const JS = W + 'assets/book/js/';

/** 脚本里按 id 取的元素（$('x') / getElementById('x')） @param {string} src */
const idsOf = (src) => new Set([...src.matchAll(/(?:\$|getElementById)\('([\w-]+)'\)/g)].map((m) => m[1]));
/** 模板里的 id="x" @param {string} html */
const tplIds = (html) => new Set([...html.matchAll(/\bid="([\w-]+)"/g)].map((m) => m[1]));

for (const [js, tpl] of [['shelf.js', 'section.html'], ['reader.js', 'read.html'], ['admin.js', 'admin.html']]) {
  test(`${js}：按 id 取的元素都在 layouts/book/${tpl} 里`, () => {
    const ids = tplIds(rd(W + 'layouts/book/' + tpl));
    const used = idsOf(rd(JS + js));
    assert.ok(used.size > 0);
    /* 详情弹层里由脚本自己画的输入框 */
    const drawn = new Set(['bo-edit-title', 'bo-edit-author']);
    for (const id of used) if (!drawn.has(id)) assert.ok(ids.has(id), `${js} 要 #${id}`);
  });
}

test('shelf.js：模板给齐 data-bo-* 钩子（分组 / 计数 / 布局 / 状态 / 格式 / 只给 book-use 的项默认藏着 / 关弹层）', () => {
  const html = rd(W + 'layouts/book/section.html');
  for (const g of ['all', 'reading', 'shelf']) assert.match(html, new RegExp(`data-bo-group="${g}"`));
  for (const n of ['all', 'reading', 'shelf']) assert.match(html, new RegExp(`data-bo-n="${n}"`));
  for (const l of ['list', 'grid', 'large']) assert.match(html, new RegExp(`data-bo-layout="${l}"`));
  for (const s of ['unread', 'reading', 'read']) assert.match(html, new RegExp(`data-bo-status="${s}"[^>]*hidden`), s + ' 默认藏（访客没有阅读状态）');
  for (const f of ['epub', 'pdf']) assert.match(html, new RegExp(`data-bo-format="${f}"`));
  assert.match(html, /data-bo-group="reading" hidden/);
  assert.match(html, /<option value="recent" data-bo-use hidden disabled>/);
  assert.match(html, /id="bo-upload"[^>]*hidden/);
  assert.match(html, /id="bo-backfill"[^>]*hidden/);
  assert.match(html, /data-bo-read="\{\{ \(site\.GetPage "\/book\/read"\)\.RelPermalink \}\}"/, '阅读器地址按本页语言');
  assert.match(html, /data-bo-vendor="\{\{ "book\/vendor\/" \| relURL \}\}"/);
  assert.equal((html.match(/data-bo-close/g) || []).length, 2, '详情 × 和确认框「取消」');
  const js = rd(JS + 'shelf.js');
  assert.match(js, /\.showModal\(\)/, '弹层用原生 <dialog>');
  /* API 契约 A4 book：权限不进路径；改 / 删一本 = PATCH / DELETE books/<id>，封面 = POST covers（键由服务端回）→ PATCH cover_key */
  assert.match(js, /api\('covers\/backfill', \{ method: 'POST' \}\)/);
  assert.match(js, /api\('books\/' \+ encodeURIComponent\(b\.id\), \{\s*method: 'PATCH'/);
  assert.match(js, /api\('books\/' \+ encodeURIComponent\(b\.id\), \{ method: 'DELETE' \}\)/);
  assert.match(js, /api\('covers', \{ method: 'POST'/);
  assert.match(js, /updateBook\(b, \{ cover_key: e\.data\.key \}\)/);
  assert.doesNotMatch(js, /admin\/|private\//, '没有旧的权限段路径');
  assert.doesNotMatch(js, /\b(?:alert|confirm|prompt)\(/, '没有原生弹窗（删除走 #bo-confirm）');
});

test('阅读器：没有页脚（read.html 的 footer 块里有一个动作，空 define 盖不掉 baseof 的默认块）；返回链接 = 本语言书架；PDF worker 在 /book/vendor/', () => {
  const read = rd(W + 'layouts/book/read.html');
  assert.match(read, /\{\{ define "footer" \}\}\{\{ "" \}\}\{\{ end \}\}/);
  assert.doesNotMatch(read, /common\/frame\/footer\.html/);
  assert.match(read, /\$home := \(site\.GetPage "\/book"\)\.RelPermalink/);
  assert.match(read, /id="bo-rd-back" class="bo-ic" href="\{\{ \$home \}\}"/);
  const base = rd(W + 'layouts/book/baseof.html');
  assert.match(base, /\{\{ block "footer" \(dict "p" \. /, '页脚是可替换的块');
  assert.match(base, /partial "common\/frame\/footer\.html"/);
  const meta = rd(JS + 'book-meta.js');
  assert.match(meta, /workerSrc = vendorUrl\('pdfjs\/pdf\.worker\.min\.mjs'\)/);
  assert.match(meta, /isEvalSupported: false/, 'pdf.js 不用 eval（CSP 不放 unsafe-eval）');
  const reader = rd(JS + 'reader.js');
  assert.match(reader, /isEvalSupported: false/);
  assert.match(reader, /const progressPath = \(\) => 'books\/' \+ encodeURIComponent\(bookId\) \+ '\/progress'/);
  assert.match(reader, /api\(progressPath\(\), \{ method: 'PUT'/);
  assert.match(reader, /JSON\.stringify\(\{ location: pending\.location, percent: pending\.percent \}\)/, 'PUT 体 {location, percent}（书 id 在路径里）');
  assert.doesNotMatch(reader, /admin\/|private\//, '没有旧的权限段路径');
  assert.match(reader, /keepalive: true/);
  assert.doesNotMatch(reader, /data-btheme|sepia|setTheme/, '没有阅读器自己的主题');
  assert.match(reader, /attributeFilter: \['class', 'data-palette'\]/, '调色板换了正文跟着换');
});

test('共享外壳只引用不复制：baseof 用 common 的顶栏 / 页脚 / lang-boot / ui-cookie-read / layout-mode；本站没有 partials 副本；继承脚本在 assets/book/js/sgx/', () => {
  const base = rd(W + 'layouts/book/baseof.html');
  for (const p of ['common/frame/topbar.html', 'common/frame/footer.html', 'common/lang-path.html', 'common/tr.html']) assert.ok(base.includes(`"${p}"`), p);
  for (const r of ['common/js/i18n/lang-boot.js', 'common/js/prefs/ui-cookie-read.js', 'common/js/ui/layout-mode.js', 'book/js/sgx/ui-inherit-run.js', 'book/js/sgx/topbar-host.js', 'book/css/main.css']) assert.ok(base.includes(`resources.Get "${r}"`), r);
  assert.match(base, /"site" "book"/);
  assert.ok(!existsSync(path.join(REPO, W + 'layouts/partials/book/frame')), '没有外壳 partial 副本');
  assert.ok(!existsSync(path.join(REPO, W + 'assets/book/js/frame')), '没有外壳 JS 副本');
  const host = rd(JS + 'sgx/topbar-host.js');
  for (const m of host.matchAll(/from '([^']+)'/g)) assert.match(m[1], /^\.\.\/\.\.\/\.\.\/common\/js\//, m[1]);
  for (const f of ['section.html', 'read.html', 'admin.html']) assert.match(rd(W + 'layouts/book/' + f), /js\.Build \(dict "format" "iife" "minify" true "target" "es2020"\) \| fingerprint/, f + ' 页面脚本带指纹');
  /* 书库是导航面板最后一项（NAVIGATE 05 / 页脚 5:book；游戏 2026-12-13 删后前移） */
  const nav = JSON.parse(rd(W + 'data/common/frame/nav-source.json'));
  assert.deepEqual(nav.items[nav.items.length - 1], { id: 'book', icon: 'nav-book', origin: 'https://styrigx.com', path: '/book/', hint: 'book/' });
});

test('内容：中文页地址写在 front matter（/book/zh/…）；阅读器 / 上传不进列表、noindex；书架附带 booksitemap（hugo.yaml 有这个输出格式）', () => {
  const fm = (/** @type {string} */ f) => rd(W + 'content/book/' + f).split('---')[1];
  assert.match(fm('_index.md'), /^outputs: \[HTML, booksitemap\]$/m);
  for (const [f, url] of [['_index.zh.md', '/book/zh/'], ['read.md', '/book/read/'], ['read.zh.md', '/book/zh/read/'], ['admin.md', '/book/admin/'], ['admin.zh.md', '/book/zh/admin/']]) {
    assert.match(fm(f), new RegExp(`^url: ${url.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}$`, 'm'), f);
  }
  for (const f of ['read.md', 'read.zh.md', 'admin.md', 'admin.zh.md']) assert.match(fm(f), /build:\n {2}list: never/, f);
  for (const f of readdirSync(path.join(REPO, W + 'content/book'))) assert.match(fm(f), /^description: '.+'$/m, f + ' 有说明（页头第三行）');
  const hugo = rd(W + 'hugo.yaml');
  assert.match(hugo, /\n {2}booksitemap:\n {4}mediaType: application\/xml\n {4}baseName: sitemap\n/);
  assert.match(rd(W + 'layouts/book/baseof.html'), /\{\{ if not \$isHome \}\}<meta name="robots" content="noindex">/);
  const map = rd(W + 'layouts/book/section.booksitemap.xml');
  assert.match(map, /\(site\.GetPage "\/book"\)\.AllTranslations/);
});

test('样式：input.css 先 @import 共享外壳 tokens.css / frame.css；有最小重置、.sr-only、[hidden]；只用 --sgx-* 角色，不写颜色值；类名前缀 bo-', () => {
  const css = rd(W + 'assets/book/css/input.css');
  const imports = [...css.matchAll(/^@import '([^']+)';$/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ['../../common/css/tokens.css', '../../common/css/frame.css']);
  assert.match(css, /^\.sr-only \{/m);
  assert.match(css, /^\[hidden\] \{ display: none !important; \}$/m);
  const body = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^@import .*$/gm, '');
  assert.doesNotMatch(body, /#[0-9a-fA-F]{3,8}\b/, '不写十六进制颜色');
  assert.doesNotMatch(body, /\brgba?\(|\bhsla?\(/, '不写 rgb / hsl');
  /* 自己的类都以 bo- 开头（共享外壳的 sgx- 类只引用、不改结构） */
  const own = [...body.matchAll(/\.([a-z][\w-]*)/g)].map((m) => m[1]).filter((c) => !/^(sgx-|dark$|reduced-motion$|is-)/.test(c));
  const bad = [...new Set(own.filter((c) => !c.startsWith('bo-') && c !== 'sr-only'))];
  assert.deepEqual(bad, []);
  assert.doesNotMatch(css, /@tailwind|@apply|@theme/, '不用 Tailwind');
});

test('构建：build-css.cjs 把书库 input.css 的 @import 展开成 main.css（不过 Tailwind）；main.css 不进仓库', async () => {
  const build = rd('space/scripts/build/build-css.cjs');
  assert.match(build, /require\('\.\.\/lib\/css-expand\.cjs'\)\.expandImports\(path\.join\(bookCss, 'input\.css'\)\)/);
  assert.doesNotMatch(build, /assets\/book\/css\/input\.css -o/, '书库不过 tailwindcss');
  assert.match(rd('.gitignore'), /^space\/web\/assets\/book\/css\/main\.css$/m);
  const { createRequire } = await import('node:module');
  const { expandImports } = createRequire(import.meta.url)(path.join(REPO, 'space/scripts/lib/css-expand.cjs'));
  const out = expandImports(path.join(REPO, W + 'assets/book/css/input.css'));
  assert.doesNotMatch(out, /^@import /m, '展开干净');
  assert.ok(out.indexOf('---- ../../common/css/tokens.css ----') < out.indexOf('---- ../../common/css/frame.css ----'));
  assert.ok(out.includes('.bo-grid {') && out.includes('--sgx-primary:'));
});
