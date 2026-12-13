/**
 * v6.5.5 权限变量的值（v6.5 权限设计稿 第 34、36 条，Gray 2026-12-13）：账号库 account_group_switches (grp, name, value)。
 *
 * - 定义（组、名、默认值、路由、父）在 access/switch-defs.js；本文件只读写库里的值。
 *   表里一行 = 一个变量：grp = 变量所在 manage 组（music-manage），name = 变量名去掉产品前缀（listen），value = 0 / 1。
 * - 读：每次请求现读主库（同 identity/session.js 读组：不缓存，拨了下一次请求就生效）。
 *   **读不到值（缺行、库出错）→ fail closed（按关处理）+ 记日志**（第 36 条）；表里不认识的行忽略。
 * - 实际值 = 子 && 父（switch-defs.js effectiveSwitches）。
 * - 「当前调用者能不能用」（第 37 条，D3）：每个变量问一次 permits（opts.switch），成员恒为 true，访客 = 实际值；root 照旧放行，
 *   救援会话一律 false（变量路由不在救援白名单）。判断仍只在 access/groups.js permits。
 * - 写：只给终端 switch 命令（http/identity.js action switch）；谁能拨在那里按 permits(identity, 变量的组) 判（manage 成员拨自己组的，root 拨全部，
 *   救援会话不在白名单）。
 *
 * 只 import lib/db.js 与 access/。
 */
import { onDb } from '../lib/db.js';
import { permits, ACCESS } from './groups.js';
import { SWITCHES, SWITCH_BY_NAME, effectiveSwitches, allOff } from './switch-defs.js';

/** 库里的一行 → 变量名（不认识的 → ''） @param {any} row */
function nameOfRow(row) {
  const grp = String(row && row.grp);
  const name = String(row && row.name);
  for (const s of SWITCHES) if (s.group === grp && s.key === name) return s.name;
  return '';
}

/**
 * 读库里的原始值（变量名 → 库里的值）；读不到的变量不在结果里。出错抛错（调用方 fail closed）。
 * @param {any} env @returns {Promise<Map<string, boolean>>}
 */
export async function readRawSwitches(env) {
  const rows = await onDb(env, async (d) => ((await d.prepare('SELECT grp, name, value FROM account_group_switches').all()).results) || []);
  /** @type {Map<string, boolean>} */
  const out = new Map();
  for (const r of rows) {
    const n = nameOfRow(r);
    if (n) out.set(n, Number(r.value) === 1);
  }
  return out;
}

/**
 * 每个变量的实际值（子 && 父）。缺行 → 那个变量关；库出错 → 全关。两种都记日志（第 36 条：fail closed + 记日志）。永不抛错。
 * @param {any} env @returns {Promise<Record<string, boolean>>}
 */
export async function readSwitches(env) {
  let raw;
  try {
    raw = await readRawSwitches(env);
  } catch (e) {
    console.error('[switches] read failed, all off: ' + (e && /** @type {any} */ (e).name ? /** @type {any} */ (e).name : 'error'));
    return allOff();
  }
  const missing = SWITCHES.filter((s) => !raw.has(s.name)).map((s) => s.name);
  if (missing.length) console.error('[switches] missing rows, treated as off: ' + missing.join(','));
  return effectiveSwitches(raw);
}

/**
 * 某个变量交给 permits 的 opts.switch：{ group, on }（on = 实际值）。不认识的变量 → null（调用方当拒绝）。
 * @param {string} name @param {Readonly<Record<string, boolean>>} values readSwitches 的结果
 * @returns {{group: string, on: boolean}|null}
 */
export function switchOpt(name, values) {
  const s = SWITCH_BY_NAME.get(name);
  if (!s) return null;
  return { group: s.group, on: !!(values && values[name] === true) };
}

/**
 * 「当前调用者能不能用」每个变量（第 37 条，D3）：permits(identity, 'public', { switch })——
 * 变量开 → 谁都能用；关 → 只有该组成员（root 第 2 步放行，救援会话第 1 步拒）。
 * @param {import('./groups.js').Identity|null} identity @param {Readonly<Record<string, boolean>>} values readSwitches 的结果
 * @returns {Record<string, boolean>}
 */
export function usableSwitches(identity, values) {
  /** @type {Record<string, boolean>} */
  const out = {};
  for (const s of SWITCHES) out[s.name] = permits(identity, ACCESS.PUBLIC, { switch: /** @type {{group:string,on:boolean}} */ (switchOpt(s.name, values)) });
  return out;
}

/**
 * 这个身份能拨哪些变量（终端 switch 不带参数）：permits(identity, 变量的组)——manage 成员拨自己组的，root 拨全部；救援会话一个也不能
 * （调用方已按路由表拒，这里再按 precedence 拒一次）。
 * @param {import('./groups.js').Identity|null} identity @returns {string[]}
 */
export function switchableBy(identity) {
  if (!identity) return [];
  return SWITCHES.filter((s) => permits(identity, s.group)).map((s) => s.name);
}

/**
 * 写一个变量的库值（INSERT … ON CONFLICT 覆盖）。回 { old, value }：old = 改之前的库值（缺行 = null）。出错抛错。
 * @param {any} env @param {string} name @param {boolean} value @param {number} [now]
 * @returns {Promise<{old: boolean|null, value: boolean}>}
 */
export async function writeSwitch(env, name, value, now) {
  const s = SWITCH_BY_NAME.get(name);
  if (!s) throw new Error('switch: unknown ' + name);
  const t = typeof now === 'number' ? now : Date.now();
  return onDb(env, async (d) => {
    const row = await d.prepare('SELECT value FROM account_group_switches WHERE grp = ? AND name = ?').bind(s.group, s.key).first();
    const old = row ? Number(row.value) === 1 : null;
    await d.prepare('INSERT INTO account_group_switches (grp, name, value, updated_at) VALUES (?, ?, ?, ?) '
      + 'ON CONFLICT (grp, name) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').bind(s.group, s.key, value ? 1 : 0, t).run();
    return { old, value };
  });
}
