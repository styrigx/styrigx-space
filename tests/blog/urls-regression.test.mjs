/**
 * 网址与 RSS 回归测试：起一个模拟图志 Pages 的服务（space/web/public/blog/ 挂在 /blog/ 下，前缀外一律 404），
 * 核对博客页面在 /blog/ 下都是 200、RSS 结构、页面部件、页内链接都带 /blog 前缀。
 *
 * 跑法：先 `npm run build`（Tailwind + hugo --minify -s space/web）生成 space/web/public/blog/，
 * 再 `node --test tests/urls-regression.test.mjs`。
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { existsSync } from 'node:fs';

const DIST = new URL('../../space/web/public/blog/', import.meta.url).pathname.replace(/\/$/, '');
const MIME = {
  '.html': 'text/html',
  '.xml': 'application/rss+xml',
};

function serve() {
  return createServer(async (req, res) => {
    const full = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    /* 图志下博客只在 /blog/ 前缀里（/blog 不带斜杠时 Pages 会补，这里按同一个目录处理） */
    if (full !== '/blog' && !full.startsWith('/blog/')) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    let path = full.slice('/blog'.length) || '/';
    if (path.endsWith('/')) path += 'index.html';
    // /post/xxx -> /post/xxx/index.html
    let file = join(DIST, path);
    const stat = existsSync(file) ? await import('node:fs').then((m) => m.statSync(file)) : null;
    if (stat?.isDirectory()) file = join(file, 'index.html');
    else if (!existsSync(file) && existsSync(file + '.html')) file = file + '.html';
    else if (!existsSync(file) && existsSync(join(DIST, path, 'index.html'))) {
      file = join(DIST, path, 'index.html');
    }
    try {
      const body = await readFile(file);
      const ext = extname(file);
      res.writeHead(200, { 'content-type': MIME[ext] ?? 'text/plain' });
      res.end(body);
    } catch {
      // 404.html 回退（Cloudflare Pages 行为近似）
      try {
        const body = await readFile(join(DIST, '404.html'));
        res.writeHead(404, { 'content-type': 'text/html' });
        res.end(body);
      } catch {
        res.writeHead(404);
        res.end('not found');
      }
    }
  });
}

/* P4-3 PR-4c（§6.8）：英文在无前缀地址，中文在 /blog/zh/ */
const URLS_200 = [
  '/blog/',
  '/blog/zh/',
  '/blog/tags/github/',
  '/blog/zh/tags/github/',
  '/blog/post/2026-10-11-agent-collaboration-whitepaper-v2/',
  '/blog/zh/post/2026-10-11-agent-collaboration-whitepaper-v2/',
  '/blog/rss.xml',
  '/blog/zh/rss.xml',
  '/blog/sitemap-index.xml',
];

