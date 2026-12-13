/**
 * @fileoverview 账号 Worker 的命名入口 AccountVerifier（WorkerEntrypoint，RPC；只有网关绑定，服务绑定 ACCOUNT_VERIFIER）：
 * - （命名 v2 删掉 session()：唯一的调用方网关首帧提示随旧账号整页一起删了；临时钥匙管理、短链只认进站会话 + 锁侧复验）
 * - （v6 P4，定稿 v5.2 §十三：authorize() 随旧账号会话与作用域授权删除）
 * - admit(cookieHeader, method, pathname, opts?)：v6 新会话的放行结论（P1 新增，逻辑在 access/admit.js；只读，一次 D1 查询）。
 *   网关只在请求带 v6 会话 cookie（sgx-session）时问。
 *   割接（v6 cutover）：opts.action 给了就按那个 action 的档判（levelOf / rescueOf 同一张表），回答里回同一个 action（调用方核对，
 *   旧版本不认 action 时回的是路由档，不能当 action 的结论）；子站接口 Worker 经网关 JanusVerifier.admit 转来问。
 *   v6.5.5 第 36 条：路由挂了权限变量（switch）时，没带会话的访客也照判（网关 / atlas 对 switch 路由不带 cookie 也问），
 *   回答多带 switch（变量名）与 switchOn（实际值）。
 * - switches(cookieHeader)：当前调用者能用的权限变量（v6.5.5 第 37 条、D3）：{ ok, signedIn, switches: { <变量>: bool } }——
 *   成员恒为 true，访客 = 变量的实际值（access/switches.js usableSwitches，每个变量问一次 permits）；atlas 各产品 /me 经网关转来取本产品那几个。
 * - createAudits(cookieHeader, command, address)：root 在别的 Worker 做了特权内容操作（批量 / 结构删除、导入导出、分享管理），
 *   在账号侧身份审计（account_user_audit）留一行。会话由这里重新判定（只认真 root 层，救援不算），调用方给的身份一概不认。
 * - listAudits(cookieHeader, opts)：状态页审计卡（GET /api/audits，网关）读 v6 的 su / sudo 审计（定稿 v5.5 §四「恢复写入」、§十 审计条）。
 *   会话由这里重新判定（GET /api/audits 的路由档 root，救援不在白名单）；不够 → { ok:false }。
 * - admitSudoTickets(cookieHeader, ticket, method, pathname)：D-3 a′ 一次性 sudo 票的核销（identity/sudo-ticket.js）。atlas 收到带
 *   X-Sgx-Sudo 头的请求，经 janus JanusVerifier.admitSudoTickets 转来；会话由这里重新判定（栈顶身份、sudoers 档、非救援），
 *   票对得上（同 uid、同会话、同方法、同路径、没过期）就作废并回 root 结论 { allowed, root:true, sudo:true, sudoBy }。
 *   凭据从不经这里（发票时已在 POST /api/identity sudo-grant 验过）。
 * 除 admitSudoTickets 核销票外，不签发、不写任何东西（createAudits 写审计）。
 * cloudflare:workers 只在 Workers 里有：node 单测用 tests/workers/account/_cf-workers.mjs 的替身。
 */
import { WorkerEntrypoint } from 'cloudflare:workers';
import { MAX_COOKIE_HEADER } from '../lib/cookies.js';
import { CLIENT_CONTEXT_HEADERS } from '../lib/gateway.js';
import { resolveSecrets } from '../secrets.js';
import { admitRoute } from '../access/admit.js';
import { admitRequest } from '../identity/session.js';
import { ruleOf } from '../access/route-access.js';
import { readSwitches, usableSwitches } from '../access/switches.js';
import { ROOT_UID, permits } from '../access/groups.js';
import { ticketTarget, consumeSudoTicket } from '../identity/sudo-ticket.js';
import { writeUserAudit, listSuAudit } from '../users/audit.js';

const MAX_UA = 512;

/**
 * 把 RPC 参数还原成一个只带 Cookie / User-Agent / 地点头的内部请求（v6 会话判定读 Cookie）。
 * @param {string} cookieHeader
 * @param {{ua?:string, country?:string, city?:string}} [clientContext]
 */
export function verifierRequest(cookieHeader, clientContext) {
  /** @type {Record<string,string>} */
  const headers = {};
  const c = typeof cookieHeader === 'string' ? cookieHeader.slice(0, MAX_COOKIE_HEADER) : '';
  if (c) headers.Cookie = c;
  const m = clientContext && typeof clientContext === 'object' ? clientContext : {};
  if (typeof m.ua === 'string' && m.ua) headers['User-Agent'] = m.ua.slice(0, MAX_UA);
  if (typeof m.country === 'string' && m.country) headers[CLIENT_CONTEXT_HEADERS.country] = m.country;
  if (typeof m.city === 'string' && m.city) headers[CLIENT_CONTEXT_HEADERS.city] = m.city;
  return new Request('https://internal.invalid/', { headers });
}

