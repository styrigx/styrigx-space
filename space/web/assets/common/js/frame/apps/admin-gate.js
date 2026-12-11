/**
 * @fileoverview /admin/ 的锁（前后台分离 v1.2 §六；管理页 GUI 登录设计稿 v1.1 §三、§七）。
 * 网关（janus gate.js adminPage）对没登录的人回页面骨架、页面标记 <html data-sgx-lock-session="locked">：
 * 骨架本身就是登录页——登录卡（partials/common/frame/admin-login.html，account/login/card.js）按标记显示、管理页正文隐藏（CSS）。
 * 这里只等页面标记变成 valid（GUI 登录成功后 topbar/admin.js 就地切）就重载当前 URL（深链保留，§十 第 3 条）。
 * 原来的「发 sgx:sudo 唤终端、预填 su 」随锁屏终端退役（§七）。
 * 页面标记不是 locked（webmaster；本地 / 测试构建没有标记）什么都不做。/admin 日刻页同一条规则在 assets/daymark/js/admin.js。
 */

/** 页面标记是不是 locked @param {Document} doc */
export function isLockedPage(doc) {
  return doc.documentElement.getAttribute('data-sgx-lock-session') === 'locked';
}

/**
 * @param {Document} doc @param {Window} win
 * @returns {boolean} 是不是上了锁（显示登录卡、等登录后重载）
 */
export function mountAdminGate(doc, win) {
  if (!isLockedPage(doc)) return false;
  const de = doc.documentElement;
  const mo = new MutationObserver(function () {
    if (de.getAttribute('data-sgx-lock-session') === 'valid') { mo.disconnect(); win.location.reload(); }
  });
  mo.observe(de, { attributes: true, attributeFilter: ['data-sgx-lock-session'] });
  return true;
}
