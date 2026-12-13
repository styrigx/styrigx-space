# 奇趣（curio）与日刻（daymark）

| 项 | 值 |
|---|---|
| 文档编号 | SGX-ARCH-012 |
| 版本 | 2.6 |
| 日期 | 2026-12-08 |
| 状态 | 现行 |

## 1. 范围

两个带数据的子站：页面在 `space/web/` 的 Hugo 站里，数据接口同在一个 Worker `styrigx-atlas`。两站结构相同，本文合并描述，差异分列；书库见 3.6、3.7。音乐子站（`/music/`）的接口与档见 SGX-SPEC-004 和 `space/workers/atlas/README.md`。

| | 奇趣 | 日刻 |
|---|---|---|
| 地址 | `https://styrigx.com/curio/`，中文 `/curio/zh/` | `https://styrigx.com/daymark/`，中文 `/daymark/zh/` |
| 接口 | `styrigx.com/curio/api/*` → `styrigx-atlas` | `styrigx.com/daymark/api/*` → `styrigx-atlas` |
| Worker 代码 | `space/workers/atlas/src/curio/` | `space/workers/atlas/src/daymark/` |
| 数据 | D1 `styrigx-atlas`；R2 `styrigx-atlas`（两站共用） | D1 `styrigx-atlas`（两站共用） |
| 测试 | `tests/curio/`、`tests/workers/atlas/curio*.test.mjs` | `tests/daymark/`、`tests/workers/atlas/daymark*.test.mjs` |

## 2. 页面

| 位置 | 奇趣 | 日刻 |
|---|---|---|
| 内容 | `content/curio/`：首页 `_index`（发现）+ `404`（中文 `<名>.zh.md`）；音乐是独立子站 `/music/`（`content/music/`） | `content/daymark/`：首页 |
| 模板 | `layouts/curio/`（`baseof`、`section`、`notfound`、`section.curiositemap.xml`）+ `layouts/partials/curio/` | `layouts/daymark/` + `layouts/partials/daymark/` |
| 脚本 | `assets/curio/js/`：`curio.js`（发现）、`curio-list.js`（音乐脚本在 `assets/music/js/`） | `assets/daymark/js/daymark.js`（余响 · 拾录 · 百味三栏、记一句、日期条） |
| 继承主站外观 | `assets/curio/js/sgx/`（`ui-inherit-run.js`、`topbar-host.js`） | `assets/daymark/js/sgx/` |
| 字符串表 | `data/curio/i18n/` | `data/daymark/i18n/` |

2.1 两站都 MUST 使用主站的共享外壳（顶栏、导航面板、调色板 token、`ui-cookie-read.js`、`lang-boot.js`），MUST NOT 复制。样式表 `@import` 主站 `assets/common/css/*.css`。

2.2 CSS 类名前缀：奇趣 `cu-`，日刻 `dm-`；`bk-` 是沿用的共用弹层组件。

## 3. 接口

3.1 两站的接口各在 `space/workers/atlas/src/<站>/routes.js` 登记，与同目录 `api/` 一一对应（单测核对）；`_` 开头的是接口共用模块。

| 奇趣 `/curio/api/*` | 档 |
|---|---|
| `me` | GET 公开：`{manage, curio.links, curio.icon}`（v6.5.5 第 37 条） |
| `categories`、`links` | GET 变量 `curio.links`（分页）：前后台分离 U2 起按 `use` 开关——访客只有对外可见的（收藏自己 `use` 开且分类 `use` 开；分类 `use` 开且有对外可见的收藏），不带 `use`；`curio-manage` 成员拿全部、带 `use`，`private, no-store`，两种都 `Vary: Cookie`；POST、`PATCH` / `DELETE …/<id>`、`POST …/reorder`：`curio-manage` + 同源（`PATCH {use}` 是开关，新建默认关） |
| `links/<id>/icon` | GET 变量 `curio.icon`：对外不可见的收藏的图标只给 `curio-manage`，看不到 = 404 |
| `previews` | POST：`curio-manage` + 同源（添加收藏时抓标题 / 图标） |
| `links/export`、`links/import` | `root`（导出全部收藏含未公开的、批量导入书签，导入默认未公开、`?use=1` 导入为公开）；站长在 /admin/curio/ 就地验通行密钥领一次性票（GUI 单次票，v6.5.5 第 17 条；`JanusVerifier.admitSudoTickets` 核销） |

