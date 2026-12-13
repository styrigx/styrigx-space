/**
 * @fileoverview 账号 Worker 的命名入口 AccountJanitor（WorkerEntrypoint，RPC）：只剩状态页连通性 ping()。
 * styrigx-status 巡检经服务绑定 JOB_ACCOUNT 调（space/workers/status/src/targets.js）；只能经服务绑定调用，公网进不来。
 * v6.5.5 第 38 条（Gray 2026-12-13）：到期用户自动删除 deleteExpiredUsers 随临时用户一起删了（原 v6 P2c，users/expiry.js）。
 */
import { WorkerEntrypoint } from 'cloudflare:workers';

export class AccountJanitor extends WorkerEntrypoint {
  /** 状态页连通性（P4 R-07）：Worker 活着、账号库能读。只读一句 SELECT 1，不写库、不打日志。 */
  async ping() {
    try { await this.env.D1_ACCOUNT.prepare('SELECT 1').first(); return { ok: true }; } catch (e) { return { ok: false }; }
  }
}
