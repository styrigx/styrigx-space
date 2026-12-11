/**
 * @fileoverview v6 的账号命令错误处理（sub / app / passkey / device / profile；终端 cmds/sub、cmds/acct 判过门才进来）。
 * 依据：v6-commands「自己的账号」「授权与订阅（root，或 sudo）」；路由表里原来要再验证的，v6 一律 = 路由档本身（route-access.js 规则 6）。
 * - C.authErr(res)：服务端 401（v6 会话没了 / 过期）→「没有登录 · 先 su <用户>」（= 身份层 notSignedIn），
 *   403 common.forbidden（档不够，如 root 空闲弹回 styrigx）→「当前用户没有这个权限 · 先 su root」（= 终端 needRoot6），
 *   401 让终端身份直接清掉（v1.1 §九；管理页随之出登录卡），403 让终端身份重新问一次（提示符跟上）；409 account.identity_mismatch（凭据命令带的身份和服务端认定的对不上）→ 切到服务端回的身份、
 *  「root 已超时退出，当前是 styrigx，未执行」；别的错误回 false 交给调用方。
 * 纯函数式挂载（不碰 DOM），单测直接用。
 */

/**
 * @param {any} C 账号层上下文（./layer.js；要有 t / err）
 * @param {{ refresh?: () => any, v6?: () => any, setV6?: (u: any) => void }|null|undefined} who 终端身份（core/who.js createWho）
 */
export function mountAuthErr(C, who) {
  /** @param {{s:number, j:any}} res @returns {boolean} */
  C.authErr = function (res) {
    if (res && res.s === 409 && res.j && res.j.error === 'account.identity_mismatch') {
      /* 提示符上的身份和服务端认定的对不上（root 层失效）：不执行，提示符切到服务端回的真实身份 */
      const was = who && typeof (/** @type {any} */ (who)).v6 === 'function' ? (/** @type {any} */ (who)).v6() : null;
      const r = was && was.name ? String(was.name) : '';
      const now = res.j.user || null;
      try { if (who && typeof (/** @type {any} */ (who)).setV6 === 'function') (/** @type {any} */ (who)).setV6(now); } catch (e) {}
      C.err(C.tf(res.j.lapsed === 'timeout' ? 'v6.layerTimeout' : 'v6.layerGone', { r: r, u: now ? now.name : '' }), 'su ' + r);
      return true;
    }
    /* 403 common.forbidden（网关关口；A1 / A2 起都是信封，auth/post-json.js 已拆成 error = 码；没拆过的信封也认） */
    const forbidden = !!res && res.s === 403 && !!res.j && (res.j.error === 'common.forbidden' || (!!res.j.error && res.j.error.code === 'common.forbidden'));
    if (!res || (res.s !== 401 && !forbidden)) return false;
    if (forbidden) {
      C.err(C.t('v6.forbidden'), 'su root');
      try { if (who && typeof who.refresh === 'function') who.refresh(); } catch (e) {}
      return true;
    }
    /* 401 = 服务端没有这个会话了（epoch 变了 / 过期 / 别的设备 lock）：本地身份直接清掉（v1.1 §九 修法 2，Gray 2026-11-21）；
       why = 'expired'：管理页随之切 locked、关终端、登录卡出「会话已过期」（管理页 GUI 登录设计稿 v1.1 §五）。只 refresh 的话 whoami 慢一拍 */
    C.err(C.t('v6.notSignedIn'));
    try {
      if (who && typeof who.setV6 === 'function') { if (!who.v6 || who.v6()) who.setV6(null, 'expired'); }
      else if (who && typeof who.refresh === 'function') who.refresh();
    } catch (e) {}
    return true;
  };
}
