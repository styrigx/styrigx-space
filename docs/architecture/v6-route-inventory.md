# v6 路由全量盘点

| 项 | 值 |
|---|---|
| 文档编号 | SGX-SPEC-004 |
| 版本 | 1.0 |
| 日期 | 2026-11-30 |
| 状态 | 现行 |


> 机器可读的唯一来源是 `workers/account/src/core/route-access.js` 的 `ROUTE_ACCESS`；
> 本页由它生成，`tests/workers/account/identity-route-access.test.mjs` 核对两边一致、并核对每个 Worker 的路由表都在表里（漏一条 CI 红）。
> 相关：ADR-0006（v6 身份统一）、ADR-0007（组权限重设计 v1.1：use / manage）、`docs/archive/architecture/v6-identity-migration@2026-11-21--2026-12-01.md`（历史）。

## 规则

1. 档（`core/groups.js` `ACCESS_LEVELS`）：**public**（谁都行）/ **user**（任一已登录身份，含无组的临时用户）/ **组名**（组权限 v1.1：特殊组 wheel、sudoers；use 组 music-use、curio-use、daymark-use、status-use、ai-use；manage 组 music-manage、curio-manage、daymark-manage；manage 包含 use，在 permits 一处实现）/ **webmaster**（站长 = styrigx 的 uid，P2）/ **root**。判断全站只有一处：`core/groups.js` `permits()`，顺序固定（P2，定稿 v4 §三）：① 救援会话只放标了「救援可用」的路由 / action，其余一律拒、不往下走；② root 一律放行；③ 按档。
8. 救援白名单：路由标「救援可用」；一条路由多个 action 的，只放列出的那几个（`rescueActions`，判断用 `rescueOf()`）。
2. 未列入的接口一律拒绝（fail closed）；页面与静态文件（不在 `/api/`、`/<子站>/api/` 下）一律 public，不进表。
3. 路径参数只有两种：`/s/:token/:source`（代理主机，两段 = 代理订阅）、`/avatar/:file`。主站没有 `/s/:code`。
4. 一个接口多个 action 的，「档」是进接口的最低一档，「action 另定」列出更高的档，由接口读完 body 后按同一张表判断。网关 admit 只看路由这一档。
5. 删除两级：**单条内容删除归 manage 组**；**批量 / 结构删除只属 root**。
6. 需要再验证的操作（sudo -v、sudo root reauth、账号复验）→ **sudo 每次重验 = root 档**。
9. **private / manage**（割接；组权限 v1.1 §七、§八）：公开读接口里的私密行与 canManage 提示分两档。GET 的档是 public（谁都能读公开部分），「action 另定」里的 `private` 是能看私密行的那一档（= `<产品>-use`，v1.1 §七 方案 A），`manage` 是能管内容的那一档（= `<产品>-manage`，前端据此显示管理入口）；atlas-core 的公用 `visibility(context)`（`workers/atlas-core/src/common/visibility.js`）读完路由后分别按 action `private`、`manage` 问 admit，不自己比组。接口回给前端的字段是 `canManage`（原 `canWrite`，不留别名）。
10. **product / kind**（组权限 v1.1 §八）：产品组的组名不手写，行上写 `product`（和 `kind`），组名由它推出——`kind: 'read'` → 档 public、`private` = `<产品>-use`、`manage` = `<产品>-manage`；`kind: 'use'` → 档 `<产品>-use`；`kind: 'manage'` → 档 `<产品>-manage`。手写的档 / action 仍可覆盖，覆盖处写 `overrideWhy`（目前只有 `POST /api/ai` 的 `private` = webmaster）。单测断言推出的组都在 `GROUPS` 里。

## 摘要

| 档 | 路由数 |
|---|---|
| public | 31 |
| user | 1 |
| ai-use | 2 |
| status-use | 1 |
| music-use | 3 |
| music-manage | 2 |
| curio-manage | 2 |
| daymark-manage | 6 |
| games-manage | 3 |
| book-use | 6 |
| book-manage | 9 |
| webmaster | 5 |
| root | 5 |
| **合计** | **76**（另有 11 个只经服务绑定 / RPC 的入口） |

