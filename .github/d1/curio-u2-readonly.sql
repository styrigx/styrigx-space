-- 前后台分离 U2 迁移 0007 之前的生产底账（Gray 2026-12-14 20:12 批准只读行数查询）：分类与收藏总数、private 计数、私密分类下的收藏数、各分类明细、已应用的迁移
SELECT COUNT(*) AS cats_total, COALESCE(SUM(private), 0) AS cats_private FROM cats;
SELECT COUNT(*) AS links_total, COALESCE(SUM(private), 0) AS links_private FROM links;
SELECT COUNT(*) AS links_in_private_cat FROM links WHERE cat_id IN (SELECT id FROM cats WHERE private = 1);
SELECT c.id AS id, c.private AS private, (SELECT COUNT(*) FROM links l WHERE l.cat_id = c.id) AS links, (SELECT COUNT(*) FROM links l WHERE l.cat_id = c.id AND l.private = 1) AS links_private FROM cats c ORDER BY c.pos, c.id;
SELECT COUNT(*) AS orphan_links FROM links WHERE cat_id NOT IN (SELECT id FROM cats);
SELECT id, name FROM d1_migrations ORDER BY id;
