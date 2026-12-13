# 术语表

| 项 | 值 |
|---|---|
| 文档编号 | SGX-DOC-001 |
| 版本 | 1.7 |
| 日期 | 2026-12-12 |
| 状态 | 现行 |

本表按主题分组。「代码名」一列是代码里的标识符、cookie 名或接口路径，便于 grep。

## 1. 站点与组件

| 术语 | 英文 / 代码名 | 定义 |
|---|---|---|
| 主站 | space，`styrigx.com/`、`/zh/` | 首页与状态页所在的站点；也是全部子站的外壳提供者 |
| 子站 | subsite：`/blog/`、`/curio/`、`/daymark/`、`/music/`、`/book/` | 和主站同一个 Hugo 站、同一次构建、同一个 Pages 项目，按路径前缀区分（`space/workers/janus/src/gate.js` `SUBSITES`） |
| 博客 | blog | 子站，文章与专题 |
| 奇趣 | curio | 子站：发现（收藏） |
| 日刻 | daymark | 子站：句子收藏与「今日一句」 |
| 音乐 | music | 子站：歌单与播放器 |
| 书库 | book | 子站：书架、阅读器、上传 |
| 状态页 | status，`/status/` | 主站的服务状态页 |
| 外壳 | shell | 主站与各子站共用的顶栏、导航面板、快捷面板、终端、AI 窗、盾牌与账号卡片；源码在 `space/web/assets/common/js/frame/`（`topbar/`、`term/`、`ai/`、`account/` 等组）与 `layouts/partials/common/frame/` |
| 站点核心 | `styrigx-janus`（`space/workers/janus/`） | 挂在 `styrigx.com/*` 的 Worker：页面关口与会话标记、访问表、接口路由与转发；不签发身份，身份判断问账号 Worker |
| 接口 Worker | `styrigx-atlas`（`space/workers/atlas/`） | 奇趣、日刻、音乐、书库的数据接口，挂 `styrigx.com/<产品>/api/*` 四条路由 |
| 账号 Worker | `styrigx-account`（`space/workers/account/`） | 全站唯一的身份签发者；没有公开路由，只经站点核心的服务绑定进入 |
| 合站 | — | 主站和全部子站在一个仓库、一个 Hugo 站（见 ADR-0001） |

## 2. 身份（account）

| 术语 | 英文 / 代码名 | 定义 |
|---|---|---|
| 用户 | user，表 `account_users` | 身份主体。`root`（uid 0，唯一超级用户，代码级禁止公开登录）、站长 `styrigx`（uid 1000）；v6.5.5 起没有普通用户与临时用户 |
| 站长 | webmaster | 用户 `styrigx`；只指身份，不是访问档、不带权限（v6.5.4 第 28 条） |
| 控制台 | console | 组 `console`（Admin Panel）：进 /admin 的资格，不带管理能力；styrigx 由代码强制在里面 |
| 访客 | nobody | 没有会话的访问者；提示符 `nobody@space:~$` |
| 会话 | session，cookie `sgx-session` | `su <用户>` 登录后由账号 Worker 签发的不透明随机令牌（HttpOnly、Secure、SameSite=Lax）；库里存令牌的 SHA-256（`account_sessions`）；站长层 30 天滑动续期 |
| 登录标记 | `sgx-id` | 随会话写的非 HttpOnly 标记（值恒为 `1`），只用于首帧提示符和前端判断要不要问 whoami；服务端从不读它 |
| 设备标记 | `sgx-device` | 400 天的 HttpOnly cookie，设备列表按它合并同一台设备的会话；不是凭据 |
| 身份栈 | identity stack，表 `account_session_stack` | 一个会话里的身份层：栈底是登录的用户，`su root` 压一层 root（1 小时上限、前台空闲 15 分钟由 `idle` 弹回） |
| su / sudo / exit / lock | — | 终端身份命令（`POST /api/identity`）：`su` 登录或切换身份；`sudo` 由 sudoers 输自己的凭据借 root 执行一条，不压栈；`exit` 弹一层（栈底再 exit 回访客）；`lock` 清空整个身份栈并删会话 |
| 组 | group，表 `account_user_groups` | 权限单位：特殊组 `wheel`（可 su root）、`sudoers`（可 sudo）、`console`（进 /admin 的资格）；产品组每个产品一个 `<产品>-manage`（管内容、看私密行），另有 `site-manage`；use 组 v6.5.5 删除（ADR-0007 附录） |
| 权限变量 | switch，表 `account_group_switches` | 组内的开关（v6.5.5，15 个，名字 `<产品>.<变量>`）：开 = 访客能用这项读能力，关 = 只有该 manage 组成员能用、访客 404；子 && 父；终端 `switch` 拨动 |
| 访问档 | level | 每条路由要的档：`public` / `user` / 组名 / `root`（「本人」不是档，路由表写 `selfActions`）；登记在 `space/workers/account/src/access/route-access.js`，见 SGX-SPEC-004 |
| permits | `permits()` | 全站唯一的权限判断（`space/workers/account/src/access/groups.js`）：救援会话只放救援白名单、root 一律放行、其余按档 |
| admit | `AccountVerifier.admit()` | 站点核心与接口 Worker 问「这个会话能不能走这条路由（或 action）」的 RPC；只认 `allowed === true` |
| 一次性 sudo 票 | sudo ticket，表 `account_sudo_tickets` | 页面预填的 `sudo` 行验过凭据后领到的票，60 秒内交给 atlas 换一次 root 结论（`JanusVerifier.admitSudoTickets()`） |
| 救援钥匙 | rescue key，`SGX_ACCOUNT_RESCUE_KEY` | `rescue` 入口比对的钥匙，通过签 15 分钟一次性 root 救援会话，只能做救援白名单里的事；Gray 在 dashboard 设值 / 换值 |
| 身份审计 | `account_user_audit` | 身份命令与登录失败的记录（90 天）；root 在状态页底部经 `/api/audits` 读 |