按 Worker：站点核心 6、账号 11、奇趣 6、音乐 7（奇趣、音乐、日刻、游戏都在 atlas-core）、日刻 13、游戏 5、书库 23、代理 6。有 action 另定档的接口 15 个（`POST /music/api/music`、identity；割接加的 `private`：curio links / icon、music、daymark quotes / collections、games games / cover、book books / file / cover / shelf / shelf/cover 的 GET，这些 GET 另有 `manage`；`POST /api/ai` 的 `private`）。

### 已定（Gray 2026-11-11）

盘点时拿不准的 17 条，Gray 2026-11-11 定稿；表里「已定」列与 `ROUTE_ACCESS` 的 `decided` 字段一致（P4 删 `lock-all-devices` 后剩 16 条，P4-2 删数字健康两条后剩 14 条，奇趣重组 PR 3 删 `GET /curio/api/items`、`movies` 后剩 12 条）。改了档的两处：P1 `GET /curio/api/export` 由 curio-write 改为 **root**；P2（定稿 v4）`PUT /api/profile` 由 root 改为 **webmaster** = 站长（styrigx）+ root（root 由 permits 放行），其余一律拒。其余按原拟定值定稿。

| 路由 | 定稿 | 理由 |
|---|---|---|
| `POST /api/account/devices` | user → **webmaster**（P4-3：list webmaster、revoke / revoke-all root） | P2：管自己的会话；P4-3 按定稿 v5.5 §五 / §七改为后台控制、全站视图 |
| `POST /api/account/proxy` | root | 全放 root，不加新组 |
| `PUT` / `DELETE /api/avatar` | user → **webmaster**（P4-3） | P2 按 uid 分；P4-3 按定稿 v5.5 §五 / §七改为一份配置、写入 webmaster |
| `GET /api/profile` | public | 资料本身是公开数据（主页名片） |
| `PUT /api/profile` | **webmaster**（P2 定稿 v4；P1 为 root） | 站长（styrigx）+ root（root 由 permits 放行），其余一律拒；名片只有一份，属于站长 |
| `GET` / `POST /api/prefs` | user；POST → **webmaster**（P4-3） | P2 加 uid；P4-3 按定稿 v5.5 §五 / §七改为一份配置、写入 webmaster，普通用户只能看 |
| `GET /curio/api/items` / `links` / `movies` | public | 私密行只给写组 curio-write（组权限 v1.1 §七起：私密行给 curio-use；`items`、`movies` 奇趣重组 PR 3 删除） |
| `GET /curio/api/export` | **root**（原拟 curio-write） | 导出全部收藏含私密 |
| `GET /daymark/api/quotes` | public | 私密句子只给写组 daymark-write（组权限 v1.1 §七起：私密句子给 daymark-use） |
| `DELETE /daymark/api/collections` | root | 删整个专题 = 结构删除 |

user 档的硬要求（ADR-0006 · P2）：所有 user 档 handler 的 uid 只取服务端会话，绝不取客户端参数 / 请求体；P2 每条 user 路由都要有「传他人 uid 被拒 / 被忽略」的测试。

另外两处定义性偏离：多了一档 **user**（定稿只写 public / 组名 / root；无组的临时用户也要能 passwd 改自己的密码、读自己的会话，不加这一档就只能给它一个组）；`/api/account/session` 的登录 action 记为 **wheel**（它就是 v5 的 `sudo root`，v6 = `su root`）。

## 全表

### 站点核心 styrigx-space-core（网关自己的接口、分享短链）

| 方法 | 路径 | 档 | action 另定 | 删除 | 去向 | 说明 | 已定 |
|---|---|---|---|---|---|---|---|
| POST | `/api/ai` | **ai-use** | `private` → webmaster |  | 保留 | AI 对话（转 styrigx-ai /ask）；私密召回与切模型只给 webmaster（2c） |  |
| GET | `/api/ai` | **ai-use** |  |  | 保留 | AI 可选模型列表（转 styrigx-ai /models） |  |
| GET | `/api/find` | **public** |  |  | 保留 | 关键词搜索，只回公开页面元数据（IP 限流） |  |
| GET | `/api/geo` | **public** |  |  | 保留 | 只回调用者自己的城市 / 时区 |  |
| GET | `/api/status` | **status-use** |  |  | 保留 | 状态页 / 监测页（转 styrigx-status /summary） |  |
| GET | `/api/space-audit` | **root** |  |  | 保留 | 进站凭证使用审计（含 IP 前缀） |  |

