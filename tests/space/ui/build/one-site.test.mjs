/**
 * 一个 Hugo 站（2026-11 合站；前身是合并 PR2 的四包拼树测试 assemble.test.mjs，移植自 styrigx-atlas tests/pages.test.mjs）：
 * - 主站和三个子站同一次 hugo 构建、同一棵 space/web/public/：域名根文件 _worker.js / _headers / _redirects / robots.txt / 404.html 只有主站的，
 *   三站在 /blog/ /curio/ /daymark/ 下、各带自己的 404.html（content/<站>/404.md，layout notfound）；中文在 /<站>/zh/（不是 /zh/<站>/）
 * - space/web/static/_worker.js：非 styrigx.com 一律 301（host 判断不变）；/curio/ /daymark/ 下像图片的回答一律 404 no-store，
 *   主站（/images/ /avatar/ /og.png 收藏图标）和 /blog/（og.png）照旧；PR2 的过渡规则「三站 .xml 一律 404」在合并 PR3 删掉（网关按子站前缀验会话）
 * - space/web/static/_headers：子站缓存规则在 @gen-security-headers 段外（gen-csp 不管）
 * - 子站的中文内容文件都在 front matter 写了 url: /<站>/zh/…；子站目录里没有只该在域名根上的文件；奇趣、日刻的源文件里没有图片
 * - 最后一组对真实构建（先 npm run build 或 CI 的 Build site；没构建就跳过）
 * 运行：node --test tests/space/ui/build/one-site.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const read = (p) => readFileSync(path.join(REPO, p), 'utf8');
const pagesWorker = (await import(pathToFileURL(path.join(REPO, 'space/web/static/_worker.js')).href)).default;
/** 子站（目录名 = URL 第一段 = content/<站>/、layouts/<站>/、assets/<站>/、static/<站>/） */
const SITES = Object.freeze(['blog', 'curio', 'daymark']);
/** 只在域名根上生效、只许主站提供的 Pages 文件 */
const ROOT_ONLY = Object.freeze(['_worker.js', '_headers', '_redirects', 'robots.txt']);
const PUB = path.join(REPO, 'space/web/public');

const IMG = /\.(png|apng|jpe?g|jfif|pjpeg|pjp|gif|webp|avif|svgz?|ico|cur|bmp|tiff?|heic|heif|jxl)$/i;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const HOST = 'https://styrigx.com';

/* ---------------- space/web/static/_worker.js ---------------- */

/** 假的 ASSETS：按路径回不同的静态回答，记下收到的请求 */
function assetsWith(map, seen = []) {
  return {
    fetch: async (req) => {
      const p = new URL(req.url).pathname;
      seen.push(p);
      const hit = map[p];
      return hit ? hit() : new Response('static:' + p, { headers: { 'Content-Type': 'text/html' } });
    },
  };
}

test('_worker.js：非 styrigx.com 一律 301 回 styrigx.com（含子站路径），保留路径和查询串，不碰静态文件', async () => {
  const seen = [];
  for (const host of ['styrigx-space.pages.dev', 'abc123.styrigx-space.pages.dev', 'www.styrigx.com']) {
    for (const p of ['/blog/', '/curio/en/?x=1', '/daymark/a.png']) {
      const res = await pagesWorker.fetch(new Request('https://' + host + p), { ASSETS: assetsWith({}, seen) });
      assert.equal(res.status, 301, host + p);
      assert.equal(res.headers.get('Location'), HOST + p);
      assert.equal(res.headers.get('Cache-Control'), 'no-store');
    }
  }
  assert.equal(seen.length, 0);
});

test('_worker.js：styrigx.com 的页面交给静态文件（主站和三站）', async () => {
  for (const p of ['/', '/theme/', '/blog/', '/curio/en/', '/daymark/']) {
    const res = await pagesWorker.fetch(new Request(HOST + p), { ASSETS: assetsWith({}) });
    assert.equal(res.status, 200, p);
    assert.equal(await res.text(), 'static:' + p);
  }
});

