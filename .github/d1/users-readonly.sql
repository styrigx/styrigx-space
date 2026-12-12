-- 临时、只读（Gray 2026-12-13 01:15 批准）：生产 D1 styrigx-account，给 v6.5.5 第 38 条（删普通用户 / 临时用户）与删除 games 做底账。
-- 由 .github/workflows/d1-readonly-games-users.yml 手动触发执行；每条语句单独跑、只能是 SELECT。
-- 不查任何密值：密码 record、passkey record / user_handle、会话 id 都不选，只数行数。
SELECT uid, grp FROM account_user_groups WHERE grp LIKE 'games-%' ORDER BY uid, grp;
SELECT u.uid, u.name, u.created_at, u.expires_at, u.disabled, (SELECT COUNT(*) FROM account_user_password p WHERE p.uid = u.uid) AS password_rows, (SELECT COUNT(*) FROM account_user_passkey k WHERE k.uid = u.uid) AS passkey_rows, (SELECT COUNT(*) FROM account_sessions s WHERE s.uid = u.uid) AS session_rows, (SELECT COUNT(*) FROM account_session_stack t WHERE t.uid = u.uid) AS su_stack_rows FROM account_users u WHERE u.uid >= 1001 ORDER BY u.uid;
