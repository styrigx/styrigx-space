# workers/space-core/：站点核心 Worker styrigx-space-core

> 范围：本 Worker 现在的职责、入口、路由、绑定、数据与部署；系统分层见 `docs/architecture/overview.md`，骨架见 `../README.md`。
> 依据：`wrangler.toml`；`src/index.js`、`src/app.js`、`src/gate.js`、`src/router.js`、`src/rpc/space-verifier.js`、`src/core/d1-state.js`、`src/api/space-audit.js`；deploy.yml 的 deploy-space-core。
> 对账：2026-11-30（#532）

## 职责

承接 `styrigx.com/*` 整站请求：验 v6 会话（问账号 Worker）、跑几个主站接口、把账号路径转给账号 Worker，其余回源 Pages。不签发身份、不绑私密值、不绑 KV。

请求流程（`src/app.js`）：
1. 静态资源（`/css/` `/js/` `/fonts/` `/fav/` `/images/`）原样回源，不验会话、不改响应。
2. `POST /api/csp-report`：Report-Only CSP 的违规报告，只记日志、回 204（`src/core/csp-report.js`）。
3. 关口 `src/gate.js`：主站与子站（`SUBSITES`：blog、curio、daymark、music、games、book）按路径前缀验 v6 会话（`src/core/identity-admit.js` 问 `ACCOUNT_VERIFIER.admit`）。
4. 路由 `src/router.js`：本 Worker 的接口 `API_ROUTES`；转发表 `FORWARDING`；其余回源 Pages。

| 接口（`API_ROUTES`） | 去向 |
|---|---|
| `/api/ai` | 验同源、过两档限流（`AI_LIMITER` 每 IP；D1 `attempt_limit` 全站总闸，`src/core/ai-limit.js`），转 `AI_SERVICE` 的 `POST /ask`；GET 转 `GET /models` |
| `/api/find` | 过 `FIND_LIMITER`，转 `AI_SERVICE` 的 `GET /find` |
| `/api/geo` | 本 Worker 直接回 |
| `/api/space-audit` | root 档；账号侧 su / sudo 审计（`ACCOUNT_VERIFIER.auditList`），新的在前最多 50 条 |
| `/api/status` | 转 `STATUS` |

| 转发（`FORWARDING`，经 `ACCOUNT`） |
|---|
| `/api/account`、`/api/prefs`、`/api/avatar`、`/api/profile`、`/api/identity`、`/avatar/` |

## 入口

| 导出 | 文件 | 做什么 | 调用方 |
|---|---|---|---|
| `default` | `src/app.js` | 请求总流程（见「职责」） | `styrigx.com/*` 路由 |
| `SpaceVerifier` | `src/rpc/space-verifier.js` | `admit`、`sudoAdmit`、`auditRoot` 原样转给账号 Worker 的 `AccountVerifier` | styrigx-atlas-core（服务绑定 `SPACE`） |

## 路由

| pattern | 做什么 |
|---|---|
| `styrigx.com/*` | 整站一条通配。更具体的 `styrigx.com/<子站>/api/*` 归 styrigx-atlas-core（`../atlas-core/wrangler.toml`）。部署后 `space/scripts/check/verify-core-routes.mjs` 只读核对正好一条、归本 Worker |

## 绑定

| 类型 | 名字 | 指向 |
|---|---|---|
| 服务 | `ACCOUNT` | styrigx-account / `AccountService` |
| 服务 | `ACCOUNT_VERIFIER` | styrigx-account / `AccountVerifier` |
| 服务 | `STATUS` | styrigx-status |
| 服务 | `AI_SERVICE` | styrigx-ai |
| 限流 | `AI_LIMITER` | 每 IP 每 60 秒 6 次 |
| 限流 | `FIND_LIMITER` | 每 IP 每 60 秒 10 次 |
| D1 | `D1_SPACE` | `styrigx-space-core` |
| 变量 | `SGX_ENV`、`SGX_SITE`、`SGX_ORIGIN`、`SGX_RP_ID` | 值见 `wrangler.toml` `[vars]` |

## 钥匙

无。

## 数据与迁移

D1 `styrigx-space-core`，一个绑定 `D1_SPACE`，读写都经 `src/core/d1-state.js`（只有 `src/core/ai-limit.js` 用）（只读主库，不开 read replication / session API）。表只由迁移建，代码不建表（表不存在就照常报错）。迁移账本在 `migrations/`（见 `migrations/README.md`）：`0001_baseline.sql`、`0002_drop_tempkey.sql`、`0003_drop_legacy.sql`。

### 现状表

| 表 | 用途 |
|---|---|
| `attempt_limit` | 计数与冷却：AI 全站总闸（`realm='ai'`，`src/core/ai-limit.js`） |
| `audit` | 无读写，待删（索引 `audit_ts`）。删除条件：线上 `audit` 的行全部过了 `expires_at`、代码仍无读写，下一批以新迁移 `DROP` |

## 部署

deploy.yml 的 `deploy-space-core`（token `STYRIGX_SPACE_CORE_DEPLOY`）：先 `wrangler d1 migrations apply D1_SPACE --remote`，查记录表 `d1_migrations_core` 三份迁移都在、`attempt_limit` 与 `audit` 在、账本删掉的表都不在；再部署；部署后核对路由。顺序上 ai、监测、账号先于本 Worker，atlas-core 与 Pages 在后。冒烟失败时自动 `wrangler rollback` 到部署前的版本（`space/scripts/deploy/deploy-rollback.mjs`，只换代码，D1 和路由不回滚）。Pages 上没有后端代码，不能靠删路由回滚。
