/**
 * @fileoverview 管理页 GUI 登录卡（管理页 GUI 登录设计稿 v1.1：§三 页面、§四 三条登录路、§五 退出与过期、§六 救援落点；v1.2 §十二 独立登录页 /admin/login/）。
 *
 * 标记在 layouts/partials/common/frame/admin-login.html（只有独立登录页 _default/admin-login.html include，v1.2 §十二 12.11）；显示由 CSS 按 <html data-sgx-lock-session="locked"> 切，
 * 本文件只管交互。四个形态（<html data-sgx-login>）：
 * - signin：用户名 + 密码（真 <form>，autocomplete username / current-password）、Passkey（不要用户名，钥匙认人，v6.5.4 第 6–8 条）、救援入口；
 * - 救援会话卡文案 rescueOnly 与救援白名单一致：只能重置站长密码（passwd styrigx）和 root 的通行密钥（v6.5.4 第 19a 条；白名单不收窄，第 19 条）；
 * - newpw：首登改密（账号 Worker 回 account.must_change_password，§四第 1 条）；
 * - rescue：输恢复钥匙（§四第 3 条，卡片原地切换，§十 第 2 条）；
 * - rescued：救援会话卡（root · 剩 mm:ss、打开终端、结束救援；终端自动打开一次，只有白名单命令能成功——服务端拦，§六）。
 * 全部走现有 POST /api/identity（su / su-challenge / rescue / exit / whoami，account/identity/api.js）：不新增签发者、会话类型、接口；
 * 审计、限速、同源校验都是现有路径自带的。登录失败不说错在哪（§一第 6 条）。
 *
 * 登录成功 = 终端身份 who.setV6(user)，然后重载当前 URL（/admin/login/?next=…，§十二 12.6）：网关这时看到 console 身份，按 safeAdminNext 302 到 next；
 * 前端不解析 next（网关唯一一份校验，12.4）。救援形态不重载（§六）。
 * 管理页（不是登录页）身份没了（exit 到底 / lock / 接口 401）由宿主 topbar/admin.js 跳来登录页：loginHref 拼地址、过期时 markExpired 写一次性标记（12.5、12.11）。
 *
 * 语言切换（§十二 12.11）：顶栏与页脚的换语言链接 href 接上当前查询串（登录页的 ?next= 原样带过去，不换语言前缀，12.14 第 7 条）。
 * 「会话已过期」一次性标记（§十二 12.5、12.14 第 4 条）：sessionStorage EXPIRED_FLAG = '1'，不进 URL；locked 页面首帧读到就显示卡顶那行淡字并清掉。
 * 只 import auth/、core/、term/core/、term/view/kb-geometry.js（与终端同一条键盘几何）与本组（account/）。文案在外壳字符串表 login 节（frame/i18n），英文底 LOGIN_EN。
 */
import { post, passkeyProof } from '../identity/api.js';
import { whoami } from '../identity/whoami.js';
import { frameSection } from '../../term/core/strings.js';
import { mountKbGeometry, KB_GAP } from '../../term/view/kb-geometry.js';

/** 英文底（源文本）；页面上以 #sgx-i18n-frame 的 login 节为准（同 term/terminal.js TERM_EN） */
export const LOGIN_EN = Object.freeze({
  title: 'Sign in',
  subtitle: 'Sign in to the Styrigx admin.',
  username: 'Username',
  password: 'Password',
  showPassword: 'Show password',
  hidePassword: 'Hide password',
  signIn: 'Sign in',
  or: 'or',
  passkey: 'Sign in with a passkey',
  rescueLink: 'Rescue sign-in',
  rescueTitle: 'Rescue',
  recoveryKey: 'Recovery key',
  enterRescue: 'Enter rescue',
  backToSignIn: 'Back to sign in',
  newPasswordTitle: 'Set a new password',
  newPasswordNote: 'First sign-in: set a new password.',
  newPassword: 'New password',
  newPasswordAgain: 'Type it again',
  saveAndSignIn: 'Save and sign in',
  mismatch: 'The passwords don’t match',
  weak: 'Too weak: at least 8 characters, not the username or the old password',
  badCredentials: 'Wrong username or password',
  rateLimited: 'Too many tries · try again later',
  rateLimitedFor: 'Too many tries · try again in {s} s',
  unavailable: 'Can’t sign in right now · try again later',
  expired: 'Your session has expired · sign in again',
  passkeyUnavailable: 'Passkey isn’t available',
  passkeyCancelled: 'Cancelled',
  rescueSession: 'Rescue session · root',
  rescueLeft: '{t} left',
  rescueOnly: 'Only resets the webmaster’s password (passwd styrigx) and root’s passkeys',
  openTerminal: 'Open terminal',
  endRescue: 'End rescue',
  busy: 'Signing in…',
});

