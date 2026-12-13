# v6 路由全量盘点

| 项 | 值 |
|---|---|
| 文档编号 | SGX-SPEC-004 |
| 版本 | 1.13 |
| 日期 | 2026-12-13 |
| 状态 | 现行 |


> 机器可读的唯一来源是 `space/workers/account/src/access/route-access.js` 的 `ROUTE_ACCESS`；
> 本页由它生成，`tests/workers/account/identity-route-access.test.mjs` 核对两边一致、并核对每个 Worker 的路由表都在表里（漏一条 CI 红）。
> 权限设计以 space-tasks `账号与身份/2026-12-12 v6.5.0-权限设计稿.md`（现行 v6.5.5）为准；1.10 起按 v6.5.4 第 5b、26–28 条改：加 `console` 档、删 webmaster 档、站点设置迁 `site-manage`、AI 私密召回迁 `ai-manage`、自己的会话与凭据按「本人」。1.11 起按 v6.5.4 第 6–9、14 条：公开登录的通行密钥不带用户名、访客遇 root 一律通用 `account.bad_credentials`。1.12 起删游戏产品（Gray 2026-12-13，#596）：去掉 `/games/api/*` 9 行，组表去掉 games-use / games-manage。1.13 起按 v6.5.5 第 29–40 条、D1–D6（Gray 2026-12-13）：use 组、`kind: 'use'`、manage ⊇ use、`user` 档、普通用户与 useradd / userdel 全删；加 `status-manage` 与 15 个权限变量（路由行 `switch`）；书库阅读进度改 `book-manage`（D4）；`/api/identity` 加 `switch`。
> 相关：ADR-0006（v6 身份统一）、ADR-0007（组权限重设计 v1.1：use / manage；use 部分由其附录（2026-12-13）：v6.5.5 取代）、ADR-0010（前后台分离；/admin 按 console 组拦见其附录（2026-12-12，v6.5.4），取代 §2.5「按 manage 拦」）、`docs/archive/architecture/v6-identity-migration@2026-11-21--2026-12-01.md`（历史）。

## 规则

