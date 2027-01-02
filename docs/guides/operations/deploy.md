# CI 与部署

| 项 | 值 |
|---|---|
| 文档编号 | SGX-OPS-001 |
| 版本 | 1.1 |
| 日期 | 2026-12-01 |
| 状态 | 现行 |

## 1. 范围

`.github/workflows/deploy.yml`（Build and Deploy to Cloudflare Pages）与 `update-snapshots.yml` 的结构、门禁与回滚规则。工作流文件本身的注释是逐步细节，本文是规范摘要；两者冲突时以工作流为准。

## 2. 触发与并发

2.1 触发：push 到 `main`、指向 `main` 的 pull request、`workflow_dispatch`。部署作业只在 `main` 的 push / dispatch 上运行。

2.2 同一分支推新提交时取消旧的 PR 运行；`main` 的生产部署 MUST NOT 被取消。

2.2a `passkey-e2e` 的真实预览：PR 与 `main` 共用一个预览别名和一个预览库，MUST 进同一并发组 `passkey-e2e-preview` 串行排队（`cancel-in-progress: false`）。走本地模拟器的运行（§6.1、§6.2）不碰共享预览，按 ref 分组。

2.3 `GITHUB_TOKEN` 只读（`permissions: contents: read`）。Node 版本 `NODE_VERSION`、wrangler 版本 `WRANGLER_VERSION` 在工作流顶层各定义一次；Hugo 版本只在 `.github/actions/setup-hugo/action.yml` 定义。

## 3. 检查作业

| 作业 | 内容 |
|---|---|
| `unit` | 构建 CSS 后 `node --test`：Worker 单测、主站前端单测 |
| `build` | 旧 secret 名检查；6 个 Worker（`space/workers/` 下每个目录一个）与 passkey 预览合并入口 `tests/space/e2e/helpers/preview-worker.js` 的 `wrangler deploy --dry-run` 打包检查；生成物 `--check`（gen-common、gen-palettes、sync-book-vendor、gen-ui-cookie-contract、gen-csp）；check-layers、check-readme、check-toml-reads、check-frontend；生产构建与产物检查；前端技术名词检查；搜索索引（`site:space`、`site:blog`）；子站单测；check-worker-routes；子站生成物同步；stylelint；产物上传给下游作业 |
| `e2e-login` | 对生产构建跑：`SGX_TEST_SUITE=login`（`login/admin-login.spec.js`、`login/admin-login-mobile.spec.js`、`lock/lock-flags.spec.js`：管理页 GUI 登录卡——未登录跳独立登录页 `/admin/login/?next=`、用户名密码 / 首登改密 / Passkey 不支持提示 / 救援形态、登录后回 `next`、会话过期与 `exit` 跳登录页、三画幅布局，含登录卡手机 / 桌面与救援形态基线截图；管理页 GUI 登录设计稿 v1.1 §九、v1.2 §十二，原 `e2e-lock` 作业随锁屏终端退役改名）、`edge`（`edge-flow.spec.js`：真实站点核心 + 线上路由规则 + 虚拟认证器）；最后另构建 lock-gate 关闭的版本跑 `lock-flags.spec.js` |
| `e2e-sites` | 子站 Playwright，matrix 四路并行：`blog`、`curio`（含音乐页用例）、`daymark`、`book` |
| `visual` | 视觉回归，两片并行（`--shard=N/2`）；失败上传 `visual-diff-N` |
| `lighthouse` | Lighthouse CI（`tests/config/lighthouserc.json`） |
| `quality` | 汇总：needs 以上全部 |
| `passkey-e2e` | 通行密钥端到端；PR 与 `main` 都跑测试空间 Styrigx-Test 的真实预览，仓库变量 `PASSKEY_E2E_MODE=emulator` 时或 Dependabot 触发的 PR 改跑本地模拟器（§6.1、§6.2）；改动只涉及文档 / 样式 / 基线 / 图片时跳过（§6） |

