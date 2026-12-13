# API 契约

| 项 | 值 |
|---|---|
| 文档编号 | SGX-API-001 |
| 版本 | 1.7 |
| 日期 | 2026-12-11 |
| 状态 | 现行（分批落地，进度见第 11 节） |

> 决定见 [ADR-0009](../decisions/ADR-0009-api-contract.md)；域、动作、资源、CLI 保留命令族登记在 [`api-vocabulary.md`](api-vocabulary.md)（SGX-API-002）。出处：space-tasks「2026-12-03 API 契约设计稿」（定稿）。
> 检查：`space/scripts/check/check-error-codes.mjs`、`space/scripts/check/check-api-vocab.mjs`，CI 里以 `--strict` 拦截：有报告即失败。
> 代码优先（SGX-DOC-000 2.2）：本规范定的是各模块要改到的契约；哪个模块已经改到，以第 11 节为准，未改到的模块照代码现状运行。

## 1. 范围与总则

1.1 本规范管 Core 全部模块对外的 HTTP 接口（经网关的 `/api/*`、直达 atlas 的 `/<产品>/api/*`、proxy 的路径）、跨模块的 RPC 入口、CLI 命令和 GUI 的错误文案。各模块各自实现，不抽共享库；一致性靠检查脚本和契约测试（第 10 节）。

1.2 **三种调用形态 GUI / CLI / API**，都是 Core 的客户端，彼此对等、互不调用（ADR-0008 2.1，ADR-0009 定名）：
- **GUI**：页面；
- **CLI**：在终端里敲的命令。「终端」是那个窗口（UI 组件 `#sgx-term`）的名字，界面文案照旧叫终端；调用形态叫 CLI；
- **API**：机器直接调接口，凭证是 token（第 9 节）。

1.3 **版本**：路径里 MUST NOT 带版本号，不做兼容层。契约有破坏性改动时，服务端、GUI、CLI、契约测试 MUST 在同一个 PR 里一起改，同一次部署上线。

1.4 **两种入口一致**：经网关进来的 `/api/*` 和直达 atlas 的 `/<产品>/api/*`，401、403、405、429 等 MUST 回同样的信封和同样的 `common.*` 码。

## 2. 词表与文法

2.1 全站一张词表（SGX-API-002），登记每个域和它的资源。同一个资源词在路径、RPC 方法、事件名、错误码命名空间、CLI 命令里 MUST 写成同一个词。新词 MUST 先登记再使用。

2.2 写法：词一律小写；多词在路径里用连字符，在错误码和 JSON 字段里用下划线；资源用复数名词。

2.3 RPC 方法名是 `动作 + 资源` 的 camelCase（`listLinks`、`revokeDevices`）。

2.4 事件（审计、告警）名是 `<域>.<资源>.<动作的过去式>`（`account.token.issued`）。

## 3. 路径与方法

3.1 路径是 `/<站>/api/<资源>[/<id>][/<动作>]`，主站省去 `/<站>`。

| 方法与路径 | 动作 |
|---|---|
| `GET …/<资源>` | list |
| `GET …/<资源>/<id>` | get |
| `POST …/<资源>` | create |
| `PATCH …/<资源>/<id>` | update |
| `DELETE …/<资源>/<id>` | delete |
| `POST …/<资源>[/<id>]/<动作>` | CRUD 以外的动作（`POST /book/api/uploads/<id>/complete`） |

3.2 子资源 MAY 嵌套一层（`/book/api/books/<id>/progress`）。

3.3 **权限不进路径**：MUST NOT 用 `admin/`、`private/` 这类子路径表达权限。同一个资源只有一条路径，档位由访问表（`ROUTE_ACCESS` 与各产品的访问表）和组权限裁决（SGX-SPEC-004）。

3.4 MUST NOT 用产品名当资源前缀（`/music/api/music-cover`），产品已经在 `/<站>` 里。

3.5 `/api/identity` 是 CLI 保留命令族的服务端入口（第 8 节），`action` 字段值登记在 SGX-API-002 第 5 节。

