# space/workers/atlas/：内容接口 Worker styrigx-atlas

> 范围：本 Worker 现在的职责、入口、路由、绑定、数据与部署；各产品的页面见 `space/web/`，骨架见 `../README.md`。
> 依据：`wrangler.toml`；`src/index.js`、`src/app.js`、各产品的 `routes.js`、`src/rpc/*.js`、`src/curio/rpc/reader.js`、`src/music/janitor.js`；deploy.yml 的 deploy-atlas。
> 对账：2026-11-30（#534）

## 职责

内容层的接口：奇趣（收藏）、音乐、游戏、日刻（句子）、书库五个产品的 `/<产品>/api/*`。门问站点核心（服务绑定 `JANUS` → `JanusVerifier`），权限按各产品 `routes.js` 的访问表（product 推组名 `<产品>-use` / `<产品>-manage`）；公开读的私密过滤只经 `src/common/visibility.js`。所有响应带 `X-Atlas-Runtime: worker`。

接口契约（SGX-API-001）按产品分批落地，进度见它的第 11 节：五个产品都已是信封、产品域错误码、游标分页（音乐、游戏另用字符串 id）。

| 目录 | 产品 |
|---|---|
| `src/curio/` | 奇趣：`app.js`（也分发音乐、游戏）、`routes.js`、`api/`、`search-index.js`、`photo-sweep.js`、`reader.js` |
| `src/music/` | 音乐：`routes.js`、`api/`（资源路径 `albums`、`tracks`、`artists`、`me`；`_store.js` 数据层、`_rest.js` 公用件）、`janitor.js` |
| `src/games/` | 游戏：`routes.js`、`api/`（资源路径 `games`、`games/:id/cover`、`me`；`_store.js` 数据层、`_rest.js` 公用件） |
| `src/daymark/` | 日刻：`index.js`、`routes.js`、`api/`、`search-index.js` |
| `src/book/` | 书库：`app.js`、`routes.js`、`api/` |
| `src/common/` | `visibility.js`、`freeze.js`；API 契约的公用件 `http.js`（信封 `ok` / `fail`）、`page.js`（`limit` / `cursor`）、`time.js`（ISO 输出）、`route-path.js`（`:名` 路径参数匹配） |
| `src/errors.js` | 错误码登记表（`common.*` 与各产品域的码；SGX-API-001 §4.8） |

每小时任务（`HourlyJob.run`）：先奇趣后日刻重建 KV 搜索索引（内容没变不写）；UTC 19 点那一轮另扫无人引用的游戏照片（`src/curio/photo-sweep.js`）并跑音乐空记录清理。

### 音乐空记录清理（Janitor）

上传窗「放弃剩下的」留下的空单曲 / 空专辑不当场删（可复用），由 `src/music/janitor.js` 每天清扫时段（UTC 19 点 = 北京 03 点，与照片清扫同一轮）统一处理。

- **空记录**：`music_albums` 一行，0 首曲目；`created_at > 0`，且 `created_at`、`updated_at` 都早于 24 小时；没有未过期的播放令牌。`created_at = 0`（年龄不明）只报不删。
- **开关** `MUSIC_JANITOR`（Worker 变量，`wrangler.toml` 不写）：只认三个值：不设或写错 = `report`，只打一行日志（数量 + id），不删任何东西；`singles` 只删空单曲（空专辑只报）；`all` 空单曲 + 空专辑都删，连各自的 R2 封面（Gray 2026-11-22 定空专辑也删；专辑删空原本是故意保留的，所以仍要显式开 `all`）。
- **删的时候**：每条一个 `db.batch`，DELETE 里再核一遍上面的条件（扫完之后有人传了歌 / 换了封面 / 在听就删 0 行、跳过）；连带删它的过期令牌；D1 提交后才删 R2 封面（要在 `music/` 下、没有别的记录或歌手头像引用）；每轮最多 20 条（单曲、专辑合计），多的下一轮。
- **只报不删**：`report` 下的全部空记录、`singles` 下的空专辑；建了 24 小时以上、音频不在 R2 的曲目（`r2_key` 空或 `music/` 下列不到），日志里报数量和曲目 id。
- D1 读不到整轮不删；R2 列不到只是缺音频那项报不出来。单测 `tests/workers/atlas/music-janitor.test.mjs`。

### 写入冻结（搬库窗口用）

`src/common/freeze.js`，命名设计稿 0c 把 D1 与 R2 从 `styrigx-atlas` 搬到 `styrigx-atlas` 时用：窗口里旧库和旧桶不能再有写入。