/** 软键盘弹起时卡片下沿离键盘上沿的距离（同终端，定义在 term/view/kb-geometry.js） */
export { KB_GAP };

/** 「会话已过期」一次性标记的 sessionStorage 键（§十二 12.5、12.14 第 4 条）：值 '1'；locked 页面首帧读到即清（takeExpiredFlag） */
export const EXPIRED_FLAG = 'sgx-login-expired';

/**
 * 读并清掉「会话已过期」一次性标记（读不到 / 存储不可用 = 没有）。纯函数，单测用。
 * @param {Storage|null|undefined} store @returns {boolean}
 */
export function takeExpiredFlag(store) {
  try {
    if (!store || store.getItem(EXPIRED_FLAG) !== '1') return false;
    store.removeItem(EXPIRED_FLAG);
    return true;
  } catch (e) { return false; }
}

/**
 * 写「会话已过期」一次性标记（只在过期时写，§十二 12.5、12.14 第 4 条；存储不可用就不写，登录页当普通登录）。纯函数，单测用。
 * @param {Storage|null|undefined} store
 */
export function markExpired(store) {
  try { if (store) store.setItem(EXPIRED_FLAG, '1'); } catch (e) {}
}

/**
 * 管理页 → 同语言登录页 ?next=<pathname + search>（§十二 12.5：前端拼 next 只用自己的 location.pathname + location.search，不碰任何外来输入；
 * next 不换语言前缀，12.14 第 7 条；校验只在网关，12.4）。纯函数，单测用。
 * @param {string} pathname @param {string} search location.search（'' 或 '?…'）@returns {string}
 */
export function loginHref(pathname, search) {
  const p = String(pathname || '/');
  /* 语言前缀照本页：/zh/… → /zh/admin/login/，其余 → /admin/login/（同 lang-path 的前缀规则，只有中文带前缀） */
  const prefix = /^\/zh(?:\/|$)/.test(p) ? '/zh' : '';
  return prefix + '/admin/login/?next=' + encodeURIComponent(p + (search || ''));
}

/**
 * 换语言链接接上当前查询串（§十二 12.11；next 原样，12.14 第 7 条）：href 已有查询串或当前没有查询串就原样回。纯函数，单测用。
 * @param {string} href @param {string} search location.search（'' 或 '?…'）@returns {string}
 */
export function withSearch(href, search) {
  if (!href || !search || search === '?' || search.charAt(0) !== '?') return href;
  const hash = href.indexOf('#');
  const base = hash < 0 ? href : href.slice(0, hash);
  if (base.indexOf('?') >= 0) return href;
  return base + search + (hash < 0 ? '' : href.slice(hash));
}

/** 登录卡的形态 */
export const VIEWS = Object.freeze(['signin', 'newpw', 'rescue', 'rescued']);

/**
 * 服务端回答 → 卡片里的一句（不分原因：凭据错与钥匙错同一句；限速有 retry_after_ms 才写秒数；其余一律「暂时登录不了」）。纯函数，单测用。
 * @param {{s: number, j: any}|null} r @param {Record<string, string>} S
 * @returns {string}
 */