## 4. 信封与错误码

4.1 **成功**：`{ "ok": true, "data": <对象或数组>, "page"?: { "next_cursor": "<不透明字符串>" | null } }`；`page` 只在 list 接口出现。

4.2 **失败**：`{ "ok": false, "error": { "code": "<ns>.<码>", "detail"?: { … } } }`。`detail` 只放机器可读的补充（`need: "wheel"`、`retry_after_ms`、`field: "title"`），MUST NOT 放给人看的句子。429 和 503 同时带 `Retry-After` 头。

4.3 **不套信封**的响应：文件与图片、音频流（Range）、SSE、proxy 订阅文件、`/healthz`。它们在开始写 body 之前出的错 MUST 回 JSON 信封；SSE 流开始以后出的错发一个 `event: error`，data 是 `{ code, detail? }`。例外：proxy 的规则集路径（`proxy.styrigx.com/:rules`，mihomo 读的规则文件）是文件命名空间，出错是上游原样透传，回纯文本、不套信封；同一主机上 `/s/` 的出错照常套信封（A5，Gray 2026-12-09 定）。

4.4 每个模块一份 `lib/http.js`，导出 `ok(data, { page, headers, status })` 和 `fail(code, detail, headers)`；`fail` 按登记表查状态码，调用方不传状态码。

4.5 **错误码**写作 `<ns>.<snake_case>`，ns 是 SGX-API-002 第 2 节的域，或请求层公共的 `common`。一个码 MUST 只对一个 HTTP 状态。MUST NOT 拼接码，变量放进 `detail`。

4.6 `common.*`（每个模块在自己的登记表里各登记一份，内容完全一致）：

| 码 | 状态 | 码 | 状态 |
|---|---|---|---|
| `common.bad_request` | 400 | `common.unauthorized` | 401 |
| `common.bad_params` | 400 | `common.forbidden` | 403 |
| `common.bad_json` | 400 | `common.rate_limited` | 429 |
| `common.origin_denied` | 403 | `common.busy` | 429 |
| `common.not_found` | 404 | `common.internal` | 500 |
| `common.method_not_allowed` | 405 | `common.upstream` | 502 |
| `common.too_large` | 413 | `common.unavailable` | 503 |
| `common.unsupported_type` | 415 | | |

4.7 业务码挂在自己的域下（`account.permission_denied`、`book.upload_expired`、`ai.no_model`）。

4.8 登记表：每个模块一份 `space/workers/<模块>/src/errors.js`，导出 `ERRORS = { '<码>': <状态> }`。`check-error-codes.mjs` 核对：代码里用到的码都已登记、登记的码都用得到、一码一状态、没有拼接码、各模块的 `common.*` 一致、GUI 文案表覆盖全部码且中英一致。

4.9 结果对象里的 `error` 字段只放登记过的 `<ns>.<码>`（信封的 `error`，以及函数之间、RPC 之间传、最后原样出去的码）。模块内部的失败原因（函数之间、本模块 RPC 回给调用方的、不是登记码的词，如 `cooldown`、`busy`）记在 `reason` 字段，出去前由边界映射成登记码，或作为成功数据里的 `reason` 字段（如代理刷新每个源的结果）（Gray 2026-12-10 定，A7）。

## 5. 分页与排序

5.1 所有 list 接口 MUST 接受 `limit` 和 `cursor`；`limit` 默认 50，上限 200。全集有界而且很小的资源照样实现，一页返回全部，`next_cursor` 为 `null`。

5.2 游标是不透明的 base64url 字符串（内容是「排序键 + id」），由服务端解析；客户端 MUST NOT 自己拼游标。

5.3 排序参数 `?sort=<字段>`，降序加前缀 `-`；只接受接口白名单里的字段，不传时用 SGX-API-002 登记的默认排序。

5.4 不提供 `total`。要总数的单独提供 `GET …/<资源>/count`。

## 6. 时间与 ID

