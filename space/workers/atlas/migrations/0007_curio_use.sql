-- 前后台分离 U2 奇趣（space-tasks「2026-12-11 前后台分离设计稿-v1.4」§三、§七、§十二；Gray 2026-12-14 04:56 定案）：
-- 分类、收藏的可见性统一为 use 开关（1 = 公开，0 = 只有 curio-manage 成员看得到）；迁完任何人的可见范围不变（use = NOT private）。
-- 本文件由 deploy.yml deploy-atlas 在合并到 main 后自动 apply 到生产（d1 migrations apply --remote）：合并前须 Gray 批准，并先只读数行数（v1.4 §七）；部署后抽样核对。
-- 两张表的索引（links_cat、links_url）都不含 private，DROP COLUMN 不受阻挡。
ALTER TABLE cats ADD COLUMN use INTEGER NOT NULL DEFAULT 0;
UPDATE cats SET use = CASE private WHEN 0 THEN 1 ELSE 0 END;
ALTER TABLE cats DROP COLUMN private;
ALTER TABLE links ADD COLUMN use INTEGER NOT NULL DEFAULT 0;
UPDATE links SET use = CASE private WHEN 0 THEN 1 ELSE 0 END;
ALTER TABLE links DROP COLUMN private;
