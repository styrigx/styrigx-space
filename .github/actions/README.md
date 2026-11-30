# .github/actions/：共享 CI 步骤（composite action）

> 范围：三个 composite action 做什么、输入什么、怎么发版；不写 workflow 的作业编排。
> 依据：`.github/actions/setup-hugo/action.yml`、`setup-node-deps/action.yml`、`setup-playwright/action.yml`（含 `prefetch-debs.sh`）。
> 对账：2026-11-30（#535）

## 职责

本仓库 CI 共用的构建环境步骤，workflow 里用 `./.github/actions/<名字>` 引用。

## 目录结构

| action | 做什么 | 输入 |
|---|---|---|
| `setup-hugo` | 装 Hugo；Hugo 版本只在这个文件里定义（`HUGO_VERSION`），装完核对 `hugo version`；把 `HUGO_VERSION` 写进 `$GITHUB_ENV` | 无 |
| `setup-node-deps` | `actions/setup-node`（npm 缓存）+ `npm ci` | `node-version` 或 `node-version-file`（二选一）；`install`（默认 `'true'`） |
| `setup-playwright` | Playwright Chromium：浏览器按 lockfile 里 `@playwright/test` 的版本缓存，系统库每次照装；可选 Noto CJK 字体（缓存 apt 候选版本的 .deb，`prefetch-debs.sh`） | `cjk-fonts`（默认 `'false'`） |

## 约定

- 用 composite action，不用 reusable workflow：规则集 protect-main 的必需检查按 job 名认（`quality`、`passkey-e2e`），reusable workflow 会把检查名变成「调用方 job / 被调 job」，必需检查永远等不到；composite action 只是 job 里的步骤，job 名、`needs`、`if` 都不变。
- 共享 action 不接收任何密钥、不声明 environment，部署作业也不用共享 action。
- 发版打 tag `vX.Y.Z`，专指共享 CI 接口版本，和站点版本无关：只改实现、不改输入输出升 patch；加可选输入或新 action 升 minor；删改输入、改默认行为升 major。带 `.github/actions/**` 改动的 PR 合入 `main` 后打 tag：
  ```sh
  git fetch origin main --tags
  git tag -a vX.Y.Z origin/main -m "shared CI vX.Y.Z: <改了什么>"
  git push origin vX.Y.Z
  ```
  tag 打上后不移动、不删除；打错就发下一个版本。
- Hugo 升级：手动开 `[deps]` PR，只改 `setup-hugo/action.yml` 的 `HUGO_VERSION`，完整 CI 全绿后等 Gray 下令合并。

## 检查

无专门检查；三个 action 由 `deploy.yml` 的每次运行实际执行，装不上即红。
