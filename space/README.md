# space/：UI 层（Hugo 站与前端脚本）骨架契约

> 范围：`space/web`（唯一的 Hugo 站）与 `space/scripts`（构建、检查、生成、部署脚本）的目录、落点、依赖规矩与例外；Core 不在这里（见 `space/workers/README.md`）。
> 依据：`space/scripts/check/check-layers.mjs`（规则 1–9、23–28，`ALLOWED_PLACES`）、`space/scripts/check/layers-exceptions.json`；`space/web/` 与 `space/scripts/` 的实际目录。
> 对账：2026-12-02（#546）

## 职责

本文件是 UI 层内部目录与依赖的唯一出处；`docs/architecture/overview.md`、`docs/architecture/repo-structure.md` 只给概览并链接这里。能用脚本检查的规矩都由 `check-layers.mjs` 在 CI 里拦。出处：《space 目录架构规范 v1.11（定稿）》（#444–#454）。

分层（术语见 `docs/architecture/overview.md` 2.5，决定见 ADR-0008）：

```
Platform（Space，整站）
├─ UI：space/web/、space/scripts/（Pages 项目 styrigx-space）
│  ├─ Product UI   各产品的界面：blog、curio、daymark、music、games、book
│  └─ Framework    框架通用层：外壳、通用部件、通用设计、首页、状态页
└─ Core：space/workers/（Cloudflare Workers，平级的独立模块）
```

- Framework 是 Product UI 的基础依赖；Core 的接口可被 Framework 或 Product UI 调用，Product UI 可以不调 Core。
- 目录表达归属（组件是什么），不表达依赖（它为谁服务）。
- Framework 包括：顶栏、终端、AI 窗、调色板、鉴权、共用播放器，以及首页（`/`）和状态页。归 Product UI 的是某个具体产品的界面；首页是整站门面与外壳宿主，状态页是平台运维面，都是平台自有页面，所以归 Framework（Gray 2026-12-02，ADR-0008 2.4）。
- Product UI 六个：`blog`、`curio`、`daymark`、`music`、`games`、`book`。书库（`/book/`、`/book/zh/`，接口 `/book/api/*`）样式不用 Tailwind，只 `@import` 共享外壳的 `tokens.css` / `frame.css`（space-tasks 2026-11-28 书库设计稿，#525–#528）。

## 目录结构

### 骨架

```
space/
├─ README.md
├─ web/                         唯一的 Hugo 站
│  ├─ assets/
│  │  ├─ common/                Framework：css/（入口 CSS 与外壳样式 frame.css、tokens.css、input.css、tw-input.css）、js/（见下表）
│  │  ├─ blog/ curio/ daymark/ music/ games/ book/   各产品的 css/、js/（书库阅读器第三方库在 static/book/vendor/，由 scripts/gen/sync-book-vendor.mjs 同步）
│  │  └─ jsconfig.json          横跨 assets/ 的 JS 路径配置（例外，见「约定」）
│  ├─ layouts/
│  │  ├─ _default/              默认模板
│  │  ├─ partials/              common/（Framework）与 blog/ curio/ daymark/ music/ games/
│  │  ├─ common/                Framework 的页面模板（共用播放器页 player.html）
│  │  ├─ blog/ curio/ daymark/ music/ games/ book/   各产品页面模板
│  │  └─ index.html 404.html alias.html …            根模板（归 Framework）
│  ├─ content/                  按产品分
│  ├─ data/                     common/（Framework 数据：i18n、frame/i18n、调色板、功能开关、站点、导航、版本号）与 curio/ daymark/ music/ games/ book/
│  ├─ i18n/ static/ archetypes/ hugo.yaml
│  └─ wrangler.toml             Pages 配置
├─ scripts/
│  ├─ lib/                      共享脚本库
│  ├─ blog/                     博客脚本
│  ├─ build/                    构建（build-css、build-search-index）
│  ├─ check/                    检查（check-frontend、check-layers 与 layers-exceptions.json、retired-names.json、check-readme、check-toml-reads 与 toml-reads-allow.json、check-worker-routes、check-error-codes、check-api-vocab、kv-budget、health-gate、verify-core-routes）
│  ├─ gen/                      生成（gen-csp、gen-palettes、gen-common、gen-ui-cookie-contract、sync-book-vendor）
│  └─ deploy/                   部署（deploy-rollback 与 deploy-rollback-floor.json、ci-local.sh）
└─ workers/                     Core：全部 Cloudflare Worker，一个目录一个（骨架与规则见 workers/README.md）
```

