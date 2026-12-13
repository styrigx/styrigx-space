/**
 * @fileoverview v6 身份命令的参数（P2b）：纯函数，终端命令（cmds/ident、keys/sudo.js）和身份层（identity/layer.js）共用。
 * 写法同 docs/archive/architecture/v6-identity-migration@2026-11-21--2026-12-01.md（历史） 的命令手册；服务端（space/workers/account/src/http/identity.js）再判一次。
 */

/** 用户名（同服务端 USER_NAME_RE） */
export const USER_NAME_RE = /^[a-z][a-z0-9-]{1,31}$/;
/** sudo 能借 root 跑的命令（同服务端 SUDO_COMMANDS 的终端写法；useradd / userdel 随普通用户删除，v6.5.5 第 38 条） */
export const SUDO_CMDS = Object.freeze(['usermod', 'passwd', 'groups', 'who']);

/** 权限变量名的写法（同服务端 access/switch-defs.js SWITCH_NAME_RE）：`<产品>.<变量>` */
export const SWITCH_NAME_RE = /^[a-z][a-z0-9]*\.[a-z][a-z0-9]*$/;

/**
 * switch 的参数（v6.5.5 第 36 条、D6）：不带参数 = 列出；`<产品>.<变量> on|off` = 拨。不合法 → null。
 * @param {string[]} a @returns {{name?: string, value?: 'on'|'off'}|null}
 */
export function parseSwitch(a) {
  if (!a.length) return {};
  if (a.length !== 2) return null;
  const name = String(a[0]).toLowerCase();
  const v = String(a[1]).toLowerCase();
  if (!SWITCH_NAME_RE.test(name) || (v !== 'on' && v !== 'off')) return null;
  return { name: name, value: /** @type {'on'|'off'} */ (v) };
}

/** usermod -aG|-rG <组[,组]> <名> → { op, groups, name }；不合法 → null @param {string[]} a */
export function parseUsermod(a) {
  if (a.length !== 3 || (a[0] !== '-aG' && a[0] !== '-rG')) return null;
  const groups = a[1].split(',').filter(Boolean);
  return groups.length ? { op: a[0], groups: groups, name: a[2] } : null;
}

/**
 * sudo <命令…> → 服务端的 command 对象（不认识 → null）。passwd 只认 passwd <名>（sudo passwd 自己 / root 由服务端回 root-creds）。
 * @param {string[]} a
 */
export function sudoCommand(a) {
  const c = a[0] || '';
  const rest = a.slice(1);
  if (c === 'usermod') { const m = parseUsermod(rest); return m ? Object.assign({ action: 'usermod' }, m) : null; }
  if (c === 'passwd') return rest.length === 1 ? { action: 'passwd-user', name: rest[0] } : { action: 'passwd' };
  if (c === 'groups') return rest.length <= 1 ? { action: 'groups', user: rest[0] || '' } : null;
  if (c === 'who') return rest.length === 0 ? { action: 'who' } : null;
  return null;
}

