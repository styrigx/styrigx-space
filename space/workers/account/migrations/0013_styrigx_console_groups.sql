-- v6.5 权限设计稿（v6.5.4）第四节「迁移」（Gray 2026-12-12 21:56，原 10.3 B4）：把 styrigx（uid 1000）加进 console、site-manage、ai-manage，
-- 上线前后能力不变——原 webmaster 档上的路由迁到 site-manage / ai-manage（第 27 条），/admin 改按 console 组守（第 5 条）。
-- 只加行、不删行、不动表结构；INSERT OR IGNORE + 主键 (uid, grp)：重复跑无害；库里没有 uid 1000（空库、测试库）时什么都不插。
-- 不动 epoch：只是加能力，不收回任何权限，现有会话不用作废（admit 每次请求都现读组，加上立刻生效）。
-- console 另由代码强制（access/groups.js withForcedGroups：判身份时对 styrigx 总补 console），这一行只让库里的组表与之一致。
-- 正式库由账号部署 job 的 `d1 migrations apply styrigx-account --remote` 在部署 Worker 之前跑（deploy.yml deploy-account-worker）；
-- 旧代码读组时只认 GROUPS 里的名字（identity/session.js groupsOf），先迁移、后部署的窗口里这三行被旧代码忽略，不改变任何判断。
INSERT OR IGNORE INTO account_user_groups (uid, grp, added_at)
SELECT 1000, g.grp, CAST(strftime('%s', 'now') AS INTEGER) * 1000
FROM (SELECT 'console' AS grp UNION ALL SELECT 'site-manage' UNION ALL SELECT 'ai-manage') AS g
WHERE EXISTS (SELECT 1 FROM account_users WHERE uid = 1000);
