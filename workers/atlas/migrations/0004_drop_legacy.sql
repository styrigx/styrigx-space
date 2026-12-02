-- 让本账本跑完的终态与线上一致（设计稿 space-tasks「2026-11-30 兼容与文档纪律设计稿」第四节 4.1；Gray 2026-11-30 17:14 批）。
-- devices、movies 运行时不读写，线上已由 docs/ops/2026-11-23-drop-devices-movies.sql 手工删除（2026-11-30 17:14 控制台只读核对：线上不存在），在线上跑是空操作；
-- 空库（单测）从 0001 跑到这里，不再建出它们。索引随表一起删。
DROP TABLE IF EXISTS devices;
DROP TABLE IF EXISTS movies;
