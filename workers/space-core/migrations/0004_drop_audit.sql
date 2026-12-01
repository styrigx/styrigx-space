-- 删 audit 表（索引 audit_ts 随表删）。出处：space-tasks「2026-11-30 兼容与文档纪律设计稿」第九节「关门」；删除条件见 #532。
-- 条件：代码无读写（space-audit 只读账号 Worker 的 auditList）；线上 7 行全部过了 expires_at（最晚 2026-11-16 12:01 CST，2026-11-30 18:40 控制台只读核）。
DROP TABLE IF EXISTS audit;
