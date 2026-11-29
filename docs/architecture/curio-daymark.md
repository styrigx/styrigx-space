# 奇趣（curio）与日刻（daymark）

| 项 | 值 |
|---|---|
| 文档编号 | SGX-ARCH-012 |
| 版本 | 2.2 |
| 日期 | 2026-11-29 |
| 状态 | 现行 |
| 取代 | `docs/curio/STRUCTURE.md`、`docs/daymark/STRUCTURE.md` |

## 1. 范围

两个带数据的子站：页面在 `space/web/` 的 Hugo 站里，数据接口同在一个 Worker `styrigx-atlas-core`（2026-11-14 由原 `styrigx-curio-core`、`styrigx-daymark-core` 合并进 atlas-core）。两站结构相同，本文合并描述，差异分列。

| | 奇趣 | 日刻 |
|---|---|---|
| 地址 | `https://styrigx.com/curio/`，中文 `/curio/zh/` | `https://styrigx.com/daymark/`，中文 `/daymark/zh/` |
| 接口 | `styrigx.com/curio/api/*` → `styrigx-atlas-core` | `styrigx.com/daymark/api/*` → `styrigx-atlas-core` |
| Worker 代码 | `workers/atlas-core/src/curio/` | `workers/atlas-core/src/daymark/` |
| 数据 | D1 `styrigx-atlas-core`；R2 `styrigx-atlas-core`（两站共用） | D1 `styrigx-atlas-core`（两站共用） |
| 测试 | `tests/curio/`、`tests/workers/atlas-core/curio*.test.mjs` | `tests/daymark/`、`tests/workers/atlas-core/daymark*.test.mjs` |

## 2. 页面

| 位置 | 奇趣 | 日刻 |
|---|---|---|
| 内容 | `content/curio/`：首页 `_index`（发现）+ `404`（中文 `<名>.zh.md`）；设备、电影子页奇趣重组 PR 3（2026-11-23）删了，`/curio/devices/`、`/curio/movies/` 直接 404、不跳；游戏、音乐已拆成独立子站 `/games/`、`/music/`（`content/games/`、`content/music/`） | `content/daymark/`：首页 |
| 模板 | `layouts/curio/`（`baseof`、`section`、`notfound`、`section.curiositemap.xml`）+ `layouts/partials/curio/` | `layouts/daymark/` + `layouts/partials/daymark/` |
| 脚本 | `assets/curio/js/`：`curio.js`（发现）、`curio-list.js`（奇趣重组 PR 3 删了 `curio-home.js`、`curio-items.js`、`curio-movies.js`；游戏脚本在 `assets/games/js/`，音乐在 `assets/music/js/`） | `assets/daymark/js/daymark.js`（余响 · 拾录 · 百味三栏、记一句、日期条） |
| 继承主站外观 | `assets/curio/js/sgx/`（`ui-inherit-run.js`、`topbar-host.js`；`shell-accent.js` 随自定义主题色 2026-11-12 删除） | `assets/daymark/js/sgx/` |
| 字符串表 | `data/curio/i18n/` | `data/daymark/i18n/` |

2.1 两站都 MUST 使用主站的共享外壳（顶栏、导航面板、调色板 token、`ui-cookie-read.js`、`lang-boot.js`），MUST NOT 复制。样式表 `@import` 主站 `assets/common/css/*.css`。

2.2 CSS 类名前缀：奇趣 `cu-`，日刻 `dm-`；`bk-` 是沿用的共用弹层组件。

## 3. 接口

3.1 两站的接口各在 `workers/atlas-core/src/<站>/routes.js` 登记，与同目录 `api/` 一一对应（单测核对）；`_` 开头的是接口共用模块。