### 账号 styrigx-account（经网关 FORWARDING 转发）

| 方法 | 路径 | 档 | action 另定 | 删除 | 去向 | 说明 | 已定 |
|---|---|---|---|---|---|---|---|
| POST | `/api/identity` | **public**（救援可用：`whoami`、`exit`、`lock`、`passwd`、`passkey-*`、`groups`） | `passwd` / `groups` / `who` → user；`passkey-list` / `passkey-add-challenge` / `passkey-add` / `passkey-delete` → webmaster（P4-3）；`sudo-challenge` / `sudo` → sudoers；`useradd` / `userdel` / `usermod` / `passwd-user` → root；`whoami` / `su-challenge` / `su` / `exit` / `idle` / `lock` / `rescue` → public |  | 保留（P2 新增） | v6 身份命令：whoami / su / sudo / exit / lock / passwd / passkey / groups / who / useradd / userdel / usermod / passwd <名>；P3 救援入口 rescue |  |
| POST | `/api/account/devices` | **webmaster** | `list` → webmaster；`revoke` / `revoke-all` → root（P4-3） |  | 保留 | 设备会话（全站视图：列出全站会话，2g 按 sgx-device 合并同一台设备） | 定稿 v5.5 §五：列表与踢出属后台控制，root 档（站长 sudo），列表为全站视图；§七：站长打开账号页时设备卡列表直接可读 → list webmaster、revoke / revoke-all root |
| POST | `/api/account/proxy` | **root** |  |  | 保留 | 代理订阅管理 sub（转 styrigx-proxy ProxyAdmin；含令牌、age 公钥） | Gray 2026-11-11 定 root，不加新组 |
| PUT | `/api/avatar` | **webmaster** |  |  | 保留 | 换站点头像（全站一份配置，归站长 styrigx） | 定稿 v5.5 §五：avatar、prefs 写入 webmaster（站长 + root）；§七：全站只有一份配置 |
| DELETE | `/api/avatar` | **webmaster** |  | 单条 → manage 组 | 保留 | 删站点头像（回默认） | 定稿 v5.5 §五：同上 |
| GET | `/avatar/:file` | **public** |  |  | 保留 | 头像图片（页面路径） |  |
| GET | `/api/profile` | **public** |  |  | 保留 | 站点个人资料（公开数据） | Gray 2026-11-11 定 public：资料是公开数据（KV_PROFILE 只放公开数据） |
| PUT | `/api/profile` | **webmaster** |  |  | 保留 | 改站点个人资料（站长资料，不是每个用户一份） | Gray 2026-11-11 定稿 v4：站长（styrigx）+ root（root 由 permits 放行），其余一律拒；名片只有一份，属于站长 |
| GET | `/api/prefs` | **user** |  |  | 保留 | 读设置云同步（全站一份配置，归站长 styrigx；普通用户只能看） | Gray 2026-11-11 定 user：P2 加 uid（uid 只取服务端会话） |
| POST | `/api/prefs` | **webmaster** |  |  | 保留 | 写设置云同步（全站一份配置） | 定稿 v5.5 §五：avatar、prefs 写入 webmaster（站长 + root） |

### 奇趣接口 styrigx-atlas-core（styrigx.com/curio/api/*，不经网关）

