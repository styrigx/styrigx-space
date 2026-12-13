-- v6.5 权限设计稿（v6.5.5，Gray 2026-12-13）第 38、39 条：删 use 组与 games 组的成员行、styrigx 补 status-manage、建权限变量表并写默认值、
-- 删普通用户（uid 1001 / 1002 / 1003）。照 0013 / 0014 写成重复跑无害：只有 DELETE、INSERT OR IGNORE、CREATE TABLE IF NOT EXISTS。
-- 正式库由账号部署 job 的 `d1 migrations apply styrigx-account --remote` 在部署 Worker 之前跑（deploy.yml deploy-account-worker）。
-- 先迁移、后部署的窗口（一两分钟）里旧代码还在跑：删掉 *-use 行后，styrigx 靠对应的 manage 组照样过旧代码的 use 档（旧代码 manage ⊇ use），
-- 只有 status-use 没有旧代码认得的 manage 组（status-manage 旧代码不认），这一窗口里 styrigx 看不到状态卡；访客不受影响；新表旧代码不读。

-- ① 普通用户（第 38 条）：只读查询（#594，run 49003914180）看到的就是这三个——1001、1002（#deleted-1001 / #deleted-1002 墓碑，已禁用、0 凭据）、
--    1003（test，1 行密码，0 通行密钥 / 会话 / su 栈）。Gray 2026-12-13 批准三个一起删，含 test，不可逆。
--    只按这三个 uid 删（不写 uid >= 1001：批准的是这三个）。账号库没有外键；引用 uid 的表逐张先删，最后删用户行。
--    身份审计 account_user_audit 里这几个 uid 的旧行不删：审计是只追加的记录，90 天到期自己清（没有外键，不挡删用户）。
DELETE FROM account_session_stack WHERE uid IN (1001, 1002, 1003)
  OR session_id IN (SELECT id FROM account_sessions WHERE uid IN (1001, 1002, 1003));
DELETE FROM account_sudo_tickets WHERE uid IN (1001, 1002, 1003);
DELETE FROM account_sessions WHERE uid IN (1001, 1002, 1003);
DELETE FROM account_user_password WHERE uid IN (1001, 1002, 1003);
DELETE FROM account_user_passkey WHERE uid IN (1001, 1002, 1003);
DELETE FROM account_user_groups WHERE uid IN (1001, 1002, 1003);
DELETE FROM settings_sync WHERE uid IN (1001, 1002, 1003);
DELETE FROM account_users WHERE uid IN (1001, 1002, 1003);

-- ② use 组整个删除（第 29 条）：所有人的 *-use 成员行；games 产品已删（#596），games-% 成员行一起删（生产只有 (1000, games-manage)）。
DELETE FROM account_user_groups WHERE grp LIKE '%-use' OR grp LIKE 'games-%';

-- ③ styrigx 补 status-manage（第四节 4.1 新组；STYRIGX_DEFAULT_GROUPS = 全部组）。库里没有 uid 1000（空库、测试库）时什么都不插。
--    不动 epoch：只加能力（admit 每次请求都现读组）。
INSERT OR IGNORE INTO account_user_groups (uid, grp, added_at)
SELECT 1000, 'status-manage', CAST(strftime('%s', 'now') AS INTEGER) * 1000
WHERE EXISTS (SELECT 1 FROM account_users WHERE uid = 1000);

-- ④ 权限变量的值（第 36 条）：一行一个变量。grp = 变量所在 manage 组，name = 变量名去掉产品前缀（music.listen → music-manage / listen），
--    value 0 / 1。定义（父子、路由、默认值）在代码 access/switch-defs.js；读不到行 = 关（fail closed + 记日志）。
CREATE TABLE IF NOT EXISTS account_group_switches (
  grp TEXT NOT NULL,
  name TEXT NOT NULL,
  value INTEGER NOT NULL CHECK (value IN (0, 1)),
  updated_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (grp, name)
);

-- ⑤ 第 32 条的 15 个默认值（= 现有行为）。INSERT OR IGNORE：已拨过的值重跑不被改回默认。
INSERT OR IGNORE INTO account_group_switches (grp, name, value) VALUES
  ('music-manage', 'playlist', 1),
  ('music-manage', 'artists', 1),
  ('music-manage', 'listen', 0),
  ('ai-manage', 'ask', 0),
  ('ai-manage', 'models', 0),
  ('status-manage', 'summary', 0),
  ('book-manage', 'catalog', 1),
  ('book-manage', 'cover', 1),
  ('book-manage', 'read', 1),
  ('curio-manage', 'links', 1),
  ('curio-manage', 'icon', 1),
  ('daymark-manage', 'list', 1),
  ('daymark-manage', 'collections', 1),
  ('daymark-manage', 'days', 1),
  ('daymark-manage', 'today', 1);