1. 档（`access/groups.js` `ACCESS_LEVELS`）：**public**（谁都行）/ **组名**（`access/groups.js` `GROUPS`：特殊组 wheel、sudoers、console（控制台 / Admin Panel，只是进 /admin 的资格）；产品 manage 组 music-manage、curio-manage、daymark-manage、status-manage、ai-manage、book-manage；站点 site-manage）/ **root**。**webmaster 档已删**（v6.5.4 第 28 条）；**user 档已删**（v6.5.5 第 38 条：普通用户、临时用户一起删，能登录的只剩 root 与 styrigx）；**use 组已删**（v6.5.5 第 29 条：旧 `*-use` 与 games-manage 当不认识的组，fail closed）。判断全站只有一处：`access/groups.js` `permits()`，顺序固定：① 救援会话只放标了「救援可用」的路由 / action，其余一律拒、不往下走；② root 一律放行；②′ 「本人」（下面第 11 条）有已登录身份就放；②″ 权限变量关（下面第 13 条）只放变量所在组的成员；③ 按档。
8. 救援白名单：路由标「救援可用」；一条路由多个 action 的，只放列出的那几个（`rescueActions`，判断用 `rescueOf()`）。
2. 未列入的接口一律拒绝（fail closed）；页面与静态文件（不在 `/api/`、`/<子站>/api/` 下）一律 public，不进表。
3. 路径参数写 `:名`，每个参数精确一段：代理主机 `proxy.styrigx.com` 的 `/s/:token/:source`、`/:rules` 按主机单独认；主站上带参数的行（`/avatar/:file`、API 契约 A2 起的 `/api/devices/:id/revoke`、`/proxy/api/sources/:name…`、`/proxy/api/maps/:word`，A4 book 起的 `/book/api/books/:id…`、`/book/api/uploads/:id…`，A4 daymark 起的 `/daymark/api/quotes/:id`、`/daymark/api/collections/:id`，A4 music 起的 `/music/api/albums/:id…`、`/music/api/tracks/:id…`、`/music/api/artists/:id…`）逐段比对，字面路径优先。
4. 一个接口多个 action 的，「档」是进接口的最低一档，「action 另定」列出更高的档，由接口读完 body 后按同一张表判断。网关 admit 只看路由这一档。
5. 删除两级：**单条内容删除归 manage 组**；**批量 / 结构删除只属 root**。
6. 需要再验证的操作一律 **root 档**：sudoers 经 `sudo` 每次输自己的凭据借 root 执行（atlas 的 root 档接口用一次性 sudo 票，`sudoTicket`）。
9. **private / manage**（组权限 v1.1 §七、§八；v6.5.5 第 30 条）：公开读接口里的私密行与 canManage 提示。GET 的档是 public（谁都能读公开部分），「action 另定」里的 `private`（能看私密行）与 `manage`（能管内容）**都 = `<产品>-manage`**——私密行只认 manage 成员（原 `<产品>-use` 删除）；atlas 的公用 `visibility(context)`（`space/workers/atlas/src/common/visibility.js`）读完路由后分别按 action `private`、`manage` 问 admit，不自己比组。前端从各产品的 `GET …/api/me` 拿 `{manage, <本产品变量>: bool}`（第 37 条）。
10. **product / kind**（组权限 v1.1 §八）：产品组的组名不手写，行上写 `product`（和 `kind`），组名由它推出——`kind: 'read'` → 档 public、`private` = `manage` = `<产品>-manage`；`kind: 'manage'` → 档 `<产品>-manage`。`kind: 'use'` 删除（v6.5.5 第 29 条，`ROUTE_KINDS` 只剩 read、manage）。手写的档 / action 仍可覆盖，覆盖处写 `overrideWhy`（现在一条都没有）。单测断言推出的组都在 `GROUPS` 里。
11. **本人**（v6.5.4 第 26 条；写法 Gray 2026-12-12 22:32 定）：对自己会话、凭据的操作不是档。路由标 `self: true`，或多 action 的行列 `selfActions`；这些 action 的档写 public，判断用 `selfOf()` 交给 `permits()` 的 `opts.self`（有已登录身份就放，访客拒；救援仍只看白名单）。「本人」不是档。现在只有 `/api/identity` 的 `self-challenge`、`passwd`、`passkey-*`、`groups`、`who`。`whoami` 仍 public（访客要拿到 `user: null`）。
13. **switch（权限变量）**（v6.5.5 第 31–36 条）：行上写 `switch: '<产品>.<变量>'`（表里写成「**public**（变量 `x`）」），档是 public。变量定义在 `access/switch-defs.js`（组、默认值、路由、父），值在账号库 `account_group_switches (grp, name, value)`（迁移 0015）；`access/admit.js` 读出实际值（子 && 父；缺行 / 库出错 = 关 + 记日志）交给 `permits()` 的 `opts.switch`：开 = 谁都能用（私密行照样过滤），关 = 只有该 manage 组成员，访客 404、从不出锁卡；关时成员的响应 `private, no-store`。顺序：判变量 → 查缓存 → 过滤私密行（`daymark.today` 在 Worker 内部缓存之前判）。变量路由访客也问账号 Worker（没有会话也问）。15 个变量管 20 条路由；表自检核对两边一一对应。拨动只走终端 `switch <组>.<变量> on|off`（`/api/identity` action `switch`：manage 成员拨自己组的、root 拨全部、救援不能拨；审计 `switch-set <组>.<变量> <旧>→<新>`）。
12. **console**（v6.5.4 第 5b 条）：`GET /api/console` 是唯一一条 console 档的路由（204、不标救援），网关 /admin 守卫的 ADMIN_PROBE 只问它；表自检钉住「有且只有这一条」。styrigx 由代码强制在 console 里（`withForcedGroups`），谁都移不掉。

## 摘要

| 档 | 路由数 |
|---|---|
| public | 36（其中 20 条挂权限变量） |
| console | 1 |
| music-manage | 8 |
| curio-manage | 9 |
| daymark-manage | 7 |
| book-manage | 11 |
| site-manage | 6 |
| root | 24 |
| **合计** | **102**（另有 11 个只经服务绑定 / RPC 的入口） |

按 Worker：站点核心 6、账号 27、奇趣 15、音乐 19（奇趣、音乐、日刻、书库都在 atlas）、日刻 13、书库 16、代理 6。有 action 另定档的接口 15 个（identity；`private`：curio me / categories / links / links/:id/icon、music me / albums、daymark me / quotes / collections、book me / books / books/:id/file / books/:id/cover 的 GET，这些 GET 另有 `manage`；`POST /api/answers` 的 `private`）。

### 已定（Gray 2026-11-11）

28 条由 Gray 2026-11-11 定稿（设备会话 3 条、代理订阅管理 15 条在下表各合成一行），另 1 条 `GET /api/console` 由 v6.5.4 第 5b 条定、2 条书库阅读进度由 v6.5.5 D4 定（共 31 条）；表里「已定」列与 `ROUTE_ACCESS` 的 `decided` 字段一致。v6.5.3（Gray 2026-12-12 21:56）把下表里 webmaster / user 档的几条改挂 `site-manage`。

