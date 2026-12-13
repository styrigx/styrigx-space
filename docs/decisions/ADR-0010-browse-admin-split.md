# ADR-0010：前后台分离——浏览页只看、/admin 只改，内容可见性改为 use 开关

| 项 | 值 |
|---|---|
| 状态 | 已采纳（分站实施，进度见 SGX-API-001 第 11 节 U1–U7） |
| 日期 | 2026-12-10 |
| 决策者 | Sloan Gray |
| 关联 | space-tasks「2026-12-10 前后台分离设计稿-v1.0」（定稿）；ADR-0006（v6 身份）、ADR-0007（组权限，§2.1、§2.4 将被本记录取代）、ADR-0009（API 契约）；SGX-API-001、SGX-API-002 |

> **本记录即 v6.5（v6.5.4）。** 仓库侧的 v6.5 权限设计以 space-tasks「账号与身份/2026-12-12 v6.5.0-权限设计稿」现行 v6.5.4（Gray 2026-12-12 22:32）为准，条款号指该稿。总则：权限等于组，用户与权限无直接关联；除 root 外，webmaster（styrigx）身份本身不带权限，「webmaster」只指身份、不是访问档（第一节，第 1、28 条）。§2.5 的「按 manage 拦」已被 v6.5.4 取代为「按 console 组拦」，见文末附录（2026-12-12，v6.5.4；第 1、2、5、5a、5b、28 条），§2.5 原文不动；§2.2、§2.4 里「webmaster 登录时」「webmaster 已登录」读作「该产品 manage 组成员」（第 25 条）。`console` 组、删 webmaster 档、路由改挂组随权限 PR（`feat/perm-console-groups`）生效，不等 U7（第七节、第 28 条）；`curio-use`、`daymark-use`、`games-use`、`book-use` 与 user 档的删除仍按 §2.6 随各站搬迁。代码里的 v6 标识（`v6Of`、`sgx-session`、测试文件名）不随版本号改名（第七节）。

## 1. 背景

1.1 现在内容能不能看由访客的档位决定：`<产品>-use` 组给临时用户看私密行（ADR-0007 §2.1、§2.4），浏览页因此要按登录身份分情况；写操作的控件也混在浏览页里。

1.2 各表的可见性写法不统一：cats、links、games 用 `private` 0/1；quotes 用 `visibility` 文本、默认 public；book_items 用 `visibility` 文本、默认 private；music_albums、music_tracks、collections 没有这一列。

## 2. 决定

2.1 **拆功能，不按身份分页**（定稿 §一、§五）：浏览页只管看、只有一套；/admin（`styrigx.com/admin/`，同一个 Hugo 站、同一套外壳）只管改，不渲染内容展示。

2.2 **可见性 = 内容上的 use 开关**（定稿 §三）：每张内容表统一一列 `use INTEGER NOT NULL DEFAULT 0`，API 里叫 `use`、取布尔值；`private`、`visibility` 列删除。use 开 = 公开，谁都能看；use 关 = 只有 webmaster 登录时浏览页才显示。新建默认关。

2.3 **分组**：日刻专题、奇趣分类、音乐专辑各有一个 use；书库、游戏没有分组。分组关则组内全不对外显示；条目属于多个分组时按 OR——任一所属分组开、且自己开就显示。歌手没有开关：专辑对访客全不可见时，歌手对访客也不出；空专题不出沿用。

2.4 **读接口只分两种状态**（定稿 §四）：未登录只回对外可见的内容，不带 use、不暴露关掉内容的数量或 id；webmaster 已登录回全部并带 use，响应 `Cache-Control: private`、`Vary: Cookie`。搜索索引、sitemap、RSS 只收对外可见的内容。`/me` 只回 `{manage}`。开关写法：对资源 PATCH `{"use": true|false}`，不另开动作路径、不做批量。

2.5 **账号**（定稿 §二）：去掉临时用户，use 不再是用户档；user 档删除，只有 webmaster 能登录，已登录即 manage。/admin 只认 webmaster，网关按 manage 拦；未登录时在当前页唤起锁屏 overlay，解锁后重载回 /admin。root 不作 /admin 登录身份：UI 只接 sudo 单次票，终端 su root + sudo，API token 永不给 root。终端管理命令保留，不新增 use 命令。

2.6 **取代的生效时点**：本记录取代 ADR-0007 §2.1、§2.4，自 U7（use 档删除的收尾 PR）合并时起生效；此前 ADR-0007 仍描述运行中的系统。ADR-0007 在 U7 归档。