### `assets/common/js/` 分组

一个概念一个文件，文件名就是它干的事；同类放一个目录。外壳（套在每个页面外面、自己会画界面）放 `frame/` 下；库和数据（不自己画外壳，谁都能用）直接放 `js/` 下。

| 组 | 落点 | 放什么 |
|---|---|---|
| `core/` | `js/core/` | 无依赖的小工具：util、b64、events、sgx、key-names；页面跳转的统一入口 navigate |
| `i18n/` | `js/i18n/` | i18n、lang-boot、lang-path |
| `prefs/` | `js/prefs/` | prefs、prefs-write、storage、cloud-sync、profile、ui-cookie-read |
| `ui/` | `js/ui/` | toast、dialog-behavior、layout-mode、palette-scheme、scheduler；外壳用的 modal-sheet、sheet、vk、scrollfx、favicon |
| `features/` | `js/features/` | features、feat-flags.d.ts |
| `auth/` | `js/auth/` | passkey-assert、passkey-register、post-json、sudo、自动回锁守卫 guard |
| `music/` | `js/music/` | 共用播放器：music-core、music-player |
| `topbar/` | `js/frame/topbar/` | 顶栏：panel、head-buttons、quick-panel |
| `nav/` | `js/frame/nav/` | nav、navhistory、layout |
| `term/` | `js/frame/term/` | 终端：terminal 与 core/、cmds/、man/、view/ |
| `ai/` | `js/frame/ai/` | panel |
| `apps/` | `js/frame/apps/` | 首页、状态页（daymark-today 是首页卡片，跟首页走）；全站公共启动 core（只有页面入口用它）；页面入口在 `apps/entries/` |
| `status/` | `js/frame/status/` | uptime、view |
| `account/` | `js/frame/account/` | 账号卡片、账号命令层；identity 在 `account/identity/` |

`assets/common/js/` 下只允许上表这些落点，另加根目录的 `tsconfig.json`（规则 26）。

### 落点

先问「是哪个产品的？」，再问「是什么类型？」：

| 是谁的 | JS | CSS | 页面模板 | partial | 数据 | 脚本 |
|---|---|---|---|---|---|---|
| Framework | `assets/common/js/<库>/`、`assets/common/js/frame/<外壳组>/` | `assets/common/css/` | 根模板或 `layouts/common/` | `layouts/partials/common/` | `data/common/` | `scripts/{build,check,gen,deploy}/` |
| 产品 X | `assets/X/js/` | `assets/X/css/` | `layouts/X/` | `layouts/partials/X/` | `data/X/` | `scripts/X/` |

- 同一层不混用两种分法：`assets/`、`layouts/partials/`、`data/`、`scripts/` 的顶层只能是上表里的目录（加「骨架」列出的根文件）。
- 产品接 Framework 的适配代码留在产品里（`assets/curio/js/sgx/`、`assets/daymark/js/sgx/`），不放进 `common/`。
- 跨层功能按性质拆：共用能力进 Framework，数据与接口进 Core，浏览界面进 Product UI（音乐就是这么拆的）。

## 约定

### 依赖规矩

1. **Framework 不依赖 Product UI**：`assets/common/`、`layouts/partials/common/`、`layouts/common/`、根模板、`data/common/` 不 import、不 `partial`、不 `resources.Get`、不读 `site.Data.<产品>` 任何产品的东西。Framework 调 Core 的接口（如首页读 `/daymark/api/today`）不算依赖产品。
2. **Product UI 之间不互相引用**：产品 X 的 JS / 模板不 import、不 `partial`、不 `resources.Get` 产品 Y 的东西。判的是被引用的对象属于哪个产品，不是目录名里有没有 `sgx/`。
3. **Product UI 可以用 Framework**。
4. 前端不得 import `space/web/assets/` 以外的文件（前后端隔离）。
5. 安全规则：会话 cookie 名、解锁状态不进 storage、鉴权接口只在 `auth/` 组（规则 1–9）。
6. 分层（规则 1–4、6，下层不许 import 上层；层名按组名，`frame/` 下按 `frame/` 下一级目录，`account/identity/` 算 `account`）：基础层 `core/ i18n/ prefs/ ui/ features/ status/` 只引基础层，且不许有鉴权接口；`auth/` 只引基础层和自己；功能组 `term/ account/ nav/ ai/ topbar/ music/` 可引基础层、`auth/` 和彼此，不许引 `apps/`；`apps/` 不许引 `apps/entries/`。common 的库不许依赖外壳（规则 28）：`js/` 下 `frame/` 以外的文件不许 import `frame/` 下的文件。
7. 和 Core 的交界处（接口、路由、会话、版本）两边说法一致。

