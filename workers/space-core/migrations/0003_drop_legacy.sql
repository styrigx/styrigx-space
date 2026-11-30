-- 让本账本跑完的终态与线上一致（设计稿 space-tasks「2026-11-30 兼容与文档纪律设计稿」第四节 4.1，Gray 2026-11-30 13:43 批）。
-- 这些表运行时早已不读写，线上已由手工 SQL 删除（docs/architecture/archive/ops/v6-p4-drop-space-legacy.sql、v6-p4-drop-share.sql），在线上跑是空操作；
-- 空库（预览库、单测）从 0001 跑到这里，只剩运行时的 attempt_limit 与 audit。索引随表一起删。
DROP TABLE IF EXISTS epoch;
DROP TABLE IF EXISTS passkey;
DROP TABLE IF EXISTS password;
DROP TABLE IF EXISTS user_handle;
DROP TABLE IF EXISTS challenge;
DROP TABLE IF EXISTS device;
DROP TABLE IF EXISTS kv_migration;
DROP TABLE IF EXISTS lock_reset_switch;
DROP TABLE IF EXISTS share_link;
DROP TABLE IF EXISTS share_fail;
