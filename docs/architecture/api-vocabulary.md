# API 词表

| 项 | 值 |
|---|---|
| 文档编号 | SGX-API-002 |
| 版本 | 1.14 |
| 日期 | 2026-12-13 |
| 状态 | 现行（分批落地，进度见 SGX-API-001 第 11 节） |

> 规则在 [`api-contract.md`](api-contract.md)（SGX-API-001），决定在 [ADR-0009](../decisions/ADR-0009-api-contract.md)。本页是**登记处**：域、动作、资源、CLI 保留命令族。
> `space/scripts/check/check-api-vocab.mjs` 读本页第 2–5 节的表（第一列的 `代码` 是登记的词），对照代码里的路径、RPC 方法、CLI 命令、`/api/identity` 的 action；`check-error-codes.mjs` 读第 2 节核错误码的命名空间。改表格式时一起改两个脚本和它们的单测。

## 1. 用法

1.1 同一个资源词在路径、RPC 方法、事件名、错误码命名空间、CLI 命令里写成同一个词（SGX-API-001 §2）。

1.2 新词先登记再使用：加资源、加动作、加保留命令，都在同一个 PR 里改本页。

1.3 第 4 节的「状态」：**已定**的词由检查脚本当作已登记；**待定（批次）**的行只记现行路径，词在那一批的 PR 里定下并改成已定。待定行不算登记，检查脚本照常报告它们。

1.4 「默认排序」在该资源所属批次的 PR 里照代码现状填写（SGX-API-001 §5），A0 先空着。

1.5 **单例**：第 4 节「现行路径」一格写了「单例」的行，该行的资源词是单例。RPC 方法名正好是本模块的已定单例资源词时，检查脚本把它当作读取，不再要求「动作 + 资源」（如 `DaymarkReader.today`）。

## 2. 域

错误码的命名空间也取自本表，另加请求层公共的 `common`。

| 域 | 宿主 | 说明 |
|---|---|---|
| `account` | account | 身份、会话、设备、用户与组、站点资料 |
| `janus` | janus | 网关自有的接口（搜索、地理、审计转发） |
| `ai` | ai | AI 对话与模型 |
| `proxy` | proxy | 代理订阅 |
| `status` | status | 服务状态汇总 |
| `book` | atlas | 书库 |
| `curio` | atlas | 奇趣 |
| `daymark` | atlas | 日刻 |
| `music` | atlas | 音乐 |

atlas 本身不是域，它是四个产品域的宿主。

## 3. 动作

| 动作 | 说明 |
|---|---|
| `list` | 列表（`GET /<资源>`） |
| `get` | 取一个（`GET /<资源>/<id>`） |
| `create` | 新建（`POST /<资源>`） |
| `update` | 改（`PATCH /<资源>/<id>`） |
| `delete` | 删（`DELETE /<资源>/<id>`） |
| `count` | 计数（`GET /<资源>/count`） |
| `import` | 批量导入 |
| `export` | 导出 |
| `upload` | 上传文件 |
| `complete` | 完成一个多步操作（如分片上传） |
| `abort` | 放弃一个多步操作 |
| `play` | 签播放令牌 |
| `revoke` | 吊销 |
| `rotate` | 轮换 |
| `refresh` | 刷新（代理订阅：终端 `sub update` = `POST /proxy/api/sources/<name>/refresh` = `ProxyAdmin.refreshSources`；`update` 只指改字段，A5 起） |
| `admit` | 准入判定 |
| `notify` | 发通知 |
| `run` | 跑一次定时任务 |
| `ping` | 健康探测：巡检经服务绑定调命名入口，回 `{ok:true}`，不带资源词（`AccountJanitor.ping`、atlas `HourlyJob.ping`；Gray 2026-12-10 定） |
| `backfill` | 补齐已有条目缺的字段（书库：按 R2 里已有的封面补 `cover_key`） |
| `reorder` | 按给的 `ids` 重排一组条目（奇趣：全部分类、一个分类里的收藏；Gray 2026-12-08 定） |
| `merge` | 把一个条目并进另一个（`{into}`，原条目删掉；音乐：歌手；Gray 2026-12-08 定） |

## 4. 资源