## 3. 安全通用

| 术语 | 英文 / 代码名 | 定义 |
|---|---|---|
| 纪元 | epoch | 用户与会话各存一个计数器；两者不等即会话失效。用于让该用户的所有会话掉线 |
| fail closed | — | 读取失败、配置缺失时按「拒绝 / 已配置」处理，绝不按放行处理 |
| pepper | `SGX_ACCOUNT_PASSWORD_PEPPER` | 密码哈希时额外拼入的服务端秘密（Secrets Store），不与盐同存 |
| 页面会话标记 | `data-sgx-lock-session` | 站点核心注入 `<html>` 的 `valid` / `locked`，只给前端决定要不要绑自动回锁；页面内容两态相同 |
| AI 结论头 | `X-Styrigx-Account-Session` | 站点核心写给 `styrigx-ai` 的唯一身份头：值 `1` 表示可以召回私密条目、切模型 |

## 4. 界面

| 术语 | 英文 / 代码名 | 定义 |
|---|---|---|
| 终端 | terminal，`#sgx-term` | 全站唯一终端，是窗口（UI 组件）的名字，在里面敲命令的调用形态叫 CLI（见第 6 节）；提示符按身份：`nobody@space:~$` / `<名>@space:~$` / `root@space:~#`（SGX-DES-002 §7） |
| 盾牌 | shield | 顶栏最左的身份徽章，不开窗口：点击打开终端，按身份预填访客 `su `、站长 `su root`、root `exit` |
| 提示符 | prompt | 终端风格界面前缀，如 `styrigx@space:~$`；规则见 SGX-DES-002 |
| 环境提示符 | env prompt，`sgx-envps-*` | 终端以外的装饰性提示符（hero、子页窗口、AI 提问行），按身份三选一 |
| Auto 控件 | Auto | 导航面板里「EN \| Auto \| 中文」「Mobile \| Auto \| DeX」两行三段选择 |
| 布局模式 | layout，`data-sgx-layout` | `phone` / `desktop`（界面叫 Mobile / DeX）；Auto 时按设备判定 |
| 调色板 | palette | 25 套预设，每套 1 个背景色 + 6 个前景色；见 SGX-DES-001 |
| AI 窗 | Gray AI，`.sgx-ai-*` | 顶栏 AI 按钮打开的对话窗，与终端共用外框几何；入口跟权限变量 `ai.ask`；`ai.models` 关时不显示模型胶囊 |

## 5. 流程

| 术语 | 定义 |
|---|---|
| ADR | Architecture Decision Record，架构决策记录，见 `decisions/` |

## 6. API 契约

| 术语 | 英文 / 代码名 | 定义 |
|---|---|---|
| 调用形态 | GUI / CLI / API | Core 的三种客户端，彼此对等、互不调用（ADR-0009）：GUI 是页面；CLI 是在终端里敲的命令；API 是机器直接调接口，凭证是 token |
| 信封 | envelope | 所有 JSON 响应的同一个外形：成功 `{ ok: true, data, page? }`，失败 `{ ok: false, error: { code, detail? } }`（SGX-API-001 §4） |
| 错误码 | error code | `<ns>.<snake_case>`，ns 是域或 `common`；一码一状态；各模块登记在 `src/errors.js` |
| 域 | domain | 词表的第一级：account、janus、ai、proxy、status 与 atlas 的四个产品；也是错误码的命名空间（SGX-API-002） |
| 资源 | resource | 域下的复数名词，路径、RPC、事件、CLI 里写成同一个词（SGX-API-002） |
| 保留命令族 | reserved commands | 沿用 Linux 名字的身份命令（su、sudo、passwd 等），不照「资源 + 动作」文法，语义以 ADR-0006 为准（SGX-API-002 第 5 节） |