test('_worker.js：/curio/ /daymark/ 图片后缀一律 404（不管文件在不在、大小写、查询串、编码 / 双斜杠），不带图片字节、no-store', async () => {
  const assets = assetsWith({
    '/curio/a.png': () => new Response(PNG, { headers: { 'Content-Type': 'image/png' } }),
    '/daymark/img/b.SVG': () => new Response('<svg/>', { headers: { 'Content-Type': 'image/svg+xml' } }),
  });
  const paths = ['/curio/a.png', '/daymark/img/b.SVG', '/curio/a.png?v=1', '/CURIO/a.png', '/%63urio/a.png', '/curio/a%2Epng', '//daymark//x.webp'];
  for (const ext of ['jpeg', 'jpg', 'webp', 'avif', 'gif', 'ico', 'bmp', 'heic', 'jxl', 'svgz', 'tiff']) paths.push('/curio/x.' + ext, '/daymark/x.' + ext);
  for (const p of paths) {
    const res = await pagesWorker.fetch(new Request(HOST + p), { ASSETS: assets });
    assert.equal(res.status, 404, p);
    assert.equal(res.headers.get('Cache-Control'), 'no-store', p);
    assert.doesNotMatch(res.headers.get('Content-Type') || '', /^image\//, p);
    assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff', p);
    assert.equal(await res.text(), 'not found', p);
  }
});

test('_worker.js：/curio/ /daymark/ 没有后缀但回答是 image/* 的也 404；字体、脚本、样式、页面照常', async () => {
  const assets = assetsWith({
    '/curio/blob': () => new Response(PNG, { headers: { 'Content-Type': 'image/png' } }),
    '/daymark/fonts/inter-latin.woff2': () => new Response('font', { headers: { 'Content-Type': 'font/woff2' } }),
    '/curio/js/app.0123456789abcdef.js': () => new Response('js', { headers: { 'Content-Type': 'text/javascript' } }),
  });
  assert.equal((await pagesWorker.fetch(new Request(HOST + '/curio/blob'), { ASSETS: assets })).status, 404);
  for (const p of ['/daymark/fonts/inter-latin.woff2', '/curio/js/app.0123456789abcdef.js']) {
    const res = await pagesWorker.fetch(new Request(HOST + p), { ASSETS: assets });
    assert.equal(res.status, 200, p);
  }
});

test('_worker.js：主站和博客的图片照旧（/images/ /avatar/ /og.png /favicon.* /blog/og.png）', async () => {
  const img = (ct) => () => new Response(PNG, { headers: { 'Content-Type': ct } });
  const map = {
    '/og.png': img('image/png'), '/favicon.ico': img('image/x-icon'), '/favicon.svg': img('image/svg+xml'),
    '/avatar/96.webp': img('image/webp'), '/images/x.jpg': img('image/jpeg'), '/blog/og.png': img('image/png'),
    '/curiosity.png': img('image/png'), '/daymarks/x.png': img('image/png'),
  };
  for (const p of Object.keys(map)) {
    const res = await pagesWorker.fetch(new Request(HOST + p), { ASSETS: assetsWith(map) });
    assert.equal(res.status, 200, p);
    assert.match(res.headers.get('Content-Type'), /^image\//, p);
  }
});

test('_worker.js：跳转原样放行（Pages 补尾斜杠、_redirects），不当成图片拦', async () => {
  const assets = assetsWith({
    '/curio': () => new Response(null, { status: 308, headers: { Location: '/curio/' } }),
    '/daymark/x.png': () => new Response(null, { status: 302, headers: { Location: '/daymark/' } }),
  });
  const a = await pagesWorker.fetch(new Request(HOST + '/curio'), { ASSETS: assets });
  assert.equal(a.status, 308);
  const b = await pagesWorker.fetch(new Request(HOST + '/daymark/x.png'), { ASSETS: assets });
  assert.equal(b.status, 302);
});

test('_worker.js：合并 PR3 删掉 PR2 的过渡规则——三站 .xml 原样交给静态文件（会话由网关子站关口验，见 tests/workers/janus/subsites.test.mjs）', async () => {
  const xml = (p) => () => new Response('<rss>' + p + '</rss>', { headers: { 'Content-Type': 'application/rss+xml' } });
  const assets = assetsWith({
    '/blog/rss.xml': xml('a'), '/blog/en/rss.xml': xml('b'), '/curio/sitemap.xml': xml('d'), '/sitemap.xml': xml('main'),
    '/blog/manifest.json': () => new Response('{}', { headers: { 'Content-Type': 'application/json' } }),
  });
  for (const p of ['/blog/rss.xml', '/blog/en/rss.xml', '/curio/sitemap.xml', '/sitemap.xml', '/blog/manifest.json', '/blog/']) {
    assert.equal((await pagesWorker.fetch(new Request(HOST + p), { ASSETS: assets })).status, 200, p);
  }
  assert.doesNotMatch(read('space/web/static/_worker.js'), /NO_XML_PREFIXES/);
});

/* ---------------- 根文件归属 / 包内容 ---------------- */

test('_headers：子站缓存规则在 @gen-security-headers 段外，/js/ /css/ 一年 immutable、博客字体一周', () => {
  const h = read('space/web/static/_headers');
  const end = h.indexOf('# @gen-security-headers end');
  assert.ok(end > 0);
  const generated = h.slice(0, end);
  const after = h.slice(end);
  for (const site of SITES) {
    for (const dir of ['js', 'css']) {
      const re = new RegExp(`^/${site}/${dir}/\\*\\n  Cache-Control: public, max-age=31536000, immutable$`, 'm');
      assert.match(after, re, site + ' ' + dir);
      assert.doesNotMatch(generated, re, site + ' ' + dir + ' 不能写进生成段');
    }
  }
  assert.match(after, /^\/blog\/fonts\/\*\n  Cache-Control: public, max-age=604800$/m);
});

test('一个 Hugo 站：只有 space/web/hugo.yaml 一份配置、baseURL 是 https://styrigx.com/，子站是 content/<站>/ 分区', () => {
  assert.match(read('space/web/hugo.yaml'), /^baseURL: 'https:\/\/styrigx\.com\/'$/m);
  assert.equal(existsSync(path.join(REPO, 'atlas')), false, '子站包 atlas/ 已并进 space/web/');
  for (const site of SITES) {
    assert.ok(existsSync(path.join(REPO, 'space/web/content', site, '_index.md')), site);
    assert.ok(existsSync(path.join(REPO, 'space/web/layouts', site, 'baseof.html')), site);
    assert.equal(existsSync(path.join(REPO, 'space/web/content', site, 'zh')), false, site + '：中文用 .zh.md 后缀，不放 zh/ 目录');
  }
});

test('子站的中文页都在 front matter 写了 url: /<站>/zh/…（Hugo 的语言前缀会给成 /zh/<站>/…）', () => {
  const bad = [];
  const walk = (dir, want) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, want);
      /* /admin/<站>/ 是主站页面，中文前缀 /zh/admin/（前后台分离 v1.2 §六） */
      else if (e.name.endsWith('.zh.md') && !new RegExp('^url: (' + want.replace(/\\/g, '\\\\').replace(/\//g, '\\/') + '|\\/zh\\/admin\\/)', 'm').test(readFileSync(p, 'utf8'))) bad.push(path.relative(REPO, p));
    }
  };
  for (const site of SITES) walk(path.join(REPO, 'space/web/content', site), '/' + site + '/zh/');
  walk(path.join(REPO, 'space/web/content/tags'), '/blog/zh/tags/');
  assert.deepEqual(bad, []);
});

test('子站目录不带 Pages 配置和根文件，也没有 Pages Functions', () => {
  for (const site of SITES) {
    for (const f of ['_worker.js', '_headers', '_redirects', 'robots.txt', 'functions']) {
      assert.equal(existsSync(path.join(REPO, 'space/web/static', site, f)), false, `space/web/static/${site}/${f}`);
    }
  }
  /* R-23（Gray 2026-11-14 22:40 CST 定公开页允许收录）：放开整站、只挡接口，列出四份站点地图；不公开的页靠模板 noindex（不能 Disallow，否则爬虫看不到 noindex） */
  const robots = read('space/web/static/robots.txt');
  assert.match(robots, /^User-agent: \*\nAllow: \/\n/);
  assert.doesNotMatch(robots, /^Disallow: \/$/m, '不再整站 Disallow');
  const lines = robots.split('\n');
  for (const p of ['/api/', '/curio/api/', '/daymark/api/']) assert.ok(lines.includes('Disallow: ' + p), p);
  for (const sm of ['/sitemap.xml', '/blog/sitemap-index.xml', '/curio/sitemap.xml', '/daymark/sitemap.xml']) {
    assert.ok(lines.includes('Sitemap: https://styrigx.com' + sm), sm);
  }
  /* Hugo 内置 robots 模板会盖掉 static 那份（#310 起线上只有「User-agent: *」），必须关着 */
  assert.match(read('space/web/hugo.yaml'), /^enableRobotsTXT: false$/m);
  assert.equal(existsSync(path.join(REPO, 'space/web/layouts/robots.txt')), false);
});

test('奇趣、日刻的源文件（content / layouts / assets / static / data 下的 <站>/）里没有图片文件（图片只能走接口 Worker 的 /<站>/api/*，先验会话）', () => {
  const skip = new Set(['public', 'resources', 'node_modules']);
  const bad = [];
  const walk = (dir, rel) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) { if (!skip.has(e.name)) walk(path.join(dir, e.name), rel + e.name + '/'); }
      else if (IMG.test(e.name)) bad.push(rel + e.name);
    }
  };
  for (const site of ['curio', 'daymark', 'music']) {
    for (const d of ['content', 'layouts', 'layouts/partials', 'assets', 'static', 'data']) {
      const dir = path.join(REPO, 'space/web', d, site);
      if (existsSync(dir)) walk(dir, `space/web/${d}/${site}/`);
    }
  }
  assert.deepEqual(bad, []);
});

