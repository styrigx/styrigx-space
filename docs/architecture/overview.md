# 系统总览

| 项 | 值 |
|---|---|
| 文档编号 | SGX-ARCH-001 |
| 版本 | 3.3 |
| 日期 | 2026-12-12 |
| 状态 | 现行 |

## 1. 范围

本文描述 `styrigx.com` 的分层与术语和运行时结构：一次请求经过哪些组件、每个 Worker 管什么、身份怎样判定、前端代码怎样分层，以及 CI 守住的边界规则。目录结构见 SGX-ARCH-002；分层与术语的决定见 [ADR-0008](../decisions/ADR-0008-layers-and-terms.md)；身份的设计见 [ADR-0006](../decisions/ADR-0006-identity-v6.md)、[ADR-0007](../decisions/ADR-0007-groups-use-manage.md)（历史）；每条路由的档见 SGX-SPEC-004（[`v6-route-inventory.md`](v6-route-inventory.md)）；每个 Worker 的路由、绑定、表见 `space/workers/<名字>/README.md`。

## 2. 模型

2.1 主站（`/`）相当于操作系统的桌面与系统设置；子站 `/blog/`、`/curio/`、`/daymark/`、`/music/`、`/book/` 相当于其中的应用（`space/workers/janus/src/gate.js` `SUBSITES`）。页面与静态文件对所有人公开、内容相同；要身份的只有部件与接口，按组授权。

2.2 **一个签发者**。身份只由账号 Worker `styrigx-account` 签发与管理：用户（`root` uid 0；站长 `styrigx` uid 1000；v6.5.5 起没有普通用户与临时用户）、组、密码、通行密钥、会话与身份栈（su / sudo / exit / idle / lock）、救援会话（`space/workers/account/README.md`「职责」）。站点核心 `styrigx-janus` 不签发身份、不读账号库，只经服务绑定 `ACCOUNT_VERIFIER` 调 `admit()` 问「这个会话能不能走这条路由」。

2.3 **权限 = 组**。每条路由一档：`public` / 组名 / `root`（v6.5.5 起 `user` 档删除）；对自己会话、凭据的操作按「本人」（`selfActions`，档仍 `public`，不是档）；webmaster 只指站长这个身份，不是档（v6.5 权限设计稿 v6.5.4 第 26、28 条）；路由行另可声明 `switch: '<产品>.<变量>'`（权限变量，也不是档）；未列入一律拒（fail closed）。档登记在 `space/workers/account/src/access/route-access.js` `ROUTE_ACCESS`，判断全站只有一处：`space/workers/account/src/access/groups.js` `permits()`。组：特殊组 `wheel`、`sudoers`、`console`（控制台 / Admin Panel：只是进 /admin 的资格，/admin 按它拦）；产品组每个产品只有 `<产品>-manage`（管它的内容、看它的私密行），产品为 music、curio、daymark、status、ai、book，另有 `site-manage`（站点设置），共 10 个组；use 组在 v6.5.5 删除，旧组名一律不认。对访客开放到什么程度由 15 个权限变量定（`space/workers/account/src/access/switch-defs.js`，值在账号库 `account_group_switches`）：变量开 = 访客能用（私密行照样过滤），关 = 只有该 manage 组成员能用、访客 404；子变量的实际值 = 子 && 父；终端 `switch` 拨动，每次记审计 `switch-set`（v6.5 权限设计稿 第 29–40 条）。

2.4 **唯一状态源**。是否已登录，只由账号 Worker 签发的会话 cookie `sgx-session`（不透明随机令牌，HttpOnly、Secure、SameSite=Lax、Path=/；库里存令牌的 SHA-256，`space/workers/account/src/identity/stack.js`）决定。前端看到的只有两样显示用的东西：站点核心注入的 `<html data-sgx-lock-session="valid|locked">`，和随会话写的非 HttpOnly 标记 `sgx-id=1`；服务端从不读 `sgx-id`。任何页面 MUST NOT 用 sessionStorage、localStorage、前端内存或标签页状态另做判断（`space/scripts/check/check-layers.mjs` 规则 7–9）。

2.5 **分层与术语**（[ADR-0008](../decisions/ADR-0008-layers-and-terms.md)）。总准则：API 是内核；规则由后端裁决；GUI、CLI、API 三种调用形态都是 API 的客户端，彼此对等、互不调用（定名见 [ADR-0009](../decisions/ADR-0009-api-contract.md)：CLI 是在终端里敲命令的形态，终端是窗口的名字；API 的凭证是 token）。接口契约见 [SGX-API-001](api-contract.md)。

