# 仓库结构

| 项 | 值 |
|---|---|
| 文档编号 | SGX-ARCH-002 |
| 版本 | 2.5 |
| 日期 | 2026-12-02 |
| 状态 | 现行 |
| 取代 | 根目录 `STRUCTURE.md` |

## 1. 原则

> 本文件只讲顶层分工。`space/` 内部以 Platform 总览 [`space/README.md`](../../space/README.md) 为入口：它写 Platform 的组成与 `space/scripts/` 的落点，并链接两份层契约——UI 骨架 [`space/web/README.md`](../../space/web/README.md)、Core 模块骨架 [`space/workers/README.md`](../../space/workers/README.md)。骨架、落点、依赖规矩和检查以这三份为唯一出处（架构规范 v1.12 §6 第 6 条），下面 §3、§4 只给概览，冲突时以它们为准。

1.1 按用途分层，根目录只放入口文件与顶层目录。改一处不牵连别处：换网站构建工具只动 `space/web/`，加 Worker 只动 `space/workers/`。

1.2 网站只有一个：`space/web/` 是一个 Hugo 站（一份 `hugo.yaml`），一次构建出主站与六个子站（`blog` `curio` `daymark` `music` `games` `book`，`space/workers/janus/src/gate.js` `SUBSITES`），产物 `space/web/public/` 随 Pages 部署（ADR-0001）。

1.3 子站内容按站分目录放在同一个 Hugo 站里；共享外壳直接用主站的 partial 与 JS，MUST NOT 维护副本或同步脚本。

## 2. 根目录

```
styrigx-space/
├─ .github/        CI 工作流、共享 action
├─ docs/           规范书（本目录）
├─ space/          网站、构建 / 检查脚本、全部 Cloudflare Worker
│  ├─ scripts/
│  ├─ web/
│  └─ workers/
├─ tests/          全部测试
├─ .gitignore
├─ LICENSE
├─ README.md / README.en.md
└─ package.json / package-lock.json
```

| 位置 | 是什么 |
|---|---|
| `space/web/` | 网站本体（Hugo），Cloudflare Pages 项目 `styrigx-space` 发布 |
| `space/scripts/` | 全仓共用的构建、生成、静态检查脚本（CI 调用）；子站自己的脚本在 `space/scripts/<站>/` |
| `space/workers/` | 一个 Worker 一个目录，目录名 = Worker 名去掉 `styrigx-` |
| `tests/` | 按测试对象分目录 |
| `docs/` | 规范书，入口 `docs/README.md` |
| `.github/` | `workflows/`（`deploy.yml`、`update-snapshots.yml`）、`actions/`（setup-hugo / setup-node-deps / setup-playwright） |
| `package.json` | npm 依赖与脚本（npm 只认根目录） |

## 3. `space/web/`

```
space/web/
├─ hugo.yaml          全站唯一配置（语言、博客 permalinks、taxonomies、子站输出格式）
├─ wrangler.toml      Pages 项目配置（生产无变量；preview 环境只给 passkey-e2e）
├─ archetypes/        hugo new 的模板（blog.md）
├─ content/           主站英文在根、中文在 zh/；子站在 blog/ curio/ daymark/ music/ games/ book/；标签页 tags/
├─ layouts/           _default/ 主站；common/ Framework 页面模板（共用播放器页）；blog/ curio/ daymark/ music/ games/ book/ 子站；partials/common/ Framework 片段，partials/<站>/ 子站片段（book 没有）
├─ assets/
│  ├─ common/         Framework：css/（input.css、tw-input.css 源；main.css、tokens.css、frame.css 生成）、js/（库按功能分组，外壳在 frame/ 下；见 space/web/README.md「`assets/common/js/` 分组」）
│  └─ blog/ curio/ daymark/ music/ games/ book/   子站的 css/ 与 js/（发布路径 /<站>/css/…、/<站>/js/…）
├─ static/            原样复制：字体、_redirects、_headers、robots.txt、_worker.js；static/<站>/ 子站静态文件（blog/ curio/ daymark/ book/）
├─ data/              common/ Framework 数据（i18n、frame/i18n、调色板、导航、版本号……；nav.json、palette-list.json 等生成）；curio/ daymark/ music/ games/ book/ 各产品数据
├─ i18n/              Hugo 字符串表（博客用）
└─ public/            构建产物，不进仓库
```

3.1 地址规则：主站与子站英文为默认语言；中文主站在 `/zh/`，子站中文在 `/<站>/zh/…`，由各页 front matter 的 `url` 给出，模板里有守卫，写错直接构建失败。