/* ---------------- 真实构建拼树 ---------------- */

test('真实构建：根文件归主站、三站各在前缀下（中文 /<站>/zh/）、站内地址都带本站前缀、/curio/ /daymark/ 没有图片', (t) => {
  if (!SITES.every((s) => existsSync(path.join(PUB, s, 'index.html')))) { t.skip('还没构建（先 npm run build）'); return; }
  const out = PUB;
  for (const f of ['_worker.js', '_headers', '_redirects', 'robots.txt', '404.html', 'index.html']) assert.ok(existsSync(path.join(out, f)), f);
  assert.equal(readFileSync(path.join(out, '_worker.js'), 'utf8'), read('space/web/static/_worker.js'));
  for (const s of SITES) {
    for (const f of ['index.html', 'zh/index.html', '404.html', 'zh/404.html']) assert.ok(existsSync(path.join(out, s, f)), s + '/' + f);
    assert.equal(existsSync(path.join(out, s, 'en')), false, s + '/en/ 不该存在（P4-3 PR-4c：旧 /en/ 删除不 301）');
    assert.equal(existsSync(path.join(out, 'zh', s)), false, 'zh/' + s + '/ 不该存在（子站中文在 /' + s + '/zh/）');
    for (const n of ROOT_ONLY) assert.equal(existsSync(path.join(out, s, n)), false, s + '/' + n);
    const html = readFileSync(path.join(out, s, 'index.html'), 'utf8');
    const refs = [...html.matchAll(/(?:href|src)="?(\/[^"\s>]*)/g)].map((m) => m[1]);
    assert.ok(refs.length > 3, s);
    /* 合并 PR3：导航（2026-11-04 P5-1 起在快捷面板导航页）里另两个子站是同源相对地址 /<站>/（中文 /<站>/zh/，P4-3 PR-4c），主站项 / 账号 / 头像是 https://styrigx.com 绝对地址，其余站内地址都带本站前缀；
       2026-11-12：顶栏 logo 四站统一回主站首页，子站英文页 logo 是 /（只此一处） */
    const others = SITES.filter((x) => x !== s).map((x) => '/' + x + '/');
    /* music 搬家第 3 步：奇趣首页的「音乐」入口指向第四个子站 /music/（中文 /music/zh/），不是本站前缀；
       2026-11-21 起 /music/ 也是 NAVIGATE 03 / 页脚 3:music（同源相对地址，同另几站的导航项） */
    /* /book/ 是 NAVIGATE 05 / 页脚 5:book（同源相对地址，同音乐）；游戏 2026-12-13 删了，导航 / 页脚里没有 /games/ */
    const music = (s === 'curio' ? ['/music/', '/music/zh/'] : ['/music/']).concat(['/book/']);
    assert.ok(refs.includes('/music/'), s + '：导航 / 页脚里有音乐 /music/');
    assert.ok(!refs.some((r) => r.startsWith('/games/')), s + '：导航 / 页脚里没有游戏 /games/');
    assert.ok(refs.includes('/book/'), s + '：导航 / 页脚里有书库 /book/');
    assert.deepEqual(refs.filter((r) => !r.startsWith('/' + s + '/') && !others.includes(r) && !music.includes(r) && r !== '/'), [], s + '：站内地址都带 /' + s + '/（另几站和音乐的导航项、logo、奇趣的音乐入口除外）');
    assert.equal([...html.matchAll(/class="?sgx-tb-logo"? href="?([^"\s>]+)/g)].map((m) => m[1]).join(), '/', s + '：logo 回主站首页 /');
    assert.deepEqual(others.filter((o) => !refs.includes(o)), [], s + '：导航页里另两站是相对地址');
    assert.doesNotMatch(html, /atlas\.styrigx\.com/, s + '：不再有旧图志域名');
    const canon = html.match(/<link rel="?canonical"? href="?([^"\s>]+)/);
    if (canon) assert.ok(canon[1].startsWith(`https://styrigx.com/${s}/`), s + ' canonical ' + canon[1]);
  }
  const imgs = [];
  const walk = (dir, rel) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) walk(path.join(dir, e.name), rel + e.name + '/');
      else if (IMG.test(e.name)) imgs.push(rel + e.name);
    }
  };
  for (const s of ['curio', 'daymark', 'music', 'book']) walk(path.join(out, s), s + '/');
  assert.deepEqual(imgs, []);
});