| 方法 | 路径 | 档 | action 另定 | 删除 | 去向 | 说明 | 已定 |
|---|---|---|---|---|---|---|---|
| GET | `/curio/api/links` | **public** | `private` → curio-use、`manage` → curio-manage |  | 保留 | 收藏列表（私密行给 curio-use，管理提示给 curio-manage） | Gray 2026-11-11 定 public；组权限 v1.1 §七：私密行给 curio-use |
| POST | `/curio/api/links` | **curio-manage** |  | 单条 → manage 组 | 保留 | cat.* / link.*；link.del 单条；cat.del 只删空分类（非空 409），按单条算 |  |
| GET | `/curio/api/icon` | **public** | `private` → curio-use、`manage` → curio-manage |  | 保留 | 网站图标缓存（私密收藏的图标只给 curio-use，看不到 = 404） |  |
| GET | `/curio/api/preview` | **curio-manage** |  |  | 保留 | 添加收藏时抓标题 / 图标（算在管理里） |  |
| GET | `/curio/api/export` | **root** |  |  | 保留 | 导出全部收藏（含私密） | Gray 2026-11-11 定 root：导出全部收藏含私密 |
| POST | `/curio/api/import` | **root** |  |  | 保留 | 批量导入书签（v5 要账号复验 → v6 sudo 每次重验 = root） |  |

### 音乐接口 styrigx-atlas-core（styrigx.com/music/api/*，不经网关；路由表 workers/atlas-core/src/music/routes.js，handler 在 src/music/api/music*.js）

| 方法 | 路径 | 档 | action 另定 | 删除 | 去向 | 说明 | 已定 |
|---|---|---|---|---|---|---|---|
| GET | `/music/api/music` | **public** | `private` → music-use、`manage` → music-manage |  | 新增（搬家第 2 步） | 歌单（不含音频地址；canManage 提示给 music-manage） |  |
| POST | `/music/api/music` | **music-manage** | `album.del`、`artist.merge`、`artist.del` → root | 单条 → manage 组 | 新增（搬家第 2 步） | album.add / edit、track.edit / del（单条）、artist.edit（改歌手信息）；album.del 连曲目一起删、artist.merge / artist.del（合并 / 删歌手）（音乐 v1.19 十二 M4 第 1 条）= 结构删除 |  |
| GET | `/music/api/music-cover` | **public** |  |  | 新增（搬家第 2 步） | 专辑封面 / 歌手头像（?artist=，M4） |  |
| POST | `/music/api/music-play` | **music-use** |  |  | 新增（搬家第 2 步） | 签播放令牌（听歌） |  |
| GET | `/music/api/music-stream` | **music-use** |  |  | 新增（搬家第 2 步） | 取音频（令牌 + Range） |  |
| HEAD | `/music/api/music-stream` | **music-use** |  |  | 新增（搬家第 2 步） | 同上 |  |
| POST | `/music/api/music-upload` | **music-manage** |  |  | 新增（搬家第 2 步） | 上传音轨 / 封面 / 歌手头像（kind=avatar，M4） |  |

### 游戏接口 styrigx-atlas-core（styrigx.com/games/api/*，不经网关；路由表 workers/atlas-core/src/games/routes.js，handler 在 src/games/api/，复用 src/curio/api/_items.js、_items-post.js、_photo.js）

| 方法 | 路径 | 档 | action 另定 | 删除 | 去向 | 说明 | 已定 |
|---|---|---|---|---|---|---|---|
| GET | `/games/api/games` | **public** | `private` → games-use、`manage` → games-manage |  | 新增（奇趣重组 PR 1） | 游戏列表（私密行给 games-use，管理提示给 games-manage；不回设备） |  |
| POST | `/games/api/games` | **games-manage** |  | 单条 → manage 组 | 新增（奇趣重组 PR 1） | game.add / edit / order；game.del 是单条 |  |
| GET | `/games/api/cover` | **public** | `private` → games-use、`manage` → games-manage |  | 新增（奇趣重组 PR 1） | 游戏封面（私密游戏的封面只给 games-use，看不到 = 404） |  |
| POST | `/games/api/cover` | **games-manage** |  |  | 新增（奇趣重组 PR 1） | 上传 / 换游戏封面 |  |
| DELETE | `/games/api/cover` | **games-manage** |  | 单条 → manage 组 | 新增（奇趣重组 PR 1） | 删一张游戏封面 |  |

### 书库接口 styrigx-atlas-core（styrigx.com/book/api/*，不经网关；路由表 workers/atlas-core/src/book/routes.js，handler 在 src/book/api/）

