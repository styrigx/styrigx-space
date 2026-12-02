# workers/space-core/migrations/：D1 styrigx-janus 的迁移账本

> 范围：本目录是什么、怎么用；不描述现在库里有哪些表。
> 依据：`../wrangler.toml` 的 `[[d1_databases]]`（`migrations_dir`、`migrations_table = "d1_migrations_janus"`；预览块仍为 `d1_migrations_core`）；deploy.yml 的 deploy-space-core。
> 对账：2026-11-30（#532）

本目录是执行账本：按文件名顺序由 `wrangler d1 migrations apply D1_SPACE --remote` 执行，记录表 `d1_migrations_janus`（预览库 `d1_migrations_core`）。
已执行的文件不改、不删、不改名（D1 按文件名记账，空库靠它从头重建）；文件里的注释描述的是写那份文件时的情况。
现状表见 `../README.md`「现状表」，单测 `tests/workers/space-core/d1-state.test.mjs` 核对空库跑完本目录后的表清单与那一节一致。
