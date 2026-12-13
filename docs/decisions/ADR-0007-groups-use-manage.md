# ADR-0007：v6 组权限重设计——产品组 use / manage、路由表写 product 推组名

| 项 | 值 |
|---|---|
| 状态 | 已采纳（权限 PR 实施中；部署与重新授组见 SGX-SPEC-005 §8） |
| 日期 | 2026-11-21 |
| 决策者 | Sloan Gray |
| 关联 | 取代 ADR-0006 §2.3 的组名与私密行归属（ADR-0006 其余不动，保留为历史）；《v6 组权限重设计 v1.1》（定稿，2026-11-21）；《music 搬家设计稿 v1.0》第 1 步；SGX-SPEC-004（路由盘点）、SGX-SPEC-005 §8（割接） |

> **注（2026-12-12，v6.5.4）：本记录未归档。**在各站搬迁（前后台分离 U2–U7）做完以前，它仍描述运行中的 use 组（`curio-use`、`daymark-use`、`games-use`、`book-use`）与 user 档；哪个站搬完删哪个 use 组，最后一站搬完时删 user 档并归档本记录（space-tasks「账号与身份/2026-12-12 v6.5.0-权限设计稿」现行 v6.5.4 第七节、第 28 条）。其中已被 v6.5.4 取代的：§2「不归组的档」里的 `webmaster` 档已删（第 28 条）；特殊组加 `console`（第四节、第 5a 条）；AI 私密召回改挂 `ai-manage`、站点设置挂 `site-manage`（第 27 条）；自己的会话与凭据按「本人」（第 26 条）。

## 1. 背景

1.1 v6 的模型（权限 = 组，路由表唯一来源，`permits()` 唯一判断）不变，问题出在组本身：命名三种风格（`listen` 是动词，`ai`、`status` 是名词，写组是 `<子站>-write`）；分类是隐式的（只有特权组、写组两个常量，其余是「剩下的」）；read / write 容易和 HTTP 方法混（`POST /api/ai` 是用不是写）；音乐要独立成产品，写权限不该继续挂在 `curio-write` 上。

1.2 私密行和「能写」绑在一起：`curio/api/_auth.js`、`daymark/api/_auth.js` 两份一样的 `readAccess` 只问一次 action `private`，结果同时当 `showPrivate` 和 `canWrite`。私密档一旦不等于写组，就会出现「看得到管理按钮、点了才 403」。

## 2. 决定

### 2.1 三类权限

- **不归组的档**：`public`、`user`、`webmaster`（站长 = uid 1000）、`root`，只看路由表。
- **产品组**：每个产品一对 `<产品>-use` / `<产品>-manage`。use = 用这个产品（听歌、AI 窗口、状态卡、看这个产品的私密行）；manage = 管这个产品的内容（上传、新增、编辑、单条删除）。**manage 包含 use**，在 `permits()` 第 3 步一处实现（档是 `X-use` 且身份在 `X-manage` → 放行）。
- **特殊组**：`wheel`、`sudoers`。

批量 / 结构删除（album.del、artist.merge / del、删整个专题、导入导出）仍只属 root；root 不进任何组。

### 2.2 组表（`workers/account/src/access/groups.js`）

```js
SPECIAL_GROUPS = ['wheel', 'sudoers']
USE_GROUPS     = ['music-use', 'curio-use', 'daymark-use', 'status-use', 'ai-use']
MANAGE_GROUPS  = ['music-manage', 'curio-manage', 'daymark-manage']
GROUPS = [...SPECIAL_GROUPS, ...USE_GROUPS, ...MANAGE_GROUPS]
STYRIGX_DEFAULT_GROUPS = GROUPS
```

旧名 → 新名：`listen` → `music-use`，`ai` → `ai-use`，`status` → `status-use`，`curio-write` → `curio-manage`，`daymark-write` → `daymark-manage`；新增 `curio-use`、`daymark-use`、`music-manage`（音乐的写权限从 `curio-write` 拆出；原计划的 `music-write` 从没进过生产，作废）。`PRIVILEGED_GROUPS` 改名 `SPECIAL_GROUPS`、`WRITE_GROUPS` 改名 `MANAGE_GROUPS`。