| 方法 | 路径 | 档 | action 另定 | 删除 | 去向 | 说明 | 已定 |
|---|---|---|---|---|---|---|---|
| GET | `/book/api/status` | **public** |  |  | 新增（书库） | 存储是否可用 |  |
| GET | `/book/api/books` | **public** | `private` → book-use、`manage` → book-manage |  | 新增（书库） | 书目列表（私密书给 book-use） |  |
| GET | `/book/api/file` | **public** | `private` → book-use、`manage` → book-manage |  | 新增（书库） | 书文件（Range；私密书只给 book-use，看不到 = 404） |  |
| GET | `/book/api/cover` | **public** | `private` → book-use、`manage` → book-manage |  | 新增（书库） | 封面（私密书只给 book-use，看不到 = 404） |  |
| GET | `/book/api/shelf` | **public** | `private` → book-use、`manage` → book-manage |  | 新增（书库） | 书单（in_shelf 的书；私密书给 book-use） |  |
| OPTIONS | `/book/api/shelf` | **public** |  |  | 新增（书库） | CORS 预检 |  |
| GET | `/book/api/shelf/cover` | **public** | `private` → book-use、`manage` → book-manage |  | 新增（书库） | 书单封面（私密书只给 book-use，看不到 = 404） |  |
| OPTIONS | `/book/api/shelf/cover` | **public** |  |  | 新增（书库） | CORS 预检 |  |
| GET | `/book/api/private/books` | **book-use** |  |  | 新增（书库） | 全部书（含私密）+ 阅读进度 |  |
| GET | `/book/api/private/file` | **book-use** |  |  | 新增（书库） | 按 id 取书文件 |  |
| GET | `/book/api/private/cover` | **book-use** |  |  | 新增（书库） | 按 key 取封面 |  |
| GET | `/book/api/private/me` | **book-use** |  |  | 新增（书库） | 能不能读私密书、记进度 |  |
| GET | `/book/api/private/progress` | **book-use** |  |  | 新增（书库） | 读阅读进度 |  |
| PUT | `/book/api/private/progress` | **book-use** |  |  | 新增（书库） | 记阅读进度 |  |
| GET | `/book/api/admin/books` | **book-manage** |  |  | 新增（书库） | 管理列表 + 统计 |  |
| PUT | `/book/api/admin/book` | **book-manage** |  |  | 新增（书库） | 改书目信息 / 可见性 / 书单 / 封面 |  |
| DELETE | `/book/api/admin/book` | **book-manage** |  | 单条 → manage 组 | 新增（书库） | 删一本书（文件、封面、进度一起） |  |
| POST | `/book/api/admin/books/backfill-covers` | **book-manage** |  |  | 新增（书库） | 补封面 |  |
| POST | `/book/api/admin/cover` | **book-manage** |  |  | 新增（书库） | 上传封面 |  |
| POST | `/book/api/admin/upload/init` | **book-manage** |  |  | 新增（书库） | 开分片上传（≤ 500 MB） |  |
| POST | `/book/api/admin/upload/part` | **book-manage** |  |  | 新增（书库） | 传一个分片（可续传） |  |
| POST | `/book/api/admin/upload/complete` | **book-manage** |  |  | 新增（书库） | 合并分片、写书目 |  |
| POST | `/book/api/admin/upload/abort` | **book-manage** |  |  | 新增（书库） | 取消分片上传 |  |

### 日刻接口 styrigx-atlas-core（styrigx.com/daymark/api/*，不经网关）