| 路由 | 定稿 | 理由 |
|---|---|---|
| `GET /api/devices`、`POST /api/devices/:id/revoke`、`POST /api/devices/revoke`（A2 前是 `POST /api/account/devices` 的三个 action） | user → webmaster（P4-3）→ 列表 **site-manage**（v6.5.4 第 27 条）、踢出 root | P2：管自己的会话；P4-3 按定稿 v5.5 §五 / §七改为后台控制、全站视图 |
| `/proxy/api/*` 15 条（A2 前是 `POST /api/account/proxy`） | root | 全放 root，不加新组 |
| `PUT` / `DELETE /api/avatar` | user → webmaster（P4-3）→ **site-manage**（v6.5.4 第 27 条） | P2 按 uid 分；P4-3 按定稿 v5.5 §五 / §七改为一份配置、写入 webmaster |
| `GET /api/profile` | public | 资料本身是公开数据（主页名片） |
| `PUT /api/profile` | webmaster（P2 定稿 v4；P1 为 root）→ **site-manage**（v6.5.4 第 27 条） | 站长（styrigx）+ root（root 由 permits 放行），其余一律拒；名片只有一份，属于站长 |
| `GET` / `PUT /api/prefs`（A2 前写是 POST） | user；写 → webmaster（P4-3）→ 读写都 **site-manage**（v6.5.4 第 27 条） | P2 加 uid；P4-3 按定稿 v5.5 §五 / §七改为一份配置、写入 webmaster，普通用户只能看 |
| `GET /curio/api/links` | public（变量 `curio.links`） | 私密行给 curio-manage（v6.5.5 第 30 条；原 curio-use） |
| `GET /api/console` | **console**（v6.5.4 第 5b 条，Gray 2026-12-12 21:56） | 控制台入口资格的代表，只回 204；网关 /admin 守卫只问它 |
| `GET /curio/api/links/export` | **root** | 导出全部收藏含私密 |
| `GET /daymark/api/quotes` | public（变量 `daymark.list`） | 私密句子给 daymark-manage（v6.5.5 第 30 条；原 daymark-use） |
| `GET` / `PUT /book/api/books/:id/progress` | **book-manage**（v6.5.5 D4，Gray 2026-12-13 00:59） | 不标 self：路由表管组，处理器只读写调用者自己的 uid |
| `DELETE /daymark/api/collections/:id` | root | 删整个专题 = 结构删除 |

本人与「只作用于自己」的硬要求（ADR-0006）：handler 的 uid 只取服务端会话，绝不取客户端参数 / 请求体。原来的 **user** 档（任一已登录身份，给无组的临时用户用）随普通用户删除（v6.5.5 第 38 条）。`su root` 走 `POST /api/identity` 的 action `su`（public 档），由 `http/identity.js` 另要求已登录且在 **wheel** 组；访客的 `su`（公开登录）遇到 root——填 `root` + 密码或选了 root 的通行密钥——一律回通用 `account.bad_credentials` 并记 login-fail（v6.5.4 第 9、14 条，ADR-0006 附录 B）。公开登录用通行密钥时不带用户名，由钥匙认人（v6.5.4 第 6–8 条）。

## 全表

### 站点核心 styrigx-janus（网关自己的接口）

| 方法 | 路径 | 档 | action 另定 | 删除 | 去向 | 说明 | 已定 |
|---|---|---|---|---|---|---|---|
| POST | `/api/answers` | **public**（变量 `ai.ask`） | `private` → ai-manage、`manage` → ai-manage |  | 保留 | AI 问答（answers create，A3 起；转 styrigx-ai /ask）；私密召回与切模型给 ai-manage（v6.5.4 第 27 条，原 webmaster） |  |
| GET | `/api/models` | **public**（变量 `ai.models`） |  |  | 保留 | AI 可选模型列表（A3 起；转 styrigx-ai /models） |  |
| GET | `/api/find` | **public** |  |  | 保留 | 关键词搜索，只回公开页面元数据（IP 限流） |  |
| GET | `/api/geo` | **public** |  |  | 保留 | 只回调用者自己的城市 / 时区 |  |
| GET | `/api/status` | **public**（变量 `status.summary`） |  |  | 保留 | 状态页 / 监测页（转 styrigx-status /summary） |  |
| GET | `/api/audits` | **root** |  |  | 保留 | 身份审计记录（状态页底部；`ACCOUNT_VERIFIER.listAudits`，新的在前最多 50 条） |  |

### 账号 styrigx-account（经网关 FORWARDING 转发）

