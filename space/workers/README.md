# space/workers/：Core 模块（Cloudflare Workers）骨架约定

> 范围：`space/workers/`（Core 层，ADR-0008）下各 Worker 共用的推荐骨架、依赖纪律、防回退规则与新增步骤；各 Worker 自己的路由、绑定、数据写在 `space/workers/<名字>/README.md`，分层与术语写在 `docs/architecture/overview.md`；UI 不在这里（见 `space/README.md`）。
> 依据：各 `space/workers/<名字>/` 的实际目录与 `wrangler.toml`；`space/scripts/check/check-layers.mjs`（规则 14–21）、`space/scripts/check/check-worker-routes.mjs`、`space/scripts/check/check-toml-reads.mjs`。
> 对账：2026-12-02（#546）

## 职责

一个 Worker 一个子目录，目录名 = Cloudflare 上的 Worker 名去掉 `styrigx-` 前缀（`space/workers/janus/` ↔ `styrigx-janus`）。每个 Worker 是 Core 里平级的独立模块，在 Core 内承担一个角色：裁决（`account`）、接入（`janus`）、领域（`atlas`、`ai`、`proxy`、`status`），见 `docs/architecture/overview.md` 2.6。本文件是 Core 模块骨架约定的唯一出处，分两部分：**纪律**（必须守）与**推荐形状**（新模块照它起步，已有模块不强求对齐）。

## 目录结构

| 目录 | Worker | 结构 |
|---|---|---|
| `janus/` | `styrigx-janus` | 全量骨架：`index.js` / `handler.js` / `router.js` / `gate.js` / `forward.js` / `csp-report.js` / `d1-state.js` + `http/` `rpc/` `admit/` `limit/` `lib/`；`migrations/` |
| `account/` | `styrigx-account` | 全量骨架：`index.js` / `handler.js` / `router.js` / `gate.js` / `secrets.js` / `config.js` + `http/`（`http/account/` 按入口分文件）`rpc/` `lib/`，功能目录 `identity/` `access/` `users/` `audit/` `alert/` `rescue/`；`migrations/` |
| `ai/` | `styrigx-ai` | `index.js` / `handler.js` / `router.js` + `http/` `rpc/` `lib/`，功能目录 `vector/` `recall/` `model/`；没有关口（只经服务绑定进来） |
| `proxy/` | `styrigx-proxy` | `index.js` / `handler.js` / `router.js` / `secrets.js` + `http/` `rpc/` `sources/`（一个来源一个文件）`sub/` `lib/`；没有关口；`migrations/` |
| `atlas/` | `styrigx-atlas` | `index.js` / `app.js`（按 `/curio/api/*`、`/daymark/api/*`、`/music/api/*`、`/games/api/*`、`/book/api/*` 前缀分流）+ `rpc/`；各产品代码在 `src/<产品>/`（各自的 `routes.js`、`api/`，`_` 开头的是接口共用模块），共用件在 `src/common/`；`migrations/` |
| `status/` | `styrigx-status` | `index.js` 与顶层模块（`monitor.js`、`quota.js`、`targets.js`、`usage.js`、`hourly.js`、`daily.js`、`alert.js`）；读 Secrets Store 不经 `secrets.js`；`migrations/` |

各 Worker 的现行摆法都有效：status 的 `index.js` + 顶层模块、atlas 的 `src/<产品>/` 都合约定。

## 约定

### 推荐骨架

推荐形状，不是检查项：新 Worker 照它起步；CI 只核其中的必需文件（规则 18–21）。

```
space/workers/<name>/
├─ wrangler.toml      必需。name = "styrigx-<name>"，main = "src/index.js"
├─ package.json       必需。{"name":"styrigx-<name>","private":true,"type":"module"}
├─ README.md          必需。按 docs/guides/contributing/docs-discipline.md 第 7 节 Worker 模板（七节）
├─ migrations/        按需：绑了 D1 才有；NNNN_snake_case.sql 执行账本 + README.md（三句）
└─ src/
   ├─ index.js        必需。部署入口：只接线，不放逻辑——export { default } 和命名入口（RPC 类）的再导出
   │                  （小 Worker 的逻辑可以在 index.js 或 src/ 顶层文件，见「目录结构」）
   ├─ app.js          按需。默认 handler { fetch?, scheduled? }
   ├─ router.js       按需。路径 → handler 的登记表和分发（只有一个路径的 Worker 可以不要）
   ├─ gate.js         按需。访问关口：谁能进来（会话、角色、同源、身份头）；Worker 没有关口就不要
   ├─ secrets.js      按需。读取 Secrets Store 绑定的地方
   ├─ api/            按需。一个接口一个文件，文件名 = 路径最后一段（/api/lock-entry ↔ api/lock-entry.js）；
   │                  最后一段是变量时用固定段加用途（/avatar/<尺寸>.webp ↔ api/avatar-file.js）
   ├─ rpc/            按需。WorkerEntrypoint 类，一个类一个文件，文件名 = 类名转 kebab（JanusVerifier ↔ rpc/janus-verifier.js）
   ├─ core/           按需。业务逻辑：会话、身份、票据、存储、限流……
   └─ lib/            按需。和业务无关的通用工具：http、cookies、crypto、security-headers、csp-hashes……
```