export function errorText(r, S) {
  const j = (r && r.j) || {};
  const e = typeof j.error === 'string' ? j.error : '';
  if (e === 'account.bad_credentials') return S.badCredentials;
  if (e === 'common.rate_limited' || (r && r.s === 429)) {
    const ms = Number(j.retry_after_ms);
    return ms > 0 ? S.rateLimitedFor.split('{s}').join(String(Math.max(1, Math.ceil(ms / 1000)))) : S.rateLimited;
  }
  if (e === 'account.weak_password') return S.weak;
  return S.unavailable;
}

/** 剩余毫秒 → mm:ss（向上取整到秒；负数按 0） @param {number} ms */
export function mmss(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r;
}

/** sessionStorage（不可用回 null） @returns {Storage|null} */
function sessionStore() {
  try { return window.sessionStorage; } catch (e) { return null; }
}

/** 页面上有没有 v6 登录标记 cookie sgx-id=1（非 HttpOnly、不含秘密；同 auth/guard.js hasV6Marker） @param {Document} doc */
export function hasIdMarker(doc) {
  try { return /(?:^|;\s*)sgx-id=1(?:;|$)/.test(doc.cookie || ''); } catch (e) { return false; }
}

/**
 * 挂到 #sgx-login 上（没有就什么都不做，回 null）。
 * @param {{
 *   doc?: Document,
 *   who: any,
 *   openTerm: () => void,
 *   closeTerm: (after?: () => void) => void,
 *   reload?: () => void,
 *   setLang?: (code: string) => string,
 *   navigate?: (url: string) => void,
 *   keyboard?: (cb: (h: number) => void) => (() => void),
 *   now?: () => number,
 * }} o
 */
