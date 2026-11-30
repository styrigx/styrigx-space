-- 删账号库里代码零读写的旧表（设计稿 space-tasks「2026-11-30 兼容与文档纪律设计稿」第四节 4.1；Gray 2026-11-30 16:45 定：先导出再删）。
-- 现行的身份表是 account_users / account_user_* 那套；下面五张无任何读写（#533 对账）。
-- 删前已从线上整表导出（行数记在 #533 对账），导出文件不进仓库，由 Gray 收存。
DROP TABLE IF EXISTS account_audit;
DROP TABLE IF EXISTS account_device;
DROP TABLE IF EXISTS account_passkey;
DROP TABLE IF EXISTS account_password;
DROP TABLE IF EXISTS account_user_handle;
