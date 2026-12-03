# 兼容与文档纪律

> 范围：本仓库所有现行文件（含代码注释与 `wrangler.toml`）怎么写、旧东西怎么处理、README 的统一结构、toml 与代码的对照；不管代码本身的风格。
> 依据：space-tasks「2026-11-30 兼容与文档纪律设计稿」（规矩 1–5 原文、第 2.1、五、八、十节）；机器检查 `space/scripts/check/check-readme.mjs`、`space/scripts/check/check-toml-reads.mjs`。
> 对账：2026-12-01（#540）

| 项 | 值 |
|---|---|
| 文档编号 | SGX-CON-003 |
| 版本 | 1.5 |
| 日期 | 2026-12-02 |
| 状态 | 现行 |

## 范围

适用于 `docs/`、各目录 `README.md`、`wrangler.toml` 与 workflow 的注释、源码注释、设计稿的现状部分。不适用于账本：`docs/decisions/`、各 `migrations/`、`docs/archive/`。

## 1. 规矩（Gray 2026-11-30 立，原文）

1. 不许默认写兼容层。新旧衔接默认一刀切；确需过渡兼容的，先报 Gray 批，并写明删除条件与时点，到期必删。
2. 旧记录只进归档，不留在现行文件里。注释、配置、设计稿的现状部分只写现在是什么；历史统一去 archive/ 和 decisions/。
3. 删除类改动收尾必须对账：删了什么、哪里已确认干净，一句话留清，不把旧东西原地留着。
4. docs 出新版：在旧版基础上改到位，新版直接放回 docs 替换现行位置，旧版直接扔进归档（archive/），归档文件写清时间（该版的生效与退役日期）；现行目录不再按版本号堆文件。例外只有 decisions/，决策记录是账本本身，保留不动。本条覆盖 2026-11-12 旧规（设计稿按版本分文件、旧版留着不覆盖），旧规作废。
5. 注明出处：规矩与记录引用变更时，写清来自哪个 PR（#号）及其描述的哪一段（或设计稿哪一节），便于日后对账溯源。

## 2. 历史与出处

- 现行文件里的历史叙述直接删，git 历史就是档。
- 进 `docs/archive/` 的只有两种：`docs/` 规范书被替换下来的整份旧版，和不再执行的历史文件（旧迁移、手工运维 SQL）。目录 README 改版不归档。
- 账本（`docs/decisions/`、各 `migrations/`、`docs/archive/`）只追加、不改写。
- 出处：#400 之后写设计稿名 + 节与 PR 号；#300–#400 之间只写 PR 号；#300 之前不追溯。PR 号写真号，不写占位。
- 源码注释：陈述现状的（接口名、行为、表、绑定、调用方）必须与代码一致，写错的随所在 Worker / 目录的改动按现状改或删；历史叙述（「PR 3 起」「2026-11-14 起」「原来叫…」）在下次改动该文件时删。不另开全仓注释清扫；源码注释不进第 9 节的机器检查。

## 3. 归档命名

- 文件名 `<文件名>@<生效日>--<退役日>.<扩展名>`，日期 `YYYY-MM-DD`（CST）；生效日不详时留空（`<文件名>@--<退役日>`）。生效 PR 查不到的写「不详（最早见于 <sha>）」。
- 文件头两行：`归档：生效 <日期>（#PR）— 退役 <日期>（#PR，替换为 <现行路径>）。` 与 `本文件只作历史，不描述现状。`（.md 用 `>` 引用块，.sql 用 `--` 注释）。
- `docs/archive/` 镜像现行目录结构，索引在 `docs/archive/README.md`。

## 4. 四类文件

| 类 | 是什么 | 在哪 |
|---|---|---|
| 规范书 | 跨目录的设计、契约、指南 | `docs/architecture/`、`docs/guides/` |
| 目录自述 | 一个目录现在装了什么、守什么规则 | 各目录的 `README.md` |
| 账本 | 只追加、不改写的记录 | `docs/decisions/`、各 `migrations/`、`docs/archive/` |
| 项目介绍 | 仓库门面：网站是什么、有哪些站、怎么跑起来 | 仓库根 `README.md` / `README.en.md` |

一个事实只写在一处，别处只链接：Worker 的绑定、表、路由只在该 Worker 的 README；UI 骨架只在 `space/web/README.md`、Core 模块骨架只在 `space/workers/README.md`、平台组成与 scripts 只在 `space/README.md`；系统分层与术语只在 `docs/architecture/overview.md`；目录划分只在上一级 README。

