# .github/：CI 与部署配置

> 范围：本目录下的 workflow 与共享 action 各管什么、守什么规则；作业与步骤的细节不在这里，见 workflow 文件本身与 `docs/guides/operations/deploy.md`。
> 依据：`.github/workflows/deploy.yml`、`.github/workflows/update-snapshots.yml`、`.github/actions/*/action.yml`。
> 对账：2026-11-30（#535）

## 职责

本仓库唯一的 CI 与部署入口：PR 与 `main` 的检查、`main` 的生产部署（Pages 与 `workers/` 下全部 Worker）、手动更新视觉基线。

## 目录结构

| 路径 | 放什么 | 规则 |
|---|---|---|
| `workflows/deploy.yml` | Build and Deploy to Cloudflare Pages：push 到 `main`、指向 `main` 的 PR、`workflow_dispatch` 触发；检查作业（`unit`、`build`、`e2e-lock`、`e2e-sites`、`visual`、`lighthouse`、`passkey-e2e`）与汇总作业 `quality`；`main` 上的部署作业（`deploy-*`、`build-and-deploy`、`rollback-ai-worker`） | 必需检查按 job 名认：`quality`、`passkey-e2e`；`GITHUB_TOKEN` 只读 |
| `workflows/update-snapshots.yml` | Update visual snapshots：`workflow_dispatch`，给指定分支重拍视觉基线并推回该分支 | 拒绝 `main` |
| `actions/` | 共享的构建环境步骤（composite action） | 见 `actions/README.md` |

## 约定

- 部署作业只在 `main` 的 push / dispatch 上运行；每个部署作业只用自己那把 token，密钥与 environment 只写在 workflow 里，不进共享 action。
- 新加 Worker：在 `deploy.yml` 的 Unit tests 步骤加测试目录、加 `wrangler deploy --dry-run` 打包检查与部署作业（`workers/README.md`「约定」）。
- 依赖与工具链升级手动开 `[deps]` PR；Dependabot 只开安全更新。

## 检查

`deploy.yml` 本身由 PR 上的同一个 workflow 跑一遍验证；检查脚本清单与各自管什么见 `docs/guides/operations/deploy.md` 第 3 节。
