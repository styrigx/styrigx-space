/**
 * 网关的 D1 状态原语（网关不绑 KV，状态全在 D1_SPACE）。
 * 通用原语（authDb / onAuthDb / sweepExpired / parseRecord）：按域描述对象（至少有 id、d1Binding）工作，
 * 只按形状校验（realmShape；字符串只认锁屏域的 id 'lock'）。AI 全站总闸（ai-limit.js）、审计（space-audit.js）经这里访问自己的表。
 *
 * 读写的表只有两张：attempt_limit（AI 全站总闸）与 audit。表由迁移建（migrations/，部署前 deploy-space-core 跑），代码不建表。
 *
 * 读主库（安全读的硬性要求）：网关不开 D1 read replication，也不用 D1 session API。
 * （tests/workers/space-core/d1-state.test.mjs 扫网关源码核对：任何地方出现 session API 调用就失败。）
 *
 * 出错一律抛（D1 未绑定、查询失败、表不存在）；调用方按 fail closed 处理。
 */
import { REALM_LOCK } from './realms.js';


/**
 * 域描述对象（至少有非空的 id、d1Binding）。只按形状校验，不认识具体的域：具体有哪些域由调用方决定。不像域描述的一律抛错。
 * @param {any} realm
 * @returns {{id:string, d1Binding:string}}
 */
function realmShape(realm) {
  if (realm && typeof realm === 'object' && typeof realm.id === 'string' && realm.id &&
    typeof realm.d1Binding === 'string' && realm.d1Binding) return realm;
  throw new Error('d1-state: bad realm ' + JSON.stringify(realm && realm.id ? realm.id : realm));
}

/**
 * 网关认识的域：只有锁屏域 REALM_LOCK（也认它的 id 'lock'）；别的域描述一律抛错（账号拆分 PR3）。
 * @param {any} realm
 */
export function realmOf(realm) {
  if (realm === REALM_LOCK || realm === REALM_LOCK.id) return REALM_LOCK;
  throw new Error('d1-state: bad realm ' + JSON.stringify(realm && realm.id ? realm.id : realm));
}

/**
 * 某域的 D1 绑定（主库；不开 session，见文件头）。没绑 → 抛错。
 * @param {any} env @param {any} realm
 */
export function authDb(env, realm) {
  const r = realmShape(realm === REALM_LOCK.id ? REALM_LOCK : realm);
  const db = env && env[r.d1Binding];
  if (!db) throw new Error('d1-missing ' + r.d1Binding);
  return db;
}

/**
 * 某域 D1 上跑一次操作。
 * @template T @param {any} env @param {any} realm @param {(db:any, r:any) => Promise<T>} fn @returns {Promise<T>}
 */
export async function onAuthDb(env, realm, fn) {
  const r = realmShape(realm === REALM_LOCK.id ? REALM_LOCK : realm);
  const db = authDb(env, r);
  return fn(db, r);
}

/**
 * 顺手清掉某表某域已过期的行（尽力而为，出错吞掉；读路径本来就不认过期行）。
 * @param {any} db @param {'attempt_limit'|'audit'} table @param {string} realmId @param {number} [now]
 */
export async function sweepExpired(db, table, realmId, now) {
  if (!/^(attempt_limit|audit)$/.test(table)) throw new Error('sweep: bad table ' + table);
  try {
    await db.prepare('DELETE FROM ' + table + ' WHERE realm = ? AND expires_at <= ?').bind(realmId, now || Date.now()).run();
  } catch (e) {}
}

/** @param {any} row */
export function parseRecord(row) {
  if (!row || typeof row.record !== 'string') return null;
  try { return JSON.parse(row.record); } catch (e) { return null; }
}