| 日刻 `/daymark/api/*` | 档 |
|---|---|
| `me` | GET 公开：`{use, manage}`（按 action `private` / `manage` 问） |
| `today` | GET 公开（同源，`{picked_on, quote}`）；PUT 设为今日（body `{quote_id}`）：`daymark-manage` + 同源 |
| `days` | GET 公开：往前几天的「今日一句」（只读 `daily_pick`，最多 31 天；「一天」按北京时间切） |
| `quotes`、`collections` | GET 公开（分页）：私密句子只给 `daymark-use`；POST、`PATCH` / `DELETE …/<id>`、`POST collections/reorder`：`daymark-manage` + 同源；`DELETE collections/<id>`（删整个专题）：`root` |

3.2 访问档：每站的 `src/<站>/routes.js` 有自己的 `ROUTE_ACCESS`（方法 + 路径精确匹配；书库、奇趣、日刻 A4 起路径参数 `:名` 逐段比对、字面路径优先，`public` / `entry`；表里没有的一律 `entry`，fail closed；单测对整张表快照）。`entry` 的接口经服务绑定 `JANUS`（`JanusVerifier.admit()`）问站点核心、由账号 Worker 按它的路由表与 `permits()` 判档：没有身份 401 `unauthorized`，档不够 403 `forbidden`（书库、奇趣、日刻已套信封：`common.unauthorized`、`common.forbidden`）。公开读不拒绝，只在要私密行、`GET …/me` 时经公用 `src/common/visibility.js` 的 `visibility()` 分别问 action `private`（= `<产品>-use`）、`manage`（= `<产品>-manage`）（ADR-0007，历史）。每条路由的档见 SGX-SPEC-004。

3.3 搜索索引：写接口成功后重建、每小时兜底（styrigx-status 的 41 分 Cron 经服务绑定 `JOB_ATLAS` 调 atlas 的 `HourlyJob`，先奇趣后日刻），写 KV `KV_SEARCH_INDEX` 的 `site:curio` / `site:daymark`（内容没变不写；私密条目标 `private`）。

3.4 奇趣另有 RPC 入口 `CurioReader`（atlas `src/curio/rpc/reader.js`），给 `styrigx-ai` 做只读固定查询（专辑曲目），模型不写 SQL。日刻另有 `DaymarkReader`（atlas `src/rpc/daymark-reader.js`）：问句带「今天 + 日刻」时给 `styrigx-ai` 今日一句（只出公开句子，同 `GET /daymark/api/today`）。

3.5 奇趣图片响应 `private, no-cache` + ETag + `Vary: Cookie`，304 排在会话与可见性检查之后。

3.6 书库接口 `/book/api/*`（设计稿 space-tasks「2026-11-28 书库并入 space 设计稿-v1.0」；页面见 3.7）。同一个 Worker `styrigx-atlas`：代码 `space/workers/atlas/src/book/`（`app.js` 分流、`routes.js` 路由表与访问表、`api/` 一一对应），由 `src/app.js` 按前缀 `/book/api/` 交给 `book/app.js`（响应头 `X-Book-Runtime: worker`）。product `book`，组 `book-use` / `book-manage` 由账号 Worker 路由表按 product 推出。路径、信封、错误码、分页、时间按 API 契约 A4 book（SGX-API-001）：权限不进路径，JSON 一律信封，码登记在 atlas `src/errors.js`（`common.*`、`book.*`），时间输出 ISO。

