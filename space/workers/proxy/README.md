# space/workers/proxy/：规则集反代与代理订阅 Worker styrigx-proxy

> 范围：本 Worker 现在的职责、入口、路由、绑定、钥匙、数据与部署；代理订阅的终端命令在账号 Worker（`/proxy/api/*`，账号 Worker 做门卫后调 `ProxyAdmin`），骨架见 `../README.md`。
> 依据：`wrangler.toml`；`src/index.js`、`src/router.js`、`src/sources/index.js`、`src/sub/*.js`、`src/rpc/*.js`；deploy.yml 的 deploy-proxy-worker。
> 对账：2026-12-01（#545）

## 职责

两件事，都在自定义域名 `proxy.styrigx.com`：

1. **规则集加速反代**：只放行登记过的来源里的规则集文件，其他路径一律 404，不当开放代理用。响应头全部重建：只带 Content-Type（按后缀）、Cache-Control、ETag、Last-Modified、CORS 和本 Worker 的诊断头（`X-Proxy-Rules-*`），上游的 CSP、HSTS、Set-Cookie 等一律不透传。不验会话、不发 cookie。每个上游等响应头最多 8 秒，超时换下一个。
2. **代理订阅**（设计稿 v1.7）：把几个机场订阅和上传的配置文件，每个来源各自抽出 `proxies:`、用手机的 age 公钥加密，手机 CMFA 按 `/s/<令牌>/<来源名>` 一源一个 provider 拉取（`age-secret-key` 解密）。Worker 只有公钥，只能加密。

