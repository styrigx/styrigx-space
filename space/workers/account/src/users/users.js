/**
 * v6 身份统一（P1）：用户的期限、组成员与 epoch（account_users、account_user_groups；会话行 account_sessions / account_session_stack）。
 *
 * epoch 规则（定稿 §八、Muse 复盘 5）：凭据、组、期限任何变更都让该用户 epoch +1；会话里存快照，严格相等才有效（identity/session.js）。
 * - 自己改自己的密码 / 通行密钥（credentialsChanged(..., { sessionId })）：+1 后把当前这一个会话的快照刷成新值（续命），
 *   该用户的其他会话（含别的会话里压着的这一层）删掉；
 * - root 替别人重置（credentialsChanged(..., {})）、组变更：+1 后该用户的会话全部作废（行也删掉，who 才准）。
 * 每次变更是一个 batch（一个事务）：+1 和删会话要么都成、要么都不成。
 *
 * v6.5.5 第 38 条：普通用户、临时用户、useradd / userdel、期限（useradd -e / usermod -e）与到期删除一起删了；能登录的只剩 root 与 styrigx。
 * account_users.expires_at 列仍在（改表结构没有收益），isUserActive / identity/session.js 照旧把 expires_at > 0 且已过的用户当不能用（没有任何入口再写它）。
 * 加组先过 access/groups.js canJoinGroup（不认识的组、root 拒绝）。
 *
 * 调用方：users/admin.js（usermod / passwd <名>）、http/identity.js。
 * 只 import lib/db.js 和 access/groups.js。
 */
import { onDb } from '../lib/db.js';
import { canJoinGroup, withForcedGroups, GROUPS } from '../access/groups.js';

/**
 * @typedef {{ uid:number, name:string, avatar:string, expiresAt:number, epoch:number, disabled:boolean }} User
 */

/** @param {any} row @returns {User|null} */
function toUser(row) {
  if (!row) return null;
  return { uid: Number(row.uid), name: String(row.name), avatar: String(row.avatar || ''), expiresAt: Number(row.expires_at) || 0,
    epoch: Number(row.epoch) || 0, disabled: Number(row.disabled) === 1 };
}

/**
 * 用户此刻能不能用：没禁用、没到期。
 * @param {User|null} user @param {number} now
 */
export function isUserActive(user, now) {
  return !!user && !user.disabled && (user.expiresAt === 0 || user.expiresAt > now);
}

/** 按 uid 读用户（没有 → null）。出错抛错。 @param {any} env @param {number} uid */
export async function getUser(env, uid) {
  return onDb(env, async (d) => toUser(await d.prepare('SELECT uid, name, avatar, expires_at, epoch, disabled FROM account_users WHERE uid = ?').bind(uid).first()));
}

/** 用户的组（按名字排序；含代码强制的组，v6.5.4 第 5a 条：styrigx 总有 console）。出错抛错。 @param {any} env @param {number} uid @returns {Promise<string[]>} */
export async function getGroups(env, uid) {
  return onDb(env, async (d) => {
    const r = await d.prepare('SELECT grp FROM account_user_groups WHERE uid = ? ORDER BY grp').bind(uid).all();
    /* 只回 GROUPS 里认识的组（同 identity/session.js 读组）：库里残留的旧名（*-use、games-manage …，v6.5.5 第 29 条）不显示、不算 */
    return withForcedGroups(uid, (r.results || []).map((x) => String(x.grp)).filter((g) => GROUPS.indexOf(g) !== -1));
  });
}

/* 「+1 并作废该用户的全部会话」的三条语句（同一个 batch 里用） */
/** @param {any} d @param {number} uid */
function bumpAndRevokeAll(d, uid) {
  return [
    d.prepare('UPDATE account_users SET epoch = epoch + 1 WHERE uid = ?').bind(uid),
    d.prepare('DELETE FROM account_session_stack WHERE uid = ?').bind(uid),
    d.prepare('DELETE FROM account_session_stack WHERE session_id IN (SELECT id FROM account_sessions WHERE uid = ?)').bind(uid),
    d.prepare('DELETE FROM account_sessions WHERE uid = ?').bind(uid),
  ];
}

