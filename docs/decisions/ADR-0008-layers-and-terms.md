# ADR-0008：分层与术语——Platform 指整站，UI 分 Framework / Product UI，Core 是一个统一层

| 项 | 值 |
|---|---|
| 状态 | 已采纳 |
| 日期 | 2026-12-02 |
| 决策者 | Sloan Gray |
| 关联 | space-tasks「2026-12-02 分层与术语基线设计稿」（定稿，Gray 2026-12-02 16:28）；同日「Space 交互双轨与主页构思草稿」v0.29 第〇节、第六节；SGX-ARCH-001 §2.5「分层与术语」 |

## 1. 背景

1.1 原来的三级命名是 Platform（`space/` 前端）/ Products / Services（`workers/`）。三个词各有一处别扭：Platform 只指前端，但人们说「平台」时指的是整个网站；Services 把全部 Worker 叫成「服务」，和「账号服务 = 接口 + 页面 + 终端命令」这种说法撞车；首页、状态页、外壳既不是产品也说不清归谁。

1.2 构思阶段以为「骨架」由 `check-layers.mjs` 强制执行，所以「放宽形状」要改 CI。核对后不成立：CI 对 Worker 只拦跨 Worker import（规则 14、15）和几样必需文件（18–21），从不查目录形状和 Worker 内部的 import 方向。

## 2. 决定

### 2.1 总准则

API 是内核；规则由后端裁决；终端、GUI、API token 三种调用形态都是 API 的客户端，彼此对等、互不调用。

### 2.2 术语

- **Platform**：整个网站（styrigx.com 的全部，UI 加 Core）。平台名暂用 Space。
- **UI** 只分两层：**Framework**（框架通用层：外壳、通用部件、通用设计、首页与状态页）在下，**Product UI**（各产品的界面）在上。Pages 项目 `styrigx-space` 就是整个 UI 层。
- **Core**：一个统一的层，就是全部 Worker。每个 Worker 是 Core 里的一个独立模块，像 Linux 内核的子系统，模块之间平级；Core 内部不再分层。
- **Service**：UI 与 Core 协作提供的东西（如账号服务 = account 的 API + 账号页面 + 终端账号命令），不是一层。
- **存储**：D1、R2、KV、Vectorize、Secrets Store，在 Core 之下，各模块经 bindings 访问。

### 2.3 Core 内的角色（角色不是层）

裁决（`account`）、接入（`space-core`）、领域（`atlas`、`ai`、`proxy`、`status`）。

### 2.4 首页与状态页归 Framework（Gray 2026-12-02 16:28）

归 Product UI 的是某个具体产品的界面；首页是整站门面与外壳宿主，状态页是平台运维面，都是平台自有页面，归 Framework。`check-layers.mjs` 规则 23 的判定范围不动。

### 2.5 边界

- 内核调用不是必选项：静态资源原样回源、客户端的表现状态不调内核 API。
- 接入角色对 UI 产物只许盖章与守门，不许写内容。
- CSP 是 UI 与 Core 之间唯一认可的双向依赖，两个方向都只经 `space/scripts/gen/gen-csp.mjs`。
- 存储四条纪律：一份数据一个主人；同库同桶靠前缀分域；结构只经迁移账本；接入角色不碰业务数据。

### 2.6 骨架：留纪律、放形状（Gray 2026-12-02 16:23）

纪律两条：禁止跨 Worker import（规则 14、15，CI 拦）；Worker 内单向依赖（靠评审）。目录与文件的摆法降为推荐。

### 2.7 旧词 → 新词

| 旧词 | 新词 |
|---|---|
| Platform（`space/` 前端） | UI；其中通用部分（`common/`、根模板、首页、状态页）是 Framework |
| Products | Product UI |
| Services（`workers/`） | Core 及其模块 |
| Services 骨架 / Platform 骨架 | Core 模块骨架约定 / UI 骨架契约 |
| （无） | Platform 改指整站 |

现行文档只写新词；本表是唯一的对照处。

## 3. 后果

3.1 只改文档与检查的报错文案：`check-layers.mjs` 规则 23、24 的文案与注释、对应单测的正则改用新词，判定逻辑、规则编号、例外表不动。

3.2 Worker 名、目录名（含 `src/core/`）、`SpaceVerifier` / `SPACE` 不在本决定里改，归后续命名设计稿；API 契约另议。

## 4. 不做的事

- 不把形状检查或 Worker 内依赖方向加进 CI。
- 不把「公开还是要登录」的三处判定收拢到 account，只登记现状。

路径注记（2026-12-03）：命名稿二批次 2b（PR #556）把接入 Worker `space-core` 改名 `janus`（Worker `styrigx-janus`，`SpaceVerifier` / `SPACE` 改为 `JanusVerifier` / `JANUS`），即 3.2 所说的「后续命名设计稿」；稿四（PR #557）把 `workers/` 整体搬进 `space/workers/`。上文的 `workers/`、`space-core` 现为 `space/workers/`、`janus`。上文保留当时的写法。

术语注记（2026-12-03）：ADR-0009（API 契约）把三种调用形态定名为 GUI / CLI / API。上文 2.1 的「终端、GUI、API token」现为「GUI、CLI、API」：在终端里敲命令的形态叫 CLI，「终端」留作那个窗口（UI 组件）的名字；API 形态的凭证是 token。上文保留当时的写法。

## 附录（2027-01-02）：调用形态地位对等，功能按入口分工、最小交叉

> docs/decisions 只追加不改写，上文原文不动，本附录补充 §2.1「彼此对等」的读法和 GUI / CLI 的分工原则。决策者 Sloan Gray（Gray 2027-01-02 05:19，对话中定）。

A.1 **「彼此对等」指地位对等**：§2.1 的终端、GUI、API token（按上文术语注记，即 CLI、GUI、API）都是 API 的客户端，地位相同、互不调用；不要求功能对等，不要求每项能力在每种形态里都有。

A.2 **分工原则**：每项能力按最合适的入口只做一处，GUI 与 CLI 交叉最小化，功能实现取最优解；不为「两边都有」而补做另一边。

A.3 **纪律**：壳（GUI 页面、CLI 命令）里不放逻辑，也不做权限判断；规则与判断只在 API（Core）里。权限判断全站只有一处：account 的 `access/groups.js` 里的 `permits()`（`space/workers/account/src/access/groups.js`，文件头注释「判断只在这里」）。

A.4 **现成例子**（都是已有的决定，本附录只把它们归到 A.2 之下）：
- root 只走终端：不给 su root 做 UI；终端 su root + sudo，UI 只接 sudo 单次票（ADR-0010 §2.5、§4 与附录 A.4；#580、#591）。
- 后台内容编辑只走 /admin GUI：前后台分离，浏览页只管看、/admin 只管改，浏览页的写控件搬到 /admin（ADR-0010 §2.1、§3.1；#580）；CLI 命令表里没有内容编辑命令（SGX-API-002 第 5 节）。
- 浏览页不挂终端：终端只在管理页 `/admin/`（SGX-API-002 第 5 节「终端只在管理页 `/admin/`；浏览页不挂终端」，Gray 2026-12-10 定；顶栏实现 #582）；v6.5.5 起仍是这样（ADR-0010 附录 C.2；#598）。

A.5 **不变**：§2.1–2.7 原文照旧，§3、§4 与文末两条注记也不动。本附录不改代码、检查或接口。
