/* ---------- D-3 a′「先验后发票」的终端那一路（偏离稿 v3.12 第 9 节） ----------
 * 机制：页面先在 window 上登记一笔待办 { line, grant:{method, path}, done(ticket), at }，再发 sgx:sudo（auth/sudo.js SUDO_EVENT，detail.line）预填 line；
 * 终端回车原样这一行 → sudo 命令 takeSudoGrant 取走它，身份层验凭据、领票后 done(票)，页面带 X-Sgx-Sudo 头只发一次真请求。
 * 现状（前后台分离 U2，2026-12-14）：已经没有页面登记待办。浏览页的 root 写入口在 #582 拿掉（v1.4 §十一第 11 条）；/admin 页的 root 操作
 * （日刻删整个专题、奇趣导入 / 导出）改走 GUI 通行密钥单次票 account/identity/sudo-pass.js（v6.5.5 第 17 条，v1.4 §十二第 8 条），不再预填终端。
 * 放在 term/core/ 里：终端代码只许 import term/** 之内（gen-common 过检）。 */

/** window 上待办的键名 */
export const SUDO_GRANT_KEY = '__sgxSudoGrant';
/** 待办多久没回车就作废 */
export const SUDO_GRANT_WAIT_MS = 5 * 60 * 1000;

/**
 * 终端回车的这一行正好是页面预填的那行（且没过期）→ 取走并回待办；否则 null（不动它）。
 * @param {string} line @param {any} [win] @param {number} [now]
 * @returns {{line:string, grant:{method:string, path:string}, done:(t:string)=>void}|null}
 */
export function takeSudoGrant(line, win, now) {
  const w = win || (typeof window !== 'undefined' ? window : null);
  const p = w && w[SUDO_GRANT_KEY];
  if (!p || typeof p !== 'object' || typeof p.line !== 'string' || typeof p.done !== 'function' || !p.grant) return null;
  const t = typeof now === 'number' ? now : Date.now();
  if (!(t - Number(p.at || 0) < SUDO_GRANT_WAIT_MS)) { try { delete w[SUDO_GRANT_KEY]; } catch (e) {} return null; }
  if (String(line).trim() !== p.line) return null;
  try { delete w[SUDO_GRANT_KEY]; } catch (e) {}
  return { line: p.line, grant: { method: String(p.grant.method || ''), path: String(p.grant.path || '') }, done: p.done };
}