| 方法 | 路径 | 档 | action 另定 | 删除 | 去向 | 说明 | 已定 |
|---|---|---|---|---|---|---|---|
| GET | `/api/console` | **console** |  |  | 保留（v6.5.3 新增） | 控制台入口资格（204、不带数据）；网关 /admin 守卫的 ADMIN_PROBE | v6.5.4 第 5b 条（Gray 2026-12-12 21:56）：console 档、不标救援；console 档的路由有且只有这一条 |
| POST | `/api/identity` | **public**（救援可用：`whoami`、`exit`、`lock`、`passwd`、`passkey-*`、`groups`） | 本人（v6.5.4 第 26 条，`selfActions`，档写 public）：`self-challenge` / `passwd` / `passkey-list` / `passkey-add-challenge` / `passkey-add` / `passkey-delete` / `groups` / `who`；`sudo-challenge` / `sudo` → sudoers；`usermod` / `passwd-user` → root；`whoami` / `su-challenge` / `su` / `exit` / `idle` / `lock` / `rescue` / `switch`（v6.5.5 D6，处理器按 permits(身份, 变量的组) 判，不在救援白名单）→ public；`useradd` / `userdel` 删除（v6.5.5 第 38 条） |  | 保留（P2 新增） | v6 身份命令：whoami / su / sudo / exit / lock / passwd / passkey / groups / who / usermod / passwd <名> / switch；P3 救援入口 rescue |  |
| GET | `/api/devices` | **site-manage** |  |  | 保留（A2 拆出） | 设备会话列表（全站视图：列出全站会话，2g 按 sgx-device 合并同一台设备） | 定稿 v5.5 §五：踢出属后台控制（root）；v6.5.4 第 27 条：列表由 webmaster 改挂 site-manage |
| POST | `/api/devices/:id/revoke` | **root** |  |  | 保留（A2 拆出） | 踢出第 n 台设备（它的全部会话） | 定稿 v5.5 §五：同上 |
| POST | `/api/devices/revoke` | **root** |  |  | 保留（A2 拆出） | 踢出自己（本会话栈底用户）的其他全部会话 | 定稿 v5.5 §五：同上；范围同 main（Gray 2026-11-11 22:35） |
| GET | `/proxy/api/sources` | **root** |  |  | 保留（A2 拆出） | 代理订阅管理：状态：公钥头尾、令牌状态、各源（sub） | Gray 2026-11-11 定 root，不加新组 |
| POST | `/proxy/api/sources` | **root** |  |  | 保留（A2 拆出） | 代理订阅管理：加机场 / 同名改链接（sub add） | Gray 2026-11-11 定 root，不加新组 |
| PATCH | `/proxy/api/sources/:name` | **root** |  |  | 保留（A2 拆出） | 代理订阅管理：改名 / 开关（sub mv、sub on、sub off） | Gray 2026-11-11 定 root，不加新组 |
| DELETE | `/proxy/api/sources/:name` | **root** |  |  | 保留（A2 拆出） | 代理订阅管理：删源（sub rm） | Gray 2026-11-11 定 root，不加新组 |
| POST | `/proxy/api/sources/:name/upload` | **root** |  |  | 保留（A2 拆出） | 代理订阅管理：上传文件 / 同名覆盖（sub upload） | Gray 2026-11-11 定 root，不加新组 |
| POST | `/proxy/api/sources/:name/refresh` | **root** |  |  | 保留（A2 拆出） | 代理订阅管理：立即拉这一个机场源（sub update） | Gray 2026-11-11 定 root，不加新组 |
| GET | `/proxy/api/sources/:name/nodes` | **root** |  |  | 保留（A2 拆出） | 代理订阅管理：该源没加上国旗的节点原名（sub map ls） | Gray 2026-11-11 定 root，不加新组 |
| GET | `/proxy/api/maps` | **root** |  |  | 保留（A5 改名，原 mappings） | 代理订阅管理：映射词与丢弃词（sub map） | Gray 2026-11-11 定 root，不加新组 |
| POST | `/proxy/api/maps` | **root** |  |  | 保留（A5 改名，原 mappings） | 代理订阅管理：加丢弃词 / 加改映射（sub map <源词> [目标词]） | Gray 2026-11-11 定 root，不加新组 |
| DELETE | `/proxy/api/maps/:word` | **root** |  |  | 保留（A5 改名，原 mappings） | 代理订阅管理：删映射词 / 丢弃词（sub map rm） | Gray 2026-11-11 定 root，不加新组 |
| GET | `/proxy/api/token` | **root** |  |  | 保留（A5 改名，原 subscriptions） | 代理订阅管理：令牌原文 + base（sub show） | Gray 2026-11-11 定 root，不加新组 |
| POST | `/proxy/api/token/rotate` | **root** |  |  | 保留（A5 改名，原 subscriptions） | 代理订阅管理：换新令牌，旧链接全部失效（sub token reset） | Gray 2026-11-11 定 root，不加新组 |
| PUT | `/proxy/api/key` | **root** |  |  | 保留（A5 改名，原 POST keys） | 代理订阅管理：换 age 公钥并重加密（sub key） | Gray 2026-11-11 定 root，不加新组 |
| GET | `/proxy/api/fp` | **root** |  |  | 保留（A5 改名，原 fingerprints） | 代理订阅管理：看指纹（sub fp） | Gray 2026-11-11 定 root，不加新组 |
| PUT | `/proxy/api/fp` | **root** |  |  | 保留（A5 改名，原 POST fingerprints） | 代理订阅管理：改指纹（sub fp <值>） | Gray 2026-11-11 定 root，不加新组 |
| PUT | `/api/avatar` | **site-manage** |  |  | 保留 | 换站点头像（全站一份配置） | 定稿 v5.5 §七：全站只有一份配置；v6.5.4 第 27 条：由 webmaster 改挂 site-manage |
| DELETE | `/api/avatar` | **site-manage** |  | 单条 → manage 组 | 保留 | 删站点头像（回默认） | v6.5.4 第 27 条：同上 |
| GET | `/avatar/:file` | **public** |  |  | 保留 | 头像图片（页面路径） |  |
| GET | `/api/profile` | **public** |  |  | 保留 | 站点个人资料（公开数据） | Gray 2026-11-11 定 public：资料是公开数据（KV_PROFILE 只放公开数据） |
| PUT | `/api/profile` | **site-manage** |  |  | 保留 | 改站点个人资料（名片只有一份） | v6.5.4 第 27 条：由 webmaster 改挂 site-manage（root 仍由 permits 放行） |
| GET | `/api/prefs` | **site-manage** |  |  | 保留 | 读设置云同步（全站一份配置） | v6.5.4 第 27 条：由 user 改挂 site-manage；页面状态不再拿它当探针（第 5c 条） |
| PUT | `/api/prefs` | **site-manage** |  |  | 保留（A2 起由 POST 改 PUT） | 写设置云同步（全站一份配置） | v6.5.4 第 27 条：由 webmaster 改挂 site-manage |

