// 页面模板（space/web/layouts/curio）：共享外壳顶栏（页名胶囊：首页 = 站名、子页 = 子页名）、首页 = 发现（2026-11 对齐 PR-C2：页头 + 封面卡；奇趣重组 PR 2 去掉分区 tab、
// PR 3 删了设备 / 电影子页和奇趣的条目页）、音乐子站部件都在（游戏子站 2026-12-13 删了）、收录规则。
// 只读模板源码，不用构建；构建后的行为在手机 E2E（tests/curio/e2e）。
// 运行：node --test tests/curio/layout.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strings } from '../fixtures/strings.mjs';
import yaml from 'js-yaml';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => readFileSync(path.join(REPO, p), 'utf8');
const reEsc = s => s.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&');
const base = read('space/web/layouts/curio/baseof.html');
const index = read('space/web/layouts/curio/section.html');
const page = (n) => read('space/web/layouts/curio/' + n + '.html');
const part = (n) => read('space/web/layouts/partials/curio/' + n + '.html');
const findsMain = part('finds-main');
/* 奇趣重组 PR 2：奇趣 = 发现（finds.html 删了，首页 section.html 就是发现）；curio/games.html 删了，游戏子站 layouts/games/ 2026-12-13 也删了 */
const finds = index + '\n' + findsMain;
/* 奇趣重组 PR 3：设备 / 电影子页（curio/devices.html、movies.html）和奇趣条目页 partial（curio/item-page.html）删了 */
/* music 搬家第 3 步：音乐页搬到第四个子站 layouts/music/（页头 / 弹层 / curio.js 照旧借奇趣的） */
const music = read('space/web/layouts/music/section.html'), musicBase = read('space/web/layouts/music/baseof.html');
const parts = ['common', 'page-head', 'list'].map(part).join('\n');
/** 部件 id 在模板源码里：直接写的 id="…"，或 page-head 命令链 / list 的 dict "id" "…"、id 前缀 pre "…" */
const hasId = (src, id) => new RegExp('id="' + id + '"|"id" "' + id + '"').test(src) || (/^(cu|dv|gm|mv)-(chips|list|empty)$/.test(id) && new RegExp('"pre" "' + id.split('-')[0] + '"').test(src));

