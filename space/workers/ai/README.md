# space/workers/ai/：站内对话助手 Worker styrigx-ai

> 范围：本 Worker 现在的职责、入口、路由、绑定、钥匙、数据与部署；模型选择的决定见 `docs/decisions/ADR-0004-ai-models.md`，骨架见 `../README.md`。
> 依据：`wrangler.toml`；`src/index.js`、`src/router.js`、`src/api/*.js`、`src/core/*.js`、`src/rpc/hourly-job.js`；deploy.yml 的 deploy-ai-worker。
> 对账：2026-11-30（#534）

## 职责

站内对话助手的后端：先在全站索引里召回，再把前几条作为上下文交给模型，流式回答（SSE）。不存对话。

- **召回**（`POST /ask`）：三路并行——奇趣只读固定查询（`recall/fixed.js` → `CURIO`，模型不写 SQL）与今日一句（`DAYMARK`）放最前；语义召回（`recall/semantic.js`，topK 20、门槛 `AI_RECALL_MIN_SCORE`、同页去重）在前；关键词召回（`recall/recall.js` + `recall/rank.js`）补后；合计最多 `AI_CONTEXT_HITS` 条，每条截 600 字。语义出错退回关键词。
- **两档可见**：没有账号结论头只召回公开条目；站点核心写了 `X-Styrigx-Account-Session: 1` 才加上私密条目。过滤在召回阶段做（语义召回查询带 `private:false` 再过滤结果），私密条目进不了来源列表和模型上下文。
- **模型**：自营（Workers AI）与外部（Gemini API，带 Google 搜索工具，`AI_GEMINI_SEARCH = "0"` 关）。可选模型与默认模型从 KV `ai:models` 读（`model/models.js`：KV → `[vars]` `AI_MODELS` → 内置），换模型改 KV 值即可；Gemini 退役 id 的映射在 `model/gemini.js` `RETIRED_GEMINI`。只有带账号结论头的请求能切模型。
- **Gemini 容错**（`model/gemini.js`）：首字前 5xx 退避重试 2 次；首字 20 秒、总共 60 秒；`gemini-3.8-flash` 429 时换 `gemini-3.5-flash-lite` 一次；带搜索时多数 4xx 不带工具重试一次；上游错误分类脱敏记日志 `[ai] gemini upstream`。
- **回答规则**（`model/prompt.js`）：站内内容能答就只按站内答并列链接；本站功能、设置、账号的问题只按站内答；其他问题用模型通用知识直接答。
- **关键词搜索**（`GET /find`）：只读 KV 索引、只回公开条目，不调模型。
- **语义索引同步**（`HourlyJob.run`，`vector/vector-sync.js`）：把各站 KV 索引切段（`vector/chunk.js`）、用 `@cf/baai/bge-m3` 嵌入（`vector/embed.js`）、upsert 进 Vectorize，删多余段；状态记 KV `ai:recall:<站名>`，内容指纹没变就整站跳过。

## 入口

| 导出 | 文件 | 做什么 | 调用方 |
|---|---|---|---|
| `default` | `src/handler.js` | `fetch` → `src/router.js` 四个端点（见「路由」） | styrigx-janus（`AI_SERVICE`）、styrigx-status（`AI_SERVICE`，`/healthz`） |
| `HourlyJob` | `src/rpc/hourly-job.js` | `run(at)`：同步语义索引 | styrigx-status（`JOB_AI`，每小时 41 分，atlas 重建索引之后） |

## 路由

无公开地址（`workers_dev = false`、`preview_urls = false`、没有路由；`space/scripts/check/check-worker-routes.mjs` 断言 0 条），只经服务绑定进来：

