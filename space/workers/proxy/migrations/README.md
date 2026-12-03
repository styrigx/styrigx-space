# space/workers/proxy/migrations/：D1 styrigx-proxy 的迁移账本

> 范围：本目录是什么、怎么用；不描述现在库里有哪些表。
> 依据：`../wrangler.toml` 的 `[[d1_databases]]`（`migrations_dir`）；deploy.yml 的 deploy-proxy-worker。
> 对账：2026-11-30（#534）

本目录是执行账本：按文件名顺序由 `wrangler d1 migrations apply styrigx-proxy --remote` 执行。
已执行的文件不改、不删、不改名（D1 按文件名记账，空库靠它从头重建）；文件里的注释描述的是写那份文件时的情况。
现状表见 `../README.md`「现状表」，单测 `tests/workers/proxy/layout.test.mjs` 核对空库跑完本目录后的表清单与那一节一致。