| 资源 | 域 | 现行路径 | 默认排序 | 状态 |
|---|---|---|---|---|
| `devices` | account | `GET /api/devices`、`POST /api/devices/<n>/revoke`、`POST /api/devices/revoke`（A2 起；原 `POST /api/account/devices` 的 action） | 最早登录的在前（会话 `created_at` 升序；同一台设备按最早那个会话排） | 已定 |
| `tokens` | account | 无（API 形态的凭证，只定规范） | — | 已定 |
| `users` | account | `POST /api/identity`（usermod；useradd、userdel 随普通用户删除，v6.5.5 第 38 条） | — | 已定 |
| `groups` | account | `POST /api/identity`（groups、usermod） | — | 已定 |
| `passkeys` | account | `POST /api/identity`（passkey-*） | — | 已定 |
| `identity` | account | `POST /api/identity` | — | 已定（保留族入口，单数，见第 5 节） |
| `profile`、`avatar`、`prefs` | account | `GET`、`PUT /api/profile`；`PUT`、`DELETE /api/avatar`，`GET /avatar/:file`；`GET`、`PUT /api/prefs`（A2 起写由 POST 改 PUT） | — | 已定（单例资源，单数；全站一份，归站长。Gray 2026-12-04 定） |
| `console` | account | `GET /api/console`（控制台入口资格：`console` 档，回 204、不带数据；网关 /admin 守卫的 ADMIN_PROBE） | — | 已定（单例资源，单数；Gray 2026-12-12 21:56 定，v6.5 权限设计稿 v6.5.4 第 5b 条） |
| `audits`、`sudo-tickets` | account | RPC `AccountVerifier.listAudits`、`createAudits`、`admitSudoTickets`（A2 起；原 `auditList`、`auditRoot`、`sudoAdmit`）；票由 `POST /api/identity` 的 `sudo-grant` 发 | `audits`：新的在前（`ts` 降序） | 已定（Gray 2026-12-04 定） |
| `expired-users` | account | （v6.5.5 第 38 条起删除：临时用户没有了，RPC `AccountJanitor.deleteExpiredUsers` 与 styrigx-status 的每日任务 `JOB_ACCOUNT` 一起删；`AccountJanitor` 只剩 `ping`） | — | 已删 |
| `switches` | account | 单例（权限变量，全站一份）：`POST /api/identity` 的 `switch`（终端 `switch`：不带 name 列出调用者能拨的变量，`{name, value}` 拨一个，审计 `switch-set`）、`whoami` 回答里的 `switches`；RPC `AccountVerifier.switches`（当前调用者能用的权限变量 `{ok, signedIn, switches}`） | 定义顺序（`access/switch-defs.js` SWITCHES） | 已定（单例集合，复数；v6.5 权限设计稿 v6.5.5 第 36、37 条、D3、D6） |
| `summary` | account | RPC `AccountAlert.notifySummary`（A6 起；原 `summary`）：昨天被单日上限压掉的提醒，今天还没发过信就单独补发一封计数，styrigx-status 每日一轮经服务绑定 `ALERT` 调 | — | 已定（Gray 2026-12-10 定） |
| `models` | ai | `GET /api/models`（A3 起；原 `GET /api/ai`） | 登记顺序（KV `ai:models`） | 已定 |
| `answers` | ai | `POST /api/answers`（问一句 = `answers create`，SSE 流式回答；A3 起，原 `POST /api/ai`）；终端命令仍叫 `ask` | — | 已定（Gray 2026-12-05 定；`/api/ai` 退役，不留例外） |
| `audits` | janus | `GET /api/audits`（root 审计卡，转 `AccountVerifier.listAudits`）；RPC `JanusVerifier.createAudits`（原样转 account） | 新的在前（`ts` 降序） | 已定 |
| `switches` | janus | 单例：RPC `JanusVerifier.switches`（原样转 `AccountVerifier.switches`；atlas 各产品 `/me` 用） | — | 已定（v6.5.5 第 37 条） |
| `sudo-tickets` | janus | RPC `JanusVerifier.admitSudoTickets`（A2 起；原 `sudoAdmit`，原样转 `AccountVerifier.admitSudoTickets`） | — | 已定 |
| `find`、`geo` | janus | `GET /api/find`、`GET /api/geo` | — | 已定（保留现名：`find` 与 CLI 命令 `find` 同词；Gray 2026-12-03 定） |
| `status` | status | `GET /api/status`（网关转 `STATUS` 的 `/summary`） | — | 已定（保留现名；Gray 2026-12-03 定。访问表里这一行的 product 是 `status`，所以挂在 status 域） |
| `sources` | proxy | `GET`、`POST /proxy/api/sources`；`PATCH`、`DELETE /proxy/api/sources/<name>`；`POST …/<name>/upload`、`POST …/<name>/refresh`（A2 起；原 `POST /api/account/proxy` 的 action，account 做门卫转 `ProxyAdmin`）；RPC `ProxyAdmin.listSources`、`createSources`、`updateSources`、`deleteSources`、`uploadSources`、`refreshSources`（A5 起；原 `status`、`addAirport`、`rename` / `setEnabled`、`remove`、`upload`、`update`），`ProxyRefresher.refreshSources`（原 `refreshSource`）；终端 `sub`、`sub add`、`sub mv` / `on` / `off`、`sub rm`、`sub upload`、`sub update` | — | 已定（Gray 2026-12-04 定挂 `/proxy/api/`；方法名 Gray 2026-12-09 定） |
| `nodes` | proxy | `GET /proxy/api/sources/<name>/nodes`（`sources/<name>` 的子资源：没加上国旗的节点原名）；RPC `ProxyAdmin.listNodes`（A5 起；原 `mapLs`）；终端 `sub map ls` | — | 已定 |
| `maps` | proxy | `GET`、`POST /proxy/api/maps`；`DELETE /proxy/api/maps/<word>`（映射词与丢弃词两张表共用；A5 起，原 `mappings`）；RPC `ProxyAdmin.listMaps`、`createMaps`、`deleteMaps`（原 `map`、`mapSet`、`mapRm`）；终端 `sub map`、`sub map <源词> [目标词]`、`sub map rm` | 映射词按 `pos`，丢弃词按 `pos` | 已定（资源词取终端 `sub map`，Gray 2026-12-09 定） |
| `token` | proxy | `GET /proxy/api/token`、`POST /proxy/api/token/rotate`（单例：下载令牌，所有来源共用；A5 起，原 `subscriptions`）；RPC `ProxyAdmin.getToken`、`rotateToken`（原 `showToken`）；终端 `sub show`、`sub token reset` | — | 已定（单例，单数；Gray 2026-12-09 定） |
| `key` | proxy | `PUT /proxy/api/key`（单例：age 公钥；A5 起，原 `POST /proxy/api/keys`）；RPC `ProxyAdmin.updateKey`（原 `setKey`）；终端 `sub key` | — | 已定（单例，单数；Gray 2026-12-09 定） |
| `fp` | proxy | `GET`、`PUT /proxy/api/fp`（单例：TLS 指纹；A5 起，原 `GET`、`POST /proxy/api/fingerprints`）；RPC `ProxyAdmin.getFp`、`updateFp`（原 `fp()`）；终端 `sub fp`、`sub fp <值>` | — | 已定（单例，单数；资源词取终端 `sub fp`，Gray 2026-12-09 定） |
| `proxy` | proxy | `/s/:token/:source`（成功是 age 密文；出错套信封：404 `common.not_found` 不区分原因、429 `common.rate_limited`、405 `common.method_not_allowed`、500 `common.internal`）、`/:rules`（规则集是文件命名空间，出错是上游原样透传的纯文本，不套信封）、`/healthz`（proxy.styrigx.com） | — | 已定（A5，Gray 2026-12-09 定） |
| `summary` | status | `GET /summary`（单例：站点状态、用量、额度；只经网关服务绑定 `STATUS` 读，网关 `GET /api/status` 原样转；A6 起套信封） | — | 已定（单例，单数；Gray 2026-12-10 定） |
| `books` | book | `GET /book/api/books`（list：`?limit`、`?cursor`；私密书与阅读进度 `percent`、`progress_updated_at` 只给 book-manage（v6.5.5 起 use 组删除）；访客能不能读由权限变量 `book.catalog` 定）、`GET /book/api/books/count`（`{count, bytes}`）、`PATCH`、`DELETE /book/api/books/<id>`（A4 book 起；原 `books`、`private/books`、`admin/books`、`admin/book?id=`） | 新的在前（`created_at` 降序，同一毫秒按 `id` 降序） | 已定 |
| `file`、`cover` | book | `GET /book/api/books/<id>/file`、`GET /book/api/books/<id>/cover`（`books/<id>` 的单数子资源，一本一个；不套信封，支持 Range；A4 book 起，原 `file?id=`、`private/file?id=`、`cover?key=`、`private/cover?key=`、`shelf/cover?id=`） | — | 已定（Gray 2026-12-08 定） |
| `covers` | book | `POST /book/api/covers`（传一张封面，键 `book/covers/<uuid>.webp` 由服务端生成，回 `{key}`）、`POST /book/api/covers/backfill`（A4 book 起；原 `admin/cover?key=`、`admin/books/backfill-covers`） | — | 已定 |
| `uploads`、`parts` | book | `POST /book/api/uploads`（开分片上传，回 `{id, key}`，`id` = uploadId）、`PUT /book/api/uploads/<id>/parts/<n>`、`POST /book/api/uploads/<id>/complete`、`POST /book/api/uploads/<id>/abort`（A4 book 起；原 `admin/upload/{init,part,complete,abort}`；键按 `<id>` 从上传会话查，客户端不传） | — | 已定 |
| `progress` | book | `GET`、`PUT /book/api/books/<id>/progress`（`books/<id>` 的子资源；A4 book 起，原 `private/progress`） | — | 已定 |
| `me`、`status` | book | `GET /book/api/me`（单例：这位访客在书库能做什么 `{manage, book.catalog, book.cover, book.read}`，v6.5.5 第 37 条起，原 `{use, manage}`；A4 book 起，代替 `private/me` 与 `admin/books` 探测）、`GET /book/api/status`（单例：`{storage_enabled}`） | — | 已定（Gray 2026-12-08 定） |
| `categories` | curio | `GET`、`POST /curio/api/categories`（list：`?limit`、`?cursor`；未登录与不在 `curio-manage` 的身份只回对外可见的分类——`use` 开且至少一条对外可见的收藏，不带 `use`；`curio-manage` 成员回全部，带 `use`，响应 `Cache-Control: private, no-store`，两种都带 `Vary: Cookie`；访客能不能读由权限变量 `curio.links` 定）、`PATCH`（body 带 `use` 布尔值，开关对外可见，新建默认关）、`DELETE /curio/api/categories/<id>`（只删空分类）、`POST /curio/api/categories/reorder`（`{ids}`，全部分类的新顺序）（U2 起用 `use` 代替 `private`；A4 curio 起；原 `POST /curio/api/links` 的 `cat.*`） | `pos`、`id` 升序 | 已定（Gray 2026-12-08 定） |
| `links` | curio | `GET`、`POST /curio/api/links`（list：`?limit`、`?cursor`；未登录与不在 `curio-manage` 的身份只回对外可见的收藏——自己 `use` 开且所属分类 `use` 开，不带 `use`；`curio-manage` 成员回全部，带 `use`，缓存头同 `categories`）、`PATCH`（body 带 `use` 布尔值，新建默认关）、`DELETE /curio/api/links/<id>`、`POST /curio/api/links/reorder`（`{category_id, ids}`，一个分类里的新顺序）、`GET /curio/api/links/export`（书签文件，不套信封，不带可见性）、`POST /curio/api/links/import`（书签原文，只回计数；默认未公开，`?use=1` 导入为公开，U2 起代替 `?private=0`）（导出、导入是 root，非 root 带一次性 sudo 票，/admin 经 GUI 通行密钥单次票领；U2 起用 `use` 代替 `private`；A4 curio 起；原 `link.*`、`export`、`import`；写接口只回这一条） | 分类 `id`、`pos`、`id` 升序 | 已定 |
| `icon` | curio | `GET /curio/api/links/<id>/icon`（`links/<id>` 的单数子资源，一条一个；不套信封；A4 curio 起，原 `icon?id=`） | — | 已定（Gray 2026-12-08 定） |
| `previews` | curio | `POST /curio/api/previews`（`{url}` → `{url, title, desc, icon}`；抓不到 502 `curio.preview_failed`，`detail.reason`；A4 curio 起，原 `GET preview?url=`） | — | 已定（Gray 2026-12-08 定） |
| `me` | curio | `GET /curio/api/me`（单例：这位访客在奇趣能做什么 `{manage, curio.links, curio.icon}`，v6.5.5 第 37 条起，原 `{use, manage}`；A4 curio 起，代替 links 回答里的 `canManage`、`showPrivate`） | — | 已定（Gray 2026-12-08 定） |
| `quotes` | daymark | `GET`、`POST /daymark/api/quotes`（list：`?limit`、`?cursor`；未登录与不在 `daymark-manage` 的身份只回对外可见的句子——`use` 开且不在任何专题或至少在一个 `use` 开的专题里，不带 `note`、`use`、`collections`；`daymark-manage` 成员回全部，带这三项，响应 `Cache-Control: private, no-store`，两种都带 `Vary: Cookie`）、`PATCH`（body 带 `use` 布尔值，开关对外可见，新建默认关）、`DELETE /daymark/api/quotes/<id>`（U1 起用 `use` 代替 `visibility`；A4 daymark 起；原 `PUT`、`DELETE ?id=`；写接口只回这一条，删除回 `{id}`） | 新的在前（`created_at` 降序，同一毫秒按 `id` 降序） | 已定（Gray 2026-12-08 定） |
| `collections` | daymark | `GET`、`POST /daymark/api/collections`（list：`?limit`、`?cursor`；未登录与不在 `daymark-manage` 的身份只回 `use` 开且含对外可见句子的专题，`quote_ids` 只含对外可见的句子，不带 `use`；`daymark-manage` 成员回全部，带 `use`；U1 起）、`PATCH /daymark/api/collections/<id>`（name、intro、`use`；`quote_ids` 重设专题里的句子和顺序）、`DELETE /daymark/api/collections/<id>`（root，非 root 带一次性 sudo 票）、`POST /daymark/api/collections/reorder`（`{ids}`，全部专题的新顺序）（A4 daymark 起；原 `PUT`、`DELETE ?id=`，专题顺序原是 `PUT` 的 `sort`） | `sort`、`created_at`、`id` 升序 | 已定（Gray 2026-12-08 定） |
| `days` | daymark | `GET /daymark/api/days?from=&to=`（list：`?limit`、`?cursor`；最多 31 天，一般一页；每项 `{picked_on, quote}`）。「一天」按北京时间（Asia/Shanghai，UTC+8，没有夏令时）切，`today`、`days` 同一个时区 | 新的在前（`picked_on` 降序） | 已定（Gray 2026-12-08 定） |
| `today` | daymark | `GET`、`PUT /daymark/api/today`（单例：今天这一句 `{picked_on, quote}`；PUT body `{quote_id}` 设为今日，对外不可见的句子 409 `daymark.quote_hidden`（U1 由 `quote_private` 改名）；A4 daymark 起删 `?d=` 与 CORS、`OPTIONS`、`HEAD`，原 PUT body `{id}`）、RPC `DaymarkReader.today`（不改名） | — | 已定（Gray 2026-12-08 定） |
| `me` | daymark | `GET /daymark/api/me`（单例：这位访客在日刻能做什么 `{manage, daymark.list, daymark.collections, daymark.days, daymark.today}`，v6.5.5 第 37 条起；U1 起去掉 `use`；A4 daymark 起，代替 quotes、collections 回答里的 `canManage`、`showPrivate`） | — | 已定（Gray 2026-12-08 定） |
| `albums` | music | `GET`、`POST /music/api/albums`（list：`?limit`、`?cursor`；专辑与单曲各带 `kind`，每条嵌自己的曲目；曲目的 `size`、`type`、`has_lyrics` 只给 music-manage）、`PATCH /music/api/albums/<id>`、`DELETE /music/api/albums/<id>`（连曲目一起删，root，非 root 带一次性 sudo 票）、`POST /music/api/albums/<id>/play`（动作 `play`：签播放令牌 → `{expires_at, ttl_ms, tracks}`，每首带 `src`；原 `music-play`）（A4 music 起；原 `GET /music/api/music` 与 `POST` 的 `album.*`；写接口只回这一条，删除回 `{id}`） | `pos`、`id` 升序 | 已定（Gray 2026-12-08 定） |
| `tracks` | music | `POST /music/api/albums/<id>/tracks?no=&title=&duration=`（body 是音频，回新曲目）、`PATCH`、`DELETE /music/api/tracks/<id>`（PATCH 收 `title`、`no`、`lrc`、`artist`、`album_id`、`year`；`album_id` 为 `null` = 移出变单曲，回这一首和它新的 `album_id`）（A4 music 起；原 `track.*` 与 `music-upload?kind=track`） | 曲序 `no`、`id` 升序（嵌在专辑里） | 已定（Gray 2026-12-08 定） |
| `artists` | music | `GET /music/api/artists`（list：`?limit`、`?cursor`）、`PATCH /music/api/artists/<id>`、`DELETE /music/api/artists/<id>`（root）、`POST /music/api/artists/<id>/merge`（`{into}`，root，回目标歌手）（A4 music 起；原歌单回答里的 `artists` 与 `artist.*`） | `name`、`id` 升序 | 已定（Gray 2026-12-08 定） |
| `cover`、`avatar` | music | `GET`、`PUT /music/api/albums/<id>/cover`、`GET`、`PUT /music/api/artists/<id>/avatar`（`albums/<id>`、`artists/<id>` 的单数子资源，一个一张；GET 不套信封；PUT 的 body 是图片，回这一条专辑 / 歌手）（A4 music 起；原 `music-cover?album=`、`?artist=` 与 `music-upload?kind=cover`、`kind=avatar`） | — | 已定（Gray 2026-12-08 定） |
| `audio` | music | `GET`、`HEAD /music/api/tracks/<id>/audio?t=<令牌>`（`tracks/<id>` 的单数子资源；不套信封，支持 Range，越界 416 空 body；A4 music 起，原 `music-stream?t=&id=`） | — | 已定（Gray 2026-12-08 定） |
| `me` | music | `GET /music/api/me`（单例：这位访客在音乐能做什么 `{manage, music.playlist, music.artists, music.listen}`，v6.5.5 第 37 条起，原 `{use, manage}`；A4 music 起，代替歌单回答里的 `canManage`） | — | 已定（Gray 2026-12-08 定） |

