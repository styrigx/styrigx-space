# docs/：规范书与文档索引

> 范围：本目录放 styrigx-space 仓库（主站 `styrigx.com`、子站 `/blog/` `/curio/` `/daymark/` `/music/` `/book/`、`space/workers/` 下全部 Cloudflare Worker）的规范书、决策记录、运维 SQL 与归档；Worker 自己的职责、路由、绑定、数据写在各 Worker 的 README，不在这里。
> 依据：本目录各文件；写法与归档规则 `guides/contributing/docs-discipline.md`（SGX-CON-003）。
> 对账：2026-12-01（#540）

| 项 | 值 |
|---|---|
| 文档编号 | SGX-DOC-000 |
| 版本 | 4.7 |
| 日期 | 2026-12-15 |
| 状态 | 现行 |

## 职责

规范书的入口与清单。根目录只保留 `README.md` / `README.en.md`（项目介绍）；任务书与设计稿定稿放私密库 `styrigx/space-tasks` 根目录，文件名与内容照原样。

## 目录结构

| 目录 | 放什么 | 规则 |
|---|---|---|
| `architecture/` | 规范与设计（系统、仓库结构、各站、调色板、UI、契约） | 只放现行版，平铺不分子目录；被替换的旧版进 `archive/architecture/` |
| `guides/` | 指南：贡献约定、运维、术语表 | `contributing/`、`operations/` |
| `decisions/` | 决策记录（ADR） | 账本：编号顺延，不复用，只追加 |
| `ops/` | 手动执行的 D1 SQL（空库种子） | 不进任何 `migrations/`；文件头写清用途和用法；一次性执行完的进 `archive/ops/` |
| `archive/` | 归档：被替换的规范书旧版、停止执行的旧迁移与运维 SQL | 账本；命名、文件头与索引见 `archive/README.md` |
| `assets/` | 图片 | 文件名小写加连字符 |

### 文档清单