## 5. 哪些目录有 README

- 仓库根：`README.md` / `README.en.md`（项目介绍）：不套第 6–7 节的头部与模板，对账义务与其他 README 相同——产品、身份、Worker、文档表随现状改；中英两份同步改。
- 根级目录：`docs/`、`space/`、`tests/`、`space/web/`、`space/workers/`。`.github/` 不放 README：GitHub 仓库主页按 `.github/` > 仓库根 > `docs/` 的优先级取 README，放了会顶掉根目录的项目介绍（#540；space-tasks「2026-11-30 兼容与文档纪律设计稿」第十一节）。CI 与部署的说明在 `docs/guides/operations/deploy.md`。
- 单元目录：`space/workers/<名字>/`、每个 `migrations/`、`docs/archive/`、`.github/actions/`。
- 其他目录不放 README，说明写进上一级 README 的「目录结构」表。新增类别改本节。

## 6. 统一头部

```
# <目录路径或文档名>：<一句话定位>

> 范围：<本文件描述什么、不描述什么>
> 依据：<现状以哪里的代码 / 配置为准，写到文件>
> 对账：<YYYY-MM-DD>（#PR）
```

「对账」是最近一次按代码逐项核过的日期与 PR；单纯改错字不更新。规范书另保留 `docs/README.md` 2.4 的编号、版本、日期、状态四项。

## 7. 模板（小节名与顺序固定；没有内容写「无。」，不删节）

**根级目录 README**（`.github/actions/README.md` 同此）：`## 职责`、`## 目录结构`（表：子目录 / 放什么 / 规则）、`## 约定`、`## 检查`。

**Worker README**：`## 职责`、`## 入口`（表：导出 / 文件 / 做什么 / 调用方）、`## 路由`、`## 绑定`（表：类型 / 名字 / 指向，与 wrangler.toml 一一对应）、`## 钥匙`、`## 数据与迁移`（有 `migrations/` 的含子节 `### 现状表`）、`## 部署`。

**`migrations/README.md`**：头部之后只写三句：本目录是执行账本；已执行的文件不改、不删、不改名；现状表见 `../README.md`「现状表」。

**`docs/archive/README.md`**：`## 职责`、`## 命名与文件头`、`## 索引`（每份归档一行：路径 / 生效 / 退役 / 替换为）。

**规范书**：头部 + 四项；正文 MUST 有 `## 范围`。

## 8. 写法

- 现在时，只写现在是什么。历史词按词组认定，只许出现在账本里：改名、原名、原来、搬自、并入、曾经、以前、已删除、已下线、已退役、不再。清单的增删改本节，并同步 `check-readme.mjs`。
- 每条可核的说法带出处（文件路径，必要时到函数名），不写「见上文」。
- 名字用反引号；表格一行一个对象；不写资源 ID 与密钥值（`wrangler.toml` 本身除外）。
- 链接用相对路径；指向账本的链接写明「历史」。

## 9. 检查

`node space/scripts/check/check-readme.mjs`（CI quality）核：第 5 节的 README 都在、别处没有（`.github/README.md` 单独报原因）；第 6 节头部三项；第 7 节小节名与顺序；第 8 节历史词组（账本不扫）。项目介绍两份只核三个硬事实：`space/web/content/` 下每个子站的 `/<站>/` 都写到；技术栈里的 Worker 数等于 `space/workers/` 下的目录数；`docs/decisions/` 的每个 ADR 编号都写到。

没有豁免：新增或改动的 README 一次达标。

## 10. toml 与代码对照

`node space/scripts/check/check-toml-reads.mjs`（CI quality）核每份 `wrangler.toml`（`space/workers/*/` 与 `space/web/`）：

- 声明的每个变量与绑定（`[vars]`、各类 `binding`、`[[send_email]]` / `[[ratelimits]]` 的 `name`，含 `[env.*]` 下的）在对应代码里有读点：`env.NAME`、`env['NAME']`、从 `env` 解构，或名字写成字符串常量再经 `env[常量]` 取。
- 代码读的 `env.NAME`（全大写）在 toml 里有声明。`space/web/wrangler.toml` 只给 passkey-e2e 预览用，只查上一条。
- grep 查不到而平台侧确实如此的（运行时自带的绑定、普通 Worker secret、只给单测的地址、可选开关），写进 `space/scripts/check/toml-reads-allow.json` 并写明理由；用不上的条目报错。不许放宽检查本身。
- 读不到的声明默认删；要留须报 Gray 批，按规矩 1 写明删除条件与时点。