| 词 | 指什么 | 部署 |
|---|---|---|
| Platform | 整个网站（UI 加 Core），平台名暂用 Space | — |
| UI | 只分两层：Framework 在下，Product UI 在上 | Pages 项目 `styrigx-space` |
| Framework | 框架通用层：外壳（顶栏、终端、AI 窗）、通用部件、通用设计，以及首页（`/`）与状态页 | `space/web` 的 `common/` 与根模板 |
| Product UI | 各产品的界面：blog、curio、daymark、music、book | `space/web` 的 `<产品>/` |
| Core | 一个统一的层，就是全部 Worker；每个 Worker 是其中平级的独立模块，Core 内部不再分层 | `space/workers/<名字>/` |
| Service | UI 与 Core 协作提供的东西（如账号服务 = account 的 API + 账号页面 + 终端账号命令），不是一层 | — |
| 存储 | D1、R2、KV、Vectorize、Secrets Store，在 Core 之下，各模块经 bindings 访问 | — |

首页与状态页归 Framework 的判据：归 Product UI 的是某个具体产品的界面；首页是整站门面与外壳宿主，状态页是平台运维面，都是平台自有页面。

2.6 **Core 内的角色**（角色不是层）：裁决（`account`：分档判定 `ROUTE_ACCESS` + `permits()`）、接入（`janus`：整站入口与关口）、领域（`atlas`、`ai`、`proxy`、`status`）。见第 4 节「角色」列。

2.7 **内核调用不是必选项**。完全不调内核 API 的只有两样：静态资源原样回源、客户端的表现状态（主题、语言、布局等外观偏好）。

2.8 **接入角色的边界**。站点核心对 UI 产物只盖章与守门，不写内容，只做四件事：剥掉 `<html>` 上伪造的会话标记；注入 `data-sgx-lock-session`；加安全头与 CSP（第 10 节）；把 `/en/…`、`/<站>/en/…` 回成该站自己的 404 页（`space/workers/janus/src/gate.js`、`app.js`）。新增第五件要先改本条。

2.9 **存储纪律**：
- 一张表、一个桶前缀、一个 KV 键前缀只有一个主人；别的模块要用，走主人的 API 或 RPC。
- 同库同桶靠前缀分域：atlas 一库一桶五个产品，表前缀与桶前缀分域（如 `book_` 表、`book/` 键）；全站搜索索引 KV（站点核心不绑）由 ai、atlas、CI 按前缀分写：`site:<站>`、`ai:models`、`ai:recall:<站>`，一个前缀一个写入者。
- 结构只经 `migrations/` 建，已执行的迁移不改。
- 接入角色只存自己的计数与限流：站点核心的 D1 只有 `attempt_limit`（AI 全站总闸），不碰业务数据。

## 3. 请求路径

```
浏览器
  │  https://styrigx.com/*
  ▼
styrigx-janus（路由 styrigx.com/*，space/workers/janus/src/handler.js）
  ├─ 第一步：剥掉全部入站 x-styrigx-* / x-sgx-* 头
  ├─ 静态资源（/css/ /js/ /fonts/ /fav/ /images/、子站静态后缀）→ 原样回源 Pages
  ├─ POST /api/csp-report → 只记日志，204
  ├─ 子站页面 /blog/ /curio/ /daymark/ /music/ /book/ → handleSubsite ┐
  ├─ 主站页面 → onRequest                                                 ├─ 同一个放行函数 admit（gate.js）
  │     页面：公开，注入 data-sgx-lock-session、private no-store → 回源 Pages ┘
  └─ /api/*
       ├─ gate.js ROUTE_ACCESS 的公开条目 → 放行；其余带 sgx-session 问 ACCOUNT_VERIFIER.admit：
       │     够档 → 放行；有身份但档不够 → 403 forbidden；没有身份 → 401
       ├─ FORWARDING（/api/devices /proxy/api/ /api/prefs /api/avatar /api/profile /api/identity、/avatar/）
       │     → 服务绑定 ACCOUNT（AccountService）→ styrigx-account
       └─ API_ROUTES（router.js）
             /api/answers、/api/models → AI_SERVICE → styrigx-ai（SSE 原样流回）
             /api/find → AI_SERVICE → styrigx-ai GET /find
             /api/status → STATUS → styrigx-status GET /summary
             /api/geo、/api/audits → 本 Worker

styrigx.com/<产品>/api/*（curio daymark music book）
  → styrigx-atlas；门经服务绑定 JANUS（JanusVerifier.admit）→ 站点核心 → ACCOUNT_VERIFIER.admit
proxy.styrigx.com → styrigx-proxy（自定义域名，不经站点核心）
```