### 奇趣接口 styrigx-atlas（styrigx.com/curio/api/*，不经网关）

| 方法 | 路径 | 档 | action 另定 | 删除 | 去向 | 说明 | 已定 |
|---|---|---|---|---|---|---|---|
| GET | `/curio/api/me` | **public** | `private` → curio-manage、`manage` → curio-manage |  | 新增（A4 curio；代替 links 回答里的 canManage / showPrivate） | 这位访客在奇趣能做什么：{manage, curio.links, curio.icon}（v6.5.5 第 37 条） |  |
| GET | `/curio/api/categories` | **public**（变量 `curio.links`） | `private` → curio-manage、`manage` → curio-manage |  | 新增（A4 curio；从 links 回答的分类树拆出） | 分类列表（分页；私密分类给 curio-manage） |  |
| POST | `/curio/api/categories` | **curio-manage** |  |  | 新增（A4 curio；原 `POST /curio/api/links` op `cat.add`） | 建分类 |  |
| PATCH | `/curio/api/categories/:id` | **curio-manage** |  |  | 新增（A4 curio；原 op `cat.edit`） | 改分类名 / 可见性 |  |
| DELETE | `/curio/api/categories/:id` | **curio-manage** |  | 单条 → manage 组 | 新增（A4 curio；原 op `cat.del`） | 删分类：只删空分类（非空 409），按单条算 |  |
| POST | `/curio/api/categories/reorder` | **curio-manage** |  |  | 新增（A4 curio；原 op `cat.order`） | 分类排序 |  |
| GET | `/curio/api/links` | **public**（变量 `curio.links`） | `private` → curio-manage、`manage` → curio-manage |  | 保留（A4 curio 改为分页列表） | 收藏列表（分页；私密行给 curio-manage） | Gray 2026-11-11 定 public；组权限 v1.1 §七：私密行给 curio-manage |
| POST | `/curio/api/links` | **curio-manage** |  |  | 保留（A4 curio；原 op `link.add`） | 加一条收藏 |  |
| PATCH | `/curio/api/links/:id` | **curio-manage** |  |  | 新增（A4 curio；原 op `link.edit`） | 改一条收藏（含换分类） |  |
| DELETE | `/curio/api/links/:id` | **curio-manage** |  | 单条 → manage 组 | 新增（A4 curio；原 op `link.del`） | 删一条收藏 |  |
| GET | `/curio/api/links/:id/icon` | **public**（变量 `curio.icon`） | `private` → curio-manage、`manage` → curio-manage |  | 保留（A4 curio 改路径；原 `icon?id=`） | 网站图标缓存（私密收藏的图标只给 curio-manage，看不到 = 404） |  |
| POST | `/curio/api/links/reorder` | **curio-manage** |  |  | 新增（A4 curio；原 op `link.order`） | 一个分类里的收藏排序 |  |
| GET | `/curio/api/links/export` | **root** |  |  | 保留（A4 curio 改路径；原 `export`） | 导出全部收藏（含私密） | Gray 2026-11-11 定 root：导出全部收藏含私密 |
| POST | `/curio/api/links/import` | **root** |  |  | 保留（A4 curio 改路径；原 `import`） | 批量导入书签（sudo 每次重验 = root） |  |
| POST | `/curio/api/previews` | **curio-manage** |  |  | 保留（A4 curio 改路径与方法；原 `GET preview?url=`） | 添加收藏时抓标题 / 图标（算在管理里） |  |