| 书库 `/book/api/*` | 鉴权 |
|---|---|
| `status`、`me` | GET 公开：`status` → `{storage_enabled}`（R2_BOOKS 绑没绑）；`me` → `{use, manage}`（按 `book-use` / `book-manage` 两档问，访客两样 false） |
| `books`、`books/<id>/file`、`books/<id>/cover` | GET 公开：公开书谁都能读；私密书要 `book-use`（公用 `canSeePrivate` / `privateNotFound`），看不到的列表里没有、文件 / 封面 404，和不存在一样；`books` 分页（`limit` 默认 50、上限 200，`cursor` 不透明），能看私密的每本另带 `percent`、`progress_updated_at`；文件、封面不套信封，支持 Range（206 / 416） |
| `books/<id>/progress`（GET / PUT） | `book-use`：读写阅读进度（PUT 另要同源） |
| `books/count`、`books/<id>`（PATCH / DELETE）、`covers`、`covers/backfill`、`uploads`、`uploads/<id>/parts/<n>`（PUT）、`uploads/<id>/complete`、`uploads/<id>/abort` | `book-manage` + 同源：本数与总字节、改信息 / 可见性 / 书单 / 封面、删一本（R2 文件和封面、进度一起）、上传封面（键由服务端生成）、补封面、分片上传（单本 ≤ 500 MB；上传会话 `book_upload_sessions` 2 小时内有效，同一个 `<id>` 可续传，键按 `<id>` 从会话查） |

数据：D1 绑定 `D1_BOOKS`（库 `styrigx-atlas`，表 `book_items`、`book_progress`、`book_upload_sessions`，迁移 `0003_book`）；R2 绑定 `R2_BOOKS`（桶 `styrigx-atlas`，书文件 `book/files/<uuid>.epub|pdf`、封面 `book/covers/<uuid>.webp`）。书库不进全站搜索索引，没有每小时任务。测试：`tests/workers/atlas/book.test.mjs`（路由表、信封、权限两档、私密 404、读接口与分页、进度、管理）、`book-upload.test.mjs`（分片上传、续传、会话、补封面）。

3.7 书库页面：子站 `https://styrigx.com/book/`，中文 `/book/zh/`，和其他子站同一个 Hugo 站、同一套共享外壳（顶栏、页脚、调色板、`lang-boot.js`、`ui-cookie-read.js`）；导航面板里是 05 书库。

| 位置 | 书库 |
|---|---|
| 内容 | `content/book/`：书架 `_index`（附带站点地图 `/book/sitemap.xml`，只列书架两种语言）、阅读器 `read`（`/book/read/?id=<书 id>`）、上传 `admin`（`/book/admin/`），中文 `<名>.zh.md`（front matter 写 `url: /book/zh/…`）；阅读器、上传页 `noindex`、不进列表 |
| 模板 | `layouts/book/`：`baseof`（页脚是可替换的 `footer` 块）、`section`（书架 + 详情 / 删除确认两个 `<dialog>`）、`read`（阅读器整屏，`footer` 块换成空）、`admin`、`section.booksitemap.xml` |
| 脚本 | `assets/book/js/`：`shelf.js`（书架）+ `shelf-core.js`（过滤 / 排序 / 最近条，纯函数）；`reader.js`（阅读器）+ `reader-core.js`（设置、进度、格式，纯函数）；`admin.js` + `upload-queue.js` + `upload-core.js`（上传页、上传队列、分片上传流程）；`book-core.js`（接口地址、能力探测、封面）、`book-meta.js`（本地解析：文件头、SHA-256、元数据、封面压 WebP）；继承主站外观 `assets/book/js/sgx/`（`ui-inherit-run.js`、`topbar-host.js`） |
| 样式 | `assets/book/css/input.css`：只 `@import` 共享外壳 `tokens.css` / `frame.css`，加最小重置和 `bo-` 规则，不用 Tailwind；`space/scripts/build/build-css.cjs` 展开成 `main.css`（不进仓库），Hugo 压缩 + 加指纹 |
| 文案 | `data/book/i18n/en.yaml`、`zh.yaml`；页面脚本的表 `js.book`（书架）、`js.bookReader`（阅读器）、`js.bookUpload`（上传） |
| 第三方库 | `static/book/vendor/`：foliate-js（EPUB）、pdf.js（PDF，worker `pdf.worker.min.mjs`），版本写死在根 `package.json`，`space/scripts/gen/sync-book-vendor.mjs` 按白名单从 `node_modules` 拷（CI `--check`）；页面运行时动态 import，不打包；`_headers` 给 `/book/vendor/*` `no-cache`，`/book/css/*`、`/book/js/*` 一年 immutable |