书库的书单接口（`/book/api/shelf`、`/book/api/shelf/cover`，含 CORS 预检）A4 book 起删除，`shelf` 不登记（Gray 2026-12-08 定）；书目里的 `in_shelf` 字段照旧。

## 5. CLI 保留命令族

身份命令沿用 Linux 名字，不照「资源 + 动作」文法（Gray 2026-12-03 定）。它们是 `account` 域的保留动作，语义以 [ADR-0006](../decisions/ADR-0006-identity-v6.md) 为准；信封与错误码照 SGX-API-001 执行，错误码挂在 `account` 下。第二列是 `POST /api/identity` 里对应的 `action` 值。

| 命令 | `/api/identity` 的 action | 语义（ADR-0006） |
|---|---|---|
| `su` | `su-challenge`、`su` | 输入目标用户的凭据换身份并压栈；公开登录用通行密钥时不带用户名、由钥匙认人，root 一律回 `account.bad_credentials`（ADR-0006 附录 B）；`su root` 只限 wheel，只压栈，最长 1 小时 |
| `sudo` | `sudo-challenge`、`sudo`、`sudo-grant` | 只限 sudoers，每次输入自己的凭据，借 root 执行一条；不压栈 |
| `exit` | `exit` | 弹出一层 |
| `idle` | `idle` | 只弹出 root 那一层 |
| `lock` | `lock` | 清空整个栈并删除服务端会话行 |
| `passwd` | `self-challenge`、`passwd`、`passwd-user` | 改自己的密码；`passwd <名>` 给指定用户发一次性密码 |
| `passkey` | `passkey-list`、`passkey-add-challenge`、`passkey-add`、`passkey-delete` | 站长管理自己的通行密钥 |
| `usermod` | `usermod` | 加组、减组 |
| `who` | `who` | 显示身份栈 |
| `groups` | `groups` | 显示组 |
| `whoami` | `whoami` | 显示当前身份 |
| `rescue` | `rescue` | 救援会话 |
| `switch` | `switch` | 列出 / 拨动权限变量（`switch <产品>.<变量> on\|off`；v6.5.5 第 36 条、D6）；`useradd`、`userdel` 随普通用户删除（第 38 条） |

