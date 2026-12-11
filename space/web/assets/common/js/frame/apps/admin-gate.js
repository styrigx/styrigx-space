/**
 * @fileoverview /admin/ 的锁（前后台分离 v1.2 §六「未登录访问 /admin：在当前页唤起锁屏 overlay，解锁后重载回 /admin」）。
 * 网关（janus gate.js adminPage）对没登录的人回页面骨架、页面标记 <html data-sgx-lock-session="locked">：
 * 这时发 sgx:sudo（管理页顶栏 topbar/admin.js 接：打开终端、预填 su ；浏览页不挂终端、不发这个事件），页面标记变成 valid（su 成功后 topbar/admin.js 就地切）就重载。
 * 页面标记不是 locked（webmaster；本地 / 测试构建没有标记）什么都不做。/admin 日刻页同一条规则在 assets/daymark/js/admin.js。
 */
import { askSudo } from '../../auth/sudo.js';

/** 页面标记是不是 locked @param {Document} doc */
export function isLockedPage(doc) {
  return doc.documentElement.getAttribute('data-sgx-lock-session') === 'locked';
}

/**
 * @param {Document} doc @param {Window} win
 * @returns {boolean} 是不是上了锁（唤起了锁屏）
 */
export function mountAdminGate(doc, win) {
  if (!isLockedPage(doc)) return false;
  const de = doc.documentElement;
  const mo = new MutationObserver(function () {
    if (de.getAttribute('data-sgx-lock-session') === 'valid') { mo.disconnect(); win.location.reload(); }
  });
  mo.observe(de, { attributes: true, attributeFilter: ['data-sgx-lock-session'] });
  /* 等顶栏挂好（initCore 里）再发，终端才接得到 */
  win.setTimeout(function () {
    askSudo(doc);
  }, 0);
  return true;
}