test('顶栏（2026-11-04 P5-1，四站同一个）：共享外壳 frame/topbar.html；中间 = 页名胶囊（首页 = 站名）；右边九宫格 · 快捷设置 · AI（PR-4b，头像在 AI 窗口头部）；没有抽屉、右圆分享', () => {
  assert.match(base, /\{\{ partial "common\/frame\/topbar\.html" \(dict\n/);
  assert.match(base, /"site" "curio"/);
  /* P4-3 奇趣拆页：页名胶囊只显示页名——首页 = 站名，子页 = 子页名（内容文件的 title），404 = 页名；不再有 data-sgx-titles（没有页内分区） */
  assert.match(base, /\{\{ if \$isHome \}\}\{\{ \$pageName = \$tr\.site\.name \}\}\{\{ end \}\}/); /* 合站：本站首页是分区页，用 $isHome 判断 */
  assert.deepEqual([strings('curio', 'en').site.name, strings('curio', 'zh').site.name], ['Curio', '奇趣']);
  assert.match(base, /\{\{ \$center = printf "<span class=\\"sgx-tb-title\\">%s<\/span>" \(htmlEscape \$pageName\) \}\}/);
  assert.doesNotMatch(base, /data-sgx-titles/);
  assert.doesNotMatch(base, /sgx-seg|data-cu-seg|role=\\"tab/);
  /* 九宫格、导航抽屉、右圆分享和它们的脚本都删了（标记在共享外壳，本站模板里不再手写顶栏） */
  assert.doesNotMatch(base, /sgx-tb-nav|sgx-drawer|sgx-tb-end|sgx-tb-share|<header|apps-grid|sgx-tb-end-group|sgx-tb-gbtn|guestbook/);
  const code = base.replace(/\{\{\/\*[\s\S]*?\*\/\}\}/g, ''); /* 去掉模板注释（注释里会提到被取代的旧文件） */
  assert.doesNotMatch(code, /share-host\.js|js\/topbar\.js|search-host\.js|shell-nav-href/);
  assert.equal(existsSync(path.join(REPO, 'space/web/assets/curio/js/sgx/share-host.js')), false);
  assert.equal(existsSync(path.join(REPO, 'space/web/assets/curio/js/topbar.js')), false);
  assert.equal(existsSync(path.join(REPO, 'space/web/layouts/partials/curio/shell-nav-href.html')), false);
  /* 浏览页 topbar-host.js（不挂终端），/admin 奇趣页 admin-host.js（加终端、账号卡、GUI 通行密钥单次票；前后台分离 v1.4 §十一第 11 条、§十二，同日刻） */
  assert.match(base, /resources\.Get \(cond \$isAdmin "curio\/js\/sgx\/admin-host\.js" "curio\/js\/sgx\/topbar-host\.js"\) \| js\.Build/);
  assert.match(base, /"admin" \$isAdmin\n/);
  assert.match(read('space/web/assets/curio/js/sgx/admin-host.js'), /from '\.\.\/\.\.\/\.\.\/common\/js\/frame\/topbar\/admin\.js'/);
  /* P4-3 PR-4b：快捷面板四站同一套（分享本页、立即锁定、布局都有），不再按站传 tiles */
  assert.doesNotMatch(base, /"tiles" /);
  const host = read('space/web/assets/curio/js/sgx/topbar-host.js');
  /* 合站：直接引主站的共享外壳源文件（没有 js/sgx/shell/ 副本） */
  for (const m of ['../../../common/js/frame/topbar/panel.js', '../../../common/js/ui/modal-sheet.js', '../../../common/js/frame/ai/panel.js', '../../../common/js/ui/vk.js', '../../../common/js/prefs/prefs-write.js']) {
    assert.match(host, new RegExp("from '" + reEsc(m) + "'"), m);
  }
  assert.doesNotMatch(host, /share-button|mountShare/, 'v6 P4：分享本页磁贴拿掉');
});

test('没有版权页脚（© / Powered by），样式也删干净', () => {
  const css = read('space/web/assets/curio/css/input.css');
  assert.doesNotMatch(base, /<footer|©|Powered by/);
  assert.doesNotMatch(css.slice(css.indexOf('@import "../../common/css/frame.css";')), /(^|[\s,}])footer\b|sgx-powered|sgx-tb-me/);
});

test('留言板撤了（2026-10-24）：没有 /guestbook/ 页面、模板、脚本、Giscus 配置和样式', async () => {
  const { existsSync } = await import('node:fs');
  for (const f of ['space/web/layouts/curio/guestbook.html', 'space/web/content/curio/guestbook.md', 'space/web/content/curio/en/guestbook.md', 'space/web/assets/curio/js/guestbook.js']) {
    assert.equal(existsSync(new URL('../../' + f, import.meta.url)), false, f);
  }
  assert.doesNotMatch(read('space/web/hugo.yaml'), /guestbook|giscus/i);
  const css = read('space/web/assets/curio/css/input.css');
  assert.doesNotMatch(css.slice(css.indexOf('@import "../../common/css/frame.css";')), /cu-gb-|giscus|guestbook/);
});

test('导航：九宫格导航面板（PR-4b；原快捷面板第 1 页）用主站共享外壳的 nav.json（顶栏 v3：主页 / 博客 / 日刻 / 音乐 / 奇趣 / 书库；旧 05 旷野 2026-11-12 删除，游戏 2026-12-13 删除，书库接在最后 05），模板不写死项；奇趣是当前项；主站项走 https://styrigx.com', () => {
  const nav = JSON.parse(readFileSync(path.join(REPO, 'space/web/data/common/frame/nav.json'), 'utf8'));
  /* 语言包化（2026-11-07）：nav.json 只有 id / 图标 / 地址，站名在外壳字符串表（sync-shell 同步到 data/common/frame/i18n/<语言>.yaml） */
  const trZh = /** @type {any} */ (yaml.load(readFileSync(path.join(REPO, 'space/web/data/common/frame/i18n/zh.yaml'), 'utf8')));
  assert.deepEqual(nav.items.map((i) => trZh.nav[i.id].title), ['主页', '博客', '日刻', '音乐', '奇趣', '书库']); /* 顶栏 v3 NAVIGATE 00–05（Gray 2026-11-21：加音乐、重排，编号从 00 起；05 书库接在最后） */
  assert.deepEqual(nav.footer, []);
  assert.equal(nav.me.href, undefined, '账号页地址删了（/account/* 直接 404，§十一第 11 条）');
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

test('首页（2026-11 对齐 PR-C2，设计稿 pg=curio）：就是「发现」（finds-main.html，命令写 ls curio/；奇趣重组 PR 2 起 /curio/finds/ 不再有页，301 到首页）；平铺入口删掉；脚本 curio.js → curio-list.js（旧 hash 转跳 curio-home.js 奇趣重组 PR 3 删了）', () => {
  assert.doesNotMatch(index, /sgx-entries/);
  assert.match(index, /partial "curio\/finds-main\.html" \(dict "page" \. "tr" \$tr "lang" \$lang "home" true\)/);
  for (const f of ['finds', 'games']) {
    assert.ok(!existsSync(path.join(REPO, `space/web/layouts/curio/${f}.html`)), `curio/${f}.html 删了`);
    for (const md of [`${f}.md`, `${f}.zh.md`]) assert.ok(!existsSync(path.join(REPO, 'space/web/content/curio', md)), 'content/curio/' + md + ' 删了');
  }
  const redir = read('space/web/static/_redirects');
  for (const [a, b] of [['/curio/finds/', '/curio/'], ['/curio/zh/finds/', '/curio/zh/']]) {
    assert.match(redir, new RegExp('^' + reEsc(a) + '\\s+' + reEsc(b) + '\\s+301$', 'm'), a);
  }
  /* 游戏 2026-12-13 删了：旧 /curio/games/、/curio/zh/games/ 的 301 一起删，直接 404（不跳、不回 410） */
  assert.doesNotMatch(redir, /games/, '_redirects 里没有 games');
  const b = index.indexOf('js/curio.js'), c = index.indexOf('js/curio-list.js');
  assert.ok(b > 0 && b < c, '脚本顺序');
  assert.doesNotMatch(index, /curio-home|curio-items|curio-movies|curio-tabs/);
  const head = part('page-head');
  assert.match(head, /cond \(\.home \| default false\) "ls curio\/" \(printf "ls curio\/%s\/" \$cur\)/, '首页命令 ls curio/，子页 ls curio/<分区>/');
  /* 奇趣重组 PR 2：页头的分区 tab 行（含计数）去掉；#cu-tabs 外层留给 grep 一行 */
  const headCode = head.replace(/\{\{-? ?\/\*[\s\S]*?\*\/ ?-?\}\}/g, '');
  assert.doesNotMatch(headCode, /data-ctab|data-cu-count|range \(slice "finds"/, '没有分区 tab 行');
  assert.match(head, /<div class="sgx-ctab" id="cu-tabs">/);
  assert.doesNotMatch(headCode, /music|games/, '页头不再有 music / games');
  for (const l of ['en', 'zh']) assert.doesNotMatch(read(`space/web/data/curio/i18n/${l}.yaml`), /^  music:/m, '奇趣 entries 没有 music（' + l + '）');
  /* 旧 /curio/music/ → /music/ 的 301 照旧 */
  assert.match(read('space/web/static/_redirects'), /^\/curio\/music\/?\*?\s+\/music\//m);
  const css = read('space/web/assets/curio/css/input.css');
  assert.doesNotMatch(css, /cu-music-ok|mu-denied/, 'v5 S3：音乐歌单公开，tab 不按权限藏，没有「仅本人可见」卡');
  assert.doesNotMatch(css, /\.cu-fab|\.it-view|\.cu-tile|\.it-card|\.sgx-ent|#cu-segs/, '旧浮动按钮 / 详情弹层 / 格子 / 旧卡片 / 入口 / 段式标签样式删除');
  /* 奇趣重组 PR 3：设备 / 电影子页删干净（模板、内容、脚本），旧地址直接 404、不加重定向（设计稿第五节第 1 件） */
  for (const id of ['devices', 'movies']) {
    assert.ok(!existsSync(path.join(REPO, `space/web/layouts/curio/${id}.html`)), `curio/${id}.html 删了`);
    for (const md of [`${id}.md`, `${id}.zh.md`]) assert.ok(!existsSync(path.join(REPO, 'space/web/content/curio', md)), 'content/curio/' + md + ' 删了');
    assert.doesNotMatch(redir, new RegExp('^/curio/(zh/)?' + id + '/', 'm'), id + ' 不跳');
  }
  for (const f of ['curio-items.js', 'curio-movies.js', 'curio-home.js']) assert.ok(!existsSync(path.join(REPO, 'space/web/assets/curio/js', f)), f + ' 删了');
  assert.ok(!existsSync(path.join(REPO, 'space/web/layouts/partials/curio/item-page.html')), '奇趣条目页 partial 删了');
  for (const l of ['en', 'zh']) {
    const t = yaml.load(read(`space/web/data/curio/i18n/${l}.yaml`));
    for (const k of ['devices', 'movies', 'curioItemView']) assert.equal(t[k], undefined, l + ' ' + k);
    for (const k of ['curioItems', 'curioMovies']) assert.equal(t.js[k], undefined, l + ' js.' + k);
    assert.deepEqual(Object.keys(t.sort), ['recent', 'order', 'name'], l + ' sort');
    /* U2：页头命令链的文案节 cmd（收藏 / 管理分类）随写入口搬到 /admin 整节删了（前后台分离 v1.4 §十二），设备 / 电影那两条自然也没有 */
    assert.equal(t.cmd, undefined, l + ' cmd');
  }
});

test('发现：分类 chips、封面卡网格、分页条（排序 最近收藏 / 我的顺序 / 名称）；写控件不在浏览页（前后台分离 v1.4 §五、§十二 U2：收藏 / 管理分类 / 编辑弹层 / 确认框搬到 /admin/curio/）；没有「⋯」菜单和浮动按钮；加载 cu-lib.js + curio.js → curio-list.js', () => {
  for (const id of ['cu-chips', 'cu-list', 'cu-empty']) {
    assert.ok(hasId(finds, id), id);
  }
  /* 浏览页只管看：收藏（cu-fab）、管理分类（menu-cats）、编辑浮层、管理分类浮层、确认框都搬到 /admin/curio/（layouts/curio/admin*.html） */
  for (const id of ['cu-fab', 'menu-cats', 'edit-wrap', 'cats-wrap', 'confirm-wrap', 'edit-form', 'f-url', 'f-private', 'f-up', 'f-down', 'edit-del', 'edit-save', 'cats-list', 'cats-new',
    'menu-import', 'menu-export', 'imp-file', 'imp-private', 'imp-go', 'cu-signin']) {
    assert.ok(!hasId(finds, id), '浏览页没有：' + id);
  }
  assert.doesNotMatch(finds, /cu-menu-btn|menu-wrap|class="cu-fab|touch curio\/|mkdir|partial "curio\/common\.html"/);
  /* /admin 奇趣：收藏编辑页 = 原编辑浮层的字段（「仅自己可见」换成 use 开关 f-use）；分类编辑页 = 中英文名、use、组内排序、删除；列表页 = 标签、开关、导入导出 */
  const adminLink = page('admin-link'), adminCat = page('admin-category'), adminList = page('admin');
  for (const id of ['f-url', 'f-fill', 'f-name', 'f-name2', 'f-desc', 'f-desc2', 'f-cats', 'f-cat-name', 'f-cat-add', 'f-icon', 'f-use', 'edit-del', 'edit-save']) {
    assert.match(adminLink, new RegExp('id="' + id + '"'), 'admin-link ' + id);
  }
  assert.doesNotMatch(adminLink, /f-private|f-up|f-down|f-move/, '收藏排序只在分类编辑页（§十二第 7 条）');
  for (const id of ['c-name-zh', 'c-name-en', 'f-use', 'c-links', 'edit-save', 'edit-del', 'edit-del-hint']) assert.match(adminCat, new RegExp('id="' + id + '"'), 'admin-category ' + id);
  for (const id of ['adm-categories', 'adm-links', 'adm-chips', 'adm-import-open', 'adm-export', 'imp-file', 'imp-public', 'imp-go']) assert.match(adminList, new RegExp('id="' + id + '"'), 'admin ' + id);
  for (const p of [adminLink, adminCat]) assert.match(p, /partial "curio\/common\.html"/);
  assert.match(parts, /id="confirm-ok"/);
  assert.match(parts, /id="bk-toast"/);
  assert.doesNotMatch(findsMain, /"cmds"/, '发现页不给命令链（容器 #cu-cmds 留着）');
  assert.match(findsMain, /"sorts" \(slice\s+\(dict "v" "recent" "label" \$tr\.sort\.recent\) \(dict "v" "order" "label" \$tr\.sort\.order\) \(dict "v" "name" "label" \$tr\.sort\.name\)/);
  assert.match(finds, /<section id="cu-pane-finds" class="cu-pane" aria-label="\{\{ \$tr\.finds\.finds \}\}">/);
  assert.deepEqual([strings('curio', 'en').finds.finds, strings('curio', 'zh').finds.finds], ['Finds', '发现']);
  assert.ok(finds.indexOf('js/curio.js') > 0 && finds.indexOf('js/curio.js') < finds.indexOf('js/curio-list.js'));
  assert.match(index, /\(slice \(resources\.Get "curio\/js\/cu-lib\.js"\) \(resources\.Get "curio\/js\/curio\.js"\) \| resources\.Concat "curio\/js\/curio\.js"/, 'cu-lib.js 拼在 curio.js 前面');
  assert.doesNotMatch(finds, /curio-items|curio-tabs|dv-|gm-/);
  const list = part('list');
  assert.match(list, /<div id="\{\{ \$pre \}\}-list" class="sgx-cgrid cu-grid" data-cu-grid/);
  assert.match(list, /<nav class="sgx-pg cu-pg" data-cu-pager/);
  assert.match(list, /<b data-pg-count translate="no">-- 0 \/ 0 --<\/b><span class="sgx-pg-hint">\{\{ \$tr\.list\.more \}\}<\/span>/);
  assert.match(list, /<select data-cu-sort/);
});

test('游戏子站 2026-12-13 删了：layouts/games/、content/games/、assets/games/、data/games/ 都没有；奇趣的部件里也没有条目页', () => {
  for (const d of ['layouts/games', 'layouts/partials/games', 'content/games', 'assets/games', 'data/games']) assert.ok(!existsSync(path.join(REPO, 'space/web', d)), d + ' 删了');
  assert.ok(!existsSync(path.join(REPO, 'space/web/layouts/partials/curio/item-view.html')), '旧详情弹层删除');
  assert.doesNotMatch(parts, /it-view|id="cu-item"|cu-posts/, '奇趣的部件里没有条目页了');
});

test('音乐子站：部件都在；脚本 music-ui.js → music-core.js → music-tags.js → music-page.js（打磨 6.2 不再加载 curio.js），只看模式的锁标、上传上限说明，上传是页头命令；音乐页不出声', () => {
  assert.ok(!existsSync(path.join(REPO, 'space/web/layouts/curio/music.html')), '奇趣下没有音乐页模板了');
  for (const id of ['cu-pane-music', 'mu-app', 'mu-upload', 'mu-covers', 'mu-tracks', 'mu-play-all',
    'mu-up-wrap', 'mu-up-name', 'mu-up-artist', 'mu-up-year', 'mu-up-audio', 'mu-up-cover', 'mu-up-lrc', 'mu-up-go', 'mu-up-album', 'mu-up-aname', 'mu-up-list', 'mu-up-cover-img']) {
    assert.ok(hasId(music, id), id);
  }
  /* 搬家设计稿 v1.1 3.3：播放条、<audio>、同步歌词条删了 */
  for (const id of ['mu-player', 'mu-lyrics', 'mu-seek', 'mu-speed', 'mu-shuffle', 'mu-prev', 'mu-toggle', 'mu-next', 'mu-audio']) assert.ok(!hasId(music, id), '没有 ' + id);
  assert.doesNotMatch(music.replace(/\{\{\/\*[\s\S]*?\*\/\}\}/g, ''), /<audio\b/);
  /* 打磨 6.1：音乐自己的页头（共享外壳 page-head，站名 / 一句话取本站 data/music/i18n site），不再借奇趣的页头；命令链只有「上传专辑」，没有 su 那一条（#cu-signin） */
  assert.match(music, /partial "common\/frame\/page-head\.html" \(dict "cmd" "ls music\/" "title" \$tr\.site\.name "desc" \$tr\.site\.description/);
  assert.doesNotMatch(music, /partial "curio\/page-head\.html"/);
  assert.match(music, /<button type="button" class="sgx-cmd hidden" id="mu-upload"><span class="sgx-cmd-k" translate="no">cp \*\.flac music\/ \+<\/span>/);
  assert.ok(!hasId(music, 'cu-signin'), '没有 su 那一条（Gray 2026-11-22：访客不提示 su）');
  assert.doesNotMatch(music, /\$cu\b/);
  assert.doesNotMatch(musicBase, /\$cu\b|ns" "curio"/);
  assert.match(musicBase, /<title>\{\{ if eq \$docTitle \$tr\.site\.name \}\}/);
  /* M2：分段「单首 | 批量」，默认单首（音频单选，批量时 JS 改成多选） */
  assert.match(music, /id="mu-up-kind"[\s\S]*data-kind="one" aria-selected="true"[\s\S]*data-kind="batch" aria-selected="false"/);
  assert.doesNotMatch(music, /id="mu-up-audio"[^>]*multiple/);
  assert.match(music, /95 MB/);
  assert.ok(!hasId(music, 'mu-denied'), 'v5 S3：没有「仅本人可见」卡');
  assert.equal((music.match(/class="mu-ic-lock"/g) || []).length, 0, 'v6.5.5 D5：不能听时「播放整张」整个藏起来，不换锁标（变量关从不出锁卡，第 31 条）');
  assert.match(music, /id="mu-app" class="hidden"/);
  // 2026-11 第 7 步：共用核进 Framework（assets/common/js/music/，对外 /js/music/）
  assert.match(music, /resources\.Get "common\/js\/music\/music-core\.js" \| resources\.Copy "js\/music\/music-core\.js"/);
  /* 打磨 6.2：确认框、提示条、sudo / sudoTicket 在本站 music-ui.js（+ partials/music/common.html），不再加载奇趣的 curio.js */
  assert.ok(music.indexOf('js/curio.js') < 0, '不再加载 curio.js');
  assert.doesNotMatch(music, /partial "curio\/common\.html"/);
  assert.match(music, /partial "music\/common\.html"/);
  assert.ok(music.indexOf('music/js/music-ui.js') > 0 && music.indexOf('music/js/music-ui.js') < music.indexOf('js/music/music-core.js'), 'music-ui.js 在共用核之前');
  assert.ok(music.indexOf('js/music/music-core.js') < music.indexOf('music/js/music-page.js'), '共用核在 music-page.js 之前');
  assert.ok(music.indexOf('music/js/music-tags.js') > 0 && music.indexOf('music/js/music-tags.js') < music.indexOf('music/js/music-page.js'), '上传预填（M2）在 music-page.js 之前');
  assert.match(read('space/web/content/music/_index.md'), /^outputs: \[HTML, musicsitemap\]$/m);
  assert.match(read('space/web/content/music/_index.zh.md'), /^url: \/music\/zh\/$/m);
  assert.match(musicBase, /errorf "合站：中文页 %s 的地址 %s 不在 \/music\/zh\/ 下/);
});

test('弹出播放器页（音乐第二步 2b；2026-11 第 7 步进 Framework；music 搬家第 3 步起 /music/player/、/music/zh/player/）：部件都在；脚本 music-core.js → music-player.js，不再借奇趣的 curio.js；不管上传 / 删除', () => {
  const player = read('space/web/layouts/common/player.html');
  assert.ok(!existsSync(path.join(REPO, 'space/web/layouts/curio/player.html')), '奇趣下没有播放器模板了');
  for (const f of ['music-player.md', 'music-player.zh.md']) assert.ok(!existsSync(path.join(REPO, 'space/web/content/curio', f)), '奇趣下没有 ' + f);
  assert.match(read('space/web/content/music/player.md'), /^url: \/music\/player\/$/m);
  assert.match(read('space/web/content/music/player.zh.md'), /^url: \/music\/zh\/player\/$/m);
  for (const f of ['player.md', 'player.zh.md']) {
    const c = read('space/web/content/music/' + f);
    assert.match(c, /^type: common$/m); assert.match(c, /^layout: player$/m); assert.match(c, /^navSite: music$/m);
  }
  for (const id of ['mp-app', 'mp-cover', 'mp-title', 'mp-artist', 'mp-album', 'mp-year', 'mp-note', 'mp-lyrics', 'mp-line', 'mp-seek', 'mp-time', 'mp-dur',
    'mp-shuffle', 'mp-prev', 'mp-toggle', 'mp-next', 'mp-speed', 'mp-mute', 'mp-volume', 'mp-audio',
    /* 打磨 6.4：两页 + 页点、顶行选歌 / ⋯、队列键、歌词页小播放条、两个悬浮卡片 */
    'mp-pager', 'mp-dots', 'mp-pg-player', 'mp-pg-lyrics', 'mp-pick', 'mp-more-btn', 'mp-queue-btn', 'mp-d-toggle', 'mp-queue', 'mp-q-list', 'mp-q-mode', 'mp-more', 'mp-m-list']) {
    assert.ok(hasId(player, id), id);
  }
  assert.ok(!hasId(player, 'mp-signin'), '播放器「登录」按钮删了（§十一第 11 条，浏览页不给登录入口）');
  assert.match(player, /id="mp-app" class="mp-app hidden"/);
  /* 打磨 6.4（v2 稿）：播放器没有曲目列表、没有专辑列表（选歌只在 /music/） */
  for (const id of ['mp-tracks', 'mp-albums-btn', 'mp-albums']) assert.ok(!hasId(player, id), '播放器不选歌：' + id);
  /* 队列、⋯ 是非模态悬浮卡片（同上传窗 .sgx-qp），不是底部抽屉 */
  assert.match(player, /<dialog id="mp-queue" class="sgx-qp mp-dlg mp-queue"/);
  assert.match(player, /<dialog id="mp-more" class="sgx-qp mp-dlg mp-more"/);
  assert.equal((player.match(/class="mu-ic-lock"/g) || []).length, 0, 'v6.5.5 D5：不能听时播放键藏起来，不换锁标');
  for (const id of ['mu-upload', 'mu-up-wrap', 'mu-album-del']) assert.ok(!hasId(player, id), '播放器不管理：' + id);
  assert.doesNotMatch(player, /curio\/js\/|partial "curio\//, 'Framework 页不引 Product UI 的脚本 / partial（规则 23）');
  const b = player.indexOf('js/music/music-core.js'), c = player.indexOf('js/music/music-player.js');
  assert.ok(b > 0 && b < c, '共用核在 music-player.js 之前');
  assert.match(player, /<script id="sgx-i18n-curioPlayer"/);
});

test('收录按 R-23：公开页不带 noindex，只有 404 带（设备 / 电影子页奇趣重组 PR 3 删了）；外观和语言跟主站（ui-inherit-run 在样式前）', () => {
  assert.match(base, /\{\{ if \$is404 \}\}<meta name="robots" content="noindex">\n\{\{ end -\}\}/);
  assert.doesNotMatch(base, /eq \.Layout "movies"/, '电影页不再单独 noindex');
  /* U2：/admin 奇趣页（门内页）另带 noindex,nofollow、不出 canonical / hreflang（同 /admin 日刻）；浏览页的公开页仍不带 noindex */
  assert.equal((base.match(/<meta name="robots"/g) || []).length, 2, 'robots 两处、都带条件：/admin 页一处、404 一处');
  assert.match(base, /\{\{ if \$isAdmin \}\}<meta name="robots" content="noindex,nofollow">\n\{\{ else if not \$is404 \}\}<link rel="canonical"/);
  assert.ok(base.indexOf('ui-inherit-run.js') < base.indexOf('css/main.css'));
  assert.doesNotMatch(base + index + finds + music, /daymark|日刻分区|dm-/);
  /* 站点地图只列首页（奇趣重组 PR 3 删掉的设备 / 电影子页不在里面） */
  const sm = read('space/web/layouts/curio/section.curiositemap.xml');
  assert.doesNotMatch(sm, /music|movies|devices|\.Pages|RegularPages/);
});

test('robots.txt 只在图志根（root/robots.txt；R-23 起放开收录，挡 /curio/api/、列本站 sitemap）：本站不生成（Hugo 内置 robots 模板关掉），space/web/static/curio 里也不放', () => {
  /* 合站后只有一份 hugo.yaml（space/web/hugo.yaml），robots.txt 只出在根上：本站没有自己的 robots 模板 */
  assert.equal(existsSync(path.join(REPO, 'space/web/layouts/curio/robots.txt')), false);
  assert.equal(existsSync(path.join(REPO, 'space/web/static/curio/robots.txt')), false);
  const robots = read('space/web/static/robots.txt');
  assert.match(robots, /^Disallow: \/curio\/api\/$/m);
  assert.match(robots, /^Disallow: \/music\/api\/$/m, 'music 搬家第 3 步：音乐接口也挡');
  assert.match(robots, /^Sitemap: https:\/\/styrigx\.com\/music\/sitemap\.xml$/m);
  assert.match(robots, /^Sitemap: https:\/\/styrigx\.com\/curio\/sitemap\.xml$/m);
});

test('head 内联脚本不打包整份 palette-list.json（预设表 / 深套表在共享读端里；自定义色引擎 2026-11-12 删除）', () => {
  for (const f of ['space/web/assets/curio/js/sgx/ui-inherit-run.js', 'space/web/assets/curio/js/sgx/topbar-host.js']) {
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

test('测试构建不问新加的读接口（对齐 PR-C2）：SGX_TEST_NO_WEATHER=1 时 <html data-sgx-test-no-api>；生产构建不加属性；奇趣重组 PR 2 起 curio-list.js 没有 tab 计数，不再问别的分区接口', () => {
  for (const b of [base]) assert.match(b, /\{\{ if eq \(getenv "SGX_TEST_NO_WEATHER"\) "1" \}\} data-sgx-test-no-api\{\{ end \}\}>/);
  const js = read('space/web/assets/curio/js/curio-list.js');
  assert.doesNotMatch(js, /countSources|data-cu-count|\/curio\/api\/(links|items|movies|photo)/, 'curio-list.js 不问接口');
});

test('打磨 6.2：音乐样式不再 @import curio-tail.css（只在奇趣 main.css 里引一次，奇趣那份先引）；歌词框等宽这条排在后面、同权重，所以生效', () => {
  const muCss = read('space/web/assets/music/css/input.css');
  assert.doesNotMatch(muCss.replace(/\/\*[\s\S]*?\*\//g, ''), /@import\s+["'][^"']*curio-tail\.css/);
  assert.match(muCss, /^\.mu-ed-lrc textarea \{ min-height: 9\.5em; font-family: var\(--sgx-font-mono\); font-size: 14px;[^}]*white-space: pre; overflow-wrap: normal; overflow-x: auto; \}$/m);
  assert.match(read('space/web/layouts/music/section.html'), /<textarea id="mu-ed-lrc" rows="7" wrap="off"/);
  assert.match(read('space/web/assets/curio/css/input.css'), /^@import "\.\/curio-tail\.css";$/m);
  assert.ok(musicBase.indexOf('"curio/css/main.css"') > 0 && musicBase.indexOf('"curio/css/main.css"') < musicBase.indexOf('"music/css/main.css"'), '奇趣 main.css 在音乐 main.css 之前');
});