export function mountLoginCard(o) {
  const doc = o.doc || document;
  const root = /** @type {HTMLElement|null} */ (doc.getElementById('sgx-login'));
  if (!root) return null;
  const de = doc.documentElement;
  const who = o.who;
  const now = o.now || function () { return Date.now(); };
  const reload = o.reload || function () { location.reload(); };
  const S = /** @type {Record<string, string>} */ (Object.assign({}, LOGIN_EN, frameSection(doc, 'login')));
  const locked = function () { return de.getAttribute('data-sgx-lock-session') === 'locked'; };
  const fine = function () { try { return window.matchMedia('(pointer: fine)').matches; } catch (e) { return false; } };

  /** @param {string} sel @returns {any} */
  const q = function (sel) { return root.querySelector(sel); };
  const views = /** @type {Record<string, HTMLElement>} */ ({});
  VIEWS.forEach(function (v) { const el = q('[data-login-view="' + v + '"]'); if (el) views[v] = el; });
  const user = /** @type {HTMLInputElement} */ (q('#sgx-login-user'));
  const pw = /** @type {HTMLInputElement} */ (q('#sgx-login-pw'));
  const eye = /** @type {HTMLButtonElement} */ (q('[data-login-eye]'));
  const fSignin = /** @type {HTMLFormElement} */ (q('form[data-login-form="signin"]'));
  const go = /** @type {HTMLButtonElement} */ (q('[data-login-submit]'));
  const errEl = /** @type {HTMLElement} */ (q('[data-login-err="signin"]'));
  const pkBtn = /** @type {HTMLButtonElement} */ (q('[data-login-passkey]'));
  const pkNote = /** @type {HTMLElement} */ (q('[data-login-pknote]'));
  const expEl = /** @type {HTMLElement} */ (q('[data-login-expired]'));
  const fNew = /** @type {HTMLFormElement} */ (q('form[data-login-form="newpw"]'));
  const np1 = /** @type {HTMLInputElement} */ (q('#sgx-login-np1'));
  const np2 = /** @type {HTMLInputElement} */ (q('#sgx-login-np2'));
  const npUser = /** @type {HTMLInputElement} */ (q('#sgx-login-np-user'));
  const npErr = /** @type {HTMLElement} */ (q('[data-login-err="newpw"]'));
  const fRescue = /** @type {HTMLFormElement} */ (q('form[data-login-form="rescue"]'));
  const key = /** @type {HTMLTextAreaElement|HTMLInputElement} */ (q('#sgx-login-key'));
  const rErr = /** @type {HTMLElement} */ (q('[data-login-err="rescue"]'));
  const left = /** @type {HTMLElement} */ (q('[data-login-left]'));

  /** @type {string} */ let cur = '';
  /** 首帧问 whoami 中（有 sgx-id）：这时身份变成救援 = 刷新进来的救援会话，终端自动打开一次（§六） */
  let probing = false;
  let busy = false;
  /** 首登改密时记住的用户名与旧密码（只在内存里，换形态即清） */
  let pending = { user: '', password: '' };
  let tick = 0;

  /** @param {HTMLElement|null} el @param {string} s */
  const say = function (el, s) { if (el) el.textContent = s || ''; };
  const clearErrs = function () { say(errEl, ''); say(pkNote, ''); say(npErr, ''); say(rErr, ''); };
  const paintGo = function () { if (go) go.disabled = busy || !(user && user.value.trim() && pw && pw.value); };
  /** @param {boolean} on */
  const setBusy = function (on) {
    busy = on;
    root.toggleAttribute('data-busy', on);
    root.querySelectorAll('button[type="submit"], [data-login-passkey]').forEach(function (b) {
      /** @type {HTMLButtonElement} */ (b).setAttribute('aria-busy', on ? 'true' : 'false');
      if (b !== go) /** @type {HTMLButtonElement} */ (b).disabled = on;
    });
    paintGo();
  };
  const stopTick = function () { if (tick) { window.clearInterval(tick); tick = 0; } };

  /**
   * 换形态（同一时刻只显示一张）。focus = 要不要把焦点放进去（触屏不自动聚焦、不弹键盘，§三）
   * @param {string} v @param {boolean} [focus]
   */
  function show(v, focus) {
    if (!views[v]) return;
    if (v !== 'rescued') stopTick();
    if (v !== 'newpw') { pending = { user: '', password: '' }; if (np1) np1.value = ''; if (np2) np2.value = ''; }
    if (v !== 'rescue' && key) key.value = '';
    cur = v;
    VIEWS.forEach(function (n) { if (views[n]) views[n].hidden = n !== v; });
    de.setAttribute('data-sgx-login', v);
    root.setAttribute('aria-labelledby', 'sgx-login-h-' + v);
    if (!focus) return;
    const first = v === 'signin' ? (user && !user.value ? user : pw) : v === 'newpw' ? np1 : v === 'rescue' ? key : /** @type {HTMLElement|null} */ (q('[data-login-open-term]'));
    if (first) { try { first.focus({ preventScroll: true }); } catch (e) {} }
  }

  /** 回到普通登录（清掉密码与报错；用户名留着） @param {boolean} [focus] */
  function toSignin(focus) {
    clearErrs();
    if (pw) pw.value = '';
    setEye(false);
    setBusy(false);
    show('signin', focus);
    paintGo();
  }

  /** 登录成功：同步终端身份，再重载当前 URL（登录页 ?next=…；网关 302 到 next，§十二 12.6） @param {any} u */
  function signedIn(u) {
    if (who && typeof who.setV6 === 'function') who.setV6(u);
    reload();
  }

  /* ---------- 用户名密码（§四第 1 条） ---------- */
  /** @param {{user?: string, password?: string, cid?: string, credential?: any, new_password?: string}} body 通行密钥不带 user（v6.5.4 第 6 条） @param {'signin'|'newpw'} from */
  function su(body, from) {
    setBusy(true);
    return post('su', body).then(function (r) {
      setBusy(false);
      if (r.j && r.j.ok) { signedIn(r.j.user); return; }
      const e = r.j && r.j.error;
      if (e === 'account.must_change_password' && typeof body.password === 'string') {
        pending = { user: body.user, password: body.password };
        clearErrs();
        if (npUser) npUser.value = body.user;
        show('newpw', true);
        return;
      }
      if (from === 'newpw' && e === 'account.weak_password') { say(npErr, S.weak); if (np1) { np1.value = ''; np2.value = ''; np1.focus(); } return; }
      if (from === 'newpw' && e !== 'account.bad_credentials') { say(npErr, errorText(r, S)); return; }
      /* 凭据错（含改密时旧密码已不对）：一句不分原因，清空密码、焦点回密码框 */
      if (from === 'newpw') show('signin');
      say(errEl, errorText(r, S));
      if (e === 'account.bad_credentials' && pw && typeof body.password === 'string') { pw.value = ''; paintGo(); try { pw.focus(); } catch (x) {} }
    }, function () {
      setBusy(false);
      say(from === 'newpw' ? npErr : errEl, S.unavailable);
    });
  }
  if (fSignin) fSignin.addEventListener('submit', function (e) {
    e.preventDefault();
    if (busy) return;
    const u = user.value.trim();
    const p = pw.value;
    if (!u || !p) { paintGo(); return; }
    clearErrs();
    su({ user: u, password: p }, 'signin');
  });
  /* 两项都填才亮；程序化填充（浏览器 / Samsung Pass 触发 input / change）同样点亮 */
  ['input', 'change'].forEach(function (ev) {
    if (user) user.addEventListener(ev, paintGo);
    if (pw) pw.addEventListener(ev, paintGo);
  });
  /** 显示 / 隐藏密码 @param {boolean} on */
  function setEye(on) {
    if (!eye || !pw) return;
    pw.type = on ? 'text' : 'password';
    eye.setAttribute('aria-pressed', on ? 'true' : 'false');
    eye.setAttribute('aria-label', on ? S.hidePassword : S.showPassword);
    eye.title = on ? S.hidePassword : S.showPassword;
  }
  if (eye) eye.addEventListener('click', function () { setEye(pw.type === 'password'); });

  /* ---------- 首登改密 ---------- */
  if (fNew) fNew.addEventListener('submit', function (e) {
    e.preventDefault();
    if (busy) return;
    say(npErr, '');
    const a = np1.value;
    const b = np2.value;
    if (!a || !b) return;
    if (a !== b) { say(npErr, S.mismatch); np2.value = ''; try { np2.focus(); } catch (x) {} return; }
    su({ user: pending.user, password: pending.password, new_password: a }, 'newpw');
  });

  /* ---------- Passkey（v6.5.4 第 6–8 条，§5.3：不要用户名，由所选的钥匙认人；取代 GUI 登录设计稿 v1.1 §四第 2 条、§十第 1 条） ----------
     su 请求体不带 user：卡片上填了什么名字都不影响，钥匙说了算。选了 root 的钥匙 → 同一句 bad_credentials，不出专门提示（第 9 条）。 */
  if (pkBtn) pkBtn.addEventListener('click', function () {
    if (busy) return;
    clearErrs();
    if (!(/** @type {any} */ (window)).PublicKeyCredential || !navigator.credentials || typeof navigator.credentials.get !== 'function') { say(pkNote, S.passkeyUnavailable); return; }
    setBusy(true);
    passkeyProof('su-challenge').then(function (proof) {
      setBusy(false);
      su(proof, 'signin');
    }, function (/** @type {any} */ e) {
      setBusy(false);
      if (e && e.res) { say(errEl, errorText(e.res, S)); return; }
      say(pkNote, e && e.cancelled ? S.passkeyCancelled : S.passkeyUnavailable);
    });
  });

  /* ---------- 救援（§四第 3 条、§六） ---------- */
  const toRescue = q('[data-login-to-rescue]');
  if (toRescue) toRescue.addEventListener('click', function () { clearErrs(); show('rescue', true); });
  const back = q('[data-login-back]');
  if (back) back.addEventListener('click', function () { toSignin(true); });
  if (fRescue) fRescue.addEventListener('submit', function (e) {
    e.preventDefault();
    if (busy) return;
    say(rErr, '');
    const k = key.value;
    if (!k.trim()) return;
    setBusy(true);
    post('rescue', { key: k }).then(function (r) {
      setBusy(false);
      if (r.j && r.j.ok && r.j.user) {
        key.value = '';
        /* 先换形态（sync 看到已是 rescued 就不重复），再同步终端身份（提示符 root@space:~#）；不重载（§六） */
        rescued(r.j.user, true);
        if (who && typeof who.setV6 === 'function') who.setV6(r.j.user);
        return;
      }
      say(rErr, errorText(r, S));
      key.value = '';
      try { key.focus(); } catch (x) {}
    }, function () { setBusy(false); say(rErr, S.unavailable); });
  });

  /**
   * 救援形态：救援卡 + 倒计时（layerExpiresAt），终端自动打开一次（§六）。到期回登录卡。
   * @param {any} u whoami / rescue 回来的 user（rescue: true） @param {boolean} open 自动打开终端
   */
  function rescued(u, open) {
    clearErrs();
    const until = Number(u && u.layerExpiresAt) || now() + 15 * 60 * 1000;
    const paint = function () {
      const ms = until - now();
      if (left) left.textContent = S.rescueLeft.split('{t}').join(mmss(ms));
      if (ms <= 0) {
        /* 到期：服务端会话已结束，本地身份清掉、关终端、回登录卡 */
        stopTick();
        if (who && typeof who.drop === 'function') who.drop();
        o.closeTerm();
        toSignin(fine());
      }
    };
    show('rescued', !open && fine());
    stopTick();
    paint();
    if (cur === 'rescued') tick = window.setInterval(paint, 1000);
    if (open && cur === 'rescued') o.openTerm();
  }
  const openBtn = q('[data-login-open-term]');
  if (openBtn) openBtn.addEventListener('click', function () { o.openTerm(); });
  const endBtn = q('[data-login-end-rescue]');
  if (endBtn) endBtn.addEventListener('click', function () {
    if (busy) return;
    /* 结束救援 = exit（§六）；网络错也回登录卡（救援会话 15 分钟后自己到期） */
    setBusy(true);
    const done = function () { setBusy(false); if (who && typeof who.setV6 === 'function') who.setV6(null); o.closeTerm(); toSignin(fine()); };
    post('exit').then(done, done);
  });

  /* ---------- 语言切换（locked 顶栏只留站标与语言，§三）：保存偏好再去另一种语言的同一页，查询串（登录页的 ?next=）跟着走（§十二 12.11） ---------- */
  const search = (doc.defaultView && doc.defaultView.location && doc.defaultView.location.search) || '';
  doc.querySelectorAll('#site-nav .sgx-tb-lang, a[data-sgx-lang-set]').forEach(function (a) {
    const h = a.getAttribute('href');
    if (h) a.setAttribute('href', withSearch(h, search));
  });
  const langA = /** @type {HTMLAnchorElement|null} */ (doc.querySelector('#site-nav .sgx-tb-lang'));
  if (langA) langA.addEventListener('click', function (e) {
    const me = /** @type {MouseEvent} */ (e);
    if (me.button !== 0 || me.metaKey || me.ctrlKey || me.shiftKey || me.altKey) return;
    const code = langA.getAttribute('data-lang') || '';
    if (!code || !o.setLang) return;
    e.preventDefault();
    let url = '';
    try { url = o.setLang(code) || ''; } catch (x) { url = ''; }
    const href = url || langA.href;
    if (o.navigate) o.navigate(href); else location.replace(href);
  });

  /* ---------- 身份变了（终端 exit / lock / 救援里 exit、救援到期）：页面是 locked 就按身份换形态 ---------- */
  function sync() {
    if (!locked()) return;
    const u = who && typeof who.v6 === 'function' ? who.v6() : null;
    if (u && u.rescue === true) { if (cur !== 'rescued') rescued(u, probing); return; }
    if (cur === 'rescued' || cur === '') { o.closeTerm(); toSignin(fine()); }
  }
  if (who && typeof who.on === 'function') who.on(sync);

  /**
   * 登录页上身份没了（救援里 exit、救援会话在服务端结束）：关终端、原地回登录卡（§十二 12.5「原地回 signin 形态」）
   * @param {boolean} [expired] 服务端说会话没了（卡顶一行淡字）
   */
  function lock(expired) {
    if (expired && expEl) expEl.hidden = false;
    o.closeTerm();
    toSignin(fine());
  }

  /* ---------- 触屏软键盘（终端触屏附加键设计稿 v1.2 §十一之二第 1 条：与终端窗口同一条键盘几何，term/view/kb-geometry.js） ----------
     聚焦起锁住页面滚动（浏览器不去「滚到焦点」）；键盘弹起后卡片固定在视口里、下沿停在 min(键盘上沿, 可视区底) − KB_GAP，
     抬不够时压缩卡片上方留白（上沿最多到顶栏下方一个页边距），再不够卡片自己滚、把聚焦的输入框滚进来；键盘收起 / 失焦全部恢复。
     原来的上移量封顶「卡片顶 − 8px」、抬不够靠浏览器滚页面，和浏览器的滚动打架（三星真机：重影、卡片被推到顶栏底下 / 顶出屏）。 */
  const card = /** @type {HTMLElement|null} */ (root.querySelector('.sgx-login-card'));
  const coarse = function () { try { return window.matchMedia('(pointer: coarse)').matches; } catch (e) { return false; } };
  /** 卡片上沿最高到哪（布局视口坐标）：顶栏下沿 + 页边距 */
  const kbTop = function () {
    const tb = doc.querySelector('.sgx-topbar');
    let m = 12;
    try { m = parseFloat(getComputedStyle(de).getPropertyValue('--sgx-page-m')) || 12; } catch (e) {}
    return (tb ? tb.getBoundingClientRect().bottom : 0) + m;
  };
  if (card) {
    mountKbGeometry(doc, root, {
      keyboard: o.keyboard,
      coarse: coarse,
      top: kbTop,
      maxVar: '--sgx-login-kb-max',
      bottomVar: '--sgx-login-kb-bottom',
      reveal: card,
      lockScroll: true,
    });
  }

  /* ---------- 首帧 ---------- */
  setEye(false);
  paintGo();
  /* 首帧：精确指针自动聚焦用户名；触屏不聚焦、不弹键盘（§三） */
  show('signin', locked() && fine());
  /* 「会话已过期」一次性标记（§十二 12.5）：locked 首帧读到就显示、清掉；刷新后不再显示 */
  if (locked() && expEl && takeExpiredFlag(sessionStore())) expEl.hidden = false;
  if (locked() && hasIdMarker(doc)) {
    /* 有标记 cookie（浏览器里可能有会话）：问一次 whoami（public，在救援白名单）；是救援 → 救援形态（终端自动打开一次），否则留在登录卡。
       没有标记不问（不给每个访客多一次请求，§六、§十 第 5 条） */
    probing = true;
    const ask = who && typeof who.refresh === 'function' ? who.refresh().then(function () { return who.v6(); }) : whoami();
    ask.then(function (/** @type {any} */ u) {
      probing = false;
      if (u && u.rescue === true && cur !== 'rescued') rescued(u, true);
    }, function () { probing = false; });
  }

  return {
    /** 现在的形态 */
    view: function () { return cur; },
    /** 登录页上身份没了之后（宿主在 onV6 里调） @param {boolean} [expired] */
    lock: lock,
    /** 现在是不是救援形态（>_ / Ctrl K 只在这时可用） */
    rescue: function () { return cur === 'rescued' && locked(); },
  };
}
