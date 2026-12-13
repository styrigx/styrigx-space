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
 * - styrigx  uid 1000，默认组 = 全部组（wheel、sudoers、console、全部 -manage；v6.5.5 第四节 4.1）
 * - keeper   uid 1000，只有 manage 组（curio-manage、daymark-manage、music-manage）+ 代码强制的 console
 * - plain    uid 1000，库里没有任何组：只有代码强制的 console（v6.5.4 第 5a 条：进得了控制台，管不了任何东西）
 * - alice / bob / viewer / temp：已登录、不在任何组（v6.5.5 第 38 条起生产没有普通用户；这几个名字只在测试里当「已登录的非成员」，
 *   alice 另带一个旧组名 music-use，证明旧 *-use 不再被认，第 29 条）
 * uid 1000 的组都过 withForcedGroups（同账号 Worker identity/session.js），所以 styrigx 永远带 console。
 * - 其他值   坏 / 过期令牌（没有身份）
 *
 * 权限变量（v6.5.5 第 36 条）：switch 路由按 SWITCH_VALUES（默认 = access/switch-defs.js 的默认值，o.switches 可覆盖）算实际值（子 && 父），
 * 交给 permits 的 opts.switch；访客（没有 cookie）也照判，回答带 switch / switchOn（同 checkAdmit）。switches(cookie) 同 AccountVerifier.switches。
 *
 * v6Space(base, { calls, audits, switches }) → 在 base 上加 admit / switches / createAudits；calls 记每次 admit 的参数，audits 记 createAudits。
 */
const SRC = new URL('../../space/workers/account/src/', import.meta.url).href;
const RA = await import(SRC + 'access/route-access.js');
const AD = await import(SRC + 'access/admit.js');
const G = await import(SRC + 'access/groups.js');
const SD = await import(SRC + 'access/switch-defs.js');
const SW = await import(SRC + 'access/switches.js');

/** 变量的库值默认 = 定义里的默认值（迁移 0015 写的那 15 行） */
export const SWITCH_DEFAULTS = Object.freeze(Object.fromEntries(SD.SWITCHES.map((s) => [s.name, s.default])));

export const IDENTITIES = Object.freeze({
  root: { uid: 0, name: 'root', groups: [], rescue: false },
  rescue: { uid: 0, name: 'root', groups: [], rescue: true },
  styrigx: { uid: 1000, name: 'styrigx', groups: [...G.STYRIGX_DEFAULT_GROUPS], rescue: false },
  alice: { uid: 1001, name: 'alice', groups: ['music-use'], rescue: false },
  temp: { uid: 1002, name: 'temp', groups: [], rescue: false },
  bob: { uid: 1003, name: 'bob', groups: [], rescue: false },
  viewer: { uid: 1004, name: 'viewer', groups: [], rescue: false },
  keeper: { uid: 1000, name: 'styrigx', groups: G.withForcedGroups(1000, ['curio-manage', 'daymark-manage', 'music-manage']), rescue: false },
  plain: { uid: 1000, name: 'styrigx', groups: G.withForcedGroups(1000, []), rescue: false },
});

/** @param {string} cookie */
export function whoOf(cookie) {
  const m = /(?:^|;\s*)sgx-session=([^;]+)/.exec(cookie || '');
  return m && Object.prototype.hasOwnProperty.call(IDENTITIES, m[1]) ? IDENTITIES[m[1]] : null;
}

/** 同 checkAdmit 的判断（真路由表 + permits；switch 路由按 values 的实际值） */
export function admitFor(cookie, method, path, opts, values) {
  return admitForId(whoOf(cookie), method, path, opts, values);
}

/** 同 admitFor，身份直接给（书库替身用） @param {any} id */
export function admitForId(id, method, path, opts, values) {
  const asked = !!(opts && opts.action !== undefined);
  const action = asked ? String(opts.action) : '';
  const rule = RA.ruleOf(method, path);
  if (asked && !(rule && rule.actions && Object.prototype.hasOwnProperty.call(rule.actions, action))) return { allowed: false, reason: 'action', uid: id ? id.uid : null, root: false, rescue: false, action };
  const q = asked ? { action } : undefined;
  const level = RA.levelOf(method, path, q);
  if (!rule || !level) return { allowed: false, reason: 'not-listed', uid: null, root: false, rescue: false, action };
  const ropts = { rescue: RA.rescueOf(method, path, q), self: RA.selfOf(method, path, q) };
  const sw = RA.switchOf(method, path, q);
  const extra = {};
  if (sw) {
    const opt = SW.switchOpt(sw, SD.effectiveSwitches(values || SWITCH_DEFAULTS));
    ropts.switch = opt;
    Object.assign(extra, { switch: sw, switchOn: opt.on });
  }
  const allowed = AD.admitDecision(id, level, ropts);
  return { allowed, reason: allowed ? 'ok' : 'need-' + level, uid: id ? id.uid : null, root: !!id && id.uid === 0, rescue: !!id && id.rescue, action, ...extra };
}

/** 当前调用者能用的变量（同 AccountVerifier.switches） @param {string} cookie @param {Record<string, boolean>} [values] */
export function switchesFor(cookie, values) {
  return switchesForId(whoOf(cookie), values);
}

/** @param {any} id @param {Record<string, boolean>} [values] */
export function switchesForId(id, values) {
  return { ok: true, signedIn: !!id, switches: SW.usableSwitches(id, SD.effectiveSwitches(values || SWITCH_DEFAULTS)) };
}

/** @param {any} base @param {{calls?: any[], audits?: any[], throws?: boolean, switches?: Record<string, boolean>}} [o] */
export function v6Space(base, o = {}) {
  const values = () => Object.assign({}, SWITCH_DEFAULTS, o.switches || {});
  return Object.assign({}, base, {
    async admit(cookie, method, path, opts) {
      if (o.calls) o.calls.push({ cookie, method, path, opts });
      if (o.throws) throw new Error('down');
      return admitFor(cookie, method, path, opts, values());
    },
    async switches(cookie) {
      if (o.throws) throw new Error('down');
      return switchesFor(cookie, values());
    },
    async createAudits(cookie, command, ip) {
      const id = whoOf(cookie);
      const ok = !!id && id.uid === 0 && !id.rescue;
      if (o.audits) o.audits.push({ command, ip, ok });
      return ok;
    },
  });
}
