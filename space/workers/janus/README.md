# space/workers/janus/：站点核心 Worker styrigx-janus

> 范围：本 Worker 现在的职责、入口、路由、绑定、数据与部署；系统分层见 `docs/architecture/overview.md`，骨架见 `../README.md`。
> 依据：`wrangler.toml`；`src/index.js`、`src/handler.js`、`src/gate.js`、`src/lib/admin-next.js`、`src/router.js`、`src/rpc/janus-verifier.js`、`src/d1-state.js`、`src/http/audits.js`、`src/lib/http.js`、`src/errors.js`；deploy.yml 的 deploy-janus。
> 对账：2026-12-12（v6.5 权限设计稿 v6.5.4，`feat/perm-console-groups`）

## 职责

承接 `styrigx.com/*` 整站请求：验 v6 会话（问账号 Worker）、跑几个主站接口、把账号路径转给账号 Worker，其余回源 Pages。不签发身份、不绑私密值、不绑 KV。

请求流程（`src/handler.js`）：
1. 静态资源（`/css/` `/js/` `/fonts/` `/fav/` `/images/`）原样回源，不验会话、不改响应。
2. `POST /api/csp-report`：Report-Only CSP 的违规报告，只记日志、回 204（`src/csp-report.js`）。
3. 关口 `src/gate.js`：主站与子站（`SUBSITES`：blog、curio、daymark、music、book）按路径前缀验 v6 会话（`src/admit/identity-admit.js` 问 `ACCOUNT_VERIFIER.admit`）。
4. 路由 `src/router.js`：本 Worker 的接口 `API_ROUTES`；转发表 `FORWARDING`；其余回源 Pages。

| 接口（`API_ROUTES`） | 去向 |
|---|---|
| `/api/answers` | POST：验同源、过两档限流（`AI_LIMITER` 每 IP；D1 `attempt_limit` 全站总闸，`src/limit/ai-limit.js`），转 `AI_SERVICE` 的 `POST /ask`（`src/http/answers.js`） |
| `/api/models` | GET：转 `AI_SERVICE` 的 `GET /models`，不计限流（`src/http/models.js`） |
| `/api/find` | 过 `FIND_LIMITER`，转 `AI_SERVICE` 的 `GET /find` |
| `/api/geo` | 本 Worker 直接回 |
| `/api/audits` | root 档；账号侧 su / sudo 审计（`ACCOUNT_VERIFIER.listAudits`），新的在前最多 50 条 |
| `/api/status` | 转 `STATUS` |

响应外形（SGX-API-001 §4，API 契约 A1）：本 Worker 自己产出的 JSON 一律套信封——成功 `{ ok: true, data }`，失败 `{ ok: false, error: { code, detail? } }`，经 `src/lib/http.js` 的 `ok` / `fail` 写；错误码登记在 `src/errors.js`（现在只有 `common.*`，`fail` 按它查状态码，429 / 503 带 `Retry-After`）。关口的 401 / 403、路由表的 404 / 405、转发失败的 502 / 503 也是这样。转发和透传上游的响应原样回：账号路径（A2 起账号 Worker 也回信封）、`/api/answers` 的 SSE 与 `/api/models` 的模型列表（A3 起 styrigx-ai 回信封）、`/api/find` 的结果（A3 起信封）、`/api/status` 的监测数据（A6 起 styrigx-status 回信封，状态码一并原样转）。

| 转发（`FORWARDING`，经 `ACCOUNT`） |
|---|
| `/api/devices`、`/proxy/api/`（前缀）、`/api/prefs`、`/api/avatar`、`/api/profile`、`/api/identity`、`/api/console`、`/avatar/` |

## 入口

| 导出 | 文件 | 做什么 | 调用方 |
|---|---|---|---|
| `default` | `src/handler.js` | 请求总流程（见「职责」） | `styrigx.com/*` 路由 |
| `JanusVerifier` | `src/rpc/janus-verifier.js` | `admit`、`admitSudoTickets`、`createAudits` 原样转给账号 Worker 的 `AccountVerifier` | styrigx-atlas（服务绑定 `JANUS`） |

## 路由

| pattern | 做什么 |
|---|---|
| `styrigx.com/*` | 整站一条通配。更具体的 `styrigx.com/<子站>/api/*` 归 styrigx-atlas（`../atlas/wrangler.toml`）。部署后 `space/scripts/check/verify-core-routes.mjs` 只读核对正好一条、归本 Worker |

/admin 守卫（`src/gate.js` `adminPage`；管理页页面不进账号路由表，守卫只在这里）。管理页 = `isAdminPath`：按 `normPath` 归一后第一段是 `admin`，或 `zh/admin`；登录页 = `isAdminLoginPath`：`/admin/login(/)`、`/zh/admin/login(/)`。旧 `/en/admin/…` 先被 `retiredEnSitePrefix` 截成 404，不进守卫。身份用两问：ADMIN_PROBE `GET /api/console`（`console` 组或 root，v6.5.4 第 5、5b 条），不过再问 PAGE_PROBE（有没有非救援身份）。