test('真实构建：音乐（music 搬家第 3 步，第四个子站）在 /music/、/music/zh/，播放器 /music/player/、/music/zh/player/；旧 /curio/music/、/zh/music/ 不再生成；没有 /music/en/、根文件', (t) => {
  if (!existsSync(path.join(PUB, 'music', 'index.html'))) { t.skip('还没构建（先 npm run build）'); return; }
  for (const f of ['index.html', 'zh/index.html', 'player/index.html', 'zh/player/index.html', 'sitemap.xml']) assert.ok(existsSync(path.join(PUB, 'music', f)), 'music/' + f);
  for (const d of ['curio/music', 'curio/zh/music', 'zh/music', 'music/en']) assert.equal(existsSync(path.join(PUB, d)), false, d + ' 不该存在');
  for (const n of ROOT_ONLY) assert.equal(existsSync(path.join(PUB, 'music', n)), false, 'music/' + n);
  const html = readFileSync(path.join(PUB, 'music', 'index.html'), 'utf8');
  const canon = html.match(/<link rel="?canonical"? href="?([^"\s>]+)/);
  assert.equal(canon && canon[1], 'https://styrigx.com/music/');
  assert.match(readFileSync(path.join(PUB, 'music', 'zh', 'index.html'), 'utf8'), /<link rel="?canonical"? href="?https:\/\/styrigx\.com\/music\/zh\/"?/);
});