/** RPC 里 action 的写法（路由表里的 action 名：小写字母、数字、点、连字符） */
const ACTION_RE = /^[a-z0-9.-]{1,32}$/;

/**
 * AccountVerifier.admit 的实现：参数只认字符串（RPC 传来的别的东西当空），永不抛错。
 * opts.action（割接）：路由表里这条路由列了这个 action 才按它判，回答带回 action；没列 / 不合法 → 拒（不退回路由档）。
 * @param {Record<string, any>} env @param {string} cookieHeader @param {string} method @param {string} pathname
 * @param {{action?: string}} [opts]
 */
export async function checkAdmit(env, cookieHeader, method, pathname, opts) {
  const m = typeof method === 'string' ? method.slice(0, 10) : '';
  const p = typeof pathname === 'string' ? pathname.slice(0, 2048) : '';
  const deny = (/** @type {string} */ reason, /** @type {string} */ action) => ({ allowed: false, reason, level: null, uid: null, name: '', groups: [], root: false, rescue: false, via: '', renew: false, action });
  const asked = opts && typeof opts === 'object' && opts.action !== undefined;
  const action = asked && typeof opts.action === 'string' ? opts.action : '';
  if (asked && !ACTION_RE.test(action)) return deny('action', '');
  /* 问 action 的，这条路由必须真列了这个 action（levelOf 对没有 actions 的路由会退回路由档，RPC 这里不许退） */
  if (asked) {
    const r = ruleOf(m, p);
    if (!r || !r.actions || !Object.prototype.hasOwnProperty.call(r.actions, action)) return deny('action', action);
  }
  try {
    const c = await admitRoute(env || {}, verifierRequest(cookieHeader), m, p, undefined, asked ? { action } : undefined);
    delete c.sessionId; /* 会话行 id 不出账号 Worker */
    return Object.assign(c, { action });
  } catch (e) {
    return deny('error', action);
  }
}

/**
 * AccountVerifier.switches 的实现（v6.5.5 第 37 条、D3）：当前调用者能不能用每个权限变量。会话判不出（访客、失效）→ 按访客算；
 * 库读不到变量 → 全关（readSwitches 已记日志），成员照样 true。永不抛错（出错 → ok:false，全 false）。
 * @param {Record<string, any>} env @param {string} cookieHeader
 * @returns {Promise<{ok:boolean, signedIn:boolean, switches: Record<string, boolean>}>}
 */
export async function checkSwitches(env, cookieHeader) {
  try {
    const c = typeof cookieHeader === 'string' ? cookieHeader : '';
    const adm = /(?:^|;\s*)sgx-session=[^;]+/.test(c) ? await admitRequest(env || {}, verifierRequest(c)) : { ok: false };
    const identity = adm && adm.ok ? adm.identity : null;
    return { ok: true, signedIn: !!identity, switches: usableSwitches(identity, await readSwitches(env || {})) };
  } catch (e) {
    return { ok: false, signedIn: false, switches: usableSwitches(null, {}) };
  }
}

/** 别的 Worker 能经 createAudits 记的命令字（root 的特权内容操作；身份命令只在本 Worker 记） */
export const REMOTE_AUDIT_COMMANDS = Object.freeze(['rm-bulk', 'import', 'export']);

/**
 * AccountVerifier.createAudits 的实现：会话的当前身份是 root（非救援）才写；命令字不在 REMOTE_AUDIT_COMMANDS → 不写。永不抛错。
 * @param {Record<string, any>} env @param {string} cookieHeader @param {string} command @param {string} address 客户端 IP（这里只存前缀）
 * @returns {Promise<boolean>} 写进去了没有
 */
export async function checkCreateAudits(env, cookieHeader, command, address) {
  try {
    const cmd = typeof command === 'string' ? command.trim().slice(0, 200) : '';
    if (REMOTE_AUDIT_COMMANDS.indexOf(cmd.split(/\s+/)[0]) === -1) return false;
    const adm = await admitRequest(env || {}, verifierRequest(cookieHeader));
    if (!adm || !adm.ok || adm.identity.uid !== ROOT_UID || adm.identity.rescue === true) return false;
    return await writeUserAudit(env, { uid: ROOT_UID, command: cmd, ok: true, ip: typeof address === 'string' ? address.slice(0, 64) : '' });
  } catch (e) {
    return false;
  }
}

/** 审计卡一次最多给几条（同网关 http/audits.js AUDIT_SHOW） */
const AUDIT_LIST_MAX = 50;
/** 审计卡只看最近 7 天（卡片文案「最近 7 天」） */
const AUDIT_LIST_DAYS = 7;