### 例外

严格执行是默认。规范处理不了的情况写成例外，说清原因和删除条件，不悄悄绕过：

- 每条例外同时写两处：下表，和 `scripts/check/layers-exceptions.json`（每条 `{rule, file, ref?, reason, since}`；没写 `reason` 的不放行，用不上的也报错，规则 27）。只对 23–26、28 生效，规则 1–22 不开例外。
- 例外只针对具体文件或具体一条引用，不开整目录的口子。
- 加例外和改代码同一个 PR，PR 正文里写明，由 Gray 合并即认可。

| 文件 / 引用 | 违反哪条 | 原因 | 加入日期 / PR |
|---|---|---|---|
| `web/assets/jsconfig.json` | 26（落点） | 横跨整个 `assets/` 的 JS 路径配置：`baseUrl` 为 `.`（即 `assets/` 本身），覆盖 Framework 的 `common/js/` 和 curio、daymark、blog 的 `js/`；放进任一层都会断掉其它层的路径解析 | 2026-11-13 #450 |
| `web/layouts/music/section.html` → `partials/curio/icon.html` | 24（产品互引） | 音乐页用奇趣的图标 partial；页头、确认框用音乐自己的。删除条件：图标 partial 挪进 common 后删 | 2026-11-21 music 第 3 步 |
| `web/layouts/music/baseof.html` → `curio/css/main.css`、`curio/js/sgx/topbar-host.js`、`curio/js/sgx/ui-inherit-run.js` | 24（产品互引） | 外框照奇趣写：借奇趣的样式表（cu- / bk- / it- 部件）和奇趣打好的共享外壳入口（里面全是 common 的代码）。删除条件：奇趣样式与外壳入口挪进 common 后删 | 2026-11-21 music 第 3 步 |
| `web/layouts/games/baseof.html` → `curio/css/main.css`、`curio/js/sgx/topbar-host.js`、`curio/js/sgx/ui-inherit-run.js` | 24（产品互引） | 游戏页的外框照音乐页写，借同样三样：奇趣的样式表（页头、卡片、编辑弹层、裁剪这些 cu- / bk- / it- 部件）和奇趣打好的共享外壳入口。游戏页自己的确认框、提示条、条目页路由在 `assets/games/js/games-ui.js`，不加载 `curio.js`。删除条件：`curio.js` / 奇趣样式挪进 common 后删 | 2026-11-22 奇趣重组 PR 2 |

## 检查

`scripts/check/check-layers.mjs`，CI 必过：

| 规则 | 拦什么 |
|---|---|
| 1–9 | 前端分层与安全规则（「依赖规矩」第 5、6 条） |
| 23 | Framework 依赖 Product UI（「依赖规矩」第 1 条） |
| 24 | Product UI 之间互相引用（「依赖规矩」第 2 条） |
| 25 | 前端引用 `space/web/assets/` 以外的文件，或引用不存在的文件（「依赖规矩」第 4 条） |
| 26 | 落点：文件不在「骨架」「落点」允许的目录里 |
| 27 | 例外表：没写原因、或已经用不上的例外 |
| 28 | common 的库依赖外壳 `frame/`（「依赖规矩」第 6 条） |

- 23–25 扫 `assets/**` 的 JS（import、export from、动态 import()）和 CSS（@import），以及 `layouts/**` 模板里的 `partial` / `partialCached` / `template`、`resources.Get` / `GetMatch` / `Match`、`site.Data.<键>` / `index site.Data "<键>"`。只认字符串字面量，变量拼出来的路径查不到，靠评审。
- 26 查 `space/web/{assets,layouts,data}`、`space/scripts` 下每个 git 里的文件。白名单是 check-layers 里的 `ALLOWED_PLACES`，和本文件「骨架」「落点」一致，改骨架两边同一个 PR 改。