test('真实构建：游戏 2026-12-13 删了——/games/、/games/zh/、/games/sitemap.xml、旧 /curio/games/ 都不再生成（旧 301 也删了，线上回 404）', (t) => {
  if (!existsSync(path.join(PUB, 'index.html'))) { t.skip('还没构建（先 npm run build）'); return; }
  for (const d of ['games', 'curio/games', 'curio/zh/games', 'zh/games']) assert.equal(existsSync(path.join(PUB, d)), false, d + ' 不该存在');
  assert.doesNotMatch(readFileSync(path.join(PUB, '_redirects'), 'utf8'), /games/, '_redirects 没有 /curio/games/ 的 301');
  assert.doesNotMatch(readFileSync(path.join(PUB, 'robots.txt'), 'utf8'), /games/, 'robots.txt 没有 /games/');
});

test('真实构建：书库（第五个子站）在 /book/、/book/zh/，阅读器 /book/read/、上传 /book/admin/（各有中文版）；阅读器第三方库在 /book/vendor/；没有 /book/en/、/zh/book/、根文件', (t) => {
  if (!existsSync(path.join(PUB, 'book', 'index.html'))) { t.skip('还没构建（先 npm run build）'); return; }
  for (const f of ['index.html', 'zh/index.html', 'read/index.html', 'zh/read/index.html', 'admin/index.html', 'zh/admin/index.html', 'sitemap.xml',
    'vendor/pdfjs/pdf.min.mjs', 'vendor/pdfjs/pdf.worker.min.mjs', 'vendor/foliate-js/view.js']) assert.ok(existsSync(path.join(PUB, 'book', f)), 'book/' + f);
  for (const d of ['zh/book', 'book/en']) assert.equal(existsSync(path.join(PUB, d)), false, d + ' 不该存在');
  for (const n of ROOT_ONLY) assert.equal(existsSync(path.join(PUB, 'book', n)), false, 'book/' + n);
  const html = readFileSync(path.join(PUB, 'book', 'index.html'), 'utf8');
  const canon = html.match(/<link rel="?canonical"? href="?([^"\s>]+)/);
  assert.equal(canon && canon[1], 'https://styrigx.com/book/');
  assert.match(readFileSync(path.join(PUB, 'book', 'zh', 'index.html'), 'utf8'), /<link rel="?canonical"? href="?https:\/\/styrigx\.com\/book\/zh\/"?/);
  /* 阅读器、上传页不收录；站点地图只列书架首页的两种语言 */
  for (const f of ['read/index.html', 'zh/admin/index.html']) assert.match(readFileSync(path.join(PUB, 'book', f), 'utf8'), /<meta name="?robots"? content="?noindex"?/, f);
  const map = readFileSync(path.join(PUB, 'book', 'sitemap.xml'), 'utf8');
  assert.deepEqual([...map.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]), ['https://styrigx.com/book/', 'https://styrigx.com/book/zh/']);
});