| 奇趣 `/curio/api/*` | 鉴权 |
|---|---|
| `links` | GET 公开（访客只有公开条目，账号已登录读全部）；写：进站 + 同源 + 账号会话 + `curio.write`（`items`、`movies`、`photo` 奇趣重组 PR 3 删了，不留别名；游戏走 `/games/api/*`） |
| `music`、`music-cover` | GET 公开：歌单 / 封面只有元数据，不含任何音频地址；`POST /api/music` 管理：进站 + 账号会话 + `curio.write` |
| `music-play`、`music-stream` | 听：要进站（签播放令牌、取音频，no-store） |
| `music-upload` | 进站 + 账号会话 + `curio.write` |
| `icon` | GET 公开 |
| `preview`、`import`、`export` | 要进站（网页预览、书签导入导出；导入另要账号复验） |

| 日刻 `/daymark/api/*` | 鉴权 |
|---|---|
| `today` | GET 公开（CORS 只给 `https://styrigx.com`）；PUT 设为今日：同源 + 账号会话 + `daymark.write` |
| `days` | GET 公开：往前几天的「今日一句」（只读 `daily_pick`，最多 31 天） |
| `quotes`、`collections` | GET 公开（未登录账号只有公开句子）；写：进站 + 同源 + 账号会话 + `daymark.write` |

3.2 访问档（v5 S3）：每站的 `src/<站>/routes.js` 有自己的 `ROUTE_ACCESS`（方法 + 路径精确匹配，表里没有的一律要进站，fail closed；单测对整张表快照）。要进站的接口经服务绑定 `SPACE`（`SpaceVerifier.conclusion()`）问站点核心，没有进站会话 401；写操作再看账号结论里的作用域。公开读不拒绝，只在要私密行 / `canManage` 时问结论（组权限 v1.1 起经公用 `src/common/visibility.js` 的 `visibility()`，分别问 action `private` = `<产品>-use`、`manage` = `<产品>-manage`；ADR-0007）。

3.3 搜索索引：写接口成功后重建、每小时兜底（2026-11-10 起由 styrigx-status 的 41 分 Cron 经服务绑定 `JOB_ATLAS` 调 atlas-core 的 `HourlyJob`，先奇趣后日刻），写 KV `KV_SEARCH_INDEX` 的 `site:curio` / `site:daymark`（内容没变不写；私密条目标 `private`）。

3.4 奇趣另有 RPC 入口 `CurioReader`（atlas-core `src/curio/rpc/reader.js`），给 `styrigx-ai` 做只读固定查询（专辑曲目；最近电影 `recentMovies` 随电影在奇趣重组 PR 3 删了），模型不写 SQL。日刻另有 `DaymarkReader`（atlas-core `src/rpc/daymark-reader.js`，R-35）：问句带「今天 + 日刻」时给 `styrigx-ai` 今日一句（只出公开句子，同 `GET /daymark/api/today`）。

3.5 奇趣图片响应 `private, no-cache` + ETag + `Vary: Cookie`，304 排在会话与可见性检查之后。

3.6 书库接口 `/book/api/*`（设计稿 space-tasks「2026-11-28 书库并入 space 设计稿-v1.0」第 1 个 PR；页面见 3.7，导航入口另开 PR）。同一个 Worker `styrigx-atlas-core`：代码 `workers/atlas-core/src/book/`（`app.js` 分流、`routes.js` 路由表与访问表、`api/` 一一对应），由 `src/app.js` 按前缀 `/book/api/` 交给 `book/app.js`（响应头 `X-Book-Runtime: worker`）。product `book`，组 `book-use` / `book-manage` 由账号 Worker 路由表按 product 推出。

