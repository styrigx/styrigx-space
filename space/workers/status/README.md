# space/workers/status/：站点监测 Worker styrigx-status

> 范围：本 Worker 现在的职责、入口、路由、绑定、钥匙、数据与部署；监测页前端见 `space/`，骨架见 `../README.md`。
> 依据：`wrangler.toml`；`src/index.js`、`src/errors.js`、`src/lib/http.js`、`src/monitor.js`、`src/targets.js`、`src/usage.js`、`src/quota.js`、`src/hourly.js`、`src/daily.js`、`src/alert.js`；deploy.yml 的 deploy-status-worker。
> 对账：2026-12-10（A6）

## 职责

站点监测：每分钟检查一轮 `src/targets.js` 的目标（主站、规则集、AI、atlas、账号），10 秒超时，连续 3 次失败开一条故障、恢复后关；每小时读一次 Cloudflare 用量；监测页请求时按需查当天免费额度（5 分钟缓存）。同一条每小时 Cron 叫别的 Worker 的每小时任务与每日任务。故障开 / 关、任务失败交给账号 Worker 发邮件提醒。

## 入口

| 导出 | 文件 | 做什么 | 调用方 |
|---|---|---|---|
| `default.fetch` | `src/index.js` | 只接 `GET /summary`（资源词 `summary`，单例）：站点状态 + 用量 + 额度，回信封 `{ ok:true, data }`；库不可用 503 `common.unavailable`、其他路径 404 `common.not_found`、方法不对 405 `common.method_not_allowed`（`Allow: GET`）、入口兜底 500 `common.internal`（SGX-API-001 §4；`src/lib/http.js`，码登记在 `src/errors.js`，只有 `common.*`） | styrigx-janus 的服务绑定 `STATUS`（`/api/status`） |
| `default.scheduled` | `src/index.js` | `* * * * *` → `monitor.js runOnce`；`41 * * * *` → `usage.js runUsage`、`hourly.js runHourlyJobs`、`daily.js runDailyJobs`（只在 03:41 CST 那一轮）、`monitor.js aggregate` | Cloudflare Cron |

## 路由

无。`workers_dev = false`、`preview_urls = false`，唯一入口是服务绑定 `STATUS`。

## 绑定

| 类型 | 名字 | 指向 |
|---|---|---|
| D1 | `D1_UPTIME_MONITOR` | `styrigx-status`（巡检、故障、状态表；带迁移） |
| D1 | `D1_CLOUDFLARE_USAGE` | `styrigx-status`（同一个库，用量与额度表） |
| 服务 | `AI_SERVICE` | styrigx-ai（巡检测它的 `/healthz`） |
| 服务 | `JOB_ATLAS` | styrigx-atlas / `HourlyJob`（每小时任务、巡检 `ping`） |
| 服务 | `JOB_AI` | styrigx-ai / `HourlyJob`（每小时任务） |
| 服务 | `JOB_ACCOUNT` | styrigx-account / `AccountJanitor`（每日 `deleteExpiredUsers`、巡检 `ping`） |
| 服务 | `ALERT` | styrigx-account / `AccountAlert`（邮件提醒 `notify`、每日 `notifySummary`，`src/alert.js`） |
| Secrets Store | `SGX_CF_USAGE_TOKEN` | 只读 API token（见「钥匙」） |
| Cron | `* * * * *`、`41 * * * *` | 见「入口」 |

`wrangler.toml` 另有 `compatibility_flags = ["global_fetch_strictly_public"]`（巡检按公网发出）和 `placement.mode = "smart"`。

## 钥匙

- `SGX_CF_USAGE_TOKEN`：Secrets Store（与站点核心同一个 store），Account 级只读 token（Account Analytics Read、D1 Read、Workers R2 Storage Read、Workers KV Storage Read），用量与额度都用它。
- `CF_ACCOUNT_ID`：普通 Worker secret（`wrangler secret put CF_ACCOUNT_ID`），不进仓库。

两者没配或为空时不请求 Cloudflare API，`/summary` 里 `usage = null`、`usage_reason = 'not-configured'`，其余照常。

## 数据与迁移

D1 `styrigx-status`，两个绑定指同一个库；表一律带 `status_` 前缀，表只由迁移建，代码不建表。迁移账本在 `migrations/`（见 `migrations/README.md`）：`0001_baseline.sql`、`0002_status_minute.sql`、`0003_drop_status_checks.sql`，记录表 `d1_migrations_status`。部署后的健康闸门（`space/scripts/check/health-gate.mjs`）读 `status_minute` 的 `at` 与 `data` 里的 `s` / `ok` / `code` / `err`，字段名要变两边同步改。

### 现状表

| 表 | 用途 |
|---|---|
| `status_minute` | 每分钟一行巡检结果（`src/monitor.js`） |
| `status_state` | 每站连续失败计数与本串第一次失败时间 |
| `status_incidents` | 故障（开 / 关） |
| `status_hourly` | 每站每小时汇总 |
| `status_daily` | 每站每日汇总 |
| `status_usage` | Cloudflare 用量快照（`src/usage.js`） |
| `status_quota` | 当天免费额度缓存（`src/quota.js`） |

## 部署

deploy.yml 的 `deploy-status-worker`（needs `deploy-ai-worker`，先于站点核心与账号）：在 `space/workers/status` 跑 `wrangler d1 migrations apply styrigx-status --remote`，记录线上版本，部署，部署后核对线上版本，再过健康闸门（ai 部署后连续 2 次失败则本 job 红并回滚本 Worker，`rollback-ai-worker` 回滚 ai）。