### 音乐接口 styrigx-atlas（styrigx.com/music/api/*，不经网关；路由表 space/workers/atlas/src/music/routes.js，handler 在 src/music/api/；路径按 API 契约 A4 music，Gray 2026-12-08 定，权限不进路径）

| 方法 | 路径 | 档 | action 另定 | 删除 | 去向 | 说明 | 已定 |
|---|---|---|---|---|---|---|---|
| GET | `/music/api/me` | **public** | `private` → music-manage、`manage` → music-manage |  | 新增（A4 music；代替歌单回答里的 `canManage`） | 这位访客在音乐能做什么：`{manage, music.playlist, music.artists, music.listen}`（v6.5.5 第 37 条） |  |
| GET | `/music/api/albums` | **public**（变量 `music.playlist`） | `private` → music-manage、`manage` → music-manage |  | 保留（A4 music 改路径；原 `GET /music/api/music`） | 歌单（分页；不含音频地址；size / type / has_lyrics 给 music-manage） |  |
| POST | `/music/api/albums` | **music-manage** |  |  | 新增（A4 music；原 op `album.add`） | 新建专辑 / 单曲记录 |  |
| PATCH | `/music/api/albums/:id` | **music-manage** |  |  | 新增（A4 music；原 op `album.edit`） | 改专辑 / 单曲记录 |  |
| DELETE | `/music/api/albums/:id` | **root** |  | 批量 / 结构 → root | 新增（A4 music；原 op `album.del`） | 删专辑连曲目一起删 = 结构删除 |  |
| GET | `/music/api/albums/:id/cover` | **public**（变量 `music.playlist`） |  |  | 保留（A4 music 改路径；原 `music-cover?album=`） | 专辑 / 单曲封面 |  |
| PUT | `/music/api/albums/:id/cover` | **music-manage** |  |  | 新增（A4 music；原 `music-upload?kind=cover`） | 上传 / 换封面 |  |
| POST | `/music/api/albums/:id/tracks` | **music-manage** |  |  | 新增（A4 music；原 `music-upload?kind=track`） | 上传一首音轨 |  |
| POST | `/music/api/albums/:id/play` | **public**（变量 `music.listen`） |  |  | 保留（A4 music 改路径；原 `music-play`） | 签播放令牌（听歌） |  |
| PATCH | `/music/api/tracks/:id` | **music-manage** |  |  | 新增（A4 music；原 op `track.edit`） | 改曲目（名、曲序、歌词、歌手、移专辑、单曲年份） |  |
| DELETE | `/music/api/tracks/:id` | **music-manage** |  | 单条 → manage 组 | 新增（A4 music；原 op `track.del`） | 删一首（单曲唯一一首连空记录） |  |
| GET | `/music/api/tracks/:id/audio` | **public**（变量 `music.listen`） |  |  | 保留（A4 music 改路径；原 `music-stream`） | 取音频（令牌 + Range） |  |
| HEAD | `/music/api/tracks/:id/audio` | **public**（变量 `music.listen`） |  |  | 保留（A4 music 改路径；原 `music-stream`） | 同上 |  |
| GET | `/music/api/artists` | **public**（变量 `music.artists`） |  |  | 新增（A4 music；原歌单回答里的 `artists`） | 歌手表（分页） |  |
| PATCH | `/music/api/artists/:id` | **music-manage** |  |  | 新增（A4 music；原 op `artist.edit`） | 改歌手信息（名字、简介、风格） |  |
| DELETE | `/music/api/artists/:id` | **root** |  | 批量 / 结构 → root | 新增（A4 music；原 op `artist.del`） | 删歌手（名下没有作品才能删）= 结构删除 |  |
| GET | `/music/api/artists/:id/avatar` | **public**（变量 `music.artists`） |  |  | 保留（A4 music 改路径；原 `music-cover?artist=`） | 歌手头像 |  |
| PUT | `/music/api/artists/:id/avatar` | **music-manage** |  |  | 新增（A4 music；原 `music-upload?kind=avatar`） | 上传 / 换歌手头像 |  |
| POST | `/music/api/artists/:id/merge` | **root** |  | 批量 / 结构 → root | 新增（A4 music；原 op `artist.merge`） | 把歌手并进另一位（原歌手删掉）= 结构删除 |  |

