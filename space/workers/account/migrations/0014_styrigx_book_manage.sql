-- 补 styrigx（uid 1000）的 book-manage 组（Gray 2026-12-13 00:01 真机核对：#591 上线后 styrigx 的 `groups` 有 15 个组，没有 book-manage，
-- 书库上传只有 root 能用）。依据 v6.5 权限设计稿（v6.5.4）：权限 = 组；五个产品 manage 组 music / curio / daymark / games / book-manage，
-- styrigx 的默认组 = 全部组（access/groups.js STYRIGX_DEFAULT_GROUPS）。书库的分片上传、封面上传 / 补封面、改书目、删单本
-- 都挂 book-manage（access/route-access.js kind 'manage' → `<产品>-manage`）。
-- 组只在代码里定义（access/groups.js GROUPS，book-manage 早已在内），库里没有「组」表；account_user_groups 一行 = 一个成员关系，
-- 割接只给 styrigx 写了当时的十个组，书库组上线时没有迁移补成员行，这里补上。
-- 同 0013 的写法：只加行、不删行、不动表结构；INSERT OR IGNORE + 主键 (uid, grp)：重复跑无害；库里没有 uid 1000（空库、测试库）时什么都不插。
-- 不动 epoch：只是加能力，不收回任何权限（admit 每次请求都现读组，加上立刻生效）。
-- 正式库由账号部署 job 的 `d1 migrations apply styrigx-account --remote` 在部署 Worker 之前跑（deploy.yml deploy-account-worker）。
INSERT OR IGNORE INTO account_user_groups (uid, grp, added_at)
SELECT 1000, 'book-manage', CAST(strftime('%s', 'now') AS INTEGER) * 1000
WHERE EXISTS (SELECT 1 FROM account_users WHERE uid = 1000);