describe('网址回归（图志 /blog/ 下）', () => {
  let server;
  let base;

  before(async () => {
    assert.ok(existsSync(DIST), 'space/web/public/blog/ 不存在：请先跑构建');
    server = serve();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(() => server.close());

  for (const url of URLS_200) {
    it(`${url} 返回 200`, async () => {
      const res = await fetch(base + url);
      assert.equal(res.status, 200, `${url} 期望 200，实际 ${res.status}`);
    });
  }

  it('前缀外的地址（旧的根路径、/about/、/archives/）一律 404，不留兼容', async () => {
    for (const url of ['/', '/zh/', '/post/2026-10-11-agent-collaboration-whitepaper-v2/', '/rss.xml', '/blog/about/', '/blog/archives/', '/blog/zh/about/']) {
      assert.equal((await fetch(base + url)).status, 404, url);
    }
  });

  it('旧的 /blog/en/… 一律 404（PR-4c 删除不 301）', async () => {
    for (const url of ['/blog/en/', '/blog/en/post/2026-10-11-agent-collaboration-whitepaper-v2/', '/blog/en/rss.xml', '/blog/en/tags/ai/']) {
      assert.equal((await fetch(base + url)).status, 404, url);
    }
  });

  it('/blog/rss.xml 是 RSS 且包含文章条目', async () => {
    const res = await fetch(base + '/blog/rss.xml');
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.match(text, /<rss[^>]*>/, '应为 RSS 文档');
    assert.match(text, /<item>/, '应包含 <item> 条目');
    assert.match(text, /agent-collaboration-whitepaper-v2/i, '应包含已知文章');
  });

  it('/blog/zh/rss.xml 是 RSS 且包含条目', async () => {
    const res = await fetch(base + '/blog/zh/rss.xml');
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.match(text, /<rss[^>]*>/);
    assert.match(text, /<item>/);
  });

  it('文章页包含 One UI 标记且正文完整', async () => {
    const res = await fetch(base + '/blog/post/2026-10-11-agent-collaboration-whitepaper-v2/');
    const html = await res.text();
    assert.match(html, /oui-article-paper/, '应有 One UI 文章纸面');
    assert.doesNotMatch(html, /pagefind/, '站内搜索已删除');
    assert.doesNotMatch(html, /giscus|comment-section|data-comment/i, '文章页没有评论');
    /* 2026-11 顶栏 v3：四站同一个 tmux 页脚（sgx-foot），博客自己的版权页脚 / Powered by 仍然没有 */
    assert.equal((html.match(/<footer/g) || []).length, 1, '只有一个页脚');
    assert.match(html, /<footer class="sgx-foot"/, '是共享 tmux 页脚');
    assert.match(html, /data-win="blog" aria-current="page"/, '页脚当前窗口 1:blog');
    assert.doesNotMatch(html, /oui-footer|Powered by/, '没有博客自己的版权页脚');
  });

  it('留言板撤了（2026-10-24）：/guestbook/、/en/guestbook/ 是 404，页面里没有留言板入口和 Giscus', async () => {
    for (const url of ['/blog/guestbook/', '/blog/zh/guestbook/']) assert.equal((await fetch(base + url)).status, 404, url);
    for (const url of ['/blog/', '/blog/zh/', '/blog/zh/post/2026-10-11-agent-collaboration-whitepaper-v2/']) {
      const html = await (await fetch(base + url)).text();
      assert.doesNotMatch(html, /guestbook|giscus|留言板/i, url);
    }
  });

  it('博客首页（对齐 PR-C，设计稿 pg=blog）：页头 ls -lt blog/ · 博客_ + 分类 chips + tree blog/ 入口 + 按年分组文章行 + less 分页条；没有分区面板 / 入口 / 段式标签', async () => {
    const res = await fetch(base + '/blog/zh/');
    const html = await res.text();
    assert.match(html, /<header class="?sgx-ph"? data-sgx-ph>/, '页头');
    /* 环境提示符规则（进站 v3 L1）：三种都写（谁登录显示谁），CSS 按登录身份只显示一种 */
    assert.match(html, /nobody@space:~\$<\/span><span class="?sgx-envps-g sgx-envps-u"? translate="?no"?>styrigx<\/span><span class="?sgx-envps-g"? translate="?no"?>@space:~\$<\/span><span class="?sgx-envps-r"? translate="?no"?>root@space:~#<\/span><\/span> ls -lt blog\//, '页头命令');
    assert.match(html, /<h1 class="?sgx-ph-title"?>博客<\/h1>/, '中文 h1「博客」（可见）');
    assert.match(await (await fetch(base + '/blog/')).text(), /<h1 class="?sgx-ph-title"?>Blog<\/h1>/, '英文 h1「Blog」');
    assert.match(html, /写下来的东西。共 18 篇 · 最近更新 <span class=\"?sgx-nw\"?>\d{4}-\d{2}-\d{2}<\/span>/, '日期整段不折行（2026-11-09 细节 6）');
    const chips = [...html.matchAll(/class="?sgx-chip"?[^>]*data-chip="?([^" >]*)"?/g)].map((m) => m[1]);
    assert.equal(chips[0], '', '第一个 chip = 全部');
    assert.ok(chips.length >= 2 && chips.length <= 7, '全部 + 至多 6 个分类：' + chips.length);
    assert.match(html, /aria-current="?true"?[^>]*>全部 <i>18<\/i>|data-chip=""? aria-current="?true"?>全部 <i>18<\/i>/, '全部 18 是当前项');
    assert.match(html, /class="?sgx-chip sgx-chip--more"? href="?\/blog\/zh\/tree\/"?/, 'tree blog/ → 目录页');
    assert.equal((html.match(/data-post[ >]/g) || []).length, 18, '18 篇都在页里（不跑脚本也能看全）');
    assert.match(html, /<h2 class="?sgx-yr"? data-year="?2026"?>2026<\/h2>/, '按年分组');
    assert.match(html, /class="?sgx-pl-rt"?>\d+ 分钟</, '阅读分钟（中文单位，2026-11-09 细节 9）');
    assert.match(html, /class="?sgx-pl-ex"?>/, '摘要');
    assert.match(html, /data-blog-pager[^>]*hidden/, '分页条（脚本填页码）');
    assert.doesNotMatch(html, /sgx-pane|data-sgx-entries|data-sgx-segs|data-sgx-titles|sgx-visually-hidden/, '没有三面板 / 入口 / 段式标签 / 分区名切换');
    assert.doesNotMatch(html, /oui-hero/, '旧首页 hero 已删除');
    assert.doesNotMatch(
      html,
      /\s(data-sgx-more|data-sgx-back|data-lang-switcher|data-theme-toggle)[\s>=]/,
      '⋮ / ‹ / 语言 / 主题开关已删除',
    );
  });

  it('目录页 /blog/zh/tree/（对齐 PR-C，设计稿 pg=tree）：tree blog/ -L 2 窗（分类 │ 年份）+ archive 窗（--by-year 月份行、--tags 纯文字两列）；鉴权规范系列按 seriesOrder', async () => {
    const res = await fetch(base + '/blog/zh/tree/');
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /<h1 class="?sgx-ph-title"?>目录<\/h1>/);
    assert.match(html, /按分类，或按年份。点任何一行直接打开。/);
    assert.match(html, /data-tree-view="?cat"? aria-pressed="?true"?/);
    assert.match(html, /data-tree-view="?year"? aria-pressed="?false"?/);
    assert.match(html, /data-tree-pane="?year"? hidden/, '年份视图默认收起');
    const ser = html.match(/id="?series-[^" >]+"?[\s\S]*?(?=<p class="?sgx-tl"?><span class="?tp"? aria-hidden="?true"?>[├└]── <\/span><(?:a|span) class="?cb)/);
    assert.ok(ser, '系列目录');
    assert.match(ser[0], /styrigx 鉴权体系规范的变迁\//);
    const posts = [...ser[0].matchAll(/href="?\/blog\/zh\/post\/([^"/]+)\/"?/g)].map((m) => m[1]);
    assert.deepEqual(posts, [
      '2026-10-11-key-spec-whitepaper',
      '2026-10-11-key-spec-whitepaper-v2',
      '2026-10-18-auth-gateway-worker',
      '2026-10-21-owner-credential-to-account',
      '2026-10-24-temp-lockkey-six-tickets',
      '2026-11-04-account-split-binary-entry',
      '2026-11-08-account-three-keys',
      '2026-11-09-account-v3-site-entry',
      '2026-11-10-v5-one-terminal',
      '2026-11-12-identity-v6',
      '2026-11-12-command-handbook',
    ]);
    assert.match(html, /ls blog\/ --by-year/);
    assert.match(html, /class="?sgx-arch-m"?><span class="?sgx-arch-k"?>10 月<\/span>/, '月份行');
    assert.match(html, /<ul class="?sgx-tags2"?/);
    assert.match(html, /href="?\/blog\/zh\/\?tag=[^"]+"?><span class="?k"?>#/, '标签 → 首页筛选');
    assert.match(html, /\d+ directories, 18 files/);
    assert.equal((await fetch(base + '/blog/tree/')).status, 200, '英文目录页');
  });

  it('系列文章页（对齐 PR-C，设计稿 pg=post）：元信息里有系列 n / N（链到目录页系列目录），cd ../prev 卡是系列上一篇；没有旧系列小块 / 分享按钮行 / 更多文章', async () => {
    const html = await (await fetch(base + '/blog/zh/post/2026-10-11-key-spec-whitepaper-v2/')).text();
    assert.doesNotMatch(html, /sgx-series-block|share-buttons|share-row|related-posts/);
    assert.match(html, /class="?metadata-item sgx-series-meta"? href="?\/blog\/zh\/tree\/#series-[^"]+"?>styrigx 鉴权体系规范的变迁 · 第 2 \/ 11 篇</);
    assert.match(html, /class="?sgx-nx-a"? rel="?prev"? href="?\/blog\/zh\/post\/2026-10-11-key-spec-whitepaper\/"?[^>]*>‹ cd \.\.\/prev/);
    assert.match(html, /cd \.\.\/next ›/);
    assert.match(html, /cat ~\/blog\/[^/]+\/2026-10-11-key-spec-whitepaper-v2\.md/, '面包屑带分类目录');
    assert.match(html, /<h2 translate="?no"?>ON THIS PAGE<\/h2>/);
    assert.match(html, /class="?blog-rd blog-rd--toc"?/, '目录下一行分享');
    assert.match(html, /data-share-copy=/);
    assert.match(html, /data-ask-ai/);
    assert.match(html, /href="?https:\/\/x\.com\/intent\/post\?text=/);
  });

  it('NAVIGATE（顶栏 v3）：主页 / 博客 / 日刻 / 音乐 / 奇趣 / 游戏 / 书库（Gray 2026-11-21；奇趣重组 PR 2 追加游戏；书库接在最后；主站项绝对地址、子站之间相对 /<站>/），博客「开」态；浏览页没有头像 / 账号卡，最右是盾牌（直达主站 /admin/，§十一第 11 条）；没有搜索框', async () => {
    const html = await (await fetch(base + '/blog/')).text();
    const hrefs = [...html.matchAll(/class="sgx-nav-tile" href="([^"]+)"/g)].map((m) => m[1]);
    /* 2026-11-12：05 旷野删除；logo 回主站首页 /，STATUS 区按钮去主站状态页 */
    assert.deepEqual(hrefs, ['https://styrigx.com/', '/blog/', '/daymark/', '/music/', '/curio/', '/games/', '/book/']);
    assert.match(html, /<a class="sgx-tb-logo" href="\/"/, 'logo 回主站首页');
    assert.match(html, /<a href="https:\/\/styrigx\.com\/status\/" class="sgx-nav-st-go"/, 'STATUS 跳转按钮');
    assert.match(html, /class="sgx-nav-tile" href="\/blog\/" data-nav="blog" aria-current="page"/);
    assert.doesNotMatch(html, /id="sgx-acct"|class="sgx-tb-av"|id="sgx-term"/, '浏览页没有账号卡 / 头像 / 终端');
    assert.match(html, /<a class="sgx-tb-btn sgx-tb-shield" href="https:\/\/styrigx\.com\/admin\/" data-sgx-tier="guest"/, '盾牌直达主站 /admin/');
    assert.doesNotMatch(html, /sgx-drawer|sgx-tb-nav\b/, '抽屉和九宫格删了');
    assert.doesNotMatch(html, /book\.styrigx\.com/, '书库已下线');
    assert.doesNotMatch(html, /atlas\.styrigx\.com/, '合并 PR3：不再有旧图志域名');
    const zh = await (await fetch(base + '/blog/zh/')).text();
    const zhHrefs = [...zh.matchAll(/class="sgx-nav-tile" href="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(zhHrefs, ['https://styrigx.com/zh/', '/blog/zh/', '/daymark/zh/', '/music/zh/', '/curio/zh/', '/games/zh/', '/book/zh/']);
    assert.match(zh, /<a class="sgx-tb-logo" href="\/zh\/"/, '中文 logo 回 /zh/');
    assert.match(zh, /<a href="https:\/\/styrigx\.com\/zh\/status\/" class="sgx-nav-st-go"/, '中文 STATUS 跳转按钮');
    assert.match(zh, /<a class="sgx-tb-btn sgx-tb-shield" href="https:\/\/styrigx\.com\/zh\/admin\/"/, "中文盾牌直达 /zh/admin/");
  });

  it('文章页：长条只有页名（文章标题）（阅读进度 R-10 起画在顶栏底边，按正文算），没有页签；v6 P4 起 NAVIGATE 没有分享本页；正文里没有内联目录；顶栏不放目录（窄屏目录入口暂不放，宽屏目录卡照旧）', async () => {
    const html = await (await fetch(base + '/blog/zh/post/2026-10-11-agent-collaboration-whitepaper-v2/')).text();
    const pill = html.match(/<div class="sgx-tb-pill[\s\S]*?<\/div>/)[0];
    assert.doesNotMatch(pill, /sgx-seg/);
    const title = html.match(/<h1[^>]*>([^<]+)<\/h1>/)[1].trim();
    assert.match(pill, new RegExp('<span class="sgx-tb-title">' + title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '</span>'));
    assert.doesNotMatch(pill, /data-sgx-progress|sgx-tb-progress/, 'R-10：文章进度画在顶栏底边的滑页进度条上，页名里不再放第二根');
    const set = html.match(/<dialog id="sgx-nav"[\s\S]*?<\/dialog>/)[0];
    assert.doesNotMatch(set, /data-sgx-share|data-qp="share"/, 'v6 P4：NAVIGATE 的分享本页磁贴拿掉（Gray 11-11 17:47）');
    assert.doesNotMatch(html, /sgx-tb-end|sgx-tb-share|sgx-tb-gbtn/, '没有右圆 / 右胶囊了');
    assert.doesNotMatch(html, /sgx-prog-title|sgx-toc-sheet|mobile-article-toc/);
    assert.doesNotMatch(html, /sgx-drawer-toc/, '抽屉删了，目录不进顶栏');
    assert.match(html, /data-toc-root|sidebar-toc/, '宽屏目录卡照旧（toc-items / toc-tree 接口保留）');
  });

  it('404.html 存在且为 One UI 样式', async () => {
    const res = await fetch(base + '/blog/does-not-exist-xyz');
    assert.equal(res.status, 404);
    const html = await res.text();
    assert.match(html, /oui-notfound/, '应为 One UI 404');
  });
});