3.2 生成物，MUST NOT 手改（CI 跑 `--check`）：`assets/common/css/main.css`、`assets/<站>/css/main.css`、`data/common/tailwind.json`（`build-css.cjs`）；`assets/common/css/tokens.css`、`frame.css`、`data/common/*.json`（`gen-common.mjs`）；`data/common/palette-roles.json` 与 `input.css` 的 `@gen-palettes` 段（`gen-palettes.mjs`）；`static/_headers` 与 `space/workers/*/src/lib/csp-hashes.js`（`gen-csp.mjs`）。

3.3 `static/_worker.js` 只把 `*.pages.dev` 301 回 `styrigx.com`。旧地址的 301 写在 `static/_redirects`。

本地预览：

```bash
npm ci
npm run build:css
hugo server -s space/web   # 主站与六个子站一起
```

## 4. `space/scripts/`

按类分组（`space/README.md`「`scripts/` 分组」「落点」）：`build/` 构建、`check/` 检查、`gen/` 生成、`deploy/` 部署、`lib/` 共享脚本库，`blog/` 博客脚本。

| 脚本 | 用途 |
|---|---|
| `build/build-css.cjs` | 主站 CSS（Tailwind 4），顺带六个子站（`book` 不过 Tailwind，按 `@import` 展开）；`--main-only` 只构建主站 |
| `build/build-search-index.mjs` | 主站搜索索引（KV `site:space`）；博客的在 `blog/build-search-index.mjs` |
| `gen/gen-common.mjs` | 外壳派生文件（tokens / frame.css、nav / palette-list.json、`ui-cookie-read.js` 的 `@ui-cookie-presets` 段） |
| `gen/gen-palettes.mjs` | 调色板角色（`--roles`） |
| `gen/gen-ui-cookie-contract.mjs` | `tests/fixtures/ui-cookie-contract.json` |
| `gen/gen-csp.mjs` | 内联脚本哈希（全站页面并集；主站 Report-Only、书库阅读器强制 script-src 用）与 `_headers` 安全头段 |
| `gen/sync-book-vendor.mjs` | 书库阅读器第三方库拷进 `static/book/vendor/`；`--check` 核对 |
| `check/check-layers.mjs` | 前端分组与 UI 骨架（`space/web/README.md`「检查」）、`space/scripts` 落点（`space/README.md`「检查」）、Worker 边界（SGX-ARCH-001 §7）；例外表 `check/layers-exceptions.json` |
| `check/check-frontend.mjs` | 前端规范：禁原生弹窗、禁独立 `token` 变量、`openSheet(` 只许出现在白名单 |
| `check/check-readme.mjs`、`check/check-toml-reads.mjs` | README 结构与历史词（SGX-CON-003 §9）、`wrangler.toml` 与代码对照（SGX-CON-003 §10）；例外表 `check/toml-reads-allow.json` |
| `check/check-worker-routes.mjs` | 路由归属核对（匹配规则 `lib/cf-routes.mjs`） |
| `check/verify-core-routes.mjs` | 部署后线上路由核对 |
| `check/health-gate.mjs`、`check/kv-budget.mjs` | 部署后健康检查、KV 写额度守卫 |
| `check/retired-names.json` | 退役名单（规则 22） |
| `deploy/deploy-rollback.mjs`、`deploy/deploy-rollback-floor.json` | 部署失败自动回滚与回滚下限 |
| `deploy/ci-local.sh` | 本地按 CI 顺序跑 |
| `blog/` | 博客：`build-css.mjs`、`build-search-index.mjs`、`gen-code-tokens.mjs`、`serve-static.mjs` |

## 5. `space/workers/`

骨架、依赖链、防回退规则与新增步骤只写在 [`space/workers/README.md`](../../space/workers/README.md)。每个 Worker 的职责、路由、绑定、数据与迁移写在各自的 `README.md`。资源名清单见 SGX-OPS-002。

## 6. `tests/`

```
tests/
├─ config/        playwright.config.js、pw-local.config.js、lighthouserc.json、stylelintrc.json
├─ space/
│  ├─ e2e/<功能>/ account passkey lock space topbar layout edge visual helpers
│  └─ ui/<功能>/  account build home layout lock passkey shell space status sync theme topbar
├─ blog/ curio/ daymark/ book/   子站：*.test.mjs、e2e/、config/（music、games 的用例在 curio/ 与 space/ 下）
├─ workers/<名字>/          Worker 单测；_harness.mjs / _harness.cjs / _v6admit.mjs / _v6who.mjs 是公共测试台
└─ fixtures/      共享夹具（ui-cookie-contract.json 只此一份）
```

常用命令（仓库根目录）：

```bash
node --test tests/workers/*/*.test.mjs "tests/space/ui/**/*.test.mjs"
npm run build            # CSS + 一次 Hugo
npm run test:sites       # 子站单测（先构建）
npx playwright test --config=tests/config/playwright.config.js
npx playwright test --config=tests/blog/config/playwright.config.js   # curio / daymark / book 同理
```