6.1 时间存储一律 UTC 毫秒整数（`INTEGER`，`Date.now()`）；输出一律 ISO 8601 UTC 带毫秒（`2026-12-03T12:34:56.789Z`），字段名以 `_at` 结尾；输入只接受 ISO 8601 字符串。

6.2 只有日期没有时刻的字段是 `YYYY-MM-DD` 字符串，字段名以 `_on` 结尾，不换算时区。daymark 的「一天」按哪个时区切，登记在 SGX-API-002 的 `days` 资源行。

6.3 ID 在 JSON 里一律是字符串；路径里的 `<id>` 与 JSON 里的 `id` 是同一个值。新表用 `TEXT PRIMARY KEY` 加 `crypto.randomUUID()`；旧的整数主键存储不动，输出转字符串，输入按字符串校验后转回整数。

6.4 JSON 字段一律 snake_case。

## 7. GUI

7.1 页面只调 API，不内嵌业务判断；档位、配额、校验以服务端为准，前端只做体验性的预校验。

7.2 「错误码 → 文案」只有一张表，在 Framework 的外壳字符串表 `space/web/data/common/frame/i18n/<语言>.yaml` 的 `errors` 节，按 `<ns>: { <码>: 文案 }` 写，中英两份。查不到的码显示 `common.internal` 的文案，并在控制台打出码。产品页面 MUST NOT 自己写错误文案。

## 8. CLI

8.1 命令照 `<资源> <动作> [参数] [--选项]` 写（`links list`、`tokens revoke <id>`）。

8.2 每条读命令都支持 `--json`，原样输出服务端的信封；人读输出是表格，表头用 JSON 字段名。

8.3 **保留命令族**：身份命令沿用 Linux 名字，不照 8.1 的文法；登记在 SGX-API-002 第 5 节，语义以 ADR-0006 为准。保留族只是名字不照文法，信封与错误码照本规范，错误码挂在 `account` 下。以后新增的身份命令照 Linux 惯例命名并登记进该表。

## 9. API（凭证 token）

只定规范，实现另起一稿。

9.1 携带方式 `Authorization: Bearer sgx_<随机串>`；库里只存 SHA-256 哈希和前 8 位（列表显示用）。

9.2 scope 就是既有组权限的名字（与 `access/groups.js` 的 `permits()` 同一套），不新造权限名。

9.3 判定走 account 的同一条 admit 路径，凭证类型是 `token`；会话按凭证隔离，指向同一个账号主体。

9.4 带 Bearer、不带 cookie 的请求不做同源检查；带 cookie 的照旧检查。

9.5 签发、吊销、每次使用都记审计；签发和吊销经 `AccountAlert` 发 `account.token.issued`、`account.token.revoked`，使用不告警。

## 10. 契约测试与对账

10.1 每个跨 Worker 的 RPC 入口配一条形状断言测试。

10.2 每个 HTTP 接口至少一条单测断言信封外形：成功是 `ok: true` 加 `data`，失败是 `ok: false` 加已登记的 `error.code`。

10.3 各 Worker README 的「路由」一节列出路径、方法、资源词、档位，`check-readme.mjs` 核对它与路由表一致（随 A1–A6 加）。

## 11. 落地进度

每个批次一个 PR，合一个再开下一个；该批次合并时改本表。