| 路径 | 谁调 | 结果 |
|---|---|---|
| `POST /ask` `{ q, lang, history, model? }` | 站点核心 `POST /api/answers`（验同源、进门、两档 AI 限流、写账号结论头后转来） | SSE 流式回答（`delta`… → `done`；流开始以后出错发 `event: error`，data 是错误对象 `{ code, detail? }`）；`model` 只在有账号结论头时生效，不在登记里 400 `ai.bad_model` |
| `GET /find?q=&lang=` | 站点核心 `GET /api/find`（公开，按 IP 限流） | `{ ok, data: { q, results, degraded? } }`，只回公开条目 |
| `GET /models` | 站点核心 `GET /api/models` | 200 `{ ok, data: { default, models, can_choose } }` |
| `GET /healthz` | styrigx-status | 有 AI 绑定且至少一个站的索引读得到 200 `{ ok, sites, missing }`（不套信封），否则 503 `ai.not_configured` / `ai.index_unavailable`（信封）；不调模型 |
| 其他 | | 404 `common.not_found`；方法不对 405 `common.method_not_allowed` |

响应外形（SGX-API-001 §4，API 契约 A3）：JSON 一律套信封，经 `src/lib/http.js` 的 `ok` / `fail` 写；错误码登记在 `src/errors.js`（`common.*` 加 `ai.*`；标「只在 SSE」的几条只出现在 `event: error` 里），`fail` 按它查状态码，429 / 503 带 `Retry-After`。

单次封顶：`AI_MAX_TOKENS`（上限 2048）、上下文 `AI_CONTEXT_HITS` 条 × 600 字、历史最多 6 条且总长 2000 字。浏览器断开时上游的流一起取消。

## 绑定

| 类型 | 名字 | 指向 |
|---|---|---|
| Workers AI | `AI` | 自营模型与嵌入模型 |
| Vectorize | `VECTORIZE` | `styrigx-ai-recall`（1024 维、cosine；元数据索引 `private` 布尔） |
| 服务 | `CURIO` | styrigx-atlas / `CurioReader`（只读固定查询） |
| 服务 | `DAYMARK` | styrigx-atlas / `DaymarkReader`（今日一句） |
| KV | `KV_SEARCH_INDEX` | `styrigx-search`：读 `site:<站名>`、`ai:models`；只写 `ai:recall:<站名>` |
| Secrets Store | `SGX_CHAT_API_KEY` | 见「钥匙」 |
| 变量 | `AI_MODELS`、`AI_MAX_TOKENS`、`AI_CONTEXT_HITS`、`AI_RECALL_MIN_SCORE`、`AI_GEMINI_SEARCH` | 值见 `wrangler.toml` `[vars]` |
| 执行位置 | `placement.region` | `gcp:us-east4`（Gemini API 不支持部分地区） |

`ai:models` 的值：`{ "default": "<id>", "models": [{ "id", "label", "provider": "workers-ai" | "gemini" }] }`（workers-ai 的 id 以 `@cf/` 开头；最多 8 条；坏条目跳过；60 秒内存缓存）。

## 钥匙

Secrets Store `SGX_CHAT_API_KEY`：外部模型（Gemini）钥匙，用到才读，不打印、不回给浏览器。

## 数据与迁移

没有 D1、R2，没有 `migrations/`。KV 索引 `site:<站名>` 由各站的部署 job 与 atlas 的每小时任务写，本 Worker 只读。Vectorize 索引 `styrigx-ai-recall` 须在 Cloudflare 先建好（`wrangler vectorize create styrigx-ai-recall --dimensions=1024 --metric=cosine` 与 `wrangler vectorize create-metadata-index styrigx-ai-recall --property-name=private --type=boolean`），否则部署失败。

## 部署

deploy.yml 的 `deploy-ai-worker`（token `STYRIGX_AI_DEPLOY`，含 Secrets Store 编辑），排在监测、账号、站点核心之前（它们的服务绑定指向本 Worker）。部署后由 deploy-status-worker 的健康闸门看 ai 的巡检；连续失败时 `rollback-ai-worker` 回滚本 Worker。测试：`tests/workers/ai/`。