3.1 Cloudflare 按最具体的路由匹配：`styrigx.com/<产品>/api/*` 的五条归 `styrigx-atlas`（`space/workers/atlas/wrangler.toml`），其余 `styrigx.com/*` 都归站点核心。不带 `*` 的路由遇到查询串不命中，所以站点核心 MUST 使用整站通配路由（`space/scripts/lib/cf-routes.mjs` 按线上实测建模，`space/scripts/check/check-worker-routes.mjs` 在 CI 核对，部署后 `space/scripts/check/verify-core-routes.mjs` 只读核对）。

3.2 Pages 项目 `styrigx-space` 只放静态文件，生产环境 MUST NOT 持有任何变量、绑定或钥匙（`space/web/wrangler.toml` 只有给 passkey-e2e 预览的 `[env.preview]`）。

3.3 账号 Worker MUST NOT 有路由（`check-layers.mjs` 规则 17）；它的路径归站点核心，经转发表 `space/workers/janus/src/router.js` `FORWARDING` 进入。

## 4. Worker 分工

| Worker | 角色 | 管什么 | 进入方式 |
|---|---|---|---|
| `styrigx-janus` | 接入 | 整站入口：剥头、页面会话标记、访问表、接口路由与转发、AI 两档限流、关键词搜索转发、`/api/geo`、root 审计卡 `/api/audits`、安全响应头、CSP 报告；不签发身份、不绑私密值 | 路由 `styrigx.com/*`；命名入口 `JanusVerifier`（atlas 的 `JANUS`） |
| `styrigx-account` | 裁决 | 全站唯一身份签发者：用户、组、密码 / 通行密钥、会话与身份栈、救援、身份审计；设备会话、头像、个人资料、设置云同步；代理订阅管理转发；邮件提醒 | 服务绑定 `ACCOUNT`（`AccountService`）、`ACCOUNT_VERIFIER`（`AccountVerifier`）；`JOB_ACCOUNT`（`AccountJanitor`）、`ALERT`（`AccountAlert`） |
| `styrigx-ai` | 领域 | 站内对话：召回（奇趣只读查询 + 今日一句 + Vectorize 语义 + 关键词）+ 模型流式回答；关键词搜索；语义索引同步 | 服务绑定 `AI_SERVICE`（janus、status）、`JOB_AI`（status） |
| `styrigx-status` | 领域 | 站点监测（每分钟）、Cloudflare 用量与额度、每小时任务（`JOB_ATLAS`、`JOB_AI`）、每日任务（`JOB_ACCOUNT` 删到期满 30 天的用户）、故障与任务失败交给 `ALERT` 发邮件 | 服务绑定 `STATUS`；Cron `* * * * *`、`41 * * * *` |
| `styrigx-atlas` | 领域 | 内容接口：奇趣、音乐、日刻、书库的 `/<产品>/api/*`；全站搜索索引重建 | 路由 `styrigx.com/{curio,daymark,music,book}/api/*`；命名入口 `CurioReader` / `DaymarkReader`（ai）、`HourlyJob`（status） |
| `styrigx-proxy` | 领域 | 规则集加速反代 + 代理订阅（`/s/<令牌>/<来源名>`，age 加密；管理只经命名入口 `ProxyAdmin`） | 自定义域名 `proxy.styrigx.com`；account 的 `PROXY` |

资源名与 Secret 名见 SGX-OPS-002；每个 Worker 的细节见 `space/workers/<名字>/README.md`。

## 5. 站点核心的内部结构

| 层 | 位置 | 职责 |
|---|---|---|
| 入口 | `src/index.js` → `src/app.js`、`src/rpc/janus-verifier.js` | 只接线；`JanusVerifier` 的 `admit` / `admitSudoTickets` / `createAudits` 原样转给账号 Worker |
| 路由 | `src/router.js` | `API_ROUTES`、`FORWARDING`、回源 |
| 关口 | `src/gate.js` | 访问表 `ROUTE_ACCESS` 与放行函数 `admit`：主站 `onRequest`、子站 `handleSubsite` 共用；页面注入会话标记 |
| 接口 | `src/api/*.js` | 一个接口一个文件：`ai`、`find`、`geo`、`audits`、`status` |
| 业务 | `src/core/` | 问账号 Worker（`identity-admit.js`）、AI 结论头（`conclusion.js`）、剥头与客户端上下文（`forward.js`、`lock-identity.js`）、限流（`ai-limit.js`、`find-limit.js`、`d1-state.js`）、CSP 报告 |
| 通用件 | `src/lib/` | cookies、http、security-headers、csp-hashes |

