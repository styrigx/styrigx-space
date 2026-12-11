# 终端风格 UI 系统

| 项 | 值 |
|---|---|
| 文档编号 | SGX-DES-002 |
| 版本 | 1.3 |
| 日期 | 2026-12-11 |
| 状态 | 现行 |

## 1. 范围

主站与各子站共用的界面语言：终端风格外观、顶栏、面板、AI 窗、Auto 控件与提示符规则。色彩见 SGX-DES-001；组件代码位置见 SGX-ARCH-010 §3。

## 2. 原则

2.1 **终端风格**。交互以命令行与「提示符 + 命令 + 输出」的形式呈现：全站终端、账号卡片、首页 hero 与 about 卡、AI 窗的消息回显都遵循同一套提示符规则（§7）。等宽字体用 `--sgx-font-mono`。

2.2 **弹窗一律居中**。验证、确认、选择优先在命令行或行内完成；需要弹窗时一律用居中 `<dialog class="sgx-qp">`（队列、⋯、快捷面板、账号卡片），不用底部弹层：
- MUST NOT 使用原生 `alert` / `confirm` / `prompt`（`space/scripts/check/check-frontend.mjs` 规则 1）。
- 底部弹层 `openSheet(` 只许出现在白名单（`SHEET_ALLOW`，现只有 `ui/sheet.js`），新调用一律拦下（规则 3）；选项改行内展开单选。
- 每个终端状态（终端各层、账号卡片）MUST 有退出路径（`^C`、`exit`、`‹ 返回`）。

2.3 **外观改动需要单独确认**。布局、配色、字体、窗口形态的改动 MUST 单独给拥有者看设计，不得夹在一组修复里合并（2026-11-09 手机 AI 底部半屏卡 #351 上线后撤回 #358 的教训）。

2.4 **减弱动效**。遵循系统 `prefers-reduced-motion`：打字轮播、头像外圈转动、滑页过渡在减弱动效时静止。

2.5 **读屏**。装饰性的提示符与命令回显 MUST 对读屏隐藏（`aria-hidden` 或 CSS `content: "…" / ""`），真实内容另给 `sr-only` 文本。

## 3. 布局模式

3.1 只有两种布局：`phone` / `desktop`（界面叫 Mobile / DeX），写在 `<html data-sgx-layout>`；规则在 `assets/common/js/ui/layout-mode.js`（首帧前内联），与 `prefs/prefs.js` `resolveLayout()` 同一条规则（单测对表）。

3.2 偏好存 localStorage `sgx-layout` = `phone` / `auto` / `desktop`；读到 `mobile` 按 `phone`、`dex` / `pc` 按 `desktop`，其他值按 `auto`（`prefs/prefs.js`）。

3.3 Auto：视口宽 < 720 CSS px → `phone`；否则浏览器不是手机版网站模式（`navigator.userAgentData.mobile`、UA，或布局视口比屏幕宽 1.25 倍以上的「桌面版网站」虚拟视口）→ `desktop`。视口变化不刷新页面，按 720 线与横竖屏重算。

3.4 手动 DeX + 手机屏时 viewport 固定 980 宽。

## 4. 顶栏

4.1 贴顶通栏（`position: fixed; top: 0`）。浏览页：音乐 · 调色 · 导航四格 │ AI · 盾牌；盾牌是普通链接，直达主站 `/admin/`，只显示三档徽章（访客 / 站长 / root）。管理页（只有 `/admin/`、`/zh/admin/` 下的页）：导航四格 · `>_` 终端 │ AI · 头像；头像角标站长 `$`、root `#`，点开账号卡片（SGX-ARCH-010 §3）。底边是滑页进度条 `.sgx-tb-prog`。内容宽与页面内容宽一致（`--sgx-content-w` 1080）。

4.2 高度 token `--sgx-tb-h`：桌面 **64px**，手机布局 **56px**（`html[data-sgx-layout="phone"]`，#349）。只收上下留白：图标 40px、头像 30px（外圈 38px）不变。正文偏移 `--nav-h`、面板顶距跟随 `--sgx-tb-h`，MUST NOT 另写死高度。

4.3 头像带白环与绕圈暗光弧，平时慢转（2 秒一圈）、加载 / AI 回答时变快；减弱动效时静止。

4.4 没有整页遮罩：访客与已登录的人看到同一个顶栏。

## 5. 面板

| 面板 | 打开方式 | 内容 |
|---|---|---|
| 导航面板 `#sgx-nav` | 顶栏四格 | 站点导航（主站与六个子站）、**语言**与**布局**两行 Auto 控件、STATUS 区 |
| 快捷面板 `#sgx-qp` | 顶栏调色 | 深浅色、调色板 |
| 终端 `#sgx-term`（只在管理页） | 顶栏 `>_`、`Ctrl / ⌘ K`、导航面板「$ terminal」、管理页上锁 | 外框与 AI 窗同一套几何（§6.1）；Tab 补全、↑ 历史、`Ctrl L` 清屏、`Ctrl C` 中断 |
| 账号卡片 `#sgx-acct`（只在管理页） | 顶栏头像 | 按身份三种，见 SGX-ARCH-010 §3 |