| 批次 | 范围 | 状态 |
|---|---|---|
| A0 | 本规范、SGX-API-002、ADR-0009；两个检查脚本以只报告模式进 CI；GUI 文案表 `errors` 节骨架（`common.*`） | #560 |
| A1 | janus：信封、`errors.js`、`common.*`；网关路径对齐词表（`/api/space-audit` 改 `/api/audits`，`find`、`geo`、`status` 保留）；janus README 路由列与 `check-readme.mjs` 规则（§10.3） | #561 |
| A2 | account：信封、错误码、`new_password`；devices 拆成 `/api/devices`，proxy 管理拆成 `/proxy/api/<资源>`；`POST /api/prefs` 改 `PUT`；RPC 改名 `listAudits`、`createAudits`、`admitSudoTickets`（`AccountVerifier`、`JanusVerifier`）；秒改毫秒核实无需迁移（`0005` 那两处已乘 1000，所写的 `account_grant` 表已由 `0011` 删除） | 已完成（#563，merge commit 129906d） |
| A3 | ai：信封、`errors.js`（`common.*` + `ai.*`）、SSE 的 `event: error` 发错误对象；`/api/ai` 拆成 `GET /api/models`、`POST /api/answers`；`/api/find` 结果套信封；模型列表 `canChoose` 改 `can_choose` | #565 |
| A4 | atlas，按产品五个 PR（book → curio → daymark → music → games）：路径、信封、错误码、分页、时间输出。atlas 一份登记表 `src/errors.js`、信封与分页等公用件在 `src/common/`（`http.js`、`page.js`、`time.js`、`route-path.js`），五个产品共用 | book 已完成（#571，merge commit f5724a8）；curio 已完成（#572，merge commit 26aeb3d）；daymark 已完成（#573，merge commit fef25c0）；music 已完成（#574，merge commit fe9c71b）；games 已完成（#576，merge commit 544a780）；games 已随游戏产品删除（2026-12-13），atlas 现为四个产品 |
| A5 | proxy：`/s/` 出错回信封（规则集路径保持纯文本）；`ProxyAdmin` 方法改名（动作 + 资源，资源词取终端 `sub`：sources、nodes、maps、token、key、fp），A2 的 `/proxy/api/` 路径同步改；ProxyAdmin 回登记码（`errors.js`），account 原样转，删 `proxy.rejected` | 已完成（#577，merge commit 235acd5） |
| A6 | status：`/summary` 套信封（资源词 `summary`，单例；只回 `common.*`），网关 `/api/status` 把上游信封与状态码原样转；status 调的 RPC 改名 `AccountJanitor.deleteExpiredUsers`、`AccountAlert.notifySummary`，登记动作 `ping`（不带资源词） | 已完成（#578，merge commit 6587e3c） |
| A7 | 两个检查脚本改为拦截；删 `tests/workers/janus/error-codes.test.mjs`（其中 `json`、`clientIp` 两条并入 `envelope.test.mjs`）；模块内部结果的失败字段 `error` 改名 `reason`，`error` 只留给出去的错误码；atlas 入口兜底改信封（`common.not_found`、`common.internal`）；`CurioReader.query` 改名 `listAlbums`；词表 §1.5 单例、§5 终端命令表 | 已完成（#579，merge commit 81818be） |

前后台分离（[ADR-0010](../decisions/ADR-0010-browse-admin-split.md)）按站接入，同样一站一个 PR；每站 PR 改该站的契约与词表行（use 档描述改成 use 开关规则）。

| 批次 | 范围 | 状态 |
|---|---|---|
| U1 | 日刻（试点）：quotes、collections 加 `use`，删 `visibility`；读接口按登录状态过滤、缓存规则；浏览页写控件搬 /admin；/admin 骨架与入口 | 已完成（#581，4d97aec9） |
| U2 | 奇趣：cats、links 加 `use`，删 `private`；读接口按登录状态过滤、缓存规则；浏览页写控件搬 /admin；/admin/curio（分类 / 收藏）；导入导出搬进 /admin 并接 GUI 通行密钥单次票（v6.5.5 第 17 条，日刻删专题同一个共用件）；导入参数 `?private=0` 改 `?use=1` | 进行中（PR 待回填） |
| U3 | 音乐：music_albums、music_tracks 加 `use`；歌手对访客的显示规则 | 未开始 |
| U4 | 书库：book_items 加 `use`，删 `visibility` | 未开始 |
| U5 | 游戏：games 加 `use`，删 `private` | 取消（2026-12-13 删游戏产品） |
| U6 | blog：接入方式单独定 | 未开始 |
| U7 | 收尾：删 use 用户档、路由表 user 行、`/me` 多余字段；ADR-0007 归档，ADR-0010 取代 ADR-0007 §2.1、§2.4 自此生效 | 未开始 |