test('真实构建：管理页独立登录页 /admin/login/、/zh/admin/login/（管理页 GUI 登录设计稿 v1.2 §十二 12.10、12.12）：noindex、管理页顶栏、正文是登录卡；管理页本身不带登录卡；不进站点地图；_redirects 不加条目', (t) => {
  if (!existsSync(path.join(PUB, 'index.html'))) { t.skip('还没构建（先 npm run build）'); return; }
  for (const [f, lang, h1] of [['admin/login/index.html', 'en', 'Sign in'], ['zh/admin/login/index.html', 'zh', '登录']]) {
    assert.ok(existsSync(path.join(PUB, f)), f);
    const html = readFileSync(path.join(PUB, f), 'utf8');
    assert.match(html, /<meta name="?robots"? content="?noindex/, f + ' noindex');
    assert.match(html, new RegExp('<html[^>]*\\slang="?' + lang), f + ' 语言');
    assert.match(html, /id="?site-nav"?[^>]*\sdata-sgx-admin/, f + ' 管理页顶栏');
    assert.match(html, /id="?sgx-login"?/, f + ' 登录卡');
    assert.match(html, new RegExp('id="?sgx-login-h-signin"?[^>]*>' + h1 + '<'), f + ' 标题');
    assert.doesNotMatch(html, /id="?(?:dm|cu)-admin"?|admin-wrap/, f + ' 没有管理页正文');
  }
  /* v1.2 §十二 12.11（PR-B）：管理页本身不再带登录卡（没登录由网关 302 到登录页） */
  for (const f of ['admin/index.html', 'zh/admin/index.html', 'admin/daymark/index.html', 'zh/admin/daymark/quotes/new/index.html', 'admin/daymark/collections/new/index.html', 'zh/admin/curio/index.html', 'admin/curio/links/new/index.html', 'admin/curio/categories/new/index.html']) {
    const html = readFileSync(path.join(PUB, f), 'utf8');
    assert.doesNotMatch(html, /id="?sgx-login"?[\s>]/, f + ' 不带登录卡');
    assert.doesNotMatch(html, /data-sgx-admin-body/, f);
  }
  assert.equal(existsSync(path.join(PUB, 'admin/zh/login')), false, '中文前缀是 /zh/admin/，不是 /admin/zh/');
  assert.doesNotMatch(readFileSync(path.join(PUB, 'sitemap.xml'), 'utf8'), /admin/, '站点地图不列管理页');
  assert.doesNotMatch(readFileSync(path.join(PUB, '_redirects'), 'utf8'), /\/admin\/login/, '_redirects 不碰登录页（未登录跳登录页只由网关做）');
});