/** @param {any} d @param {number} uid @returns {Promise<number>} */
async function epochOf(d, uid) {
  const row = await d.prepare('SELECT epoch FROM account_users WHERE uid = ?').bind(uid).first();
  if (!row) throw new Error('user-missing ' + uid);
  return Number(row.epoch);
}

/**
 * 凭据变了（passwd / passkey，自己改或 root 重置）。
 * - opts.sessionId 给了（自己改）：epoch +1；当前会话里这一层（栈底或压着的那层）的快照刷成新 epoch，继续有效；该用户别的会话删掉。
 * - 没给（root 替别人重置、救援重置）：epoch +1，该用户的会话全部作废。
 * 返回新 epoch。用户不存在 → 抛错。
 * @param {any} env @param {number} uid @param {{sessionId?: string}} [opts]
 * @returns {Promise<number>}
 */
export async function credentialsChanged(env, uid, opts) {
  const sid = opts && typeof opts.sessionId === 'string' && opts.sessionId ? opts.sessionId : null;
  return onDb(env, async (d) => {
    await epochOf(d, uid);
    if (!sid) {
      await d.batch(bumpAndRevokeAll(d, uid));
      return epochOf(d, uid);
    }
    const fresh = '(SELECT epoch FROM account_users WHERE uid = ?)';
    await d.batch([
      d.prepare('UPDATE account_users SET epoch = epoch + 1 WHERE uid = ?').bind(uid),
      d.prepare('UPDATE account_sessions SET epoch = ' + fresh + ' WHERE id = ? AND uid = ?').bind(uid, sid, uid),
      d.prepare('UPDATE account_session_stack SET epoch = ' + fresh + ' WHERE session_id = ? AND uid = ?').bind(uid, sid, uid),
      d.prepare('DELETE FROM account_session_stack WHERE uid = ? AND session_id <> ?').bind(uid, sid),
      d.prepare('DELETE FROM account_session_stack WHERE session_id IN (SELECT id FROM account_sessions WHERE uid = ? AND id <> ?)').bind(uid, sid),
      d.prepare('DELETE FROM account_sessions WHERE uid = ? AND id <> ?').bind(uid, sid),
    ]);
    return epochOf(d, uid);
  });
}

/**
 * 加组（usermod -aG）。先过 canJoinGroup（不认识的组、root 拒绝）；
 * 已在组里 → { ok:true, changed:false }（不动 epoch）；加进去 → epoch +1、该用户会话全部作废。
 * @param {any} env @param {number} uid @param {string} group @param {number} [now]
 * @returns {Promise<{ok:true, changed:boolean}|{ok:false, reason:string}>}
 */
export async function addToGroup(env, uid, group, now) {
  const user = await getUser(env, uid);
  if (!user) return { ok: false, reason: 'no-user' };
  const can = canJoinGroup(user, group);
  if (!can.ok) return can;
  return onDb(env, async (d) => {
    const has = await d.prepare('SELECT 1 AS x FROM account_user_groups WHERE uid = ? AND grp = ?').bind(uid, group).first();
    if (has) return { ok: true, changed: false };
    await d.batch([d.prepare('INSERT INTO account_user_groups (uid, grp, added_at) VALUES (?, ?, ?)').bind(uid, group, now || Date.now())].concat(bumpAndRevokeAll(d, uid)));
    return { ok: true, changed: true };
  });
}

/**
 * 删组（usermod -rG）。不在组里 → { ok:true, changed:false }；删掉 → epoch +1、会话全部作废（收回的权限立刻失效）。
 * @param {any} env @param {number} uid @param {string} group
 * @returns {Promise<{ok:true, changed:boolean}|{ok:false, reason:string}>}
 */
export async function removeFromGroup(env, uid, group) {
  const user = await getUser(env, uid);
  if (!user) return { ok: false, reason: 'no-user' };
  return onDb(env, async (d) => {
    const has = await d.prepare('SELECT 1 AS x FROM account_user_groups WHERE uid = ? AND grp = ?').bind(uid, group).first();
    if (!has) return { ok: true, changed: false };
    await d.batch([d.prepare('DELETE FROM account_user_groups WHERE uid = ? AND grp = ?').bind(uid, group)].concat(bumpAndRevokeAll(d, uid)));
    return { ok: true, changed: true };
  });
}