| 来源 | 文件（`src/sources/`） | 放行的路径 | 上游顺序 | 边缘缓存 |
|---|---|---|---|---|
| [MetaCubeX/meta-rules-dat](https://github.com/MetaCubeX/meta-rules-dat) `meta` 分支 | `metacubex.js` | `geo/geosite`、`geo/geoip` 下的 `.mrs` `.yaml` `.list`（名字允许 `!` 等，如 `geolocation-!cn`） | jsDelivr → raw.githubusercontent | 24 小时（`stale-while-revalidate` 7 天） |
| [styrigx/mihomo-rules](https://github.com/styrigx/mihomo-rules) `release` 分支（自有仓，机器人每天生成；main 是原料） | `own-repo.js` | `geosite`、`geoip` 下的 `.mrs` `.yaml`；名字只许 `[a-z0-9-]`（首尾不能是 `-`）；`manifest.json`、`.list`、大写、子目录都不放行 | raw.githubusercontent → jsDelivr（jsDelivr 的分支缓存会滞后） | 1 小时（`stale-while-revalidate` 1 天） |

MetaCubeX 的路径、上游顺序和缓存时长是现有客户端配置在用的，MUST 保持不变。

## 入口

`src/index.js`（`wrangler.toml` 的 `main`）只再导出：默认 handler（`handler.js`：`fetch` + `scheduled`）、命名入口 `ProxyAdmin`（管理 RPC，account Worker 的 `PROXY` 绑定调）、`ProxyRefresher`（只给自己的 `SELF` 绑定调，一个源一次调用）。

```
src/
├─ index.js                 入口：只接线
├─ errors.js                错误码登记表（common.* + proxy.*；/s/ 的信封和 ProxyAdmin 的回答都用它）
├─ handler.js               默认 handler { fetch, scheduled（每 6 小时刷新）}
├─ router.js                路径登记表和分发（/、/healthz → 405（/s/ 下信封）→ /s/ 订阅 → 规则集来源 → 404）
├─ secrets.js               读 SGX_PROXY_DB_KEY
├─ http/
│  ├─ healthz.js            健康检查
│  ├─ rules.js              规则集：缓存 → 上游 → 写缓存
│  └─ sub.js                订阅下载 /s/<令牌>/<来源名>
├─ rpc/
│  ├─ proxy-admin.js        ProxyAdmin：方法名 = 动作 + 资源，资源词取终端 sub（sources、nodes、maps、token、key、fp）；改动后自动刷新
│  └─ proxy-refresher.js    ProxyRefresher：刷新一个源（锁在调用方手里才做）
├─ sources/
│  ├─ index.js              规则集来源登记表
│  └─ metacubex.js、own-repo.js
├─ sub/
│  ├─ config.js             常量（名字规则、来源 20、每源 800 节点、映射词 100、丢弃词 50、2 MB、15 秒、锁 60 秒）
│  ├─ admin.js              管理操作
│  ├─ pipeline.js           刷新流水线（抢锁 → 每源一次调用 → 放锁）
│  ├─ airport.js            拉机场（超时、体积上限、只 https）
│  ├─ parse.js              只抽 proxies（源内重名加 #2）、成品正文
│  ├─ lock.js               刷新锁
│  ├─ ua.js                 mihomo/<版本> UA（24 小时问一次 GitHub）
│  └─ store.js              D1 读写
└─ lib/
   ├─ age.js                最小 age X25519 加密（WebCrypto + node:crypto chacha20-poly1305）
   ├─ aes.js                库内字段 AES-256-GCM
   ├─ token.js              下载令牌、SHA-256、常量时间比较
   ├─ vendor/js-yaml.mjs    js-yaml 4.3.2 原样内置（部署不装 npm 依赖）
   ├─ upstream.js / cache.js / response-headers.js / content-type.js / http.js
```

## 路由

| 路径 | 方法 | 结果 |
|---|---|---|
| `/`、`/healthz` | 任意 | 200 `styrigx-proxy ok`（styrigx-status 每分钟测 `/healthz`） |
| `/MetaCubeX/meta-rules-dat/meta/geo/<geosite\|geoip>/<名字>.<mrs\|yaml\|list>` | GET、HEAD | 命中缓存直接回；否则依次试上游，都不行回 404 / 502 |
| `/styrigx/mihomo-rules/release/<geosite\|geoip>/<名字>.<mrs\|yaml>` | GET、HEAD | 同上 |
| `/s/<令牌>/<来源名>` | GET、HEAD | 先限流（429 `common.rate_limited`）；令牌对、来源开着且有成品 → 200 age 密文（`no-store`）；其他一律 404 `common.not_found`，不区分原因、不跳转。出错都是信封 `{ ok: false, error: { code } }` |
| 其他 | GET、HEAD | 404（公网没有任何管理 / 刷新路径） |
| 任意（`/`、`/healthz` 除外） | 其他方法 | 405（`/s/` 下信封 `common.method_not_allowed`，其余纯文本） |

入口兜底：handler 抛错回 500，不泄栈；`/s/` 下信封 `common.internal`，其余纯文本。规则集路径是文件命名空间，出错是上游原样透传的纯文本，不套信封。

ProxyAdmin 的回答：`{ ok: true, … }` 或 `{ ok: false, error: <登记码>, …补充 }`（`field`、`limit`、`reason`、`as`…），account 门卫原样转成信封；码登记在 `src/errors.js`，account 的登记表有同一组 `proxy.*`。

HEAD 不读也不写缓存。

## 绑定

| 绑定 | 资源 | 用途 |
|---|---|---|
| `D1_PROXY` | D1 `styrigx-proxy` | 公钥、令牌（哈希 + 封存）、来源、成品、刷新锁 |
| `SGX_PROXY_DB_KEY` | Secrets Store | 库内字段加密钥匙 |
| `SELF` | 本 Worker 的 `ProxyRefresher` | 刷新时一个源一次调用（免费档每次 CPU 10 ms） |
| `RL_SUB` | Rate Limiting（30 次 / 60 秒 / IP） | `/s/` 兜底限流；外层还有 WAF 规则（150 次 / 10 秒 / IP，表达式已含本域名） |

规则集缓存用边缘默认缓存 `caches.default`。`compatibility_flags = ["nodejs_compat"]`（age 加密要 `node:crypto`、`Buffer`）。

## 钥匙

| 钥匙 | 在哪 | 保护什么 |
|---|---|---|
| age 公钥（`age1…` X25519；PQ 暂不开放） | D1 `meta.pubkey`（私钥只在手机 CMFA「Meta 特性 › Age 密钥」） | 下载成品 `sources.armor` |
| `SGX_PROXY_DB_KEY`（base64 的 32 字节） | Secrets Store，只绑本 Worker | D1 里的机场链接 `url_enc`、各源节点 `last_nodes_enc`（AES-256-GCM，附加数据 = 行 id + 字段）、封存的下载令牌 `meta.token_sealed`（附加数据 `meta:token`） |

下载令牌在 `meta` 存两份，同一次 batch 写：`token_hash`（SHA-256，下载只比它、常量时间，下载不读 DB_KEY）和 `token_sealed`（DB_KEY 封存的原文，终端 `sub show` 经 account reauth 后重印）。`sub token reset` 换新令牌，旧链接立即失效。

## 数据与迁移

D1 `styrigx-proxy`，绑定 `D1_PROXY`（读写在 `src/sub/store.js`、`lock.js`）；表只由迁移建，代码不建表。迁移账本在 `migrations/`（见 `migrations/README.md`）：`0001_init.sql`、`0002_map.sql`。源文件不落库，只抽 `proxies:`。

### 现状表

| 表 | 用途 |
|---|---|
| `meta` | 单值配置，键共 6 个：`pubkey`（age 公钥）、`token_hash` + `token_sealed`（下载令牌哈希 + 封存）、`ua` + `ua_checked`（订阅 UA 版本与上次核对时间）、`fp`（client-fingerprint 设置，`sub fp`） |
| `sources` | 来源（机场链接加密存）、各源成品 `armor`、上次节点与未加国旗数 |
| `lock` | 刷新锁（预置一行） |
| `map_drop` | 丢弃词表（`sub map`） |
| `map_flag` | 映射词表：源词 → ISO 两位码 |
| `iso_country` | ISO 3166-1 国家码对照（固定数据） |

## 部署

deploy.yml 的 `deploy-proxy-worker`（needs `deploy-ai-worker`）：先 `d1 migrations apply styrigx-proxy`，再部署、冒烟，失败回滚代码；不等也不挡站点核心和 Pages。测试：`tests/workers/proxy/`；账号侧门卫在 `tests/workers/account/api-proxy.test.mjs`。