| 方法 | 路径 | 档 | action 另定 | 删除 | 去向 | 说明 | 已定 |
|---|---|---|---|---|---|---|---|
| GET | `/daymark/api/today` | **public** |  |  | 保留 | 今日一句（首页 / 锁屏跨站读） |  |
| HEAD | `/daymark/api/today` | **public** |  |  | 保留 | 同上 |  |
| OPTIONS | `/daymark/api/today` | **public** |  |  | 保留 | CORS 预检 |  |
| PUT | `/daymark/api/today` | **daymark-manage** |  |  | 保留 | 设为今日 |  |
| GET | `/daymark/api/quotes` | **public** | `private` → daymark-use、`manage` → daymark-manage |  | 保留 | 句子列表（私密句子给 daymark-use，管理提示给 daymark-manage，见 decided） | Gray 2026-11-11 定 public；组权限 v1.1 §七：私密句子给 daymark-use |
| POST | `/daymark/api/quotes` | **daymark-manage** |  |  | 保留 | 新增句子 |  |
| PUT | `/daymark/api/quotes` | **daymark-manage** |  |  | 保留 | 改句子 |  |
| DELETE | `/daymark/api/quotes` | **daymark-manage** |  | 单条 → manage 组 | 保留 | 删一句（日记条目） |  |
| GET | `/daymark/api/collections` | **public** | `private` → daymark-use、`manage` → daymark-manage |  | 保留 | 百味专题列表（含私密句子的部分只给 daymark-use） |  |
| POST | `/daymark/api/collections` | **daymark-manage** |  |  | 保留 | 新建专题 |  |
| PUT | `/daymark/api/collections` | **daymark-manage** |  |  | 保留 | 改专题 / 重排专题里的句子 |  |
| DELETE | `/daymark/api/collections` | **root** |  | 结构 → root | 保留 | 删整个专题（句子本身不删）= 结构删除 | Gray 2026-11-11 定 root：删整个专题 = 结构删除 |
| GET | `/daymark/api/days` | **public** |  |  | 保留 | 按日浏览 |  |

### 代理订阅 / 规则集 styrigx-proxy（proxy.styrigx.com，不经网关）

| 方法 | 路径 | 档 | action 另定 | 删除 | 去向 | 说明 | 已定 |
|---|---|---|---|---|---|---|---|
| GET | `/s/:token/:source` | **public** |  |  | 保留 | 代理订阅下载：令牌 + age 密文就是凭证（两段，保留） |  |
| HEAD | `/s/:token/:source` | **public** |  |  | 保留 | 同上 |  |
| GET | `/:rules` | **public** |  |  | 保留 | 规则集反代（core/sources.js 白名单里的来源路径） |  |
| HEAD | `/:rules` | **public** |  |  | 保留 | 同上 |  |
| GET | `/healthz` | **public** |  |  | 保留 | 健康检查（任意方法 200；styrigx-status 每分钟测） |  |
| GET | `/` | **public** |  |  | 保留 | 同上 |  |

### 只经服务绑定 / RPC（不进访问表，门在调用方）

| Worker | 入口 | 调用方 | 说明 |
|---|---|---|---|
| ai | `POST /ask` | space-core POST /api/ai（AI_SERVICE） | 回答本身；门在网关（ai-use 组） |
| ai | `GET /find` | space-core GET /api/find | 关键词搜索（公开） |
| ai | `GET /models` | space-core GET /api/ai | 模型列表（ai-use 组） |
| ai | `GET /healthz` | styrigx-status 监测 | 健康检查 |
| status | `GET /summary` | space-core GET /api/status（STATUS） | 监测数据（status-use 组） |
| account | `AccountService.fetch` | space-core FORWARDING（ACCOUNT） | 上表 /api/account*、/api/avatar*、/api/profile、/api/prefs、/api/identity、/avatar/* |
| account | `AccountVerifier.admit / auditRoot` | space-core（ACCOUNT_VERIFIER） | v6 会话判定（只读）/ root 特权操作留痕（v6 P4 起 authorize 删除） |
| space-core | `SpaceVerifier.admit / auditRoot` | atlas-core（SPACE） | admit / auditRoot 原样转给账号 Worker（v6 P4 起 session、ShareJanitor、conclusion 删除） |
| account | `AccountJanitor.purgeExpiredUsers` | styrigx-status 每日一轮（JOB_ACCOUNT） | 到期满 30 天的用户自动删除（v6 P2c，定稿 v5 §八） |
| proxy | `ProxyAdmin.*` | account POST /api/account/proxy（PROXY） | 代理订阅管理（root 档在调用方） |
| atlas-core / ai | `HourlyJob.run` | styrigx-status 每小时一轮 | 搜索索引 / 照片清理等定时任务 |