### 书库接口 styrigx-atlas（styrigx.com/book/api/*，不经网关；路由表 space/workers/atlas/src/book/routes.js，handler 在 src/book/api/；路径按 API 契约 A4 book，Gray 2026-12-08 定，权限不进路径）

| 方法 | 路径 | 档 | action 另定 | 删除 | 去向 | 说明 | 已定 |
|---|---|---|---|---|---|---|---|
| GET | `/book/api/status` | **public** |  |  | 保留 | 存储是否可用 |  |
| GET | `/book/api/me` | **public** | `private` → book-manage、`manage` → book-manage |  | 新增（A4 book；代替 `private/me` 与 `admin/books` 探测） | 这位访客在书库能做什么：`{manage, book.catalog, book.cover, book.read}`（v6.5.5 第 37 条） |  |
| GET | `/book/api/books` | **public**（变量 `book.catalog`） | `private` → book-manage、`manage` → book-manage |  | 保留（A4 book 改路径；合并 `private/books`、`admin/books`） | 书目列表（分页；私密书与阅读进度给 book-manage） |  |
| GET | `/book/api/books/count` | **book-manage** |  |  | 新增（A4 book；代替 `admin/books` 的 total / bytes） | 本数与总字节 |  |
| PATCH | `/book/api/books/:id` | **book-manage** |  |  | 保留（A4 book 改路径；原 `PUT /book/api/admin/book?id=`） | 改书目信息 / 可见性 / 书单 / 封面 |  |
| DELETE | `/book/api/books/:id` | **book-manage** |  | 单条 → manage 组 | 保留（A4 book 改路径；原 `DELETE /book/api/admin/book?id=`） | 删一本书（文件、封面、进度一起） |  |
| GET | `/book/api/books/:id/file` | **public**（变量 `book.read`） | `private` → book-manage、`manage` → book-manage |  | 保留（A4 book 改路径；合并 `file?id=`、`private/file?id=`） | 书文件（Range；私密书只给 book-manage，看不到 = 404） |  |
| GET | `/book/api/books/:id/cover` | **public**（变量 `book.cover`） | `private` → book-manage、`manage` → book-manage |  | 保留（A4 book 改路径；合并 `cover?key=`、`private/cover?key=`、`shelf/cover?id=`） | 封面（私密书只给 book-manage，看不到 = 404） |  |
| GET | `/book/api/books/:id/progress` | **book-manage** |  |  | 保留（A4 book 改路径；原 `private/progress`） | 读阅读进度 |  |
| PUT | `/book/api/books/:id/progress` | **book-manage** |  |  | 保留（A4 book 改路径；原 `private/progress`） | 记阅读进度 |  |
| POST | `/book/api/covers` | **book-manage** |  |  | 保留（A4 book 改路径；原 `admin/cover?key=`，键改由服务端生成） | 上传封面 |  |
| POST | `/book/api/covers/backfill` | **book-manage** |  |  | 保留（A4 book 改路径；原 `admin/books/backfill-covers`） | 补封面 |  |
| POST | `/book/api/uploads` | **book-manage** |  |  | 保留（A4 book 改路径；原 `admin/upload/init`） | 开分片上传（≤ 500 MB） |  |
| PUT | `/book/api/uploads/:id/parts/:n` | **book-manage** |  |  | 保留（A4 book 改路径；原 `POST admin/upload/part`） | 传一个分片（可续传） |  |
| POST | `/book/api/uploads/:id/complete` | **book-manage** |  |  | 保留（A4 book 改路径；原 `admin/upload/complete`） | 合并分片、写书目 |  |
| POST | `/book/api/uploads/:id/abort` | **book-manage** |  |  | 保留（A4 book 改路径；原 `admin/upload/abort`） | 取消分片上传 |  |

书单接口 `GET`、`OPTIONS /book/api/shelf` 与 `/book/api/shelf/cover`（含 CORS）A4 book 起删除，不留别名（Gray 2026-12-08 定）。

### 日刻接口 styrigx-atlas（styrigx.com/daymark/api/*，不经网关）

