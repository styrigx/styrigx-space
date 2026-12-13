/**
 * @fileoverview 服务绑定 RPC 入口 JanusVerifier（进站 v3 Q17 改名）。
 * 只能通过服务绑定调用（其他 Worker 的 wrangler.toml 写 binding = "JANUS"、service = "styrigx-janus"、
 * entrypoint = "JanusVerifier"），公网路由进不来。
 * 调用方：styrigx-atlas（space/workers/atlas；原 curio-core、daymark-core 两个接口 Worker 合并而来）：
 * - admit() / createAudits()：v6 会话的放行结论与 root 特权操作留痕，原样转给账号 Worker ACCOUNT_VERIFIER，判断不在这里。
 *   v6.5.5 第 36 条：opts.switch === true（atlas 问挂了权限变量的路由）时没有 sgx-session 也转，回答多带 switch / switchOn。
 * - switches()：当前调用者能用的权限变量（v6.5.5 第 37 条），原样转给账号 Worker（atlas 各产品 /me 用）。
 * - admitSudoTickets()：D-3 a′ 一次性 sudo 票的核销，原样转给账号 Worker（票只透传，不进日志；凭据从不经这里）。
 * - conclusion()（旧进站 / 账号结论）随应用授权删除（定稿 v5.3 §十二）；调用方只走 admit()。
 * v6 P4：session()（进站会话检查）随进站签发删除。
 */
import { WorkerEntrypoint } from 'cloudflare:workers';
import { askAdmit, createAudits, askAdmitSudoTickets } from '../admit/identity-admit.js';
import { MAX_COOKIE_HEADER } from '../lib/cookies.js';

/** 变量名的写法（同账号 Worker access/switch-defs.js SWITCH_NAME_RE） */
const SWITCH_NAME_RE = /^[a-z][a-z0-9]*\.[a-z][a-z0-9]*$/;

export class JanusVerifier extends WorkerEntrypoint {
  /**
   * v6 新会话的放行结论（割接）：转给账号 Worker AccountVerifier.admit（路由表 + permits 只在那里）。
   * 回 { allowed, uid, root, rescue, action, … }；没 sgx-session / 绑定没配 / 出错 → { allowed:false }。
   * @param {string} cookieHeader @param {string} method @param {string} pathname 公开地址的路径（/curio/api/… 、/daymark/api/…）
   * @param {{action?: string, switch?: boolean}} [opts] switch：这条路由挂了权限变量，访客也问（v6.5.5 第 36 条）
   */
  async admit(cookieHeader, method, pathname, opts) {
    const action = opts && typeof opts === 'object' && typeof opts.action === 'string' ? opts.action : undefined;
    const anon = !!(opts && typeof opts === 'object' && opts.switch === true && action === undefined);
    const r = await askAdmit(this.env, cookieHeader, method, pathname, action, { anon });
    if (!r || typeof r !== 'object') return { allowed: false, reason: 'no-v6', uid: null, root: false, rescue: false, action: action || '' };
    const out = { allowed: r.allowed === true, reason: String(r.reason || ''), uid: Number.isInteger(r.uid) ? r.uid : null, root: r.root === true,
      rescue: r.rescue === true, action: typeof r.action === 'string' ? r.action : '' };
    if (typeof r.switch === 'string' && SWITCH_NAME_RE.test(r.switch)) Object.assign(out, { switch: r.switch, switchOn: r.switchOn === true });
    return out;
  }

  /**
   * 当前调用者能用的权限变量（v6.5.5 第 37 条、D3）：转给账号 Worker AccountVerifier.switches。回 { ok, signedIn, switches: { <变量>: bool } }；
   * 没绑定 / 出错 / 看不懂 → { ok:false, signedIn:false, switches:{} }（调用方当全不能用）。
   * @param {string} cookieHeader
   */
  async switches(cookieHeader) {
    const v = this.env && this.env.ACCOUNT_VERIFIER;
    const none = { ok: false, signedIn: false, switches: {} };
    if (!v || typeof v.switches !== 'function') return none;
    try {
      const r = await v.switches(typeof cookieHeader === 'string' ? cookieHeader.slice(0, MAX_COOKIE_HEADER) : '');
      if (!r || typeof r !== 'object' || !r.switches || typeof r.switches !== 'object') return none;
      /** @type {Record<string, boolean>} */
      const sw = {};
      for (const [k, val] of Object.entries(r.switches)) if (SWITCH_NAME_RE.test(k)) sw[k] = val === true;
      return { ok: r.ok === true, signedIn: r.signedIn === true, switches: sw };
    } catch (e) {
      console.error('[sgx-auth] account switches rpc failed: ' + (e && /** @type {any} */ (e).name ? /** @type {any} */ (e).name : 'error'));
      return none;
    }
  }

  /**
   * D-3 a′：一次性 sudo 票核销，转给账号 Worker AccountVerifier.admitSudoTickets（会话、sudoers 档、票都在那边判）。
   * 回 { allowed, reason, uid, root, sudo, sudoBy }；没绑定 / 出错 → { allowed:false }。
   * @param {string} cookieHeader @param {string} ticket @param {string} method @param {string} pathname
   */
  async admitSudoTickets(cookieHeader, ticket, method, pathname) {
    const r = await askAdmitSudoTickets(this.env, cookieHeader, ticket, method, pathname);
    if (!r || typeof r !== 'object') return { allowed: false, reason: 'no-v6', uid: null, root: false, sudo: false, sudoBy: null };
    const allowed = r.allowed === true && r.root === true && r.sudo === true && r.uid === 0;
    return { allowed, reason: String(r.reason || ''), uid: Number.isInteger(r.uid) ? r.uid : null, root: allowed, sudo: allowed,
      sudoBy: allowed && Number.isInteger(r.sudoBy) ? r.sudoBy : null };
  }

  /**
   * root 的特权内容操作留痕（割接）：转给账号 Worker AccountVerifier.createAudits（会话在那边重新判，只认真 root）。
   * @param {string} cookieHeader @param {string} command @param {string} address 客户端 IP
   */
  async createAudits(cookieHeader, command, address) {
    return createAudits(this.env, cookieHeader, command, address);
  }
}
