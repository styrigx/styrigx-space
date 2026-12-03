/**
 * @fileoverview 邮件提醒（设计稿 space-tasks「2026-11-30 邮件提醒设计稿-v1.0」）：本 Worker 只把事件交给账号 Worker 的命名入口
 * AccountAlert（服务绑定 ALERT），去重、上限、模板、发信都在那边。
 * - 站点故障：status_incidents 开一条 → site-down（带原因），关一条 → site-up
 * - 定时任务失败：每小时 / 每日任务里 failed 的那一步 → job-failed
 * 绑定没配（本地 / 单测）→ 什么都不做；notify 出错吞掉，不影响巡检和定时任务。
 */

/**
 * plan() 的开 / 关 → 提醒。关的那条只有故障 id，站名从上一轮状态里找。
 * @param {{open:Array<{site:string, cause:string}>, close:Array<{id:number}>}} p
 * @param {Map<string, {open:{id:number}|null}>} prev
 */
export function incidentAlerts(p, prev) {
  const out = [];
  for (const o of p.open || []) out.push({ kind: 'site-down', fields: { site: o.site, cause: o.cause || '' } });
  for (const c of p.close || []) {
    for (const [site, s] of prev) if (s && s.open && s.open.id === c.id) out.push({ kind: 'site-up', fields: { site } });
  }
  return out;
}

/** @param {string} prefix @param {Record<string,string>} out 任务名 → 结果 */
export function jobAlerts(prefix, out) {
  return Object.keys(out).filter((n) => out[n] === 'failed').map((n) => ({ kind: 'job-failed', fields: { job: prefix + ' ' + n } }));
}

/**
 * 逐条交给 ALERT.notify。永不抛错。
 * @param {any} env @param {Array<{kind:string, fields:any}>} list
 */
export async function sendAlerts(env, list) {
  const svc = env && env.ALERT;
  if (!list.length || !svc || typeof svc.notify !== 'function') return;
  await Promise.all(list.map(async (x) => {
    try { await svc.notify(x); } catch (e) { console.error('[status] alert failed', x.kind); }
  }));
}