- 同一个 Worker 里，一个概念只有一个文件。不同 Worker 里同名的 `lib/*.js` 必须同名同义（安全头、CSP 由 `space/scripts/gen/gen-csp.mjs` 生成或单测做同值核对）。
- 单测在 `tests/workers/<name>/`。按推荐骨架摆的 Worker，单测 import `app.js`、`router.js`、`gate.js` 和 `api/ rpc/ core/ lib/` 里的文件，不 import `src/index.js`（入口只核对源码里的再导出，例如 `tests/workers/janus/verifier.test.mjs`）；逻辑在 `index.js` 或顶层文件的小 Worker，单测直接 import 它们。`rpc/` 里的类 import 了 `cloudflare:workers`，单测先装替身 `tests/workers/account/_cf-workers.mjs`。

### 依赖纪律

两条纪律：

1. **禁止跨 Worker import**：只 import 自己目录下的文件（规则 14、15，CI 拦）。
2. **Worker 内单向依赖**：沿下面的链往右，不许往左（靠评审守，不进 CI）。

```
index.js → app.js / rpc/* → router.js → gate.js → api/ → core/ → lib/
```

- 只沿箭头往右 import，可以跳过中间的层，不许往左：`lib/` 只 import `lib/`；`core/` 只 import `core/`、`lib/`；`api/` 不 import `gate.js`、`router.js`、`app.js`。跨 Worker 的 import 一律禁止（规则 14）。
- `app.js` 和 `rpc/*` 是同一层（都是 `index.js` 导出的入口），可以互相取用：账号 `rpc/account-service.js` 用 `app.js` 的 `tagRuntime`。
- `secrets.js` 谁都能 import。
- 服务绑定：`api/` 可以经 `core/` 调，也可以直接用 `env` 上的绑定。站点核心 `http/ai.js`、`http/status.js` 直接调 `AI_SERVICE` / `STATUS`；`ACCOUNT_VERIFIER` 经 `admit/identity-admit.js`（`http/space-audit.js` 直接调 `auditList`）；`ACCOUNT` 由 `router.js` 经 `forward.js` 转发。
- `gate.js` 是粗粒度的门（有没有会话、哪些路径公开）；handler 里可以再验。
- 同层的横向 import：没有。
- 第 2 条不进 CI（`check-layers.mjs` 不查 Worker 内部的方向），靠评审守住；目录形状也不进 CI。

### 新增 Worker

1. 建 `space/workers/<name>/`：`wrangler.toml`（`name = "styrigx-<name>"`、`main = "src/index.js"`、`workers_dev` / `preview_urls` 按需关）、`package.json`（`{"name":"styrigx-<name>","private":true,"type":"module"}`）、`README.md`（Worker 模板七节）、`src/index.js`。其余文件按需加。
2. 有路由就写进它自己 `wrangler.toml` 的 `[[routes]]`，再在 `space/scripts/check/check-worker-routes.mjs` 里登记它的路径，确认不抢站点核心的路由；没有公开地址的 Worker 经服务绑定进来，在调用方 `wrangler.toml` 加 `[[services]]`。
3. 绑 D1 就加 `migrations/0001_<名字>.sql` 和 `migrations/README.md`；预览 / 测试资源只用共用的 `styrigx-test-preview`（`tests/workers/janus/preview-resources.test.mjs` 守卫）。
4. toml 里声明的每个变量与绑定代码里都要读得到，代码读的 `env` 名字 toml 都要声明（`check-toml-reads.mjs`）。
5. 单测放 `tests/workers/<name>/*.test.mjs`；在 `.github/workflows/deploy.yml` 的 Unit tests 步骤加上这个目录，加一步 `wrangler deploy --dry-run` 打包检查和部署作业。
6. 本地跑 `node space/scripts/check/check-layers.mjs`、`check-worker-routes.mjs`、`check-toml-reads.mjs`、`check-readme.mjs` 和单测。

## 检查

`space/scripts/check/check-layers.mjs`（CI 必过）：

| 规则 | 管什么 |
|---|---|
| 14 | 每个 Worker 只能相对 import 自己目录下的文件；非相对 import 只认 `cloudflare:workers` |
| 15 | 不许有 `space/workers/shared` |
| 16 | 站点核心源码和 `wrangler.toml`（注释除外）不许出现账号鉴权标识 |
| 17 | 账号 Worker 的 `wrangler.toml` 不许有路由 |
| 18 | `space/workers/**` 下不许有 `functions/` 或 `_kernel/` 目录 |
| 19 | 每个 Worker 的 `wrangler.toml` 顶层 `main` 必须是 `"src/index.js"` |
| 20 | 每个 Worker 目录必须有 `README.md` |
| 21 | 每个 Worker 的 `package.json` 必须有 `name` |

规则 19–21 认的 Worker 目录 = `space/workers/` 下有 `wrangler.toml` 的子目录；`tests/space/ui/build/check-layers.test.mjs` 另外核对 `space/workers/` 下每个子目录都有 `wrangler.toml`。规则 10–13 编号空着，不复用。

另有：`check-worker-routes.mjs`（各 Worker 路由不互抢）、`check-toml-reads.mjs`（toml 声明与代码读点）、`check-readme.mjs`（各 Worker README 合模板）。
