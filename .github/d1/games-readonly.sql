-- 临时、只读（Gray 2026-12-13 01:15 批准）：生产 D1 styrigx-atlas 的 games 表现状，给「删除 games」做底账。
-- 由 .github/workflows/d1-readonly-games-users.yml 手动触发执行；每条语句单独跑、只能是 SELECT。
-- cover 列就是 R2 styrigx-atlas 里的封面 key（photos/game/<id>-<时间>.<ext>，见 space/workers/atlas/src/games/api/games/[id]/cover.js），输出兼作 R2 key 记录。
SELECT COUNT(*) AS games_total FROM games;
SELECT id, title, status, private, cover FROM games ORDER BY id;