- **开关** `ATLAS_WRITE_FREEZE`（Worker secret，`wrangler secret put`，`wrangler.toml` 不写）：值不为空 = 冻结；没设或为空 = 不冻结，行为与没有这个开关时一样。
- **冻结时**：Atlas 接口除 GET / HEAD 外一律 503，带 `Retry-After: 900`，不进产品（五个产品都回信封 `common.unavailable`，`detail.reason` 为 `write_freeze`）；每小时任务（`HourlyJob.run`、`scheduled`）整轮跳过、照报成功；两个会顺手写的读接口改成只读：今日一句（`GET /daymark/api/today`、`DaymarkReader`）不回写 `daily_pick`，图标（`GET /curio/api/links/:id/icon`）照抓照回、不写 R2 缓存也不记 miss。
- 窗口结束删掉 secret 即恢复。单测 `tests/workers/atlas/write-freeze.test.mjs`。

## 入口

| 导出 | 文件 | 做什么 | 调用方 |
|---|---|---|---|
| `default` | `src/app.js` | 按前缀分流：`/curio/api/*`、`/music/api/*`、`/games/api/*` → `curio/app.js`；`/daymark/api/*` → `daymark/index.js`；`/book/api/*` → `book/app.js`；其他 404 | 路由（见下） |
| `CurioReader` | `src/curio/rpc/reader.js` | `listAlbums(params)`：问句里提到的专辑和曲目（只读） | styrigx-ai（`CURIO`） |
| `DaymarkReader` | `src/rpc/daymark-reader.js` | `today()`：今日一句 | styrigx-ai（`DAYMARK`） |
| `HourlyJob` | `src/rpc/hourly-job.js` | `run(at)` 每小时任务；`ping()` 给巡检 | styrigx-status（`JOB_ATLAS`） |

## 路由

| pattern | 做什么 |
|---|---|
| `styrigx.com/curio/api/*` | 奇趣接口 |
| `styrigx.com/daymark/api/*` | 日刻接口 |
| `styrigx.com/music/api/*` | 音乐接口 |
| `styrigx.com/games/api/*` | 游戏接口 |
| `styrigx.com/book/api/*` | 书库接口 |

`space/scripts/check/check-worker-routes.mjs` 核对这 5 条；页面本身归站点核心的 `styrigx.com/*`。

奇趣接口（`src/curio/routes.js`）。档位取自账号 Worker 访问表 `ROUTE_ACCESS` 里 `/curio/api/*` 的行，资源词登记在 `docs/architecture/api-vocabulary.md`。

| 方法 | 路径 | 资源 | 档位 |
|---|---|---|---|
| GET | `/curio/api/me` | `me` | `public` |
| GET | `/curio/api/categories` | `categories` | `public` |
| POST | `/curio/api/categories` | `categories` | `curio-manage` |
| PATCH | `/curio/api/categories/:id` | `categories` | `curio-manage` |
| DELETE | `/curio/api/categories/:id` | `categories` | `curio-manage` |
| POST | `/curio/api/categories/reorder` | `categories` | `curio-manage` |
| GET | `/curio/api/links` | `links` | `public` |
| POST | `/curio/api/links` | `links` | `curio-manage` |
| PATCH | `/curio/api/links/:id` | `links` | `curio-manage` |
| DELETE | `/curio/api/links/:id` | `links` | `curio-manage` |
| GET | `/curio/api/links/:id/icon` | `icon` | `public` |
| POST | `/curio/api/links/reorder` | `links` | `curio-manage` |
| GET | `/curio/api/links/export` | `links` | `root` |
| POST | `/curio/api/links/import` | `links` | `root` |
| POST | `/curio/api/previews` | `previews` | `curio-manage` |

游戏接口（`src/games/routes.js`）。档位取自账号 Worker 访问表 `ROUTE_ACCESS` 里 `/games/api/*` 的行，资源词登记在 `docs/architecture/api-vocabulary.md`。

| 方法 | 路径 | 资源 | 档位 |
|---|---|---|---|
| GET | `/games/api/me` | `me` | `public` |
| GET | `/games/api/games` | `games` | `public` |
| POST | `/games/api/games` | `games` | `games-manage` |
| POST | `/games/api/games/reorder` | `games` | `games-manage` |
| PATCH | `/games/api/games/:id` | `games` | `games-manage` |
| DELETE | `/games/api/games/:id` | `games` | `games-manage` |
| GET | `/games/api/games/:id/cover` | `games` | `public` |
| PUT | `/games/api/games/:id/cover` | `games` | `games-manage` |
| DELETE | `/games/api/games/:id/cover` | `games` | `games-manage` |

