/**
 * v6 身份统一（P1）：新路径的放行结论——「这个新会话能不能走这条路由」。
 * 路由要哪一档查 access/route-access.js；当前身份由 identity/session.js 一次 D1 查询判定；够不够由 access/groups.js permits 判断。
 * 只读、不签发、不写库（续期只回 renew 标志）。永不抛错，出错 fail closed（allowed:false）。
 *
 * 调用方：rpc/account-verifier.js AccountVerifier.admit（站点核心 admit/identity-admit.js 在请求带 sgx-session 时问）、gate.js。
 *
 * 只 import access/ 与 identity/。
 */
import { levelOf, ruleOf, rescueOf, selfOf, switchOf } from './route-access.js';
import { readSwitches, switchOpt } from './switches.js';
import { permits, precedence, ACCESS, ACCESS_LEVELS, ROOT_UID } from './groups.js';
import { admitRequest } from '../identity/session.js';

/**
 * @typedef {{ allowed: boolean, reason: string, level: string|null, uid: number|null, name: string, groups: string[],
 *   root: boolean, rescue: boolean, via: string, renew: boolean, sessionId?: string, switch?: string, switchOn?: boolean }} AdmitConclusion
 *   switch / switchOn（v6.5.5 第 36 条）：路由挂了权限变量时带上变量名与它的实际值（子 && 父）；调用方据此把变量关时的成员响应标 no-store（第 34 条 (a)）
 */

/** @param {Partial<AdmitConclusion>} o @returns {AdmitConclusion} */
function conclusion(o) {
  return Object.assign({ allowed: false, reason: 'denied', level: null, uid: null, name: '', groups: [], root: false, rescue: false, via: '', renew: false }, o);
}

/**
 * admit 的放行判断（纯函数，单测直接测）。顺序同 permits（定稿 v5 §三）：
 * 0. 不认识的档 → 拒（P2c：先于 root 快速放行，和 permits 第 0 步一样，root 也不例外）
 * 1–2. root 快速放行：和 permits 共用 groups.js precedence（救援先判，root 后放），不另写判断
 * 3. 其余按档 permits
 * @param {import('./groups.js').Identity|null} identity @param {string|null} level @param {{rescue?:boolean, self?:boolean, switch?:{group:string, on:boolean}}} ropts
 * @returns {boolean}
 */
export function admitDecision(identity, level, ropts) {
  if (typeof level !== 'string' || ACCESS_LEVELS.indexOf(level) === -1) return false;
  const pre = precedence(identity, ropts);
  return pre !== null ? pre : permits(identity, level, ropts);
}

/**
 * 新会话能不能走这条路由（opts.action 给了 → 按那个 action 的档和救援白名单；网关只传路由，按路由这一档）。
 * 判断只经 groups.js：root 快速放行 = precedence（救援 → root，和 permits 同一个函数），其余 permits 按档。
 * 权限变量（v6.5.5 第 34、36 条）：路由挂了 switch（只看路由这一档，问 action 不看）→ 先读变量的实际值（access/switches.js readSwitches：
 * 读不到 = 关 + 记日志），交给 permits 的 opts.switch；没带会话（访客）也照判——switch 路由的访客由这里回答能不能用。
 * @param {any} env @param {Request} request 只读 Cookie 头 @param {string} method @param {string} pathname @param {number} [now]
 * @param {{action?: string}} [opts]
 * @returns {Promise<AdmitConclusion>}
 */
export async function admitRoute(env, request, method, pathname, now, opts) {
  try {
    const q = opts && typeof opts.action === 'string' ? { action: opts.action } : undefined;
    const rule = ruleOf(method, pathname);
    const level = levelOf(method, pathname, q);
    if (!rule || !level) return conclusion({ reason: 'not-listed' });
    const adm = await admitRequest(env, request, now);
    const identity = adm.ok ? adm.identity : null;
    /** @type {{rescue:boolean, self:boolean, switch?:{group:string, on:boolean}}} */
    const ropts = { rescue: rescueOf(method, pathname, q), self: selfOf(method, pathname, q) }; /* self：v6.5.4 第 26 条「本人」 */
    const sw = switchOf(method, pathname, q);
    /** @type {{switch?: string, switchOn?: boolean}} */
    let swOut = {};
    if (sw) {
      const opt = switchOpt(sw, await readSwitches(env));
      if (!opt) return conclusion({ reason: 'not-listed' });
      ropts.switch = opt;
      swOut = { switch: sw, switchOn: opt.on };
    }
    const allowed = admitDecision(identity, level, ropts);
    if (!adm.ok) return conclusion({ allowed, level, reason: allowed ? 'ok' : adm.reason, ...swOut });
    return conclusion({ ...swOut,
      allowed, level, reason: allowed ? 'ok' : (level === ACCESS.ROOT ? 'need-root' : 'need-' + level),
      uid: adm.identity.uid, name: adm.identity.name, groups: adm.identity.groups.slice(), root: adm.identity.uid === ROOT_UID,
      rescue: adm.identity.rescue, via: adm.via ? adm.via.name : '', renew: adm.renew, sessionId: adm.sessionId,
    });
  } catch (e) {
    return conclusion({ reason: 'error' });
  }
}