| 编号 | 文档 | 类型 | 内容 |
|---|---|---|---|
| SGX-ARCH-001 | [`architecture/overview.md`](architecture/overview.md) | 规范 | 系统总览：分层与术语、请求路径、Worker 分工、依赖规则（前端分层见 `space/web/README.md`） |
| SGX-ARCH-002 | [`architecture/repo-structure.md`](architecture/repo-structure.md) | 参考 | 仓库顶层结构（`space/` 内部见 `space/README.md`） |
| SGX-ARCH-010 | [`architecture/space.md`](architecture/space.md) | 参考 | 主站：首页、状态页、外壳组件 |
| SGX-ARCH-011 | [`architecture/blog.md`](architecture/blog.md) | 参考 | 博客子站 |
| SGX-ARCH-012 | [`architecture/curio-daymark.md`](architecture/curio-daymark.md) | 参考 | 奇趣、日刻两个子站及其接口 Worker |
| SGX-SPEC-003 | [`architecture/ui-cookie.md`](architecture/ui-cookie.md) | 规范 | 外观 cookie `sgx-ui` 契约（含博客读端） |
| SGX-DES-001 | [`architecture/palette.md`](architecture/palette.md) | 规范 | 调色板与色彩角色 token |
| SGX-DES-002 | [`architecture/ui-system.md`](architecture/ui-system.md) | 规范 | 终端风格 UI 系统：顶栏、AI 窗、Auto 控件、提示符规则 |
| SGX-API-001 | [`architecture/api-contract.md`](architecture/api-contract.md) | 规范 | API 契约：词表与文法、路径、信封、错误码、分页、时间与 ID、GUI / CLI / API 三形态、落地进度 |
| SGX-API-002 | [`architecture/api-vocabulary.md`](architecture/api-vocabulary.md) | 规格 | API 词表：域、动作、资源、CLI 保留命令族（检查脚本读这张表） |
| SGX-SPEC-004 | [`architecture/v6-route-inventory.md`](architecture/v6-route-inventory.md) | 规格 | v6 路由全量盘点：每条路由的档（public / user / 组 / root；「本人」与 console 档见 v6.5.4）；单测逐行比对路由表 |
| ADR-0001 | [`decisions/ADR-0001-one-repo-one-site.md`](decisions/ADR-0001-one-repo-one-site.md) | 决策 | 子站与主站同一个仓库、一个 Hugo 站 |
| ADR-0002 | [`decisions/ADR-0002-lock-screen.md`](decisions/ADR-0002-lock-screen.md) | 决策 | 锁屏方案演进：Turnstile → 临时钥匙 → 命令行进站 |
| ADR-0003 | [`decisions/ADR-0003-account-v3.md`](decisions/ADR-0003-account-v3.md) | 决策 | 账号与进站 V3：门归网站、账号管授权 |
| ADR-0004 | [`decisions/ADR-0004-ai-models.md`](decisions/ADR-0004-ai-models.md) | 决策 | AI 模型选择：Gemma 4 默认，Gemini 3.5 Flash Lite / 3.8 Flash |
| ADR-0005 | [`decisions/ADR-0005-terminal-entry-v5.md`](decisions/ADR-0005-terminal-entry-v5.md) | 决策 | v5 终端与进站：一个终端、唯一入口 `sudo styrigx`、三处上锁、提示符按 by |
| ADR-0006 | [`decisions/ADR-0006-identity-v6.md`](decisions/ADR-0006-identity-v6.md) | 决策 | v6 身份统一：account worker 唯一签发者、root / 普通用户、权限 = 组、服务端身份栈 |
| ADR-0007 | [`decisions/ADR-0007-groups-use-manage.md`](decisions/ADR-0007-groups-use-manage.md) | 决策 | v6 组权限重设计 v1.1：三类权限、产品组 `<产品>-use` / `<产品>-manage`、路由表写 product 推组名、私密行给 use、`canManage` |
| ADR-0008 | [`decisions/ADR-0008-layers-and-terms.md`](decisions/ADR-0008-layers-and-terms.md) | 决策 | 分层与术语：Platform 指整站，UI 分 Framework / Product UI，Core 是一个统一层，骨架留纪律、放形状 |
| ADR-0009 | [`decisions/ADR-0009-api-contract.md`](decisions/ADR-0009-api-contract.md) | 决策 | API 契约：一张词表、统一信封、带命名空间的错误码，三种调用形态定名 GUI / CLI / API，身份命令保留 Linux 名字 |
| ADR-0010 | [`decisions/ADR-0010-browse-admin-split.md`](decisions/ADR-0010-browse-admin-split.md) | 决策 | 前后台分离：浏览页只看、/admin 只改，内容可见性改为 use 开关（分组 OR），去掉临时用户；取代 ADR-0007 §2.1、§2.4 自 U7 起生效；本记录即 v6.5（v6.5.4），/admin 按 console 组拦见文末附录（2026-12-12，取代 §2.5「按 manage 拦」） |
| ADR-0011 | [`decisions/ADR-0011-pages-asset-retention.md`](decisions/ADR-0011-pages-asset-retention.md) | 决策 | 删掉的页面仍回旧版：根因是 Pages 资产服务器的资产保留缓存（`assetPreservationCacheV2`，按机房、一周、zone 清缓存清不掉）；退役路径用网关 `REMOVED_PRODUCTS` 直接 404，不靠清缓存 |
| SGX-DOC-001 | [`guides/glossary.md`](guides/glossary.md) | 参考 | 术语表 |
| SGX-CON-001 | [`guides/contributing/pr-and-commits.md`](guides/contributing/pr-and-commits.md) | 规范 | 分支、提交、PR、合并 |
| SGX-CON-002 | [`guides/contributing/blog-writing.md`](guides/contributing/blog-writing.md) | 规范 | 写博客 |
| SGX-CON-003 | [`guides/contributing/docs-discipline.md`](guides/contributing/docs-discipline.md) | 规范 | 兼容与文档纪律：规矩 1–5、归档命名、README 标准与检查、toml 与代码对照 |
| SGX-OPS-001 | [`guides/operations/deploy.md`](guides/operations/deploy.md) | 规范 | CI 与部署 |
| SGX-OPS-002 | [`guides/operations/resources.md`](guides/operations/resources.md) | 参考 | Cloudflare 资源清单（只有名字） |
| — | [`archive/README.md`](archive/README.md) | 归档索引 | 被替换的规范书旧版、停止执行的旧迁移与运维 SQL（历史） |
| — | [`assets/screenshots/`](assets/screenshots/) | 资源 | 根 README 用的截图 |

