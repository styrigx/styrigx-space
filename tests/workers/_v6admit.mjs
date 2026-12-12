/**
 * 割接（v6 cutover）单测共用：网关 JanusVerifier 的 v6 部分替身——admit(cookie, method, path, opts) / createAudits(cookie, command, ip)。
 *
 * 放行判断用真的账号代码（space/workers/account/src/access/route-access.js 的 ROUTE_ACCESS + access/admit.js admitDecision = permits），
 * 和账号 Worker rpc/account-verifier.js checkAdmit 一样：问 action 的，路由必须真列了这个 action，回答里带回 action。
 * 这样子站接口 Worker 的测试测到的是「路由表里的档」本身，而不是替身里另写一份。
 *
 * 身份按 sgx-session 的值（测试里约定的名字）：
 * - root     uid 0（su root 之后的栈顶），非救援
 * - rescue   uid 0，救援会话（白名单外一律拒）
 * - styrigx  uid 1000，默认组 = 全部组（wheel、sudoers、console、全部 -use、全部 -manage；组权限 v1.1 §四；v6.5.4 第四节）
 * - alice    uid 1001，只有 music-use
 * - temp     uid 1002，无组（临时用户）
 * - bob      uid 1003，只有 ai-use（2c：能用 AI，但不是站长，看不到私密召回）
 * - viewer   uid 1004，只有 use 组（curio-use、daymark-use、music-use：组权限 v1.1 §七 A，看得到私密行、管不了）
 * - keeper   uid 1000，只有 manage 组（curio-manage、daymark-manage、music-manage：manage 包含 use，permits 第 3 步）+ 代码强制的 console
 * - plain    uid 1000，库里没有任何组：只有代码强制的 console（v6.5.4 第 5a 条：进得了控制台，管不了任何东西）
 * uid 1000 的组都过 withForcedGroups（同账号 Worker identity/session.js），所以 styrigx 永远带 console。
 * - 其他值   坏 / 过期令牌（没有身份）
 *
 * v6Space(base, { calls, audits }) → 在 base（conclusionAuth 那种 { conclusion }）上加 admit / createAudits；calls 记每次 admit 的参数，audits 记 createAudits。
 */
const SRC = new URL('../../space/workers/account/src/', import.meta.url).href;
const RA = await import(SRC + 'access/route-access.js');
const AD = await import(SRC + 'access/admit.js');
const G = await import(SRC + 'access/groups.js');

export const IDENTITIES = Object.freeze({
  root: { uid: 0, name: 'root', groups: [], rescue: false },
  rescue: { uid: 0, name: 'root', groups: [], rescue: true },
  styrigx: { uid: 1000, name: 'styrigx', groups: [...G.STYRIGX_DEFAULT_GROUPS], rescue: false },
  alice: { uid: 1001, name: 'alice', groups: ['music-use'], rescue: false },
  temp: { uid: 1002, name: 'temp', groups: [], rescue: false },
  bob: { uid: 1003, name: 'bob', groups: ['ai-use'], rescue: false },
  viewer: { uid: 1004, name: 'viewer', groups: ['curio-use', 'daymark-use', 'music-use'], rescue: false },
  keeper: { uid: 1000, name: 'styrigx', groups: G.withForcedGroups(1000, ['curio-manage', 'daymark-manage', 'music-manage']), rescue: false },
  plain: { uid: 1000, name: 'styrigx', groups: G.withForcedGroups(1000, []), rescue: false },
});

/** @param {string} cookie */
export function whoOf(cookie) {
  const m = /(?:^|;\s*)sgx-session=([^;]+)/.exec(cookie || '');
  return m && Object.prototype.hasOwnProperty.call(IDENTITIES, m[1]) ? IDENTITIES[m[1]] : null;
}

/** 同 checkAdmit 的判断（真路由表 + permits） */
export function admitFor(cookie, method, path, opts) {
  const asked = !!(opts && opts.action !== undefined);
  const action = asked ? String(opts.action) : '';
  const id = whoOf(cookie);
  const rule = RA.ruleOf(method, path);
  if (asked && !(rule && rule.actions && Object.prototype.hasOwnProperty.call(rule.actions, action))) return { allowed: false, reason: 'action', uid: id ? id.uid : null, root: false, rescue: false, action };
  const q = asked ? { action } : undefined;
  const level = RA.levelOf(method, path, q);
  if (!rule || !level) return { allowed: false, reason: 'not-listed', uid: null, root: false, rescue: false, action };
  const allowed = AD.admitDecision(id, level, { rescue: RA.rescueOf(method, path, q), self: RA.selfOf(method, path, q) });
  return { allowed, reason: allowed ? 'ok' : 'need-' + level, uid: id ? id.uid : null, root: !!id && id.uid === 0, rescue: !!id && id.rescue, action };
}

/** @param {any} base @param {{calls?: any[], audits?: any[], throws?: boolean}} [o] */
export function v6Space(base, o = {}) {
  return Object.assign({}, base, {
    async admit(cookie, method, path, opts) {
      if (o.calls) o.calls.push({ cookie, method, path, opts });
      if (o.throws) throw new Error('down');
      return admitFor(cookie, method, path, opts);
    },
    async createAudits(cookie, command, ip) {
      const id = whoOf(cookie);
      const ok = !!id && id.uid === 0 && !id.rescue;
      if (o.audits) o.audits.push({ command, ip, ok });
      return ok;
    },
  });
}