5.1 依赖 MUST 沿 `index → app/rpc → router → gate → api → core → lib` 单向进行，可以跳层，不可反向。这是 Core 模块的纪律之一（另一条是禁止跨 Worker import，规则 14、15）；Worker 内部方向不进 CI，靠评审守住。目录与文件的摆法只是推荐，见 `space/workers/README.md`。

5.2 关口规则（`src/gate.js`）：
- 页面与静态文件一律公开，HTML 注入 `<html data-sgx-lock-session="valid|locked">`（v6 会话有效为 valid，`admit/identity-admit.js` `newSessionSignedIn`；两态内容相同），带 `Cache-Control: private, no-store`。
- `/api/*` 只有访问表里逐条写出的「方法 + 路径」公开（`POST /api/identity`、`GET /api/geo`、`GET /api/profile`、`GET /api/find`）；其余问账号 Worker，没有身份回 401 JSON，有身份但档不够回 403 `forbidden`（fail closed，精确匹配，从不按前缀）。表在 `tests/workers/janus/route-access.test.mjs` 里整张快照。
- 旧英文前缀 `/en/…`、`/<站>/en/…` 回该站自己的 404 页，状态 404、不跳转。

## 6. 前端分层

> 前端的目录分组、落点、依赖规矩和检查规则只写在 UI 骨架契约 [`space/web/README.md`](../../space/web/README.md)，本节不重复。

6.1 位置与分组：Framework 的前端代码在 `space/web/assets/common/js/`，库按功能分组，外壳在 `frame/` 下；Product UI 的 JS 在 `space/web/assets/<产品>/js/`（`space/web/README.md`「骨架」「`assets/common/js/` 分组」）。

6.2 依赖规矩与检查：Framework 不依赖 Product UI、Product UI 之间不互相引用、common 的库不依赖 `frame/`，以及规则 1–9（分组方向、基础层不含鉴权、会话 cookie 与登录状态不进前端存储）——见 `space/web/README.md` 「约定」「检查」，由 `space/scripts/check/check-layers.mjs` 规则 1–9、23–28 执行，CI 必过。

6.3 身份在前端只有一个判断点：终端身份 `frame/term/core/who.js`，由服务端 `POST /api/identity` `{ action: 'whoami' }` 回答；会话守卫 `auth/guard.js` 在页面标记为 valid 时绑自动回锁（回到前台再问 whoami，身份没了就重载）。

6.4 打包：所有入口在 `layouts/partials/common/js-batch.html` 里一次 `js.Batch`（esbuild ESM + 代码分割）；首帧前必须执行的主题、语言、布局、提示符脚本是 `<head>` 里的同步内联脚本，其 sha256 进 CSP（`space/scripts/gen/gen-csp.mjs`）。

## 7. Worker 边界（`space/scripts/check/check-layers.mjs`，CI 必过）

本节只列 Worker 相关规则 14–22；前端规则 1–9 与 UI 骨架规则 23–28 见 `space/web/README.md` 「检查」。

| 规则 | 要求 |
|---|---|
| 14 | 每个 Worker MUST 只相对 import 自己目录下的文件；非相对 import 只认 `cloudflare:workers` |
| 15 | MUST NOT 存在 `space/workers/shared` |
| 16 | 站点核心源码（去注释）MUST NOT 出现账号鉴权标识（完整列表见脚本 `GATEWAY_ACCOUNT_AUTH_RE`） |
| 17 | 账号 Worker 的 `wrangler.toml` MUST NOT 有路由 |
| 18–21 | Core 模块的必需文件与防回退：无 `functions/`、`_kernel/`；`main = "src/index.js"`；有 `README.md`；`package.json` 有 `name` |
| 22 | 退役名单 `space/scripts/check/retired-names.json` 里的账号旧名 MUST NOT 出现在账号 Worker 与账号前端（含注释） |

## 8. 身份在 Worker 之间怎么传

8.1 站点核心只传方法、路径和 Cookie 头，判断在账号 Worker：`ACCOUNT_VERIFIER.admit(cookie, method, pathname, { action? })` 回 `{ allowed, uid, root, rescue, action, … }`，站点核心只认 `allowed === true` 且有 uid（`space/workers/janus/src/admit/identity-admit.js` `normalizeAdmit`）。绑定缺失、RPC 出错、回答看不懂一律不放行。账号 Worker 不调站点核心。