### 2.3 谁能进哪个组

站长默认全部组。普通用户（uid 1001 起，含临时用户）只能被 root 授 `-use` 组；`canJoinGroup` 拒绝特殊组和 manage 组（**manage 不放权**，Gray 2026-11-20 22:23）。

### 2.4 私密行给 use（方案 A，Gray 2026-11-20 23:33）

公开读接口的 `actions.private` 问 `<产品>-use`。v5.6 第四节「奇趣 / 日刻私密条目只给站长与 root」改为「私密内容给有该产品 use 的人，默认只有站长」。今天只有站长有组，行为不变。AI 的私密召回（`POST /api/ai` 的 `private` = webmaster）是另一条路径，不变。

### 2.5 路由表写 product，组名由它推出

`access/route-access.js` 的行写 `product`（和 `kind`），`R()` 推组名：`kind: 'read'` → 档 public、`private` = `<产品>-use`、`manage` = `<产品>-manage`；`kind: 'use'` → `<产品>-use`；`kind: 'manage'` → `<产品>-manage`。手写的档 / action 仍可覆盖，覆盖处写 `overrideWhy`（表自检兜住；目前只有 `POST /api/ai`）。单测断言推出的组都在 `GROUPS` 里，带 product 的行只用本产品的组。

### 2.6 一个公用入口、一个公用过滤

- `workers/atlas/src/common/visibility.js` 的 `visibility(context)`：产品取 context 里命中路由行（atlas 自己的路由表行也写 `product`）的 product，分别问 action `private`、`manage` 两档，返回 `{ showPrivate, canManage }`；奇趣、日刻、音乐都用它，两份 `readAccess` 删除。
- 列表用 `filterPrivate()`（约定列 `private` 0/1；没有这一列 = 整表公开；日刻句子的 `visibility` 列用自定的判断，不改列）；附件（照片、图标）用 `privateNotFound()`：看不到 = 404，同不存在。
- 接口回给前端的字段 `canWrite` 改名 **`canManage`**，不留别名；前端只改字段名，界面不动。

### 2.7 音乐（搬家第 1 步）

音乐仍在 `/curio/api/music*`，只换档：GET `music` 的 `private` / `manage` → `music-use` / `music-manage`；POST `music`、`music-upload` → `music-manage`；`music-play`、`music-stream`（GET / HEAD）→ `music-use`；root 的 action 与 sudoTicket 不变。`/music/api/*` 与页面搬家是第 2–4 步。

## 3. 割接与回滚

不写 migration、不跑生产 SQL（受影响的只有站长一人）。部署账号 Worker（Gray 单独批）与 atlas 后，旧组名在会话读组时被过滤掉（`identity-session.js` 只认 `GROUPS`）；站长 `sudo usermod -aG music-use,music-manage,curio-use,curio-manage,daymark-use,daymark-manage,status-use,ai-use styrigx` 并重新登录。旧名的库行用 `usermod -rG` 清理（本次让 `-rG` 允许删除不在 `GROUPS` 里的名字，不放开添加）。回滚：revert 并重新部署，旧名的行还在，自动重新生效。详见 SGX-SPEC-005 §8。

## 4. 不做的事

不升 owner / group / other + rwx；不加数字 gid；不改判断顺序和救援白名单；不给普通用户开放 manage 组；不加写组的单条删除接口；不动生产 SQL。

## 5. 以后加一样东西

1. 表里要不要 `private` 列（要就在新表里建）。
2. 路由表加行，写 `product`（和 `kind`）；新产品在 `USE_GROUPS` / `MANAGE_GROUPS` 加一对。
3. 接口里只调 `visibility()` 和公用过滤，不自己比组。
4. 拷一份测试模板（`tests/workers/atlas/curio-v6-cutover.test.mjs`、`daymark-v6-cutover.test.mjs` 末尾的「组权限 v1.1 模板」）：访客看不到私密行；只有 use 的看得到私密行、`canManage` 为 false、写接口 403；有 manage 的都行。