| 书库 `/book/api/*` | 鉴权 |
|---|---|
| `status` | GET 公开：`{storage_enabled}`（R2_BOOKS 绑没绑） |
| `books`、`file`、`cover`、`shelf`、`shelf/cover` | GET 公开：公开书谁都能读；私密书要 `book-use`（公用 `canSeePrivate` / `privateNotFound`），看不到的列表里没有、文件 / 封面 / 书单封面 404，和不存在一样；`file` 支持 Range（206 / 416）；`shelf` 只列 `in_shelf` 的书，`read_url` 只给公开书；`shelf`、`shelf/cover` 另有 OPTIONS（CORS 只给 `https://styrigx.com`） |
| `private/books`、`private/file`、`private/cover`、`private/me`、`private/progress`（GET / PUT） | `book-use`：全部书 + 阅读进度、按 id / key 取文件和封面、读写进度（PUT 另要同源） |
| `admin/books`、`admin/book`（PUT / DELETE）、`admin/books/backfill-covers`、`admin/cover`、`admin/upload/init`、`part`、`complete`、`abort` | `book-manage` + 同源：管理列表、改信息 / 可见性 / 书单 / 封面、删一本（R2 文件和封面、进度一起）、补封面、上传封面、分片上传（单本 ≤ 500 MB；上传会话 `book_upload_sessions` 2 小时内有效，同一个 uploadId 可续传） |

数据：D1 绑定 `D1_BOOKS`（库 `styrigx-atlas-core`，表 `book_items`、`book_progress`、`book_upload_sessions`，迁移 `0003_book`）；R2 绑定 `R2_BOOKS`（桶 `styrigx-atlas-core`，书文件 `book/files/<uuid>.epub|pdf`、封面 `book/covers/<uuid>.webp`）。书库不进全站搜索索引，没有每小时任务。测试：`tests/workers/atlas-core/book.test.mjs`（路由表、权限两档、私密 404、读接口、进度、管理）、`book-upload.test.mjs`（分片上传、续传、会话、补封面）。

3.7 书库页面（设计稿第 2 个 PR）：第六个子站 `https://styrigx.com/book/`，中文 `/book/zh/`，和其他子站同一个 Hugo 站、同一套共享外壳（顶栏、页脚、调色板、`lang-boot.js`、`ui-cookie-read.js`）；还不在导航面板里。

| 位置 | 书库 |
|---|---|
| 内容 | `content/book/`：书架 `_index`（附带站点地图 `/book/sitemap.xml`，只列书架两种语言）、阅读器 `read`（`/book/read/?id=<书 id>`）、上传 `admin`（`/book/admin/`），中文 `<名>.zh.md`（front matter 写 `url: /book/zh/…`）；阅读器、上传页 `noindex`、不进列表 |
| 模板 | `layouts/book/`：`baseof`（页脚是可替换的 `footer` 块）、`section`（书架 + 详情 / 删除确认两个 `<dialog>`）、`read`（阅读器整屏，`footer` 块换成空）、`admin`、`section.booksitemap.xml` |
| 脚本 | `assets/book/js/`：`shelf.js`（书架）+ `shelf-core.js`（过滤 / 排序 / 最近条，纯函数）；`reader.js`（阅读器）+ `reader-core.js`（设置、进度、格式，纯函数）；`admin.js` + `upload-queue.js` + `upload-core.js`（上传页、上传队列、分片上传流程）；`book-core.js`（接口地址、能力探测、封面）、`book-meta.js`（本地解析：文件头、SHA-256、元数据、封面压 WebP）；继承主站外观 `assets/book/js/sgx/`（`ui-inherit-run.js`、`topbar-host.js`） |
| 样式 | `assets/book/css/input.css`：只 `@import` 共享外壳 `tokens.css` / `frame.css`，加最小重置和 `bo-` 规则，不用 Tailwind；`space/scripts/build/build-css.cjs` 展开成 `main.css`（不进仓库），Hugo 压缩 + 加指纹 |
| 文案 | `data/book/i18n/en.yaml`、`zh.yaml`；页面脚本的表 `js.book`（书架）、`js.bookReader`（阅读器）、`js.bookUpload`（上传） |
| 第三方库 | `static/book/vendor/`：foliate-js（EPUB）、pdf.js（PDF，worker `pdf.worker.min.mjs`），版本写死在根 `package.json`，`space/scripts/gen/sync-book-vendor.mjs` 按白名单从 `node_modules` 拷（CI `--check`）；页面运行时动态 import，不打包；`_headers` 给 `/book/vendor/*` `no-cache`，`/book/css/*`、`/book/js/*` 一年 immutable |

