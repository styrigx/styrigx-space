-- 归档：生效 不详（最早见于 7dea46c）— 退役 2026-11-09（进站 v3 L2b，#338：旧库 styrigx-space-gateway 的 gateway 迁移合成为 workers/space-core/migrations/0001_baseline.sql，旧库删除）。
-- 本文件只作历史，不描述现状，也不再执行。
-- 2.11 恢复开关：记录开关值的 hash、首次见到时间、是否已用。
-- 代码里也有 CREATE TABLE IF NOT EXISTS 兜底，此 migration 用于 wrangler d1 migrations apply。
CREATE TABLE IF NOT EXISTS recovery_switch (
  hash TEXT PRIMARY KEY,
  first_seen INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0
);