路径注记（2026-12-03）：稿四（PR #557）把 `workers/` 整体搬进 `space/workers/`，上文 `workers/account/…`、`workers/atlas/…` 现为 `space/workers/account/…`、`space/workers/atlas/…`；`tests/workers/` 原位未动。上文保留当时的写法。

## 附录（2026-12-13）：games 产品删除

> docs/decisions 只追加不改写，上文原文不动，本附录记录变化。

A.1 游戏（games）作为整个产品删除（Gray 2026-12-13，`chore/delete-games`）：子站 `/games/`、atlas 的 `/games/api/*`、`games` 表一并删，不再有「游戏」这个产品。

A.2 `games-use`、`games-manage` 两个组从组表（`space/workers/account/src/access/groups.js`）去掉；文首注里「运行中的 use 组」读作 `curio-use`、`daymark-use`、`book-use`，不再有 `games-use`。

A.3 两组的成员行（生产上只有 uid 1000 的 `games-manage` 一行）不在删产品的 PR 里删，由 v6.5.5 账号迁移 `0015` 删除。

## 附录（2026-12-13）：v6.5.5

> docs/decisions 只追加不改写，上文原文不动，本附录记录 v6.5.5 带来的变化。条款号指 space-tasks「账号与身份/2026-12-12 v6.5.0-权限设计稿」现行 v6.5.5（Gray 2026-12-13）。

B.1 **取代**：§2「每个产品一对 `<产品>-use` / `<产品>-manage`、manage ⊇ use、私密行问 use」整体作废（第 29 条）。use 概念删除：没有 use 组，路由行没有 `kind: 'use'`，`USE_GROUPS`、`useGroupOf` 与 manage ⊇ use 的兼容检查删除；旧组名（全部 `*-use`）此后一律当不认识的组，fail closed。内容表上的 `use` 列（日刻 `quotes.use`、`collections.use`）原样保留，文中称「私密行」（D2）。

B.2 **现行组表（第四节 4.1）**：10 个组——特殊组 `wheel`、`sudoers`、`console`；产品 manage 组 `music-manage`、`curio-manage`、`daymark-manage`、`status-manage`（新增）、`ai-manage`、`book-manage`；站点 `site-manage`。稿正文写「11 个」，表里列的是 10 个，实现按表。访问档只剩 `public`、组名、`root`（`user` 档删除，第 38 条）；「本人」仍是标记。

B.3 **规则：组管人，变量管对访客开放的程度，成员管内容（第 30 条）**。写操作与私密行只认该产品 manage 成员；`kind: 'read'` 行推出的 `actions.private` 改成该产品的 manage 组。对访客开放到什么程度由 15 个权限变量定（第 32 条；定义在 `space/workers/account/src/access/switch-defs.js`，值在账号库 `account_group_switches`）：开 = 访客能用（私密行照样过滤）；关 = 只有该 manage 组成员能用，访客 404、从不出锁卡（第 31 条）；子变量的实际值 = 子 && 父（第 34 条 (b)）；读不到值按关（第 36 条）。路由行声明 `switch: '<产品>.<变量>'`，判断仍只在 `permits()`（opts.switch）。

B.4 **普通用户删除（第 38 条）**：普通用户、临时用户、`useradd` / `userdel`、期限与到期删除一起删；能登录的只剩 root 与 styrigx。书库阅读进度路由档 = `book-manage`、不标 `self`，处理器只读写调用者自己的 uid（D4）。

B.5 **数据（第 39 条）**：迁移 `0015_v655_switches.sql` 删所有 use 组的成员行与 `games-manage` 行（A.3），给 uid 1000 补 `status-manage`，建 `account_group_switches` 并写入 15 个默认值（默认值 = 现有行为），按明确的 uid 删 1001 / 1002 / 1003 三个普通用户（Gray 预先批准）。

B.6 **§5「以后加一样东西」改为**：新产品只在组表加一个 `<产品>-manage`；访客能用的读接口在 `switch-defs.js` 加变量并在路由行写 `switch`；测试模板改看 `tests/workers/atlas/v655-clause40.test.mjs`（第 40 条 ①–⑤）。