三个顶栏窗口（导航、快捷、AI）是非模态 `<dialog>`，互相排斥。

### 5.1 Auto 控件

| 行 | 分段（从左到右） | 值 | 行为 |
|---|---|---|---|
| 语言 | `EN` \| `Auto` \| `中文` | localStorage `sgx-lang` = `en` / `system` / `zh` | 选中即保存。明确选的语言与本页不同 → 去另一种语言的同一页；Auto 跟随浏览器语言，**只在从站外进入主站首页时**切换（SGX-SPEC-003 §7） |
| 布局 | `Mobile` \| `Auto` \| `DeX` | localStorage `sgx-layout` = `phone` / `auto` / `desktop` | 见 §3 |

5.1.1 Auto MUST 位于中间（#343）。语言短名用各自语言的写法，不翻译（`translate="no"`）。

## 6. AI 窗

6.1 顶栏 AI 按钮 `.sgx-tb-ask`（`tb-chat` 图标，普通顶栏按钮）打开 `#sgx-ai`，从顶部轻落 / 淡入。AI 窗与终端共用外框几何，只统一尺寸与位置（AI 非模态、终端模态遮罩）：手机为顶栏下方留 `--sgx-page-m`、左右页边距 / 安全区、下沿 `max(--sgx-page-m, 底部安全区)` 的整块卡，最宽 560px 居中；键盘打开时下沿停在键盘上方 12px；桌面居中 `min(1040px, 86vw)` × `72vh`。打开不弹键盘；细指针把焦点放进输入框，触屏不放。回到顶部按钮占原浮钮的位置，照旧避让页脚与安全区。

6.2 头部：`G` 徽标 · Gray AI / 副标题 · 新对话 · 历史 · 头像 · ×。输入框前缀 `ask ›`，方形发送键；回答中可停止；输入框跟随软键盘。

6.3 消息回显（装饰，读屏不念）：
- 提问行：环境提示符 + ` --ask`，即 `nobody@space:~$ --ask` / `<名>@space:~$ --ask` / `root@space:~# --ask`。
- 回答行（含空态欢迎语）：恒为 `grayai@space:~$ --reply`。

6.4 回答以 Markdown 渲染；外部模型的网页来源（如有）显示为可点链接。可选模型与默认模型见 ADR-0004。

6.5 两档（`ai/panel.js`）：`GET /api/models` 200 是模型档；401（访客）/ 403（没有 `ai-use`）是索引档，只做关键词搜索 `/api/find`，在模型列表的位置显示一行说明（访客的带 `su` 按钮）。

## 7. 提示符规则

7.1 全站终端的提示符按身份（服务端 `POST /api/identity` whoami 说了算，`term/core/who.js`）：

| 身份 | 提示符 |
|---|---|
| 访客（nobody） | `nobody@space:<路径>$` |
| 普通用户、站长 | `<名>@space:<路径>$`（如 `styrigx@space:~$`） |
| root（`su root` 或救援） | `root@space:<路径>#` |

首页 about 卡的提示符跟同一个身份（`[data-sgx-ps]`）。账号卡片只展示、没有命令行：点一行 = 打开全站终端、预填对应命令（`profile` / `device` / `lock` / `su `）。

7.2 **环境提示符**：其余装饰性提示符（首页 hero、子页窗口与标题行、AI 提问行）和终端提示符一致，按身份三选一：`nobody@space:~$` / `<名>@space:~$` / `root@space:~#`。

7.3 首帧由登录标记 cookie `sgx-id` 决定：`layout-mode.js` 写 `<html data-sgx-account-session="nobody|out">`（有标记为 `out`），`topbar/panel.js` 问过 whoami 后校正（root 为 `in`），并把用户名写进 `.sgx-envps-u` 与 CSS 变量 `--sgx-ps-user`。模板里三种提示符都写出（`.sgx-envps-n` / `-g` / `-r`），由 CSS 按属性显示其一。

7.4 AI 回答行的身份恒为 `grayai`：`grayai@space:~$ --reply`。

7.5 实现（路径相对 `space/web/`）：终端提示符在 `assets/common/js/frame/term/core/who.js`（`PS_GUEST`、`ps1`、`title`、`pageStateFor`）；环境提示符模板 `layouts/partials/common/frame/env-prompt.html`，首帧由 `assets/common/js/ui/layout-mode.js`（`__sgxAccountPs`）写 `data-sgx-account-session`，显示规则在 `frame.css` 的 `.sgx-envps-*`；AI 提问行与回答行在 `input.css` 的 `.sgx-ai-msg[data-role="user"]::before`、`.sgx-ai-msg[data-role="assistant"]::before`。

## 8. 细节约定

8.1 每个终端状态底部有按键提示行（手机显示 `‹ 返回`）；列表有位置计数（`02 / 06`）与结束标记（`-- EOF --` 或闪烁光标）；加载输出为单行 `› fetching …`；顶栏命令链接有按下态。

8.2 首页 `$` 行打字轮播 `params.tagline`；`#` 行显示个人资料签名，空值隐藏（SGX-ARCH-010 §2.1）。

8.3 页脚只有 rss / github / x 三个链接与构建号。