- 书架：先探能力（`private/me` 200 = `book-use`，`admin/books` 200 = `book-manage`）。访客只看公开书，公开书 ≥ 8 本时出「最近添加」条；`book-use` 取 `private/books`（全部书 + 进度），多出「在读」tab、阅读状态 chips、进度角标、最近阅读条，默认按最近阅读排序；只有 `book-manage` 的取 `admin/books`。分组 tab（全部 / 在读 / 书单）、grep、排序、布局（列表 / 网格 / 大封面）、随机打开一本、格式 chips。详情弹层：开始 / 继续阅读；`book-manage` 另有公开给访客、放进书单、换封面（上传图片 / 从书里重新提取）、改书名作者、删除（确认框）、命令链里的上传与补封面。
- 阅读器：EPUB 用 `<foliate-view>`，PDF 逐页画 canvas（只画看得见的前后两页，双指缩放）；上栏目录、书内搜索（EPUB）、设置（阅读模式、字号、页边距、行距；PDF 适应宽度 / 整页 / 自定义缩放），下栏进度条；正文左右三分之一翻页、中间显隐上下栏，← → 翻页。没有阅读器自己的主题：EPUB 正文底色 / 字色 / 链接色取共享外壳调色板当前值（调色板变了跟着变），PDF 页在深色调色板下反色。进度：localStorage `sgx-book-progress-<id>`，`book-use` 时 2 秒合并一次 `PUT private/progress {id, location, percent}`（EPUB 位置是 CFI、PDF 是页码），离开页面 keepalive 补发；打开时本地和接口取新的。设置存 `sgx-book-reader`。
- 上传页：存储没接上（`status` 的 `storage_enabled: false`）显示「暂未开放」；没有 `book-manage` 只显示提示，页面上没有上传入口。选文件 / 拖放 → 本地校验和解析 → 每本一张卡填信息 → 10 MB 一片分片上传；单片网络错误自动重试，重试用完保留续传状态，「续传」从断开的那片接着传。
- CSP：子站不发主站的 Report-Only CSP（`gen-csp.mjs` 的 `SUBSITE_DIRS` 含 `book`）；强制的只有 `frame-ancestors` / `object-src` / `base-uri`，阅读器不受影响。pdf.js 关掉 `isEvalSupported`。
- 测试：`tests/book/*.test.mjs`（纯逻辑、页面接线、字符串表、外观继承、vendor 白名单、上传流程对真接口）进 `npm run test:sites`；e2e `tests/book/e2e/`（`deploy.yml` 的 `e2e-sites (book)`）：接口用 `page.route` 转给真的 atlas-core 书库代码（`tests/workers/atlas-core/_book-env.mjs` 的内存 D1 / R2），测空书架、访客看不到管理与上传、EPUB / PDF 打开与进度、断网后续传；视觉 `book-visual.spec.mjs` 只在有基线目录或 `SGX_SHOTS=1` 时截图，基线由 `update-snapshots.yml` 生成。

## 4. 迁移

4.1 迁移文件 `NNNN_snake_case.sql`，已上线的文件 MUST NOT 改名、重新编号或修改；只进不退，新迁移 MUST 兼容旧代码（部署回滚不回滚 D1）。

4.2 现有迁移（`workers/atlas-core/migrations/`）：`0001_curio`、`0002_daymark`、`0003_book`（书库三张表，见 3.6），只有结构，等于原两个 Worker 各自旧迁移跑完的结果（数据 2026-11-14 从旧库拷入；`daily_pick.set_by` 取 `'auto'` 或 `'grant'`）。旧迁移随旧目录删除（见 git 历史）；首批种子留在 `docs/ops/curio-seed.sql`、`docs/ops/daymark-seed.sql`，只给空库用，MUST NOT 放进 `migrations/`。

## 5. 部署

由 `.github/workflows/deploy.yml` 的 `deploy-atlas-core` 部署，排在 `deploy-space-core` 之后（服务绑定 `SPACE` 要它先在）。见 SGX-OPS-001。
