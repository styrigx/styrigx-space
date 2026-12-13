/**
 * 子站接口 Worker（atlas 的奇趣 / 日刻，2026-11-14 前是 curio-core / daymark-core）单测共用：网关 JanusVerifier 的 v6 替身，按「谁」给结论（应用授权与旧结论 conclusion() 删除后，
 * 定稿 v5.3 §十二：奇趣 / 日刻只经 JanusVerifier.admit 问 v6 会话的档）。
 *
 * 放行判断用真的账号路由表 + permits（_v6admit.mjs admitFor），身份按「谁」，不看 cookie 的值（请求里仍要带 sgx-session，
 * 子站 _auth.js 没有这个 cookie 不问网关）：
 * - null / ''   没有 v6 身份（访客）
 * - 'owner'     root（全部档；旧测试里「账号已登录、全部作用域、带复验」的继任）
 * - 'styrigx'   站长（默认组 = 全部 11 个组；root 档的导入 / 导出 / 删整个专题不够）
 * - 'noscope'   alice（已登录、不在任何组；带一个旧组名 music-use，v6.5.5 第 29 条起不认：manage 组不够 → 403 forbidden，私密行看不到，
 *               music.listen 关时听不了 → 404）
 * - 'lock'      temp（有身份、没有组）
 * - 'garbage'   网关回了看不懂的东西（当没有身份）
 *
 * whoAuth(who, { throws, calls, audits, switches }) → env.JANUS：admit(cookie, method, path, opts) / switches(cookie) / createAudits(cookie, command, ip)；
 * calls 记每次 admit 的参数，audits 记 createAudits；switches 覆盖权限变量的库值（默认 = 定义里的默认值，v6.5.5 第 32 条）。
 */
import { admitFor, switchesFor, SWITCH_DEFAULTS } from './_v6admit.mjs';

const AS = Object.freeze({ owner: 'root', styrigx: 'styrigx', noscope: 'alice', lock: 'temp', root: 'root', alice: 'alice', temp: 'temp' });

/** @param {string|null|undefined} who @param {{throws?: boolean, calls?: any[], audits?: any[], switches?: Record<string, boolean>}} [o] */
export function whoAuth(who, o = {}) {
  const name = who && Object.prototype.hasOwnProperty.call(AS, who) ? AS[who] : '';
  const values = () => Object.assign({}, SWITCH_DEFAULTS, o.switches || {});
  return {
    async admit(cookie, method, path, opts) {
      if (o.calls) o.calls.push({ cookie, method, path, opts });
      if (o.throws) throw new Error('down');
      if (who === 'garbage') return { ok: true, junk: 1 };
      return admitFor(name ? 'sgx-session=' + name : '', method, path, opts, values());
    },
    async switches() {
      if (o.throws) throw new Error('down');
      if (who === 'garbage') return { junk: 1 };
      return switchesFor(name ? 'sgx-session=' + name : '', values());
    },
    async createAudits(cookie, command, ip) {
      const ok = name === 'root';
      if (o.audits) o.audits.push({ command, ip, ok });
      return ok;
    },
  };
}