3.1 分支保护的必需检查是 `quality` 与 `passkey-e2e`，且要求分支与 `main` 同步（strict）。

3.2 检查 MUST NOT 用 `continue-on-error` 掩盖失败（`tests/workers/janus/shared-ci.test.mjs` 核对）。

## 4. 部署顺序（仅 `main`）

```
quality + passkey-e2e
  └─ deploy-ai-worker
       ├─ deploy-status-worker ─┬─ rollback-ai-worker（监测的健康闸门判 ai 失败时）
       │                        └─┐
       └─ deploy-proxy-worker ────┴─ deploy-account-worker ─ deploy-janus ─ deploy-atlas ─ build-and-deploy（Pages）
```

4.1 依赖理由：服务绑定要求被绑的 Worker 先在。账号 Worker 绑定 `PROXY`，排在规则集反代之后；站点核心绑定 `ACCOUNT`、`ACCOUNT_VERIFIER`、`STATUS`、`AI_SERVICE`，排在账号、监测、AI 之后；接口 Worker `styrigx-atlas` 绑定 `JANUS`，排在站点核心之后；Pages 最后（各 `space/workers/*/wrangler.toml` 的 `[[services]]`，`needs` 见 `deploy.yml`）。

4.2 每个 Worker 作业：应用 D1 迁移（如有）→ 核对迁移确已入库 → 记录线上版本 → `wrangler deploy` → 部署后核对（路由、冒烟）→ 失败则回滚到记录的版本。

4.3 `build-and-deploy`：下载 `quality` 构建好的产物 → 断言 Pages 只有静态文件 → 记录线上部署 → `wrangler pages deploy` → 冒烟（`*.pages.dev` 必须跳转、页面必须经站点核心、子站与静态文件按规则放行）→ 失败回滚。

4.4 `deploy-ai-worker` 部署后把主站与博客的搜索索引写进 KV `KV_SEARCH_INDEX`（`site:space`、`site:blog`）；`site:curio`、`site:daymark` 由接口 Worker 自己写。

## 5. 回滚

5.1 部署、冒烟或部署后核对失败 → `space/scripts/deploy/deploy-rollback.mjs` 退回部署前记录的版本（Worker 用 `wrangler rollback`，Pages 用回滚 API），作业照样标红。

5.2 `space/scripts/deploy/deploy-rollback-floor.json` 是回滚下限：MUST NOT 回滚到切库之前的版本。

5.3 不回滚的：D1 迁移（只进不退，新迁移 MUST 兼容旧代码）、KV 数据、Secrets Store、路由 / 自定义域名、其他已部署的作业。

## 6. 跳过 passkey-e2e 的条件

只有当本次改动的文件**全部**属于下列之一时跳过；删除、类型变化、`.github/**`、`package*.json`、前端 JS、站点核心 `src/core/**` 与 `src/lib/**` 一律照跑：

- `*.md`（`space/web/content/*.md` 只改 `title` / `linkTitle` / `description` / `summary` / `keywords` 时）
- `*.css`
- `tests/**/*-snapshots/*.png`
- 图片（png / jpg / jpeg / webp / gif / avif / svg / ico）

6.1 两种模式（仓库变量 `PASSKEY_E2E_MODE`）：缺省或 `real` 走真实预览；`emulator` 走本地模拟器（`tests/space/e2e/helpers/preview-emulator.cjs`）。模拟器 MUST 只由人手动切换；真实预览任何一步失败（含额度耗尽）MUST 让作业失败，MUST NOT 自动回退到模拟器。走模拟器时作业在 summary 与 warning 里写明「未测真实平台」。测试空间额度由 PR 与 `main` 共用，用完即红，由人决定等次日重置还是手动切模拟器。