以后新增的身份命令照 Linux 惯例命名并登记进本表；其余新命令照「资源 + 动作」文法（SGX-API-001 §8）。

终端命令（终端只在管理页 `/admin/`；浏览页不挂终端，AI 窗不跑 `$` 命令）：下表的命令名沿用现名，不照「资源 + 动作」文法（Gray 2026-12-10 定，A7）。第二列是命令对应的域和资源词，只作对照，不算登记；无资源的是终端内建命令，不调接口。

| 命令 | 对应资源 | 说明 |
|---|---|---|
| `ask` | ai answers | 问一句（`POST /api/answers`） |
| `device` | account devices | 设备列表与下线（`/api/devices`） |
| `sub` | proxy sources、nodes、maps、token、key、fp | 代理订阅（`/proxy/api/*`，见第 4 节各行） |
| `ls` | 无（终端内建） | 列目录 |
| `cd` | 无（终端内建） | 切目录 |
| `pwd` | 无（终端内建） | 当前目录 |
| `cat` | 无（终端内建） | 看文件 |
| `clear` | 无（终端内建） | 清屏 |
| `history` | 无（终端内建） | 命令历史 |
| `man` | 无（终端内建） | 命令说明 |
| `open` | 无（终端内建） | 打开页面 |
| `theme` | 无（终端内建） | 换调色板；不带参数列出调色板 |

以后新增的终端命令照「资源 + 动作」文法；沿用现名的命令登记进本表。
