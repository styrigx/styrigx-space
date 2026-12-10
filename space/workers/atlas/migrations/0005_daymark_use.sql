-- 前后台分离 U1 日刻（space-tasks「2026-12-10 前后台分离设计稿-v1.1」§三、§七；Gray 2026-12-10 16:31 批）：
-- 句子、专题的可见性统一为 use 开关（1 = 公开，0 = 只有 webmaster 登录时浏览页显示）；迁完任何人的可见范围不变。
-- quotes：visibility public → 1，其余 → 0，然后删 visibility 列。
ALTER TABLE quotes ADD COLUMN use INTEGER NOT NULL DEFAULT 0;
UPDATE quotes SET use = CASE visibility WHEN 'public' THEN 1 ELSE 0 END;
ALTER TABLE quotes DROP COLUMN visibility;
-- collections：没有可见性列，现在全公开 → 1。
ALTER TABLE collections ADD COLUMN use INTEGER NOT NULL DEFAULT 0;
UPDATE collections SET use = 1;
