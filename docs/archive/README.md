# docs/archive/：归档，只作历史

> 范围：被替换下来的规范书旧版、停止执行的旧迁移与手工运维 SQL；本目录不描述现状，现状见各现行文件。
> 依据：本目录文件头两行；命名规则 `docs/guides/contributing/docs-discipline.md` 第 3 节。
> 对账：2026-12-01（#536）

## 职责

账本：只追加、不改写。放两类文件——`docs/` 规范书被替换下来的整份旧版，和停止执行的历史文件（旧迁移、手工运维 SQL）。目录 README 改版不进这里；`docs/decisions/` 原地保留，也不进这里。子目录镜像现行位置：`migrations/<Worker>/` 对 `workers/<Worker>/migrations/`，`ops/` 对 `docs/ops/`，`architecture/`、`guides/` 对 `docs/` 同名目录（有归档件时才建）。

## 命名与文件头

- 文件名 `<文件名>@<生效日>--<退役日>.<扩展名>`，日期 `YYYY-MM-DD`（CST）；生效日不详时留空（`<文件名>@--<退役日>`）。
- 文件头两行：`归档：生效 <日期>（#PR）— 退役 <日期>（#PR，替换为 <现行路径>）。` 与 `本文件只作历史，不描述现状。`；.md 用 `>` 引用块，.sql 用 `--` 注释。生效 PR 查不到的写「不详（最早见于 <sha>）」。
- 归档件正文照原样，里面的路径、名字按归档时的样子，不跟着现行目录改。

## 索引

