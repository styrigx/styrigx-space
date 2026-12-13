/**
 * @fileoverview /admin 的 GUI 通行密钥单次票（v6.5 权限设计稿 v6.5.5 第 17 条「UI 只接 sudo 单次票：碰到 root 级操作就地弹一次通行密钥确认，做完这一件即失效」；
 * 前后台分离设计稿 v1.4 §二、§十二第 8、9 条，Gray 2026-12-14 04:56）。各站 /admin 页共用这一件：奇趣导入 / 导出、日刻删整个专题。
 *
 * sudoPass({method, path}) → Promise<票>：
 * - 先问一次轻量 whoami（account/identity/whoami.js）：root → 直接回 ''（不用票，页面照常发请求）；
 * - 不是 sudoers → reject { code: 'common.forbidden' }（页面出「当前身份无权限」）；没有身份 → reject { code: 'common.unauthorized' }（页面按会话过期处理）；
 * - 否则就地弹通行密钥（POST /api/identity sudo-challenge → navigator.credentials.get），验过后 POST /api/identity sudo-grant {command:{method, path}, cid, credential}
 *   领一次性票（账号 Worker identity/sudo-ticket.js：绑 uid + 会话 + 方法 + 路径，60 秒，只能用一次）；页面带 X-Sgx-Sudo 头只发一次真请求。
 * - 只认通行密钥（§十二第 9 条）：不给密码框、不唤终端；用户取消 → reject { cancelled: true }，页面什么都不发；设备没有通行密钥能力 → reject { unavailable: true }；
 *   断言失败 → reject { code: 'account.passkey_unverified' }；sudo-grant 拒了 → reject { code: <账号 Worker 的错误码> }（文案在外壳字符串表 errors.*、login.passkey*）。
 * 票只交回调用方（不打印、不存）。凭据不出账号 Worker（sudo-grant 在那边验）。
 *
 * 子站的 /admin 页脚本是 IIFE（daymark/js/admin.js、curio/js/admin.js），不 import 模块：管理页顶栏 topbar/admin.js mountAdmin 调 installSudoPass(window)，
 * 挂 window.SgxSudoPass = { ticket(grant), HEADER }。浏览页不加载 topbar/admin.js，所以浏览页没有这个入口（v1.4 §十一第 11 条：浏览页没有 root 写入口）。
 *
 * 只 import 本组（account/identity/）（check-layers 规则 3）。
 */
import { post, passkeyProof } from './api.js';
import { whoami } from './whoami.js';

/** 单次票的请求头（同 atlas curio/api/_auth.js、daymark/api/_auth.js 核销的头） */
export const SUDO_HEADER = 'X-Sgx-Sudo';

/**
 * 领一张单次票（见文件头）。
 * @param {{method: string, path: string}} grant 真请求的方法与路径（路径不带查询串；票只绑方法 + pathname）
 * @param {{whoami?: () => Promise<any>, passkeyProof?: typeof passkeyProof, post?: typeof post, hasPasskey?: () => boolean}} [deps] 单测替身
 * @returns {Promise<string>} 票；root 时 ''
 */
export function sudoPass(grant, deps) {
  const d = deps || {};
  const who = d.whoami || whoami;
  const proofOf = d.passkeyProof || passkeyProof;
  const send = d.post || post;
  const hasPasskey = d.hasPasskey || function () { return typeof window !== 'undefined' && !!(/** @type {any} */ (window)).PublicKeyCredential; };
  const g = grant && typeof grant === 'object' ? { method: String(grant.method || '').toUpperCase(), path: String(grant.path || '') } : { method: '', path: '' };
  if (!g.method || !g.path) return Promise.reject({ code: 'common.bad_params' });
  return who().then(function (u) {
    if (u === undefined) throw { code: 'common.unavailable' };
    if (!u) throw { code: 'common.unauthorized' };
    if (u.root) return '';
    if (!u.sudoers) throw { code: 'common.forbidden' };
    if (!hasPasskey()) throw { unavailable: true };
    return proofOf('sudo-challenge').then(function (proof) {
      return send('sudo-grant', Object.assign({ command: g }, proof));
    }, function (/** @type {any} */ e) {
      throw e && e.cancelled ? { cancelled: true } : { code: 'account.passkey_unverified' };
    }).then(function (/** @type {any} */ r) {
      if (r && r.j && r.j.ok && typeof r.j.ticket === 'string' && r.j.ticket) return r.j.ticket;
      throw { code: (r && r.j && typeof r.j.error === 'string' && r.j.error) || 'common.unavailable' };
    });
  });
}

/**
 * 给 IIFE 页面脚本挂 window.SgxSudoPass（只在管理页：topbar/admin.js mountAdmin 调）。重复调用不重挂。
 * @param {any} win
 */
export function installSudoPass(win) {
  if (!win || win.SgxSudoPass) return;
  try {
    Object.defineProperty(win, 'SgxSudoPass', {
      value: Object.freeze({ ticket: function (/** @type {any} */ grant) { return sudoPass(grant); }, HEADER: SUDO_HEADER }),
      configurable: true,
    });
  } catch (e) {
    console.error('[sudo-pass] install failed');
  }
}
