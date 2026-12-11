# tests/：全仓测试

> 范围：本目录的划分与落点规则；不写每条用例测什么（看各文件头注释）。
> 依据：`package.json` 的 `test:unit` / `test:sites`；各 `tests/*/config/` 下的 Playwright 配置；`.github/workflows/deploy.yml` 的 unit、e2e、visual 各 job。
> 对账：2026-11-30（#531）

## 职责

放全仓的单测（`node --test`）和端到端 / 视觉测试（Playwright）。被测代码在 `space/`、`space/workers/`，测试文件不进那两个目录。

## 目录结构

| 子目录 | 放什么 | 规则 |
|---|---|---|
| `space/workers/<名字>/` | 对应 `space/workers/<名字>/` 的单测 | 目录名与 Worker 目录一一对应；`_` 开头的是本 Worker 测试共用的替身；`atlas` 由 `test:sites` 跑，其余由 `test:unit` 跑 |
| `space/workers/` 顶层 `_*.mjs` / `_*.cjs` | 跨 Worker 共用的测试替身 | 只放替身，不放用例 |
| `space/ui/` | 主站前端与构建脚本的单测 | 由 `test:unit` 跑 |
| `space/e2e/` | 主站端到端、视觉基线、管理页 GUI 登录（`login` 组）/ 通行密钥用例 | Playwright；配置在 `config/` |
| `blog/`、`curio/`、`daymark/`、`book/` | 各子站的单测，及各自的 `e2e/`、`config/` | 单测由 `test:sites` 跑；`e2e/` 由各自 `config/` 下的配置跑 |
| `config/` | 全站共用的 Playwright、Lighthouse、stylelint 配置 | 子站专用配置放子站自己的 `config/` |
| `fixtures/` | 跨目录共用的固定数据 | 只被测试读 |

## 约定

- 单测文件名 `*.test.mjs`；e2e 文件名 `*.spec.mjs` / `*.spec.js`。
- 新 Worker 的单测目录与 Worker 同名，并加进 `package.json` 的 `test:unit`。
- 沙箱只跑单测；Playwright 交给 PR 上的 CI。

## 检查

- `npm run test:unit`、`npm run test:sites`（CI unit / quality）。
- e2e、visual 由 deploy.yml 对应 job 跑。