8.2 HTTP 下游收到的头。站点核心在 fetch 第一步 MUST 剥掉全部入站 `x-styrigx-*`、`x-sgx-*` 头，再只写下表的值，没有就不写：

| 头 | 值 | 写给 |
|---|---|---|
| `X-Styrigx-Client-Address` / `-Country` / `-City` | CF-Connecting-IP、`request.cf` 的国家城市 | `styrigx-account`（`FORWARDING` 转发，`forward.js`） |
| `X-Styrigx-Account-Session` | `1` | `styrigx-ai`：只在 v6 身份够 `POST /api/answers` 的 action `private`（`ai-manage`）时写，决定私密召回与能不能切模型（`admit/conclusion.js`） |

账号 Worker 收到转发后自己从 `sgx-session` 判身份；`styrigx-status` 收到的请求不带身份头。

8.3 RPC 下游（atlas）调 `JanusVerifier`：`admit(cookie, method, pathname, { action })`（路由档，或读接口的 action `private` / `manage`，`space/workers/atlas/src/common/visibility.js`）、`admitSudoTickets(cookie, ticket, method, pathname)`（一次性 sudo 票核销，票只绑方法 + 路径）、`createAudits(cookie, command, address)`（root 特权操作留痕）。三者都原样转给账号 Worker。

## 9. 一致性规则

9.1 主站与子站的任意页面 MUST 对所有人返回同一份内容；没有够档的身份时，要身份的部件（各产品的私密行与管理入口）与接口不可用，它们 MUST 由服务端拒绝（401 / 403）；挂权限变量的部件（AI `ai.ask`、听歌 `music.listen`、状态页监控卡 `status.summary` 等）变量关时服务端对访客回 404（同不存在，不出锁卡），前端按账号身份端点 / 各产品 `/me` 报的变量藏入口，只是外观。

9.2 会话有效时，各站的部件与接口按身份的组直接可用；新标签页、刷新不要求重新登录。

9.3 同一浏览器同一时刻各站看到的是同一个身份（同一个 `sgx-session` cookie，同一个账号 Worker 判定）。

9.4 会话时长由账号 Worker 决定（`space/workers/account/src/identity/session.js` `SESSION_TTL_MS`：站长层 30 天滑动续期、root 层上限 1 小时并 15 分钟空闲弹回、救援 15 分钟）；站点核心与子站只问、不延长。

## 10. 安全响应头

10.1 值在 `space/workers/janus/src/lib/security-headers.js`；账号 Worker 有一份同值副本 `space/workers/account/src/lib/security-headers.js`（单测核对）。Pages 静态文件的同一套头写在 `space/web/static/_headers`，由 `gen-csp.mjs` 生成。

10.2 强制 CSP 只含 `frame-ancestors`、`object-src`、`base-uri`、`form-action`；完整 CSP 以 `Content-Security-Policy-Report-Only` 下发，报告送 `POST /api/csp-report`（`csp-report.js`：只 `console.log`，回 204，正文超 16 KB 丢弃，一次最多记 5 条）。

10.3 子站页面经站点核心代理时只补 HSTS、nosniff、`X-Frame-Options`、Referrer-Policy 和最小强制 CSP；不加 Report-Only。

10.4 例外：书库阅读器 `/book/read/`、`/book/zh/read/` 用自己的一套（`bookReaderHeaderList()`）：强制 CSP 在 10.2 的四条之外加 `script-src 'self' <全站内联脚本哈希>`（不含 `blob:`、`unsafe-*`），挡住 foliate-js 渲染进 `blob:` iframe 的 EPUB 章节脚本；Report-Only 是阅读器自己那条（`frame-src blob:`、`worker-src 'self'` 等），不继承主站。网关 `applyBookReaderHeaders` 一律覆盖，`_headers` 由 `gen-csp.mjs` 生成同值的特例规则（先 `!` 去掉 `/*` 的两条 CSP 再写），单测核对两处逐字相同。内联脚本哈希由 `gen-csp.mjs` 从整棵构建产物（主站 + 各子站）取并集。设计稿 space-tasks「2026-12-01 书库阅读器 CSP 设计稿」。

10.5 CSP 是 UI 与 Core 之间唯一认可的双向依赖：头的值源在 Core（`space/workers/janus/src/lib/security-headers.js`），生成 Pages 的 `_headers`（Core → UI）；内联脚本哈希源在 UI 构建产物，生成 `space/workers/janus/src/lib/csp-hashes.js` 与账号 Worker 的同名副本（UI → Core）。两个方向都只经 `space/scripts/gen/gen-csp.mjs`，`--check` 防漂移，不许手改。
