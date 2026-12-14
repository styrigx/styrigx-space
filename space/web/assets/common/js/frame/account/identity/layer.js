/**
 * @fileoverview 全站终端里的 v6 身份层（P2b，定稿 v4 §六 / §七 / §八；命令手册 docs/archive/architecture/v6-identity-migration@2026-11-21--2026-12-01.md（历史））。
 *
 * 终端命令（term/cmds/ident、keys/sudo.js、base/exit.js、keys/lock.js、acct passwd）在有 v6 新会话或用 v6 写法时调这里：
 * su root、sudo <命令>、exit、lock、whoami、groups、who、usermod、switch（v6.5.5 权限变量）、passwd / passwd <名>。
 * useradd / userdel 随普通用户删除（v6.5.5 第 38 条）。
 * 登录（用户名密码 / 通行密钥 / 首登改密）与救援入口不在终端里：管理页 GUI 登录卡（account/login/card.js，管理页 GUI 登录设计稿 v1.1 §四、§七）；
 * 终端访客 su <用户> 与 rescue 命令随锁屏终端退役。
 * 前台空闲计时（Page Visibility）：root 层前台空闲 15 分钟 → POST idle 弹回普通用户；页面隐藏 / 锁屏时暂停计时。
 * 输出 / 输入模式 / 秘密输入走终端的输入行（term/view/layer-ctx.js）；后端只在 ./api.js。旧入口（sudo styrigx / sudo root / lock passwd …）不经这里。
 *
 * 只 import lib/、auth/、shell/（check-layers 规则 3）。文案在外壳字符串表 identity 节（frame/i18n），四个站同一份。
 */
import { esc } from '../../../core/util.js';
import { flatStrings, frameSection } from '../../term/core/strings.js';
import { layerCtx } from '../../term/view/layer-ctx.js';
import * as api from './api.js';
import { sudoCommand } from '../../term/core/ident-args.js';

export { USER_NAME_RE, SUDO_CMDS, parseUsermod, parseSwitch, sudoCommand } from '../../term/core/ident-args.js';

/** 前台空闲多久弹回（毫秒；服务端 whoami 的 idleMs 为准，这里是缺省） */
export const ROOT_IDLE_MS = 15 * 60 * 1000;
/** 空闲计时的步长（毫秒） */
export const IDLE_TICK_MS = 15 * 1000;

/**
 * 前台空闲计时（纯逻辑，可测）：可见时累计没有操作的时间，隐藏时不累计；有操作清零；到 idleMs 调 onIdle 一次（之后要 reset 才再计）。
 * @param {{ idleMs: number, visible: () => boolean, onIdle: () => void }} o
 */
export function createIdleClock(o) {
  let idle = 0;
  let fired = false;
  return {
    /** 用户动了一下 */
    activity: function () { idle = 0; fired = false; },
    /** 过了 ms 毫秒（计时器每步调） @param {number} ms */
    tick: function (ms) {
      if (fired || !o.visible()) return;
      idle += ms;
      if (idle >= o.idleMs) { fired = true; o.onIdle(); }
    },
    reset: function () { idle = 0; fired = false; },
    idle: function () { return idle; },
  };
}

/**
 * @param {{ S: any, line: any, who: any, doc?: Document }} o S = 外壳字符串表的 identity 节；line = 终端输入行；who = 终端身份（core/who.js）
 */
