/**
 * 设备会话（API 契约 A2：原 POST /api/account/devices { action } 按 SGX-API-001 §3 拆成资源路径）。只认 v6 会话（没有 → 401）。
 *
 * v6 P4-3（定稿 v5.5 §五「设备会话的列表与踢出属后台控制，root 档（站长 sudo），列表为全站视图、列出全站会话」；
 * §七「站长打开账号页时设备卡列表直接可读，只有改动才预填 sudo」；§十一 2g「设备列表按 sgx-device 合并同一台设备的会话」）：
 * - GET /api/devices → data.devices：[{ n, path, since, expiresAt, current }]，全站会话按设备标记归并（users/admin.js deviceList）；档 site-manage（v6.5.4 第 27 条，原 webmaster）。
 * - POST /api/devices/:id/revoke → 踢出第 n 台设备（它的全部会话；含本会话 → 400 account.current_device）；档 root（站长 sudo device rm <n>）。
 * - POST /api/devices/revoke → 踢出自己（本会话栈底用户）的其他全部会话，范围同 main（Gray 11-11 22:35）；档 root（站长 sudo device rm --all）。
 * 档在路由表（access/route-access.js），网关与 gate.js 按路由档判过；sudo 借来的 root（http/sudo-route.js）同样经 context.auth.v6()，
 * 本会话 = 执行 sudo 的那个会话。
 */
import { ok, fail } from '../lib/http.js';
import { enter, clientAddress, guarded, auditActor } from './_request.js';
import { deviceList } from '../users/admin.js';
import { onDb } from '../lib/db.js';
import { writeUserAudit } from '../users/audit.js';

/** @param {any} v v6 结论 */
const currentOf = (v) => (typeof v.sessionId === 'string' ? v.sessionId : '');

/** GET /api/devices */
export const list = guarded(async function (context) {
  const e = await enter(context, false);
  if (!e.ok) return e.response;
  const { devices } = await deviceList(context.env, { current: currentOf(e.v) });
  return ok({ devices });
});

/** POST /api/devices/:id/revoke（:id = 列表里的编号 n） */
export const revoke = guarded(async function (context) {
  const e = await enter(context, true);
  if (!e.ok) return e.response;
  const { env, request } = context;
  const raw = String((context.params && context.params.id) || '');
  const n = /^[1-9][0-9]{0,5}$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(n)) return fail('common.not_found');
  const current = currentOf(e.v);
  const { ids } = await deviceList(env, { current });
  const list = ids[n - 1];
  if (!list || !list.length) return fail('common.not_found');
  if (current && list.indexOf(current) !== -1) return fail('account.current_device');
  await onDb(env, (d) => d.batch(list.flatMap((id) => [
    d.prepare('DELETE FROM account_session_stack WHERE session_id = ?').bind(id),
    d.prepare('DELETE FROM account_sessions WHERE id = ?').bind(id),
  ])));
  const who = auditActor(e.v);
  await writeUserAudit(env, { uid: who.uid, command: 'lock device ' + n + who.suffix, ok: true, ip: clientAddress(request) });
  return ok();
});

/** POST /api/devices/revoke：范围同 main，只踢自己的其他会话（自己 = 本会话的栈底用户，account_sessions.uid；只取服务端会话） */
export const revokeAll = guarded(async function (context) {
  const e = await enter(context, true);
  if (!e.ok) return e.response;
  const { env, request } = context;
  const current = currentOf(e.v);
  const owner = await onDb(env, async (d) => {
    const r = current ? await d.prepare('SELECT uid FROM account_sessions WHERE id = ?').bind(current).first() : null;
    return r && Number.isInteger(Number(r.uid)) ? Number(r.uid) : null;
  });
  if (owner === null) return fail('common.unauthorized');
  await onDb(env, (d) => d.batch([
    d.prepare('DELETE FROM account_session_stack WHERE session_id IN (SELECT id FROM account_sessions WHERE uid = ? AND id <> ?)').bind(owner, current),
    d.prepare('DELETE FROM account_sessions WHERE uid = ? AND id <> ?').bind(owner, current),
  ]));
  const who = auditActor(e.v);
  await writeUserAudit(env, { uid: who.uid, command: 'lock devices --all' + who.suffix, ok: true, ip: clientAddress(request) });
  return ok();
});
