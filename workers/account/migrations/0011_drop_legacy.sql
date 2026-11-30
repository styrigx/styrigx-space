-- 让本账本跑完的终态与线上一致（设计稿 space-tasks「2026-11-30 兼容与文档纪律设计稿」第四节 4.1，Gray 2026-11-30 13:43 批）。
-- 这些表运行时不读写，线上 styrigx-account 里已经没有（2026-11-30 16:2x 只读核对：控制台 /tables 列表中不存在），在线上跑是空操作；
-- 空库（预览库、单测）从 0001 跑到这里，不再建出它们。索引随表一起删。
-- attempt_limit、audit 不在这里删：预览库与站点核心共用同一个库，这两张是站点核心的现行表（workers/space-core/README.md「现状表」）。
DROP TABLE IF EXISTS epoch;
DROP TABLE IF EXISTS passkey;
DROP TABLE IF EXISTS password;
DROP TABLE IF EXISTS user_handle;
DROP TABLE IF EXISTS challenge;
DROP TABLE IF EXISTS device;
DROP TABLE IF EXISTS account_epoch;
DROP TABLE IF EXISTS account_grant;
DROP TABLE IF EXISTS wb_daily;
