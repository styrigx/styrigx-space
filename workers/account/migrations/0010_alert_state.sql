-- 邮件提醒（设计稿 space-tasks「2026-11-30 邮件提醒设计稿-v1.0」第四节）：去重 / 聚合 / 单日上限的状态，core/alert.js 读一行、UPSERT 一行。
-- kind_key：<种类>:<键>（如 passwd:alice、login-fail:*），或 daily:<CST 日期>（当天已发数 count、被压掉的分类计数 detail.suppressed）。
-- window_start / count / sent：当前窗口的起点、次数、是否已发；detail：JSON（登录失败的分类计数与 IP 前缀）。expires_at 过期顺手清（lib/db.js sweepExpired）。
-- 只存次数、用户名、IP 前缀，不存任何秘密。
-- 执行前须 Gray 批（章程 v2：新迁移执行前须批）。部署时 deploy-account-worker 先 d1 migrations apply，再上新代码。
CREATE TABLE IF NOT EXISTS account_alert_state (
  kind_key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  sent INTEGER NOT NULL DEFAULT 0,
  detail TEXT NOT NULL DEFAULT '{}',
  expires_at INTEGER NOT NULL
);