| 方法 | 路径 | 档 | action 另定 | 删除 | 去向 | 说明 | 已定 |
|---|---|---|---|---|---|---|---|
| GET | `/daymark/api/me` | **public** | `private` → daymark-manage、`manage` → daymark-manage |  | 保留 | 这位访客在日刻能做什么：{manage, daymark.list, daymark.collections, daymark.days, daymark.today}（v6.5.5 第 37 条） |  |
| GET | `/daymark/api/quotes` | **public**（变量 `daymark.list`） | `private` → daymark-manage、`manage` → daymark-manage |  | 保留 | 句子列表（分页；私密句子与随手一笔给 daymark-manage） | Gray 2026-11-11 定 public；组权限 v1.1 §七：私密句子给 daymark-manage |
| POST | `/daymark/api/quotes` | **daymark-manage** |  |  | 保留 | 新增句子 |  |
| PATCH | `/daymark/api/quotes/:id` | **daymark-manage** |  |  | 保留 | 改句子 |  |
| DELETE | `/daymark/api/quotes/:id` | **daymark-manage** |  | 单条 → manage 组 | 保留 | 删一句（日记条目） |  |
| GET | `/daymark/api/collections` | **public**（变量 `daymark.collections`） | `private` → daymark-manage、`manage` → daymark-manage |  | 保留 | 百味专题列表（分页；含私密句子的部分只给 daymark-manage） |  |
| POST | `/daymark/api/collections` | **daymark-manage** |  |  | 保留 | 新建专题 |  |
| PATCH | `/daymark/api/collections/:id` | **daymark-manage** |  |  | 保留 | 改专题 / 重设专题里的句子和顺序 |  |
| DELETE | `/daymark/api/collections/:id` | **root** |  | 结构 → root | 保留 | 删整个专题（句子本身不删）= 结构删除 | Gray 2026-11-11 定 root：删整个专题 = 结构删除 |
| POST | `/daymark/api/collections/reorder` | **daymark-manage** |  |  | 保留 | 专题排序 |  |
| GET | `/daymark/api/today` | **public**（变量 `daymark.today`） |  |  | 保留 | 今日一句（主站首页、顶栏、余响） |  |
| PUT | `/daymark/api/today` | **daymark-manage** |  |  | 保留 | 设为今日 |  |
| GET | `/daymark/api/days` | **public**（变量 `daymark.days`） |  |  | 保留 | 按日浏览 |  |

### 代理订阅 / 规则集 styrigx-proxy（proxy.styrigx.com，不经网关）

| 方法 | 路径 | 档 | action 另定 | 删除 | 去向 | 说明 | 已定 |
|---|---|---|---|---|---|---|---|
| GET | `/s/:token/:source` | **public** |  |  | 保留 | 代理订阅下载：令牌 + age 密文就是凭证（两段，保留） |  |
| HEAD | `/s/:token/:source` | **public** |  |  | 保留 | 同上 |  |
| GET | `/:rules` | **public** |  |  | 保留 | 规则集反代（sources/index.js 白名单里的来源路径） |  |
| HEAD | `/:rules` | **public** |  |  | 保留 | 同上 |  |
| GET | `/healthz` | **public** |  |  | 保留 | 健康检查（任意方法 200；styrigx-status 每分钟测） |  |
| GET | `/` | **public** |  |  | 保留 | 同上 |  |

### 只经服务绑定 / RPC（不进访问表，门在调用方）

| Worker | 入口 | 调用方 | 说明 |
|---|---|---|---|
| ai | `POST /ask` | janus POST /api/answers（AI_SERVICE） | 回答本身；门在网关（变量 ai.ask） |
| ai | `GET /find` | janus GET /api/find | 关键词搜索（公开） |
| ai | `GET /models` | janus GET /api/models | 模型列表（变量 ai.models） |
| ai | `GET /healthz` | styrigx-status 监测 | 健康检查 |
| status | `GET /summary` | janus GET /api/status（STATUS） | 监测数据（变量 status.summary） |
| account | `AccountService.fetch` | janus FORWARDING（ACCOUNT） | 上表 /api/devices*、/proxy/api/*、/api/avatar*、/api/profile、/api/prefs、/api/identity、/avatar/* |
| account | `AccountVerifier.admit / switches / admitSudoTickets / createAudits / listAudits` | janus（ACCOUNT_VERIFIER） | v6 会话判定（只读；变量路由访客也问）/ 当前调用者能用的权限变量（v6.5.5 第 37 条）/ 一次性 sudo 票核销 / root 特权操作留痕 / 状态页审计卡 |
| janus | `JanusVerifier.admit / switches / admitSudoTickets / createAudits` | atlas（JANUS） | 原样转给账号 Worker |
| account | `AccountJanitor.ping` | styrigx-status 巡检（JOB_ACCOUNT） | 连通性；到期用户删除 deleteExpiredUsers 随临时用户删除（v6.5.5 第 38 条） |
| proxy | `ProxyAdmin.*`（动作 + 资源：listSources、createSources、updateSources、deleteSources、uploadSources、refreshSources、listNodes、listMaps、createMaps、deleteMaps、getToken、rotateToken、updateKey、getFp、updateFp） | account /proxy/api/*（PROXY） | 代理订阅管理（root 档在调用方） |
| atlas / ai | `HourlyJob.run` | styrigx-status 每小时一轮 | 搜索索引 / 照片清理等定时任务 |