- 书架：先探能力（`GET me` → `{use, manage}`），书目一律 `GET books` 按 `next_cursor` 取完（服务端按身份给）。访客只看公开书，公开书 ≥ 8 本时出「最近添加」条；`book-use` 拿到全部书 + 进度，多出「在读」tab、阅读状态 chips、进度角标、最近阅读条，默认按最近阅读排序。分组 tab（全部 / 在读 / 书单）、grep、排序、布局（列表 / 网格 / 大封面）、随机打开一本、格式 chips。详情弹层：开始 / 继续阅读；`book-manage` 另有公开给访客、放进书单、换封面（上传图片 / 从书里重新提取）、改书名作者、删除（确认框）、命令链里的上传与补封面。
- 阅读器：EPUB 用 `<foliate-view>`，PDF 逐页画 canvas（只画看得见的前后两页，双指缩放）；上栏目录、书内搜索（EPUB）、设置（阅读模式、字号、页边距、行距；PDF 适应宽度 / 整页 / 自定义缩放），下栏进度条；正文左右三分之一翻页、中间显隐上下栏，← → 翻页。没有阅读器自己的主题：EPUB 正文底色 / 字色 / 链接色取共享外壳调色板当前值（调色板变了跟着变），PDF 页在深色调色板下反色。进度：localStorage `sgx-book-progress-<id>`，`book-use` 时 2 秒合并一次 `PUT books/<id>/progress {location, percent}`（EPUB 位置是 CFI、PDF 是页码），离开页面 keepalive 补发；打开时本地和接口取新的。设置存 `sgx-book-reader`。
- 上传页：存储没接上（`status` 的 `storage_enabled: false`）显示「暂未开放」；没有 `book-manage`（`GET books/count` 不成功）只显示提示，页面上没有上传入口。选文件 / 拖放 → 本地校验和解析 → 每本一张卡填信息 → 10 MB 一片分片上传；单片网络错误自动重试，重试用完保留续传状态，「续传」从断开的那片接着传。
- CSP：书架、上传页同其他子站（SGX-ARCH-001 10.3）。阅读器 `/book/read/`、`/book/zh/read/` 强制 `script-src 'self' <全站内联脚本哈希>`（不含 `blob:`、`unsafe-*`）：EPUB 章节在 `blob:` iframe 里、继承页面 CSP，书里的脚本不执行；其余指令是阅读器自己的 Report-Only（SGX-ARCH-001 10.4）。pdf.js 关掉 `isEvalSupported`，worker 是同源文件。e2e 的阅读器页面按部署产物的 `_headers` 补头（`tests/book/e2e/_harness.mjs`），`reader-csp.spec.mjs` 测页面零违规、章节脚本被拦。
- 测试：`tests/book/*.test.mjs`（纯逻辑、页面接线、字符串表、外观继承、vendor 白名单、上传流程对真接口）进 `npm run test:sites`；e2e `tests/book/e2e/`（`deploy.yml` 的 `e2e-sites (book)`）：接口用 `page.route` 转给真的 atlas 书库代码（`tests/workers/atlas/_book-env.mjs` 的内存 D1 / R2），测空书架、访客看不到管理与上传、EPUB / PDF 打开与进度、断网后续传；视觉 `book-visual.spec.mjs` 只在有基线目录或 `SGX_SHOTS=1` 时截图，基线由 `update-snapshots.yml` 生成。

## 4. 迁移

4.1 迁移文件 `NNNN_snake_case.sql`，已上线的文件 MUST NOT 改名、重新编号或修改；只进不退，新迁移 MUST 兼容旧代码（部署回滚不回滚 D1）。

4.2 迁移账本与现状表见 `space/workers/atlas/README.md`「数据与迁移」。首批种子在 `docs/ops/curio-seed.sql`、`docs/ops/daymark-seed.sql`，只给空库用，MUST NOT 放进 `migrations/`。

## 5. 部署

由 `.github/workflows/deploy.yml` 的 `deploy-atlas` 部署，排在 `deploy-janus` 之后（服务绑定 `JANUS` 要它先在）。见 SGX-OPS-001。