export function mountIdentityLayer(o) {
  const doc = o.doc || document;
  const S = flatStrings(o.S || {});
  /** @param {string} k @param {Record<string, string>} [v] */
  const t = function (k, v) { let s = S[k] || k; for (const n in (v || {})) s = s.split('{' + n + '}').join(String(/** @type {any} */ (v)[n])); return s; };
  const who = o.who;

  const C = layerCtx(o.line, { t: t, api: api });

  /** 服务端回来的 user → 身份（提示符重画）；why = 'expired'：服务端说会话没了（登录卡出「会话已过期」） @param {any} u @param {'expired'} [why] */
  function setUser(u, why) { who.setV6(u || null, why); armIdle(); }
  /** 当前 v6 身份（whoami 的 user） */
  function me() { return who.v6 ? who.v6() : null; }
  C.hasSession = function () { return !!me(); };
  /** 会话的底层用户（栈底）：root via styrigx → styrigx；普通登录 → 自己。它的 epoch 一变，整个会话（含 root 层）都作废 */
  function baseName() { const u = me(); return u ? String(u.root ? (u.via || '') : (u.name || '')) : ''; }
  /** 「找不到命令」（term.notFound）：没有这条命令权限的人敲了它 = 当作没开发（v1.1 §九，Gray 2026-11-21 02:23） @param {string} cmd */
  function notFound(cmd) {
    C.err(String(frameSection(doc, 'term').notFound || 'command not found: {x} · try man'), String(cmd || '').split(' ')[0]);
  }
  /** 服务端说没登录（401）：本地身份清掉（v1.1 §九 修法 2）；管理页随之切 locked、关终端、出登录卡「会话已过期」（GUI 登录设计稿 v1.1 §五） */
  function dropSession() { if (me()) setUser(null, 'expired'); }

  /**
   * 错误码 → 一行红字。走到服务端的命令，执行者都有这条命令（root，或 sudo 中的 sudoers；没权限的在前端就报找不到命令）：
   * 参数被拒报真实原因（v1.1 §九，Gray 2026-11-21 02:22 / 02:23）。
   * @param {{s:number, j:any}} r @param {string} [cmd] @param {any} [obj] 发出去的命令对象（usermod 的组，用来说清是哪个组）
   */
  function fail(r, cmd, obj) {
    const j = (r && r.j) || {};
    const e = j.error || '';
    if (e === 'common.unauthorized') dropSession();
    if (e === 'account.identity_mismatch') {
      /* 提示符上的身份和服务端认定的对不上（root 层失效）：不执行，切到服务端回的真实身份 */
      const was = (me() || {}).name || '';
      setUser(j.user || null);
      C.err(t(j.lapsed === 'timeout' ? 'layerTimeout' : 'layerGone', { r: was, u: j.user ? j.user.name : '' }), 'su ' + was);
      return;
    }
    const map = {
      'account.bad_credentials': t('authFail'), 'common.rate_limited': t('cooldown'),
      'account.already_root': t('alreadyRoot'), 'account.root_credentials': t('rootCreds'),
      'account.bad_group': t('group', { g: j.group || '' }), 'account.bad_name': t('name'),
      'common.not_found': t('notFound'), 'account.weak_password': t('weak'), 'common.unauthorized': t('notSignedIn'),
      /* 同一个 403 account.protected_user，按命令分开说（R-34，Gray 02:36）：passwd styrigx →「站长凭据只能本人修改或走救援」 */
      /* v6.5.4 第 5a 条：console 从 styrigx 身上移不掉（target console）；styrigx 不能自己退出特殊组（target self） */
      'account.protected_user': j.target === 'console' ? t('protectedConsole') : j.target === 'self' ? t('protectedSelf', { g: j.group || '' })
        : /^(?:sudo\s+)?passwd\b/.test(String(cmd || '')) ? t('protectedPasswd') : t('protected'),
      'account.permission_denied': j.need === 'wheel' ? t('notWheel') : t('permission', { c: cmd || '' }),
    };
    /* switch（v6.5.5）：不认识的变量名（detail.field = 'name'）→「没有这个变量」，提示先 switch 列出 */
    if (e === 'common.bad_params' && j.field === 'name' && /^switch\b/.test(String(cmd || ''))) { C.err(t('switchUnknown', { n: obj && obj.name ? obj.name : '' }), 'switch'); return; }
    if (e === 'account.permission_denied' && /^switch\b/.test(String(cmd || ''))) { C.err(t('switchDenied', { n: obj && obj.name ? obj.name : '', g: j.need || '' })); return; }
    if (e === 'common.bad_params' && j.field === 'action') {
      /* 服务端不认的 action（detail.field = 'action'）：普通用户（uid ≥ 1001）进 wheel / sudoers / manage 组被拒（canJoinGroup）→ 报真实原因「<组> 只给站长」；
         执行者有这条命令，不再伪装成找不到命令（原 Gray 11-11 22:36 的映射收窄，v1.1 §九）。别的（前端发了服务端不认识的命令）仍是找不到命令 */
      const g = guardedOf(obj);
      if (g) { C.err(t('webmasterOnly', { g: g })); return; }
      notFound(cmd || '');
      return;
    }
    C.err(/** @type {any} */ (map)[e] || t('unknown', { c: e || String(r && r.s) }));
    if (e === 'account.permission_denied' && j.need === 'root' && cmd) C.note(t('trySudo'), 'sudo ' + cmd);
  }
  function net() { C.err(t('network')); C.toCmd(); }
  /** 命令里第一个只给站长的组（wheel、sudoers、console、<产品>-manage 含 site-manage / ai-manage；同服务端 access/groups.js isGuardedGroup，v6.5.4 第四节） @param {any} obj @returns {string} */
  function guardedOf(obj) {
    const gs = obj && Array.isArray(obj.groups) ? obj.groups : [];
    for (let i = 0; i < gs.length; i++) if (/^(?:wheel|sudoers|console|[a-z]+-manage)$/.test(String(gs[i]))) return String(gs[i]);
    return '';
  }

  /**
   * 选验证方式（密码 / 通行密钥）→ 拿到证明 → next(proof)。prompt = 密码提示符。
   * @param {string} prompt @param {'su-challenge'|'sudo-challenge'|'self-challenge'} ch @param {(proof: any) => void} next
   */
  function proofOf(prompt, ch, next) {
    const viaPw = function () {
      C.ask('pw', function (/** @type {string} */ v) { next({ password: v }); }, { ps: prompt, hint: t('hidden') });
    };
    if (!(/** @type {any} */ (window)).PublicKeyCredential) { viaPw(); return; }
    C.opts([['1', t('kindPassword'), true], ['2', t('kindPasskey')]]);
    C.pick({
      1: function () { C.echoPick('1'); viaPw(); },
      2: function () {
        C.echoPick('2');
        C.setMode('busy', { cc: true });
        C.out(esc(t('passkeyWait')), 'd');
        api.passkeyProof(ch).then(next, function (/** @type {any} */ e) {
          C.out(esc(e && e.cancelled ? t('cancelled') : t('authFail')), e && e.cancelled ? 'd' : 'er');
          C.toCmd();
        });
      },
    }, '1');
  }

  /** 新密码两次 → fn(pw) @param {(pw: string) => void} fn */
  function newPassword(fn) {
    C.ask('newpw', function (/** @type {string} */ a) {
      C.ask('newpw2', function (/** @type {string} */ b) {
        if (a !== b) { C.err(t('mismatch')); C.toCmd(); return; }
        fn(a);
      }, { ps: t('newPw2'), hint: t('hidden') });
    }, { ps: t('newPw'), hint: t('hidden') });
  }

  /* ---------- su ---------- */
  /** su root（wheel）。登录不在终端里（GUI 登录卡），su 只剩 su root（GUI 登录设计稿 v1.1 §七） @param {string} target */
  C.cmdSu = function (target) {
    if (target !== 'root') { C.out(esc(t('usageSu'))); return; }
    const u = me();
    if (!u) { C.err(t('notSignedIn')); return; }
    if (u.root) { C.warn(t('alreadyRoot')); return; }
    if (!u.wheel) { C.err(t('notWheel')); return; }
    /* su 输的是目标用户（root）的凭据：提示同 Linux su 的「Password:」；「[sudo] password for <自己>:」只给 sudo（割接） */
    proofOf(t('pwPrompt'), 'su-challenge', function (proof) {
      C.setMode('busy');
      api.post('su', Object.assign({ user: 'root' }, proof)).then(function (r) {
        if (r.j && r.j.ok) { setUser(r.j.user); C.ok(t('rootOn'), t('rootLimit')); C.toCmd(); return; }
        fail(r, 'su root'); C.toCmd();
      }, net);
    });
  };

  /* ---------- exit / idle / lock ---------- */
  /** exit：弹一层。回 true = 有 v6 会话、由这里处理了 */
  C.cmdExit = function () {
    if (!me()) return false;
    C.setMode('busy');
    api.post('exit').then(function (r) {
      const u = r.j && r.j.ok ? r.j.user : undefined;
      if (u === undefined) { fail(r, 'exit'); C.toCmd(); return; }
      setUser(u);
      C.ok(u ? t('back', { u: u.name }) : t('signedOut'));
      C.toCmd();
    }, net);
    return true;
  };
  /** lock：清空整个栈 @param {() => void} [after] 之后再跑旧的 lock（有旧进站会话时） */
  C.cmdLock = function (after) {
    C.setMode('busy');
    api.post('lock').then(function () {
      setUser(null);
      C.ok(t('locked'));
      C.toCmd();
      if (after) after();
    }, net);
  };

  /* ---------- whoami / groups / who ---------- */
  C.cmdWhoami = function () {
    const u = me();
    C.out(esc(u ? (u.root ? 'root' : u.name) : 'nobody'));
    if (u && u.via) C.note(t('via', { p: u.path }));
  };
  /** @param {string} [user] */
  C.cmdGroups = function (user) {
    if (!me()) { C.err(t('notSignedIn')); return; }
    C.setMode('busy');
    api.post('groups', user ? { user: user } : {}).then(function (r) {
      if (r.j && r.j.ok) C.out(esc((r.j.name || '') + ' : ' + (r.j.groups || []).join(' ')));
      else fail(r, 'groups');
      C.toCmd();
    }, net);
  };
  /** @param {any[]} list */
  function printWho(list) {
    (list || []).forEach(function (s) {
      C.out(esc(s.path + '  ' + new Date(s.since).toISOString().slice(0, 16).replace('T', ' ')) + (s.current ? ' <span class="sgx-at-dim">· ' + esc(t('current')) + '</span>' : ''));
    });
  }
  C.cmdWho = function () {
    if (!me()) { C.err(t('notSignedIn')); return; }
    C.setMode('busy');
    api.post('who').then(function (r) {
      if (r.j && r.j.ok) printWho(r.j.sessions); else fail(r, 'who');
      C.toCmd();
    }, net);
  };

  /* ---------- 用户管理（root 直接跑；sudoers 走 sudo） ---------- */
  /** 命令的结果 → 输出 @param {string} action @param {any} j @param {any} [cmd] 发出去的命令对象 */
  function adminOk(action, j, cmd) {
    if (action === 'passwd-user') {
      C.ok(t('reset')); C.out(esc(t('otp', { p: j.password }))); C.note(t('otpNote'));
      /* 救援 passwd styrigx（R-34 细则 7）：到期时间 + 首登改密、丢失的钥匙登录后 passkey rm、去 Cloudflare 换救援钥匙；救援会话不自动退出 */
      if ((me() || {}).rescue) {
        C.note(t('otpUntil', { d: stamp(j.passwordExpiresAt) }));
        C.note(t('rescueReset'));
      }
      return;
    }
    if (action === 'usermod') {
      /* 改的是本会话的底层用户（站长 sudo usermod … styrigx；root via styrigx 改 styrigx 同理）：服务端 epoch +1，整个会话已作废 →
         终端直接降到 nobody，不再要人先 exit（v1.1 §九 修法 1）。root 改别人不动自己的终端 */
      const self = !!j.changed && !!cmd && cmd.name === baseName();
      C.ok(j.changed ? t('changed') : t('noChange'));
      if (j.warning) C.warn(t('lastWarn'));
      if (self) { const n = baseName(); C.warn(t('sessionGone', { u: n })); setUser(null, 'expired'); }
      return;
    }
    if (action === 'groups') { C.out(esc((j.name || '') + ' : ' + (j.groups || []).join(' '))); return; }
    if (action === 'who') printWho(j.sessions);
  }
  /**
   * 跑一条管理命令：root 直接发；proof 给了就是 sudo。usermod 碰到 last-member 先问 [y/N]。
   * @param {any} cmd 服务端 command 对象 @param {any} [proof] @param {string} label 终端里的命令字
   */
  function runAdmin(cmd, proof, label) {
    C.setMode('busy');
    const call = proof ? api.post('sudo', Object.assign({ command: cmd }, proof)) : api.post(cmd.action, cmd);
    call.then(function (r) {
      if (r.j && r.j.ok) { adminOk(cmd.action, r.j, cmd); C.toCmd(); return; }
      if (r.j && r.j.error === 'account.last_member') {
        C.warn(t('lastMember', { g: r.j.group || '' }));
        C.opts([['y', t('yes')], ['N', t('no'), true]]);
        C.pick({
          y: function () { C.echoPick('y'); if (proof) { C.note(t('againSudo')); C.toCmd(); return; } runAdmin(Object.assign({}, cmd, { force: true }), null, label); },
          N: function () { C.echoPick('N'); C.toCmd(); },
        }, 'N');
        return;
      }
      fail(r, label, cmd); C.toCmd();
    }, net);
  }
  /** root（v6）直接跑；不是 root → 提示用 sudo @param {any} cmd @param {string} label */
  C.cmdAdmin = function (cmd, label) {
    const u = me();
    if (!u) { C.err(t('notSignedIn')); return; }
    if (!u.root) {
      /* 没有这条命令（不是 root、也不在 sudoers）→ 找不到命令；sudoers 借 sudo 有这条命令 → 照旧提示 sudo（v1.1 §九） */
      if (!u.sudoers) { notFound(label); return; }
      C.err(t('permission', { c: label.split(' ')[0] })); C.note(t('trySudo'), 'sudo ' + label); return;
    }
    runAdmin(cmd, null, label);
  };
  /* ---------- 权限变量（v6.5.5 第 36 条、D6）：switch / switch <产品>.<变量> on|off ---------- */
  /** @param {boolean|null} v */
  function swWord(v) { return v === null ? t('swUnset') : v ? t('swOn') : t('swOff'); }
  /** @param {{name?: string, value?: 'on'|'off'}} s */
  C.cmdSwitch = function (s) {
    if (!me()) { C.err(t('notSignedIn')); return; }
    C.setMode('busy');
    if (!s.name) {
      api.post('switch').then(function (r) {
        if (!(r.j && r.j.ok)) { fail(r, 'switch'); C.toCmd(); return; }
        const list = Array.isArray(r.j.switches) ? r.j.switches : [];
        if (!list.length) { C.out(esc(t('switchNone'))); C.toCmd(); return; }
        const w = list.reduce(function (n, /** @type {any} */ x) { return Math.max(n, String(x.name).length); }, 0);
        list.forEach(function (/** @type {any} */ x) {
          const pad = String(x.name) + ' '.repeat(Math.max(1, w - String(x.name).length + 2));
          const eff = x.effective === true;
          const tail = (x.value === true) !== eff ? ' <span class="sgx-at-dim">· ' + esc(t('swEff', { v: swWord(eff) })) + (x.parent ? ' · ' + esc(t('swParent', { p: x.parent })) : '') + '</span>' : '';
          C.out(esc(pad + swWord(x.value === true || x.value === false ? x.value : null)) + tail);
        });
        C.note(t('switchHint'), 'switch ' + String(list[0].name) + ' on');
        C.toCmd();
      }, net);
      return;
    }
    const label = 'switch ' + s.name + ' ' + s.value;
    api.post('switch', { name: s.name, value: s.value }).then(function (r) {
      if (r.j && r.j.ok) {
        const old = r.j.old === true || r.j.old === false ? r.j.old : null;
        C.ok(t('switchSet', { n: String(r.j.name || s.name), o: swWord(old), v: swWord(r.j.value === true) }));
        if (r.j.value === true && r.j.effective !== true) C.warn(t('switchParentOff', { n: String(r.j.name || s.name) }));
        C.note(t('switchCache'));
        C.toCmd();
        return;
      }
      fail(r, label, s); C.toCmd();
    }, net);
  };

  /** sudo <命令…> @param {string[]} argv */
  C.cmdSudo = function (argv) {
    const u = me();
    if (!u) { C.err(t('notSignedIn')); return; }
    /* sudo passkey …：借 root 动 root 的通行密钥，一律拒（定稿 §十；服务端同样回 root-creds），提示同 sudo passwd */
    if (argv[0] === 'passkey') { C.err(t('rootCreds')); return; }
    const cmd = sudoCommand(argv);
    if (!cmd) { C.out(esc(t('usageSudo'))); return; }
    if (cmd.action === 'passwd') { C.err(t('rootCreds')); return; }
    if (u.root) { runAdmin(cmd, null, argv.join(' ')); return; }
    if (!u.sudoers) { notFound('sudo'); return; }
    proofOf(t('pwFor', { u: u.name }), 'sudo-challenge', function (proof) { runAdmin(cmd, proof, argv.join(' ')); });
  };

  /**
   * D-3 a′「先验后发票」：页面预填的 sudo 行回车后到这里（现在没有页面预填：/admin 的 root 操作改走 GUI 单次票 account/identity/sudo-pass.js）——
   * root 不用票 → done('')；不是 sudoers → 一行红字；否则先验自己的凭据（同 sudo），POST /api/identity sudo-grant 领一次性票 → done(票)。
   * 票只交回页面（不打印、不存）。
   * @param {{method:string, path:string}} grant @param {string} label @param {(ticket: string) => void} done
   */
  C.sudoGrant = function (grant, label, done) {
    const u = me();
    if (!u) { C.err(t('notSignedIn')); return; }
    if (u.root) { done(''); C.ok(t('sudoGranted')); return; }
    if (!u.sudoers) { notFound('sudo'); return; }
    proofOf(t('pwFor', { u: u.name }), 'sudo-challenge', function (proof) {
      C.setMode('busy');
      api.post('sudo-grant', Object.assign({ command: grant }, proof)).then(function (r) {
        if (r.j && r.j.ok && typeof r.j.ticket === 'string') { done(r.j.ticket); C.ok(t('sudoGranted')); C.toCmd(); return; }
        fail(r, label); C.toCmd();
      }, net);
    });
  };

  /**
   * sudo 借 root 跑一条账号命令（sudo device … / sudo sub …；定稿 v5.5 §四、§七）：root 不用 sudo → done(null)；
   * 不是 sudoers → 一行红字；否则先验自己的凭据（同 sudo <命令> 的「[sudo] password for <自己>:」），done(via)：
   * via() 每次回一份证明（密码这一条命令里沿用同一个；通行密钥第一次用刚拿到的，之后每次重新验，challenge 一次一用）。
   * @param {(via: null | (() => Promise<any>)) => void} done
   */
  C.sudoProof = function (done) {
    const u = me();
    if (!u) { C.err(t('notSignedIn')); return; }
    if (u.root) { done(null); return; }
    if (!u.sudoers) { notFound('sudo'); return; }
    proofOf(t('pwFor', { u: u.name }), 'sudo-challenge', function (proof) {
      let first = proof;
      done(function () {
        if (proof && typeof proof.password === 'string') return Promise.resolve({ password: proof.password });
        if (first) { const p = first; first = null; return Promise.resolve(p); }
        return api.passkeyProof('sudo-challenge');
      });
    });
  };

  /** 时间戳 → 本机时间 YYYY-MM-DD HH:MM @param {number} ts */
  function stamp(ts) {
    const d = new Date(Number(ts) || 0);
    const p = function (/** @type {number} */ n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  /**
   * 自己改凭据前先验证（R-34，稿 v3.11 第 8 节）：root 与站长 passwd、passkey add、passkey rm 都先问「1 密码 / 2 通行密钥」
   * （复用 su 的 proofOf，提示用现成的「当前密码：」，通行密钥 challenge 用途 self）→ next(proof)；救援会话免验证 → next(null)。
   * @param {(proof: any) => void} next
   */
  C.selfProof = function (next) {
    const u = me();
    if (!u) { C.err(t('notSignedIn')); return; }
    if (u.rescue) { next(null); return; }
    proofOf(t('currentPw'), 'self-challenge', next);
  };
  /** 验证没过的回显（同 su：认证失败 / 尝试太多次） @param {{s:number, j:any}} r @param {string} cmd */
  C.selfFail = function (r, cmd) { fail(r, cmd); };

  /* ---------- passwd ---------- */
  /** passwd（自己）/ passwd <名>（root） @param {string} [name] */
  C.cmdPasswd = function (name) {
    const u = me();
    if (!u) { C.err(t('notSignedIn')); return; }
    if (name && name !== (u.root ? 'root' : u.name)) { C.cmdAdmin({ action: 'passwd-user', name: name }, 'passwd ' + name); return; }
    const send = function (/** @type {any} */ proof) {
      newPassword(function (np) {
        C.setMode('busy');
        api.post('passwd', Object.assign({ password: np, as: u.uid }, proof ? { proof: proof } : {})).then(function (r) {
          if (r.j && r.j.ok) { C.ok(t('passwdDone')); C.toCmd(); return; }
          fail(r, 'passwd'); C.toCmd();
        }, net);
      });
    };
    /* root 与站长：密码或通行密钥（R-34）；普通用户不变，只验当前密码（没有通行密钥）；救援免 */
    if (u.root || u.webmaster) { C.selfProof(send); return; }
    C.ask('pw', function (/** @type {string} */ cur) { send({ password: cur }); }, { ps: t('currentPw'), hint: t('hidden') });
  };

  /* ---------- 前台空闲（root 层） ---------- */
  let timer = 0;
  const clock = createIdleClock({
    idleMs: ROOT_IDLE_MS,
    visible: function () { return doc.visibilityState !== 'hidden'; },
    onIdle: function () {
      api.post('idle').then(function (r) {
        if (r.j && r.j.ok && r.j.popped) { setUser(r.j.user); C.note(t('idleBack', { u: r.j.user ? r.j.user.name : '' })); }
      }, function () {});
    },
  });
  ['keydown', 'pointerdown', 'touchstart', 'wheel'].forEach(function (ev) { doc.addEventListener(ev, function () { clock.activity(); }, { passive: true, capture: true }); });
  doc.addEventListener('visibilitychange', function () { if (doc.visibilityState === 'visible') armIdle(); });
  /** 只有 su root（有 via）的 root 层才计时 */
  function armIdle() {
    const u = me();
    const on = !!(u && u.root && u.via);
    if (on && !timer) { clock.reset(); timer = window.setInterval(function () { clock.tick(IDLE_TICK_MS); }, IDLE_TICK_MS); }
    if (!on && timer) { window.clearInterval(timer); timer = 0; }
  }
  if (who.on) who.on(armIdle);
  armIdle();

  return C;
}
