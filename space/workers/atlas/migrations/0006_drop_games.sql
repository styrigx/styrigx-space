-- 删除游戏产品（Gray 2026-12-13 01:15 批，chore(games): 删除游戏产品）：
-- games 表和它的索引 games_status 建在 0001_curio.sql；代码里已没有任何读写（接口、搜索索引、照片清扫随同一 PR 删）。
-- 封面在 R2 styrigx-atlas 的 photos/game/ 下，新 Worker 上线后手动删（见 PR 说明）；
-- 账号库里 games-use / games-manage 的成员行不在这里删，归 v6.5.5 的账号迁移 0015。
DROP INDEX IF EXISTS games_status;
DROP TABLE IF EXISTS games;