| 文件 | 生效 | 退役 | 替换为 |
|---|---|---|---|
| [`architecture/overview@--2026-12-01.md`](architecture/overview@--2026-12-01.md) | 不详（最早见于 7dea46c） | 2026-12-01（#540） | `docs/architecture/overview.md` |
| [`architecture/v6-identity-migration@2026-11-21--2026-12-01.md`](architecture/v6-identity-migration@2026-11-21--2026-12-01.md) | 2026-11-21（#490） | 2026-12-01（#536） | 无（迁移已执行完） |
| [`architecture/v6-route-inventory@2026-11-28--2026-11-30.md`](architecture/v6-route-inventory@2026-11-28--2026-11-30.md) | 2026-11-28（#525） | 2026-11-30（#535） | `docs/architecture/v6-route-inventory.md` |
| [`migrations/space-core/gateway/0001_recovery_switch@--2026-11-09.sql`](migrations/space-core/gateway/0001_recovery_switch@--2026-11-09.sql) | 不详（最早见于 7dea46c） | 2026-11-09（#338） | `workers/space-core/migrations/0001_baseline.sql` |
| [`migrations/space-core/gateway/0003_bookmarks@--2026-11-09.sql`](migrations/space-core/gateway/0003_bookmarks@--2026-11-09.sql) | 不详（最早见于 7dea46c） | 2026-11-09（#338） | `workers/space-core/migrations/0001_baseline.sql` |
| [`migrations/space-core/gateway/0004_drop_bookmarks@--2026-11-09.sql`](migrations/space-core/gateway/0004_drop_bookmarks@--2026-11-09.sql) | 不详（最早见于 7dea46c） | 2026-11-09（#338） | `workers/space-core/migrations/0001_baseline.sql` |
| [`migrations/space-core/gateway/0005_lock_account_state@--2026-11-09.sql`](migrations/space-core/gateway/0005_lock_account_state@--2026-11-09.sql) | 不详（最早见于 7dea46c） | 2026-11-09（#338） | `workers/space-core/migrations/0001_baseline.sql` |
| [`migrations/space-core/gateway/0006_auth_state@--2026-11-09.sql`](migrations/space-core/gateway/0006_auth_state@--2026-11-09.sql) | 不详（最早见于 7dea46c） | 2026-11-09（#338） | `workers/space-core/migrations/0001_baseline.sql` |
| [`migrations/space-core/gateway/0007_user_handle_legacy_handle@--2026-11-09.sql`](migrations/space-core/gateway/0007_user_handle_legacy_handle@--2026-11-09.sql) | 不详（最早见于 7dea46c） | 2026-11-09（#338） | `workers/space-core/migrations/0001_baseline.sql` |
| [`migrations/space-core/gateway/0008_lock_reset_switch@--2026-11-09.sql`](migrations/space-core/gateway/0008_lock_reset_switch@--2026-11-09.sql) | 不详（最早见于 7dea46c） | 2026-11-09（#338） | `workers/space-core/migrations/0001_baseline.sql` |
| [`migrations/space-core/gateway/0009_drop_recovery_switch@--2026-11-09.sql`](migrations/space-core/gateway/0009_drop_recovery_switch@--2026-11-09.sql) | 不详（最早见于 7dea46c） | 2026-11-09（#338） | `workers/space-core/migrations/0001_baseline.sql` |
| [`migrations/space-core/share/0001_share_links@--2026-11-09.sql`](migrations/space-core/share/0001_share_links@--2026-11-09.sql) | 不详（最早见于 7dea46c） | 2026-11-09（#338） | `workers/space-core/migrations/0001_baseline.sql` |
| [`migrations/space-core/share/0002_drop_atlas_targets@--2026-11-09.sql`](migrations/space-core/share/0002_drop_atlas_targets@--2026-11-09.sql) | 不详（最早见于 7dea46c） | 2026-11-09（#338） | `workers/space-core/migrations/0001_baseline.sql` |
| [`migrations/space-core/share/0003_baseline_space_gateway@--2026-11-09.sql`](migrations/space-core/share/0003_baseline_space_gateway@--2026-11-09.sql) | 不详（最早见于 7dea46c） | 2026-11-09（#338） | `workers/space-core/migrations/0001_baseline.sql` |
| [`migrations/status/0001_init@--2026-11-09.sql`](migrations/status/0001_init@--2026-11-09.sql) | 不详（最早见于 7dea46c） | 2026-11-09（#338） | `workers/status/migrations/0001_baseline.sql` |
| [`migrations/status/0002_usage@--2026-11-09.sql`](migrations/status/0002_usage@--2026-11-09.sql) | 不详（最早见于 7dea46c） | 2026-11-09（#338） | `workers/status/migrations/0001_baseline.sql` |
| [`migrations/status/0003_cut_reads@--2026-11-09.sql`](migrations/status/0003_cut_reads@--2026-11-09.sql) | 不详（最早见于 7dea46c） | 2026-11-09（#338） | `workers/status/migrations/0001_baseline.sql` |
| [`migrations/status/0004_quota@--2026-11-09.sql`](migrations/status/0004_quota@--2026-11-09.sql) | 不详（最早见于 7dea46c） | 2026-11-09（#338） | `workers/status/migrations/0001_baseline.sql` |
| [`migrations/status/0005_retire_sites@--2026-11-09.sql`](migrations/status/0005_retire_sites@--2026-11-09.sql) | 不详（最早见于 7dea46c） | 2026-11-09（#338） | `workers/status/migrations/0001_baseline.sql` |
| [`ops/2026-11-23-drop-devices-movies@2026-11-23--2026-11-30.sql`](ops/2026-11-23-drop-devices-movies@2026-11-23--2026-11-30.sql) | 2026-11-23（#506） | 2026-11-30（#535） | `workers/atlas-core/migrations/0004_drop_legacy.sql` |
| [`ops/v6-p4-clear-old-account-sessions@2026-11-11--2026-11-13.sql`](ops/v6-p4-clear-old-account-sessions@2026-11-11--2026-11-13.sql) | 2026-11-11（#410） | 2026-11-13（#455） | 无（已在线上执行） |
| [`ops/v6-p4-drop-account-epoch@2026-11-12--2026-11-13.sql`](ops/v6-p4-drop-account-epoch@2026-11-12--2026-11-13.sql) | 2026-11-12（#427） | 2026-11-13（#455） | 无（已在线上执行） |
| [`ops/v6-p4-drop-account-grant@2026-11-11--2026-11-13.sql`](ops/v6-p4-drop-account-grant@2026-11-11--2026-11-13.sql) | 2026-11-11（#411） | 2026-11-13（#455） | 无（已在线上执行） |
| [`ops/v6-p4-drop-share@2026-11-11--2026-11-13.sql`](ops/v6-p4-drop-share@2026-11-11--2026-11-13.sql) | 2026-11-11（#410） | 2026-11-13（#455） | 无（已在线上执行） |
| [`ops/v6-p4-drop-space-legacy@2026-11-11--2026-11-13.sql`](ops/v6-p4-drop-space-legacy@2026-11-11--2026-11-13.sql) | 2026-11-11（#411） | 2026-11-13（#455） | 无（已在线上执行） |
| [`ops/v6-p4-drop-wellbeing@2026-11-11--2026-11-13.sql`](ops/v6-p4-drop-wellbeing@2026-11-11--2026-11-13.sql) | 2026-11-11（#412） | 2026-11-13（#455） | 无（已在线上执行） |
| [`ops/v6-p4-predeploy-check@2026-11-11--2026-11-13.sql`](ops/v6-p4-predeploy-check@2026-11-11--2026-11-13.sql) | 2026-11-11（#410） | 2026-11-13（#455） | 无（已在线上执行） |
