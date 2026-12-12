# 博客子站（blog）

| 项 | 值 |
|---|---|
| 文档编号 | SGX-ARCH-011 |
| 版本 | 1.3 |
| 日期 | 2026-12-12 |
| 状态 | 现行 |

## 1. 范围

博客 `https://styrigx.com/blog/`（中文 `/blog/zh/`）。写作规范见 SGX-CON-002。博客没有自己的接口 Worker，只有静态页面与 KV 搜索索引 `site:blog`。

## 2. 位置

| 内容 | 位置 |
|---|---|
| 文章 | `space/web/content/blog/post/<YYYY-MM-DD>-<slug>.md`（英文）与 `.zh.md`（中文） |
| 树形目录页 | `content/blog/tree/`（`layouts/blog/tree.html`） |
| 列表 / 文章 / 标签 / 404 | `layouts/blog/section.html`、`single.html`、`term.html`、`notfound.html` |
| RSS / 站点地图 | `layouts/blog/section.blogrss.xml`、`section.blogsitemap*.xml` |
| 片段 | `layouts/partials/blog/` |
| 样式 | `assets/blog/css/`（`blog/one-ui.css` 等），由 `build-css.cjs` 顺带构建 |
| 脚本 | `assets/blog/js/entries/`（`home.ts`、`article.js`、`tree.ts`、`toc-card.ts`、`topnav.ts`、`scroll-top.ts`）与 `assets/blog/js/blog/` |
| 字符串表 | `space/web/i18n/` |
| 静态文件 | `static/blog/`（字体、manifest 等） |
| 脚本 | `space/scripts/blog/`（搜索索引、代码高亮 token、静态服务器） |
| 测试 | `tests/blog/*.test.mjs`、`tests/blog/e2e/`、`tests/blog/config/` |

## 3. 规则

3.1 中文页的地址 MUST 在 `/blog/zh/` 下：在 front matter 写 `url: /blog/zh/post/<slug>/`。`layouts/blog/baseof.html` 在不满足时 `errorf` 让构建失败。

3.2 英文文章地址由 `hugo.yaml` 的 `permalinks.page.blog: /blog/post/:contentbasename/` 生成。

3.3 博客页面没有自己的语言、深浅色、配色开关；这些由主站设置并经 `sgx-ui` cookie 首帧读取（`layouts/partials/blog/sgx-inherit.html`，细节见 SGX-SPEC-003 §9）。博客 MUST NOT 写 `sgx-ui`。

3.4 身份：博客页面公开。站点核心 `handleSubsite`（`space/workers/janus/src/gate.js`）经 `admit` 回源，只按 v6 会话注入 `data-sgx-lock-session`（`valid` / `locked`，`pageStateOf`），不拦页面。博客顶栏挂的是全站同一个终端（`assets/blog/js/entries/topnav.ts` 的 `identityTerm`），登录与切换身份在这里用 `su <用户>`、`su root`、`sudo …`、`exit`、`lock`（`assets/common/js/frame/term/cmds/`）；盾牌按身份预填 `su ` / `exit` / `su root`（`assets/common/js/frame/topbar/panel.js` `shieldCmd`、`GUEST_LINE`）。

3.5 带 `private: true` 的文章不进站点地图（`layouts/blog/section.blogsitemap0.xml`），在搜索索引里标 `private`（`space/scripts/blog/build-search-index.mjs`）：关键词搜索 `/api/find` 不回它，AI 召回只在会话够 `POST /api/answers` 的 `private` 档（`ai-manage`，v6.5.4 第 27 条，`space/workers/account/src/access/route-access.js`）时带上。页面本身同其他文章一样经网关公开，网关不读 front matter。

## 4. 搜索索引

部署时 `space/scripts/blog/build-search-index.mjs` 生成并写入 KV `KV_SEARCH_INDEX` 的 `site:blog` 键；`styrigx-ai` 读它做召回。