| 身份 | 管理页（登录页以外） | 登录页 |
|---|---|---|
| `console` 组 / root | 回源，注入 `valid` | 302 → `safeAdminNext(next)`，不合格回同语言 `/admin/` |
| 有身份、不在 `console` | 404 页，不带 `Location` | 404 页，不带 `Location` |
| 没有身份（没 cookie / 过期 / 坏令牌 / 救援会话 / 账号 Worker 出错） | GET、HEAD：302 → 同语言登录页 `?next=<原 pathname + 查询串>`，不回源；其他方法回源、注入 `locked` | 回源，注入 `locked` |

- 302 由网关自己回：`Location` 只写站内路径，`Cache-Control: private, no-store`，安全头同主站其他响应（`applyMainSiteHeaders`）。
- `next` 只在这里校验（`src/lib/admin-next.js` `safeAdminNext`，`gate.js` 转出）：可打印 ASCII、≤ 2048 字符、不含 `\` 与 `#`、不以 `//` 开头；路径整串匹配 `^/(?:zh/)?admin(?:/[A-Za-z0-9._~-]+)*/?$`，没有 `.` / `..` 段，不是登录页本身；查询串原样。前端不解析 `next`。
- 依据：space-tasks「管理页GUI登录设计稿」§十二（v1.2）12.3、12.4、12.8、12.9；单测 `tests/workers/janus/admin-gate.test.mjs`、`admin-next.test.mjs`。

本 Worker 自己的接口（`API_ROUTES`）。档位取自账号 Worker 访问表 `ROUTE_ACCESS` 里 `worker: 'janus'` 的行，资源词登记在 `docs/architecture/api-vocabulary.md`；`space/scripts/check/check-readme.mjs` 核对本表与 `ROUTE_ACCESS` 一致（SGX-API-001 §10.3）。

| 方法 | 路径 | 资源 | 档位 |
|---|---|---|---|
| POST | `/api/answers` | `answers` | `public` |
| GET | `/api/models` | `models` | `public` |
| GET | `/api/find` | `find` | `public` |
| GET | `/api/geo` | `geo` | `public` |
| GET | `/api/status` | `status` | `public` |
| GET | `/api/audits` | `audits` | `root` |

`/api/answers`、`/api/models`、`/api/status` 档是 `public`，另挂权限变量（v6.5.5 第 32、36 条；`ROUTE_ACCESS` 行的 `switch`）：`ai.ask`、`ai.models`（父 `ai.ask`）、`status.summary`。网关访问表把它们记作 `switch`：带不带会话都问账号 Worker，变量关且调用者不是该 manage 组成员 → 404（不出锁卡、不回 401 / 403）；账号 Worker 出错 → 404（fail closed）。AI 私密召回与切模型仍只给 `ai-manage`（`actions.private`）。

## 绑定

| 类型 | 名字 | 指向 |
|---|---|---|
| 服务 | `ACCOUNT` | styrigx-account / `AccountService` |
| 服务 | `ACCOUNT_VERIFIER` | styrigx-account / `AccountVerifier` |
| 服务 | `STATUS` | styrigx-status |
| 服务 | `AI_SERVICE` | styrigx-ai |
| 限流 | `AI_LIMITER` | 每 IP 每 60 秒 6 次 |
| 限流 | `FIND_LIMITER` | 每 IP 每 60 秒 10 次 |
| D1 | `D1_JANUS` | `styrigx-janus` |
| 变量 | `SGX_ENV`、`SGX_SITE` | 值见 `wrangler.toml` `[vars]` |

## 钥匙

无。

## 数据与迁移

D1 `styrigx-janus`（2026-12-02 由旧库迁来），一个绑定 `D1_JANUS`，读写都经 `src/d1-state.js`（只有 `src/limit/ai-limit.js` 用）（只读主库，不开 read replication / session API）。表只由迁移建，代码不建表（表不存在就照常报错）。迁移账本在 `migrations/`（见 `migrations/README.md`）：`0001_baseline.sql`、`0002_drop_tempkey.sql`、`0003_drop_legacy.sql`、`0004_drop_audit.sql`。

### 现状表

| 表 | 用途 |
|---|---|
| `attempt_limit` | 计数与冷却：AI 全站总闸（`realm='ai'`，`src/limit/ai-limit.js`） |

## 部署

deploy.yml 的 `deploy-janus`（token `STYRIGX_JANUS_DEPLOY`）：先 `wrangler d1 migrations apply D1_JANUS --remote`，查记录表 `d1_migrations_core` 四份迁移都在、`attempt_limit` 在、账本删掉的表都不在；再部署；部署后核对路由。顺序上 ai、监测、账号先于本 Worker，atlas 与 Pages 在后。冒烟失败时自动 `wrangler rollback` 到部署前的版本（`space/scripts/deploy/deploy-rollback.mjs`，只换代码，D1 和路由不回滚）。Pages 上没有后端代码，不能靠删路由回滚。
