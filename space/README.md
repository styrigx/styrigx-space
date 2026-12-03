# space/：Platform（整站）总览

> 范围：`space/` 的组成——UI 层 `space/web/`、Core 层 `space/workers/` 与平台工具 `space/scripts/`；`space/scripts/` 的分组、落点与约定。UI 层内部见 [`web/README.md`](web/README.md)，Core 模块骨架见 [`workers/README.md`](workers/README.md)，分层与术语见 `docs/architecture/overview.md` 2.5。
> 依据：`space/` 与 `space/scripts/` 的实际目录；`space/scripts/check/check-layers.mjs`（规则 26，`ALLOWED_PLACES` 的 `space/scripts` 一条）。
> 对账：2026-12-04（#562）

## 职责

本文件是 Platform 组成与 `space/scripts/` 落点的唯一出处；两层各自的骨架只在各自的 README。分层（术语见 `docs/architecture/overview.md` 2.5，决定见 ADR-0008）：

```
Platform（Space，整站）
├─ UI：space/web/（Hugo 站，Pages 项目 styrigx-space）
│  ├─ Product UI   各产品的界面：blog、curio、daymark、music、games、book
│  └─ Framework    框架通用层：外壳、通用部件、通用设计、首页、状态页
└─ Core：space/workers/（Cloudflare Workers，平级的独立模块）
```

- `space/scripts/` 是全平台的工具（构建、检查、生成、部署），服务 UI 与 Core 两层，本身不是一层。

## 目录结构

| 子目录 | 放什么 | 规则 |
|---|---|---|
| `web/` | UI 层：唯一的 Hugo 站，Pages 项目 `styrigx-space` 发布 | [`web/README.md`](web/README.md) |
| `workers/` | Core 层：全部 Cloudflare Worker，一个目录一个 | [`workers/README.md`](workers/README.md) |
| `scripts/` | 平台工具：构建、检查、生成、部署脚本与共享脚本库 | 本文件「`scripts/` 分组」「落点」 |

### `scripts/` 分组

```
space/scripts/
├─ lib/                      共享脚本库
├─ build/                    构建（build-css、build-search-index）
├─ check/                    检查（check-frontend、check-layers 与 layers-exceptions.json、retired-names.json、check-readme、check-toml-reads 与 toml-reads-allow.json、check-worker-routes、check-error-codes、check-api-vocab、kv-budget、health-gate、verify-core-routes）
├─ gen/                      生成（gen-csp、gen-palettes、gen-common、gen-ui-cookie-contract、sync-book-vendor）
├─ deploy/                   部署（deploy-rollback 与 deploy-rollback-floor.json、ci-local.sh）
└─ blog/                     博客脚本
```

### 落点

| 是谁的 | 落点 |
|---|---|
| 全平台 | `scripts/{lib,build,check,gen,deploy}/` |
| 产品 X | `scripts/X/`（现有 `scripts/blog/`） |

- `scripts/` 的顶层只能是上表里的目录，不放散文件。
- 产品脚本目录按需建，建的同一个 PR 把产品名加进 `ALLOWED_PLACES` 的 `space/scripts` 一条。

## 约定

- 脚本按性质分组：先问「是哪个产品的？」，产品专用的进 `scripts/<产品>/`；其余按类型进 `lib/ build/ check/ gen/ deploy/`。
- 前端不 import `scripts/` 下的文件（前后端隔离，规则 25，见 [`web/README.md`](web/README.md)「依赖规矩」）。
- `scripts/` 的落点例外与 UI 层共用一张例外表 `scripts/check/layers-exceptions.json`，写法见 [`web/README.md`](web/README.md)「例外」。

## 检查

`scripts/check/check-layers.mjs`，CI 必过：

| 规则 | 拦什么 |
|---|---|
| 26 | 落点：`space/scripts` 下 git 里的文件不在「落点」允许的目录里 |

- 白名单是 check-layers 里的 `ALLOWED_PLACES`（`space/scripts` 一条），和本文件「落点」一致，改落点两边同一个 PR 改。
- UI 层的规则 1–9、23–28 见 [`web/README.md`](web/README.md)「检查」，Worker 边界规则 14–22 见 `docs/architecture/overview.md` §7（Core 模块骨架见 [`workers/README.md`](workers/README.md)）。