书库接口（`src/book/routes.js`）。档位取自账号 Worker 访问表 `ROUTE_ACCESS` 里 `/book/api/*` 的行，资源词登记在 `docs/architecture/api-vocabulary.md`。

| 方法 | 路径 | 资源 | 档位 |
|---|---|---|---|
| GET | `/book/api/status` | `status` | `public` |
| GET | `/book/api/me` | `me` | `public` |
| GET | `/book/api/books` | `books` | `public` |
| GET | `/book/api/books/count` | `books` | `book-manage` |
| PATCH | `/book/api/books/:id` | `books` | `book-manage` |
| DELETE | `/book/api/books/:id` | `books` | `book-manage` |
| GET | `/book/api/books/:id/file` | `books` | `public` |
| GET | `/book/api/books/:id/cover` | `books` | `public` |
| GET | `/book/api/books/:id/progress` | `books` | `book-use` |
| PUT | `/book/api/books/:id/progress` | `books` | `book-use` |
| POST | `/book/api/covers` | `covers` | `book-manage` |
| POST | `/book/api/covers/backfill` | `covers` | `book-manage` |
| POST | `/book/api/uploads` | `uploads` | `book-manage` |
| PUT | `/book/api/uploads/:id/parts/:n` | `uploads` | `book-manage` |
| POST | `/book/api/uploads/:id/complete` | `uploads` | `book-manage` |
| POST | `/book/api/uploads/:id/abort` | `uploads` | `book-manage` |

## 绑定

| 类型 | 名字 | 指向 |
|---|---|---|
| D1 | `D1_FINDS`、`D1_GAMES`、`D1_MUSIC`、`D1_QUOTES`、`D1_BOOKS` | 同一个库 `styrigx-atlas`（奇趣 / 游戏 / 音乐 / 日刻 / 书库各用自己的名字；迁移配在 `D1_FINDS` 上） |
| R2 | `R2_PHOTOS`、`R2_MUSIC`、`R2_BOOKS` | 同一个桶 `styrigx-atlas`（键前缀 `icons/`、`imports/`、`photos/game/`、`music/`、`book/`） |
| 服务 | `JANUS` | styrigx-janus / `JanusVerifier` |
| KV | `KV_SEARCH_INDEX` | `styrigx-search` 的全站搜索索引（奇趣写 `site:curio`、日刻写 `site:daymark`） |
| Cron | 无 | 每小时任务由 styrigx-status 调 `HourlyJob` |
| 变量 | `MUSIC_JANITOR` | 不写在 `wrangler.toml`，见「音乐空记录清理」 |
| secret | `ATLAS_WRITE_FREEZE` | 只在搬库窗口临时设，不写在 `wrangler.toml`，见「写入冻结」 |

## 钥匙

无。

## 数据与迁移

D1 `styrigx-atlas`；表只由迁移建，代码不建表。迁移账本在 `migrations/`（见 `migrations/README.md`）：`0001_curio.sql`、`0002_daymark.sql`、`0003_book.sql`、`0004_drop_legacy.sql`，空库跑完正好是下表（`tests/workers/atlas/core.test.mjs` 核对）。

### 现状表

| 表 | 用途 |
|---|---|
| `cats` | 奇趣收藏分类 |
| `links` | 奇趣收藏 |
| `imports` | 奇趣书签导入记录（原始文件在 R2 `imports/`） |
| `games` | 游戏（`device_id` 列无读写，接口里没有这个字段） |
| `music_albums` | 音乐专辑 / 单曲 |
| `music_tracks` | 音乐曲目 |
| `music_artists` | 歌手 |
| `music_tokens` | 播放令牌 |
| `quotes` | 日刻句子 |
| `collections` | 日刻专题 |
| `collection_quotes` | 专题与句子的对应 |
| `daily_pick` | 今日一句的锁定 |
| `book_items` | 书目 |
| `book_progress` | 阅读进度 |
| `book_upload_sessions` | 分片上传会话 |

## 部署

deploy.yml 的 `deploy-atlas`（needs `deploy-status-worker`、`deploy-janus`）：`wrangler d1 migrations apply`，记录线上版本，部署，核对线上版本切换，冒烟（各 `/<产品>/api/*` 落到本 Worker）；失败自动回滚到记录的版本。