Worker 的职责、路由、绑定、数据与迁移在 `space/workers/<名字>/README.md`，Core 模块骨架在 [`space/workers/README.md`](../space/workers/README.md)，UI 骨架在 [`space/web/README.md`](../space/web/README.md)，Platform 组成与 `space/scripts/` 在 [`space/README.md`](../space/README.md)，CI 与部署在 [`guides/operations/deploy.md`](guides/operations/deploy.md)。

## 约定

2.1 **规范性用语**按 [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119) / [RFC 8174](https://www.rfc-editor.org/rfc/rfc8174) 解释，仅在全大写时具有规范含义：

| 用语 | 含义 |
|---|---|
| MUST / 必须 | 绝对要求 |
| MUST NOT / 禁止 | 绝对禁止 |
| SHOULD / 应当 | 有充分理由时可以偏离，但须理解并权衡后果 |
| SHOULD NOT / 不应 | 同上，反向 |
| MAY / 可以 | 真正可选 |

2.2 **代码优先**。文档描述的是 `main` 上代码的现状，不是独立于代码的硬约束。文档与代码冲突时以代码为准，并 MUST 在同一个 PR 或紧随其后的 PR 里改正文档。

2.3 **过时即改**。现行文件只写现在；旧版、归档、历史叙述、README 结构与 toml 对照按 [`guides/contributing/docs-discipline.md`](guides/contributing/docs-discipline.md)（SGX-CON-003）。读取文档的测试 MUST 与文档一起更新。

2.4 每份文档开头有编号、版本、日期、状态四项。改动规范性条款时版本号 +0.1（重写 +1.0），日期改为合并当天（Asia/Shanghai）。

2.5 文档 MUST NOT 出现任何密钥、token 的值或内部资源 id（D1 / KV 的 id、Secrets Store id、namespace id 等）；只写名字（Secret 名、绑定名、资源名）。

2.6 正文用中文，技术名词保留英文原文（Worker、binding、cookie、passkey、reauth 等）。术语见 [`guides/glossary.md`](guides/glossary.md)。

2.7 新文档 MUST 放进「目录结构」对应的目录，并在「文档清单」登记。

2.8 架构性决定（换存储、换 Worker 边界、换鉴权模型、换外部依赖）SHOULD 写一份 ADR（`decisions/ADR-NNNN-<slug>.md`，编号顺延，不复用）。

2.9 图片 MUST 放在 `assets/`，文件名小写加连字符。

## 检查

- `node space/scripts/check/check-readme.mjs`：各目录 README 齐全、头部与小节合模板、无历史词组；根 README 两份核子站清单、Worker 数、ADR 编号（SGX-CON-003 第 9 节）。
- `node space/scripts/check/check-toml-reads.mjs`：`wrangler.toml` 声明与代码读点对得上（SGX-CON-003 第 10 节）。
- `node space/scripts/check/check-error-codes.mjs`、`node space/scripts/check/check-api-vocab.mjs`：错误码与词表对账（SGX-API-001 §4、SGX-API-002）；CI 里加 `--strict` 拦截。
- 读取文档的单测随文档一起改（2.3）。
