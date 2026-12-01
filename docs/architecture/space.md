# 主站（space）

| 项 | 值 |
|---|---|
| 文档编号 | SGX-ARCH-010 |
| 版本 | 1.3 |
| 日期 | 2026-12-01 |
| 状态 | 现行 |

## 1. 范围

主站 `https://styrigx.com/`（英文默认）与 `/zh/`（中文），以及主站与各子站共用的外壳。外观规则见 SGX-DES-002，身份与会话见 SGX-ARCH-001 §2、§8。

## 2. 页面

| 地址 | 模板 | 入口脚本 | 内容 |
|---|---|---|---|
| `/`、`/zh/` | `layouts/index.html` | `apps/entries/entry-space.js` | 首页：hero（状态胶囊 · `$ whoami` · 名字 · `$` 标语 · `#` 签名）+ about 卡（neofetch 风格，`#about`，提示符跟身份；首页不嵌终端）；下面六节 `[01]` 博客最新 3 篇、`[02]` 日刻今日一句、`[03]` 音乐最新专辑、`[04]` 奇趣最新收藏、`[05]` 游戏最新游戏、`[06]` 书库最新的书 |
| `/status/`、`/zh/status/` | `layouts/_default/status.html` | `apps/entries/entry-space-status.js` | 状态页：`#status`（服务状态，读 `/api/status`，要 `status-use`；没有身份或不在组里显示锁卡）；页底身份审计记录读 `/api/space-audit`（root 档，展开才请求）。不在导航 00–06 里，入口是导航面板 STATUS 区的按钮和面板页脚 `systemctl status ›`。about 卡只在首页 |
| `/404.html` | `layouts/404.html` | — | 404 |

2.1 首页 `$` 行只打字轮播英文标语 `hugo.yaml` 的 `params.tagline`（中英页面相同，不翻译；`apps/home-typer.js`，减弱动效时静止）。`#` 行显示账号个人资料的签名 motto：首帧用 `data/common/profile.yaml` 的默认值，随后 `prefs/profile.js` 以 `/api/profile` 覆盖；空值时整行隐藏，不截断、不翻译。

2.2 页面对访客与已登录的人内容相同，站点核心不剥任何内容。

2.3 `static/_redirects` 的页面 301：`/wild/` → `/status/`；`/about/` → `/#about`；`/theme/` → `/`；`/account/*` → `/#acct=<层>`；`/security/*` → `/#sec…`；`/owner/` → `/#sec=keys`；`/chat/`、`/search/`、`/browser/*`、`/files/*` → `/`；`/curio/music/`、`/curio/games/`、`/curio/finds/` 等奇趣下的旧地址 → 各自子站。

2.4 版本号唯一来源 `space/web/data/common/version.yaml`（`ui`、`sgx` 两个字段），模板缺字段即构建失败。

## 3. 外壳组件

| 组件 | 代码 | 说明 |
|---|---|---|
| 顶栏 | `layouts/partials/common/frame/topbar.html`、`assets/common/css/` | 盾牌 · 调色 · 导航四格 │ `>_` 终端 · 头像；底边滑页进度条 |
| 导航面板 | `#sgx-nav`，`topbar/panel.js` | 顶栏四格打开；站点导航 00 主页 · 01 博客 · 02 日刻 · 03 音乐 · 04 奇趣 · 05 游戏 · 06 书库、语言与布局两行 Auto 控件、STATUS 区（读 `/api/status`） |
| 快捷面板 | `#sgx-qp`，`topbar/quick-panel.js` | 调色打开；深浅色、调色板 |
| 终端 | `#sgx-term`，`term/terminal.js` + `term/` | 全站唯一终端：顶栏 `>_`、`Ctrl / ⌘ K`、盾牌、锁卡与登录提示打开；桌面居中大窗、手机整块卡片；命令表 `term/cmds/index.js`，身份层 `account/identity/layer.js`、账号层 `account/cmd/layer.js` 共用输入行 |
| AI 窗 | `#sgx-ai`，`ai/panel.js` | 右下浮钮展开；手机是悬浮卡；`GET /api/ai` 200 是模型档，401（访客）/ 403（没有 `ai-use`）是索引档（只做关键词搜索 `/api/find`），访客的说明行带 `su` 按钮 |
| 盾牌 | `.sgx-tb-shield` | 身份徽章（四档图形，`data-sgx-tier`）；不开窗口，点击打开终端按身份预填：访客 `su `、普通用户 `exit`、站长 `su root`、root `exit`（只预填，回车才生效） |
| 账号卡片 | `#sgx-acct`，`account/window.js` | 头像打开，按身份三种：站长与 root（个人资料 · 设备 · 退出登录 `lock`）、普通用户（只有 `lock`）、访客（站长名片 + 登录 `su `）；只展示，点一行 = 终端预填命令 |
| 会话守卫 | `auth/guard.js` | 页面标记为 valid 时绑自动回锁：回到前台问 `POST /api/identity` whoami，身份没了就重载 |
| 页脚 | `layouts/partials/common/frame/footer.html` | rss / github / x 与构建号 |

3.1 子站直接使用主站的这些 partial 与 JS（`space/web/layouts/<站>/baseof.html` 引用），MUST NOT 复制。

## 4. 数据与状态

4.1 外观、语言、布局偏好存在主站 localStorage（`sgx-*` 键）；镜像到 `sgx-ui` cookie 供子站首帧读取（SGX-SPEC-003）。

4.2 设置云同步：全站一份配置，归站长。已登录时 `prefs/cloud-sync.js` 读 `GET /api/prefs`（`user` 档）；写 `POST /api/prefs` 是 `webmaster` 档，普通用户只能看。

## 5. 测试

主站前端单测 `tests/space/ui/<功能>/`；e2e `tests/space/e2e/<功能>/`（`account`、`edge`、`lock`、`passkey`、`topbar` 等套件见 SGX-OPS-001）。
