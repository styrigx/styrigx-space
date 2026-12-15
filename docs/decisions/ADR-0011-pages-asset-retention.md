# ADR-0011：删掉的页面仍回旧版——根因是 Pages 资产服务器的资产保留缓存，退役路径靠网关 404，不靠清缓存

| 项 | 值 |
|---|---|
| 状态 | 已采纳（随 #605 合并生效） |
| 日期 | 2026-12-15 |
| 决策者 | Sloan Gray |
| 关联 | #596（删 games）、#597（冒烟诊断）、#600（回源 `cache: 'no-store'`）、#601（`41e1390`，网关 `REMOVED_PRODUCTS`）；ADR-0010 附录 B（games 产品删除）；SGX-OPS-001 |

## 1. 背景

1.1 2026-12-13 删了 games 产品（#596），新产物里没有任何 `/games/` 文件，同一份产物在本地 `wrangler pages dev` 里 `/games/`、`/games/zh/` 都是 404（#597 正文）。上线后生产的 `/games/zh/`（一度连 `/games/`）在部分机房仍回旧 HTML 200，部署冒烟因此在 2026-12-13 至 2026-12-14 间失败并自动回滚四次（运行 49110177931 两次、49123970005、49140811884；#597、#600、#601 正文）。

1.2 当时的观察（#597–#601 正文与冒烟诊断日志）：

- 只有部分机房（PDX、IAD）回 200；同一路径带去缓存参数 `?_sgxdiag=…` 回 404。
- 旧副本的 `Age` 一路累加，最高约 8.2 万秒（#600 正文记到 80442 s），zone Custom Purge、Purge Everything、#600 的回源 `cache: 'no-store'` 之后仍在累加。
- zone 设置：Cache Reserve 关、Always Online 关、Tiered Cache 为 Smart；Cache Rules、Cache Response Rules、Page Rules 都是 0 条。

1.3 当时的定性：2026-12-13 记为「Pages 默认边缘缓存、TTL 短、已自愈」；#600 记为「旧副本在 janus 回源子请求那一层（推断）」；#601 记为「Cloudflare 链路上有一层我们清不到的旧 HTML 副本，那一层具体是什么不清楚（推断）」。三条都不准确，见第 2 节。

## 2. 决定

2.1 **根因**：旧副本来自 Cloudflare Pages 资产服务器的资产保留缓存（asset preservation cache，缓存名 `assetPreservationCacheV2`），不是 zone 缓存，也不是 janus 回源子请求的缓存。机制（出处见第 5 节）：

- 资产服务器每次正常回出一个文件，就把该 URL（完整 URL，含查询串）连同响应头写进这个缓存，`cache-control` 改写为 `public, s-maxage=604800`（一周）；同一文件仍在被访问时，条目的 `Age` 超过一天（另加最多 12 小时抖动）就重写一次，有效期随之续上。
- 资产服务器在回 404 之前（在找 `404.html` 之前）先按请求 URL 查这个缓存；命中就用缓存里的响应头把旧文件回成 200。命中走 404 这条路时不重写条目，所以删掉的文件最多再活一周。
- 缓存按机房各存一份（官方文档「Asset retention」：per data center，TTL 一周，也可能随时消失）。

2.2 **与观察逐条对上**：

| 观察 | 机制里的对应 |
|---|---|
| 只有 PDX、IAD 等部分机房回 200 | 条目按机房存，只有删之前回出过该 URL 的机房有 |
| 带 `?_sgxdiag=` 的同一路径回 404 | 条目键是完整 URL，带新查询串查不到，落到正常 404 |
| `Age` 一路累加、最高约 8.2 万秒 | 命中时原样带回缓存里的头，`Age` 随条目老化；约 8.2 万秒小于 604800 s |
| Custom Purge、Purge Everything 清不掉 | 这是资产服务器自己用 `caches.open()` 打开的命名缓存，不在本 zone 的缓存里；zone 清缓存不覆盖它（由代码与观察得出，Cloudflare 文档没有写明清缓存的范围） |
| #600 回源 `cache: 'no-store'` 无效 | `no-store` 只管 janus 子请求那一层；旧副本由下游 Pages 资产服务器自己回出 |
| Cache Reserve、Always Online 关，Cache Rules / Page Rules 0 条 | 排除了 zone 侧其余会留旧副本的功能 |

2.3 **局限（原样写明）**：当时没有记下旧响应的 `x-cf-pgs-apc` 头与 `cache-control` 值；#601（`41e1390`，`space/workers/janus/src/gate.js` `REMOVED_PRODUCTS`）合并后网关在回源前直接 404，旧副本已无法再直接观察。因此本结论建立在开源代码、官方文档与上表的逐条对应上，没有一次直接抓到「命中保留缓存」的响应。另：`x-cf-pgs-apc` 只在 cloudflare/workers-sdk#7297 里加过，该 PR 于 2025-01-07 关闭、未合并，当前 `handler.ts` 里没有这个头；生产平台是否发它未知，部署冒烟诊断照样打印它，没有这个头不能说明没命中。

2.4 **更正**：2026-12-13 的「Pages 默认边缘缓存、TTL 短、已自愈」不准确——这是独立于 zone 缓存的保留机制，TTL 一周，未到期前不会因清缓存而消失；#600、#601 正文里标「推断」的那一层，即本节所说的资产保留缓存。

2.5 **生产处理**：不改。`REMOVED_PRODUCTS` 让 `/games`、`/games/…` 在网关回源前直接回 404，保留缓存里的旧副本到不了访客；这些条目自 2026-12-14 起最迟一周内自行过期。

2.6 **以后删页面的规则**：退役一级路径时照 #601 的做法，把路径段加进 `space/workers/janus/src/gate.js` 的 `REMOVED_PRODUCTS`，并在 `tests/workers/janus/removed-products.test.mjs` 补用例；不靠 zone 清缓存。其他可选做法（`_redirects` 规则、WAF 规则）没有采用，要用另报 Gray。

## 3. 后果

3.1 部署冒烟的 games 404 诊断（`.github/workflows/deploy.yml`，#597 加）另打印 `x-cf-pgs-apc`；`cache-control` 原本就打印。判定、重试与回滚不变。

3.2 删页面后冒烟若再见「部分机房 200、去缓存参数 404、Age 涨」，先按本记录判断，而不是清缓存重跑。

## 4. 不做的事

- 不碰 Cloudflare 设置，不为清旧副本做任何 zone 操作。
- 不改冒烟判定，不放宽 404 断言。

## 5. 出处

- `assetPreservationCacheV2` 与常量 `ASSET_PRESERVATION_CACHE`、`CACHE_CONTROL_PRESERVATION`（`public, s-maxage=604800`）、`CACHE_PRESERVATION_WRITE_FREQUENCY`（86400 s，另加最多 12 小时抖动），以及注释「Before serving a 404, we check the cache to see if we've served this asset recently…」：https://github.com/cloudflare/workers-sdk/blob/main/packages/pages-shared/asset-server/handler.ts （2026-12-15 读）。
- `x-cf-pgs-apc` 响应头（保留缓存命中标记）：https://github.com/cloudflare/workers-sdk/pull/7297 （2025-01-07 关闭、未合并）。
- Cloudflare 文档 Serving Pages → Asset retention：https://developers.cloudflare.com/pages/configuration/serving-pages/
