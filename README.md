<div align="center">

中文 | [English](README.en.md)

# Styrigx

**A Personal Digital Space**

Sloan Gray（styrigx）的个人数字空间：一个终端风格的个人网站，带博客、奇趣、日刻、音乐、书库五个子站和一个服务状态页。

[styrigx.com](https://styrigx.com/zh/) · [博客](https://styrigx.com/blog/zh/) · [GitHub @styrigx](https://github.com/styrigx) · [X @styrigx](https://x.com/styrigx)

![Deploy](https://img.shields.io/github/actions/workflow/status/styrigx/styrigx-space/deploy.yml?branch=main&style=flat-square&label=Deploy&color=2563eb)
![Hugo](https://img.shields.io/badge/dynamic/yaml?url=https://raw.githubusercontent.com/styrigx/styrigx-space/main/.github/actions/setup-hugo/action.yml&query=%24..HUGO_VERSION&label=Hugo&style=flat-square&color=2563eb&logo=hugo)
![Tailwind CSS](https://img.shields.io/badge/dynamic/json?url=https://raw.githubusercontent.com/styrigx/styrigx-space/main/package-lock.json&query=%24.packages%5B%27node_modules%2Ftailwindcss%27%5D.version&label=Tailwind%20CSS&style=flat-square&color=2563eb&logo=tailwindcss)
![Styrigx UI](https://img.shields.io/badge/dynamic/yaml?url=https://raw.githubusercontent.com/styrigx/styrigx-space/main/space/web/data/common/version.yaml&query=%24.ui&label=Styrigx%20UI&style=flat-square&color=2563eb)
![SGX](https://img.shields.io/badge/dynamic/yaml?url=https://raw.githubusercontent.com/styrigx/styrigx-space/main/space/web/data/common/version.yaml&query=%24.sgx&label=SGX&style=flat-square&color=2563eb)
![License](https://img.shields.io/badge/License-MIT-2563eb?style=flat-square)

</div>

---

## 目录

- [简介](#简介)
- [截图](#截图)
- [站点与功能](#站点与功能)
- [技术栈](#技术栈)
- [架构](#架构)
- [仓库结构](#仓库结构)
- [本地开发](#本地开发)
- [测试](#测试)
- [部署](#部署)
- [文档](#文档)
- [许可](#许可)

## 简介

本仓库是 [styrigx.com](https://styrigx.com) 的全部源码：一个 Hugo 站点（主站 + 五个子站）加上一组 Cloudflare Worker。

- **终端风格**：首页、账号、AI 窗都用「提示符 + 命令 + 输出」的形式交互，弹窗一律居中；任意页 `Ctrl K` 打开全站唯一的终端。
- **一个站，一次构建**：主站和 `/blog/`、`/curio/`、`/daymark/`、`/music/`、`/book/` 是同一个 Hugo 站、同一个 Cloudflare Pages 项目，共用同一套外壳（顶栏、导航面板、快捷面板、终端、AI 窗）。
- **页面公开，账号管权限**：所有页面对访客公开；写操作与私密内容只给各产品 manage 组的成员；听歌、AI、状态监控等对访客开放到什么程度由权限变量定（变量关 = 访客 404，v6.5.5）。身份只由账号 Worker 签发（只有 root 与站长 styrigx 两个身份，权限 = 组），在管理页用密码或通行密钥（passkey）登录（[ADR-0006](docs/decisions/ADR-0006-identity-v6.md)、[ADR-0007](docs/decisions/ADR-0007-groups-use-manage.md)、[ADR-0010](docs/decisions/ADR-0010-browse-admin-split.md)）。
- **中英双语**：英文为默认语言（`/`），中文在 `/zh/`；25 套调色板可选。

## 截图

深色主题，默认个人签名；手机为三星手机视口（412 × 915，三星浏览器），DeX / 桌面为 1920 × 1080 的桌面布局。点图看原图。

| | 首页 | AI 浮窗 | 博客 |
|---|---|---|---|
| **手机** | <a href="docs/assets/screenshots/home-mobile-zh.webp"><img src="docs/assets/screenshots/home-mobile-zh.webp" alt="首页 · 手机" width="200"></a> | <a href="docs/assets/screenshots/ai-mobile-zh.webp"><img src="docs/assets/screenshots/ai-mobile-zh.webp" alt="AI 浮窗 · 手机" width="200"></a> | <a href="docs/assets/screenshots/blog-mobile-zh.webp"><img src="docs/assets/screenshots/blog-mobile-zh.webp" alt="博客 · 手机" width="200"></a> |
| **DeX / 桌面** | <a href="docs/assets/screenshots/home-dex-zh.webp"><img src="docs/assets/screenshots/home-dex-zh.webp" alt="首页 · DeX / 桌面" width="200"></a> | <a href="docs/assets/screenshots/ai-dex-zh.webp"><img src="docs/assets/screenshots/ai-dex-zh.webp" alt="AI 浮窗 · DeX / 桌面" width="200"></a> | <a href="docs/assets/screenshots/blog-dex-zh.webp"><img src="docs/assets/screenshots/blog-dex-zh.webp" alt="博客 · DeX / 桌面" width="200"></a> |

## 站点与功能

| 站点 | 地址 | 内容 |
|---|---|---|
| 主页 | [`/zh/`](https://styrigx.com/zh/)（英文 `/`） | hero（`$ whoami`、名字、打字轮播的标语、个人签名）+ about 卡（neofetch 风格） |
| 状态 | `/zh/status/`（英文 `/status/`） | 只读终端窗：服务状态、可用率、额度与用量；监控数据对访客开不开看权限变量 `status.summary`（`status-manage` 成员总能看） |
| 博客 | [`/blog/zh/`](https://styrigx.com/blog/zh/)（英文 `/blog/`） | 文章、专题树形目录、标签、RSS |
| 奇趣 | `/curio/zh/`（英文 `/curio/`） | 发现：收藏的站点与物件 |
| 日刻 | `/daymark/zh/`（英文 `/daymark/`） | 句子收藏与「今日一句」 |
| 音乐 | `/music/zh/`（英文 `/music/`） | 专辑收藏，弹出播放器里听；访客能不能听看权限变量 `music.listen`（`music-manage` 成员总能听） |
| 书库 | `/book/zh/`（英文 `/book/`） | 书架上的书，浏览器里直接读（EPUB / PDF） |

各站共用的外壳：

- **AI 浮窗（Gray AI）**：右下浮钮打开，手机上是悬浮卡。访客能不能问看权限变量 `ai.ask`（`ai-manage` 成员总能问）：先在站内索引里召回（关键词 + 语义向量 + 奇趣只读查询），再交给模型流式回答，Markdown 渲染；对话只存在本地。默认模型是 Workers AI 上的 Gemma 4；私密召回与改选模型（GPT-OSS 20B、Gemini）只给站长（[ADR-0004](docs/decisions/ADR-0004-ai-models.md)）。`ai.ask` 关时访客看不到 AI 入口。
- **终端与身份**：顶栏 `>_` 或 `Ctrl / ⌘ K` 打开全站唯一的终端；提示符按身份显示（访客 `nobody`、站长 `styrigx`、`root`）。`whoami`、`groups` 看身份与组，`passwd`、`passkey` 管自己的凭据，`switch` 列出与拨动权限变量；root 用 `usermod` 管组。
- **账号**：顶栏头像打开账号窗口：头像与个人资料、设置云同步、已登录设备。

## 技术栈

| 层 | 用到的 |
|---|---|
| 网站 | [Hugo](https://gohugo.io/)（版本见 [`setup-hugo`](.github/actions/setup-hugo/action.yml)）、Tailwind CSS 4、原生 ES 模块（Hugo `js.Batch` 打包） |
| 托管 | Cloudflare Pages（只放静态文件） |
| 后端 | Cloudflare Workers（6 个），服务绑定 + RPC 互相调用 |
| 存储 | Cloudflare D1、KV、R2、Vectorize、Secrets Store |
| AI | Workers AI（Gemma 4、GPT-OSS 20B、bge-m3 向量）、Google Gemini API |
| 测试 | `node:test`（含 `node:sqlite` 跑真实 SQL）、Playwright、Lighthouse CI、stylelint |
| CI / CD | GitHub Actions、Dependabot 安全更新 |

## 架构

```
浏览器 ──► styrigx.com/*             styrigx-janus   页面关口（问账号 Worker 验 v6 会话）、主站接口、转发
                                        ├─ Pages  styrigx-space（主站 + 五个子站的静态文件）
                                        ├─ 服务绑定 → styrigx-account   身份签发、用户与组、凭据、个人数据（无公开路由）
                                        ├─ 服务绑定 → styrigx-ai        站内 AI 对话与关键词搜索
                                        └─ 服务绑定 → styrigx-status    监测、用量、定时任务
       ──► styrigx.com/curio/api/*    ┐
       ──► styrigx.com/daymark/api/*  │
       ──► styrigx.com/music/api/*    ├ styrigx-atlas   内容接口（门回问站点核心）
       ──► styrigx.com/book/api/*     ┘
       ──► proxy.styrigx.com          styrigx-proxy        规则集加速反代、代理订阅
```

请求路径、Worker 分工、前后端分层和 CI 守住的边界规则见 [系统总览 SGX-ARCH-001](docs/architecture/overview.md)；每个 Worker 的路由、绑定与数据见 `space/workers/<名字>/README.md`。

## 仓库结构

```
styrigx-space/
├─ space/
│  ├─ web/       唯一的 Hugo 站：主站 + 子站（子站按 <目录>/<站>/ 分开），产物 space/web/public/
│  ├─ scripts/   构建、生成、静态检查脚本（子站自己的在 scripts/<站>/）
│  └─ workers/   全部 Worker，一个目录一个（目录名 = Worker 名去掉 styrigx-）
├─ tests/        全部测试，按对象分目录
├─ docs/         规范书与 ADR（入口 docs/README.md）
└─ .github/      CI 工作流、共享 composite action
```

完整说明见 [SGX-ARCH-002 仓库结构](docs/architecture/repo-structure.md)。

## 本地开发

需要 Node.js 24（`node:sqlite` 至少要 22）和 Hugo（版本以 [`.github/actions/setup-hugo/action.yml`](.github/actions/setup-hugo/action.yml) 为准）。

```bash
git clone https://github.com/styrigx/styrigx-space.git
cd styrigx-space
npm ci
npm run build:css
hugo server -s space/web     # http://localhost:1313 ，主站与五个子站一起
```

本地不经站点核心，页面按访客态显示；登录、AI、听歌这些要身份的部件在本地用不了。

生产构建：`npm run build`（CSS + 一次 Hugo），产物在 `space/web/public/`。各 Worker 的路由、绑定与数据见 `space/workers/<名字>/README.md`，骨架约定见 [`space/workers/README.md`](space/workers/README.md)。

## 测试

在仓库根目录运行：

```bash
# 单元测试（Worker + 主站前端），先 npm run build:css
node --test tests/workers/janus/*.test.mjs tests/workers/account/*.test.mjs tests/workers/ai/*.test.mjs \
  tests/workers/status/*.test.mjs tests/workers/proxy/*.test.mjs "tests/space/ui/**/*.test.mjs"

npm run build && npm run test:sites                                   # 子站单测（先构建）
npx playwright test --config=tests/config/playwright.config.js        # 主站 e2e 与视觉回归
npx playwright test --config=tests/blog/config/playwright.config.js   # 子站 e2e（curio / daymark 同理）

space/scripts/deploy/ci-local.sh                     # 按 CI 分组跑一遍（不含 lighthouse）
space/scripts/deploy/ci-local.sh unit build          # 只跑指定分组
```

`ci-local.sh` 不连 Cloudflare，passkey 组走本地模拟器。

## 部署

GitHub Actions（[`deploy.yml`](.github/workflows/deploy.yml)）：

- **PR**：`unit`、`build`（含生成物 `--check`、分层与路由检查）、`e2e-login`、`e2e-sites`、`visual`、`lighthouse`，汇总为 `quality`；另有 `passkey-e2e`。两项都绿、分支与 `main` 同步后才能合并，只允许 merge 提交。
- **main**：按依赖顺序部署 Worker（AI、监测、账号 → 站点核心 → 内容接口 atlas；规则集反代并行），最后部署 Pages；每一步都有部署后核对与冒烟，失败自动回滚到部署前的版本。
- 每个部署作业使用各自最小权限的部署令牌，放在只允许 `main` 使用的 GitHub environment 里；仓库里没有任何密钥。

细节见 [SGX-OPS-001 CI 与部署](docs/guides/operations/deploy.md)。

## 文档

规范书在 [`docs/`](docs/README.md)，索引见 [docs/README.md](docs/README.md)。常用入口：

| 文档 | 内容 |
|---|---|
| [术语表](docs/guides/glossary.md) | 站点、身份、账号相关术语 |
| [系统总览](docs/architecture/overview.md) | 请求路径、Worker 分工、分层规则 |
| [主站](docs/architecture/space.md) · [博客](docs/architecture/blog.md) · [奇趣与日刻](docs/architecture/curio-daymark.md) | 各站页面与代码位置 |
| [v6 路由盘点](docs/architecture/v6-route-inventory.md) | 每条路由要哪一档（public / user / 组 / root） |
| [内容接口 atlas](space/workers/atlas/README.md) | 奇趣、日刻、音乐、书库四个产品的接口 |
| [终端风格 UI 系统](docs/architecture/ui-system.md) · [调色板](docs/architecture/palette.md) | 界面规则 |
| [CI 与部署](docs/guides/operations/deploy.md) | 检查作业、部署顺序、回滚 |
| [PR 与提交](docs/guides/contributing/pr-and-commits.md) · [写博客](docs/guides/contributing/blog-writing.md) | 贡献约定 |
| [ADR-0001](docs/decisions/ADR-0001-one-repo-one-site.md) · [ADR-0002](docs/decisions/ADR-0002-lock-screen.md) · [ADR-0003](docs/decisions/ADR-0003-account-v3.md) · [ADR-0004](docs/decisions/ADR-0004-ai-models.md) · [ADR-0005](docs/decisions/ADR-0005-terminal-entry-v5.md) · [ADR-0006](docs/decisions/ADR-0006-identity-v6.md) · [ADR-0007](docs/decisions/ADR-0007-groups-use-manage.md) · [ADR-0008](docs/decisions/ADR-0008-layers-and-terms.md) · [ADR-0009](docs/decisions/ADR-0009-api-contract.md) · [ADR-0010](docs/decisions/ADR-0010-browse-admin-split.md) · [ADR-0011](docs/decisions/ADR-0011-pages-asset-retention.md) | 决策记录（账本，按时间顺序）：合站、锁屏方案演进、账号 V3、AI 模型、v5 终端、v6 身份、v6 组权限、分层与术语、API 契约、前后台分离、Pages 资产保留缓存；现行身份模型以 ADR-0006、ADR-0007 为准 |

## 许可

代码以 [MIT](LICENSE) 许可发布；文章、图片、头像等个人内容保留所有权利。

<p align="center">© 2020–2026 Sloan Gray</p>