## 3. 后果

3.1 分站实施（SGX-API-001 第 11 节 U1–U7）：日刻试点 → 奇趣 → 音乐 → 书库 → 游戏 → blog（单独定）→ 收尾。每站一个 PR，server + GUI + CLI + 测试 + 文档同改，站内不留兼容；该站的浏览页写控件搬到 /admin，契约与词表里该站的 use 档描述改成 use 开关规则。

3.2 U7 只删总则：use 用户档与判断分支、路由表 user 行、`/me` 多余字段，归档 ADR-0007。

3.3 迁移初值保证迁完可见范围不变：`private` 表 use = NOT private；`visibility` 表 public → 1、private → 0；无列的表 use = 1。加列与初值、清理临时用户账号都是新的生产 SQL，经 Gray 批准后执行。

## 4. 不做的事

- 不按访客身份分出第二套浏览页。
- 不给 su root 做 UI，不让 root 登录 /admin。
- 不接 movies、devices（2026-11-30 已删）。
- 不留 `private`、`visibility` 与新 `use` 并存的兼容层。

## 附录（2026-12-12，v6.5.4）：/admin 改按 `console` 组拦

> docs/decisions 只追加不改写（Gray 2026-12-12 22:54），§2.5 保留原文，本附录记录取代关系。

A.1 **取代**：§2.5「只有 webmaster 能登录，已登录即 manage。/admin 只认 webmaster，网关按 manage 拦」自权限 PR（`feat/perm-console-groups`，#591）合并起被 space-tasks「账号与身份/2026-12-12 v6.5.0-权限设计稿」现行 v6.5.4（Gray 2026-12-12 22:32）取代，条款号指该稿；不等 U7（第七节、第 28 条）。

A.2 **现行规则**：/admin 网关只看 `console` 组（控制台 / Admin Panel；第 5 条）。ADMIN_PROBE = `GET /api/console`（`console` 档、只回 204、不标救援，第 5b 条）：在 `console` 组 → 回源；已登录但不在 → 404（同不存在）；未登录 → 骨架即 GUI 登录卡（管理页 GUI 登录设计稿 v1.1，#584）。进得去 ≠ 改得了：站内各数据接口仍按各自 `<产品>-manage` 组判（第 5 条）。styrigx 由代码强制在 `console` 里，谁都移不掉；`wheel` / `sudoers` 是 styrigx 不能自己退出、root 能移除的两档（第 5a 条）。

A.3 **理由**：权限等于组，用户与权限无直接关联；除 root 外，webmaster（styrigx）身份本身不带权限（第一节，第 1 条）。「只有 styrigx 能登录」是登录（认证）层的事实，不是权限，「已登录即 manage」作废（第 2 条）。`console` 是进入组：登录看身份，进 /admin 看 `console` 组，能管什么看 root 把他加进哪些 manage 组（第 5、5a 条）。webmaster 档已删，「webmaster」只指身份、不是访问档；访问档只剩 public、组名、root（第 28 条）。

A.4 **不变**：§2.5 其余部分（去掉临时用户；root 不作 /admin 登录身份，UI 只接 sudo 单次票，终端 su root + sudo，API token 永不给 root；终端管理命令保留，不新增 use 命令）照旧。`curio-use`、`daymark-use`、`games-use`、`book-use` 与 user 档仍按 §2.6 随各站搬迁删，`ai-use`、`status-use`、`music-use` 保留（第四节、第 28 条）。

## 附录（2026-12-13）：games 产品删除

> docs/decisions 只追加不改写，上文原文不动，本附录记录变化。

B.1 游戏（games）作为整个产品删除（Gray 2026-12-13，`chore/delete-games`），本记录里涉及游戏的部分作废：
- 文首注与附录 A.4 列出的待删 use 组里的 `games-use`：该组随产品删除直接去掉，不再等 §2.6 的分站搬迁；`games-manage` 同删，两组成员行由 v6.5.5 账号迁移 `0015` 删除。
- §1.2「cats、links、games 用 `private` 0/1」中的 games：`games` 表已删（atlas 迁移 `0006_drop_games.sql`）。
- §2.3「书库、游戏没有分组」中的游戏。
- §3.1 分站顺序里的「游戏」：U 序列去掉游戏，现为日刻试点 → 奇趣 → 音乐 → 书库 → blog → 收尾；SGX-API-001 第 11 节 U5（游戏）标为取消。
