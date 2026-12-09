/**
 * @fileoverview 账号 Worker 的命名入口 AccountAlert（WorkerEntrypoint，RPC）：邮件提醒（alert/alert.js；设计稿 space-tasks「2026-11-30 邮件提醒设计稿-v1.0」）。
 * 别的 Worker 在自己的 wrangler.toml 加服务绑定 ALERT → styrigx-account / AccountAlert，
 * 在自己代码里 ctx.waitUntil(env.ALERT.notify({ kind, fields }).catch(() => {}))。只能经服务绑定调用，公网进不来。
 * 种类、字段走白名单，主题正文在这里拼；永不抛错，回 { ok, sent }。
 */
import { WorkerEntrypoint } from 'cloudflare:workers';
import { notify, sendSummary } from '../alert/alert.js';

export class AccountAlert extends WorkerEntrypoint {
  /** @param {{kind:string, fields?:any}} input */
  async notify(input) {
    const kind = input && typeof input.kind === 'string' ? input.kind : '';
    return notify(this.env, { kind, fields: input && input.fields });
  }

  /** 昨天被压掉的提醒计数（今天还没发过信时单独发一封）；给每日任务调 */
  async notifySummary() {
    return sendSummary(this.env);
  }
}