6.2 Dependabot 例外（#616）：Dependabot 触发的 PR 运行（`github.event_name == 'pull_request' && github.actor == 'dependabot[bot]'`，含对它的重跑）拿不到 Actions secrets，只有 Dependabot secrets，真实预览必然缺钥匙。这类运行 MUST 按事件与身份在开跑前固定走本地模拟器，MUST NOT 看 secret 是否存在或真实预览成败（不是回退），warning 与 summary 写明「未测真实平台」；`Require Cloudflare secrets` 只在真实预览路上检查，`main`、手动运行与人推的 PR（含推到 Dependabot 分支上的提交）缺 secret 照样失败。合入后 `main` 的 push 照跑真实预览，部署作业照旧等它。

## 7. 凭据

7.1 每个部署作业使用自己的 GitHub environment 与同名 secret，权限只覆盖该资源：

| 作业 | environment / secret |
|---|---|
| `deploy-janus` | `STYRIGX_JANUS_DEPLOY` |
| `deploy-account-worker` | `STYRIGX_ACCOUNT_DEPLOY` |
| `deploy-ai-worker`、`rollback-ai-worker` | `STYRIGX_AI_DEPLOY` |
| `deploy-status-worker` | `STYRIGX_STATUS_DEPLOY` |
| `deploy-atlas` | `STYRIGX_ATLAS_DEPLOY` |
| `deploy-proxy-worker` | `STYRIGX_PROXY_DEPLOY` |
| `build-and-deploy`、passkey 作业里的「Pages 生产无私密变量」守卫 | `STYRIGX_SPACE_PAGES_DEPLOY` |
| passkey 真实预览（预览项目、预览 secret、预览 D1、部署预览、用例） | `STYRIGX_TEST_CI_DEPLOY`（Styrigx-Test 的账号级 token `styrigx-test-ci-deploy`） |
| 全部生产作业、passkey 作业里的「Pages 生产无私密变量」守卫 | `CLOUDFLARE_STYRIGX_ACCOUNT_ID`（主空间 Styrigx） |
| passkey 真实预览（预览项目、预览 D1） | `CLOUDFLARE_STYRIGX_TEST_ACCOUNT_ID`（测试空间 Styrigx-Test） |

7.1a 账号 id 的 secret 按平台命名（`CLOUDFLARE_<空间>_ACCOUNT_ID`），部署 token 按产品命名（`STYRIGX_<产品>_DEPLOY`），两类故意不同。`STYRIGX_TEST_CI_DEPLOY` 是测试空间的账号级 token，结构上管不到主空间；预览步骤 MUST NOT 用主空间的 token 或账号 id，生产步骤 MUST NOT 用它（`tests/workers/janus/kv-budget.test.mjs` 守卫）。

7.2 token 的值由拥有者在 Cloudflare 创建 / 轮换并填入 GitHub；自动化流程 MUST NOT 读取或打印 token 值。

## 8. 视觉基线

8.1 基线在 `tests/space/e2e/visual/<spec>-snapshots/`，管理页登录卡基线在 `tests/space/e2e/login/admin-login.spec.js-snapshots/`。重拍 = 手动 `workflow_dispatch` `update-snapshots.yml`（输入分支），它会重跑全部视觉用例，MUST 先经拥有者确认范围。

8.2 机器人提交基线后 PR 会被标为未归属改动，需要以作者身份推一个空提交重新触发检查。

## 9. 本地复现

```bash
space/scripts/deploy/ci-local.sh                        # 除 lighthouse 外全部分组
space/scripts/deploy/ci-local.sh unit build e2e-login   # 指定分组：unit build e2e-login e2e-sites visual lighthouse passkey
VISUAL_SHARD=1 space/scripts/deploy/ci-local.sh visual  # 只跑 visual 第 1 片
```

本地 passkey 组走模拟器（`tests/space/e2e/helpers/preview-emulator.cjs`），不连 Cloudflare。

## 10. 部署后验收

合并后 MUST 观察 `main` 的 Deploy 运行全绿，并确认 `https://styrigx.com/` 与 `https://styrigx.com/zh/` 返回 200。Lighthouse 偶发的 Hugo 下载 504 可在确认 HEAD 未变后重跑一次。