/**
 * AccountVerifier.listAudits 的实现：会话够 GET /api/audits 的档（root，非救援）才读。永不抛错（读失败 → { ok: false, reason:'server' }）。
 * @param {Record<string, any>} env @param {string} cookieHeader @param {{now?: number}} [opts]
 * @returns {Promise<{ok:true, items:Array<{ts:number, ipPrefix:string, ok:boolean, uid:number|null, command:string}>}|{ok: false, reason:string}>}
 */
export async function checkListAudits(env, cookieHeader, opts) {
  try {
    const c = await admitRoute(env || {}, verifierRequest(cookieHeader), 'GET', '/api/audits');
    if (!c.allowed) return { ok: false, reason: c.uid === null ? 'session' : 'forbidden' };
    const now = opts && typeof opts.now === 'number' ? opts.now : Date.now();
    return { ok: true, items: await listSuAudit(env, { limit: AUDIT_LIST_MAX, since: now - AUDIT_LIST_DAYS * 24 * 3600 * 1000, now }) };
  } catch (e) {
    return { ok: false, reason: 'server' };
  }
}

/**
 * AccountVerifier.admitSudoTickets 的实现（D-3 a′）：会话栈顶的人仍是 sudoers（非救援）、票对得上 → 作废票、回 root 结论；否则拒。
 * 永不抛错；票本身不进日志。回 { allowed, reason, uid, root, rescue, sudo, sudoBy }（allowed 时 uid = 0、root = true）。
 * @param {Record<string, any>} env @param {string} cookieHeader @param {string} ticket @param {string} method @param {string} pathname
 * @param {number} [now]
 */
export async function checkAdmitSudoTickets(env, cookieHeader, ticket, method, pathname, now) {
  const deny = (/** @type {string} */ reason, /** @type {number|null} */ uid) => ({ allowed: false, reason, uid, root: false, rescue: false, sudo: false, sudoBy: null });
  try {
    const tg = ticketTarget({ method: typeof method === 'string' ? method.slice(0, 10) : '', path: typeof pathname === 'string' ? pathname.slice(0, 2048) : '' });
    if (!tg.ok) return deny('not-listed', null);
    const adm = await admitRequest(env || {}, verifierRequest(cookieHeader), now);
    if (!adm || !adm.ok) return deny(adm && adm.reason === 'error' ? 'error' : 'session', null);
    const id = adm.identity;
    if (id.rescue === true || id.uid === ROOT_UID || !permits(id, 'sudoers')) return deny('need-sudoers', id.uid);
    const ok = await consumeSudoTicket(env, ticket, { uid: id.uid, sessionId: adm.sessionId, method: tg.method, path: tg.path }, now);
    if (!ok) return deny('ticket', id.uid);
    return { allowed: true, reason: 'ok', uid: ROOT_UID, root: true, rescue: false, sudo: true, sudoBy: id.uid };
  } catch (e) {
    return deny('error', null);
  }
}

/** 放行结论与 root 留痕（服务绑定 ACCOUNT_VERIFIER：只有网关） */
export class AccountVerifier extends WorkerEntrypoint {
  /**
   * v6 新会话的放行结论（access/admit.js）：{ allowed, reason, level, uid, name, groups, root, rescue, via, renew, action }。
   * @param {string} cookieHeader @param {string} method @param {string} pathname @param {{action?: string}} [opts]
   */
  async admit(cookieHeader, method, pathname, opts) {
    return checkAdmit(this.env, cookieHeader, method, pathname, opts);
  }

  /**
   * 当前调用者能用的权限变量（v6.5.5 第 37 条）：{ ok, signedIn, switches }。
   * @param {string} cookieHeader
   */
  async switches(cookieHeader) {
    return checkSwitches(this.env, cookieHeader);
  }

  /**
   * root 的特权内容操作留痕（割接：子站 / 网关的 root 操作写进账号侧身份审计）。
   * @param {string} cookieHeader @param {string} command @param {string} address
   */
  async createAudits(cookieHeader, command, address) {
    return checkCreateAudits(this.env, cookieHeader, command, address);
  }

  /**
   * D-3 a′ 一次性 sudo 票核销（atlas → janus → 这里）。
   * @param {string} cookieHeader @param {string} ticket @param {string} method @param {string} pathname
   */
  async admitSudoTickets(cookieHeader, ticket, method, pathname) {
    return checkAdmitSudoTickets(this.env, cookieHeader, ticket, method, pathname);
  }

  /**
   * 状态页审计卡：v6 的 su / sudo 审计（定稿 v5.5 §四、§十）。
   * @param {string} cookieHeader
   */
  async listAudits(cookieHeader) {
    return checkListAudits(this.env, cookieHeader);
  }
}
