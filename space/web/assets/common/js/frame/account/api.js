/**
 * @fileoverview 账号终端调后端的唯一地方（2026-11-08 账号 UI 改版；NAMING-V2 P2 起按入口拆开）。
 *
 * 面板代码只用这里导出的对象（v6keys / devices / proxy），不直接写接口地址、方法、请求字段。
 * 后端（API 契约 A2 起的资源路径，SGX-API-001 §3）：
 * - 设备会话：GET /api/devices、POST /api/devices/<n>/revoke、POST /api/devices/revoke（space/workers/account/src/http/devices.js）
 * - 代理订阅：/proxy/api/{sources,maps,token,key,fp}（space/workers/account/src/http/proxy.js；方法名同 ProxyAdmin）
 * - 自己的通行密钥：POST /api/identity passkey-*
 *
 * 每个调用都回 Promise<{ s: number, j: any }>（同 auth/post-json.js requestJSON，信封已拆；网络失败 reject）。
 */
import { requestJSON, postJSON, errText as apiErrText } from '../../auth/post-json.js';

/** 设备会话接口 */
const DEVICES_API = '/api/devices';
/** 代理订阅管理接口（proxy 站的 /proxy/api/） */
const PROXY_API = '/proxy/api';
/** v6 身份接口（自己的通行密钥走这里；同 identity/api.js IDENTITY_API） */
const IDENTITY_API = '/api/identity';

/**
 * sudo 借 root（定稿 v5.5 §四「后台数据控制……一律 root 档，站长用 sudo 提权、不必 su root」；§七「站长预填 sudo …」）：
 * 终端 sudo device … / sudo sub … 跑这一条命令时由身份层（identity/layer.js sudoProof）给一个「证明」来源，
 * 这条命令里每次调账号接口都改走 POST /api/identity { action:'sudo', password | {cid, credential}, command:{ method, path, body } }
 * （服务端 api/sudo-route.js：每次验自己的凭据、不发票据、不压栈；回的就是那条接口的响应，形状不变）。
 * 下一条命令开始前清掉（setSudo(null)）。
 * @type {null | (() => Promise<any>)}
 */
let sudoVia = null;
/** 这一条命令走不走 sudo（null = 不走） @param {null | (() => Promise<any>)} via */
export function setSudo(via) { sudoVia = typeof via === 'function' ? via : null; }
/** 现在是不是 sudo 这一条命令 */
export function sudoOn() { return !!sudoVia; }

/**
 * 调一条账号接口；sudo 这一条命令时改走 POST /api/identity { action:'sudo', …证明, command:{ method, path, body } }。
 * @param {string} method @param {string} path @param {object} [body] 没有 → 不带 body
 */
function call(method, path, body) {
  if (!sudoVia) return requestJSON(method, path, body);
  return sudoVia().then(function (/** @type {any} */ proof) {
    const command = body === undefined ? { method: method, path: path } : { method: method, path: path, body: body };
    return postJSON(IDENTITY_API, Object.assign({ action: 'sudo' }, proof || {}, { command: command }));
  });
}
/** 路径参数（来源名、映射词）编码成一段 @param {string} v */
const seg = (v) => encodeURIComponent(String(v));

/**
 * v6 用户自己的通行密钥（定稿 §八「普通用户用 passwd、passkey 改自己的凭据；通行密钥自带 WebAuthn 验证」）。
 * 后端 POST /api/identity passkey-list | passkey-add-challenge | passkey-add | passkey-delete（user 档，按服务端会话的 uid，
 * 栈顶是谁就是谁的：su root 后是 root 的，救援白名单也有）。回的形状：列表 keys[]。没有改名接口（加的时候带上预填名）。
 * 每个请求带 as = 终端提示符上的 uid；服务端认定的身份对不上 → 409 identity（auth-err.js 切回真实身份），不执行。
 */
export const v6keys = Object.freeze({
  /** @returns {Promise<{s: number, j: any}>} j.keys = 自己的钥匙（每把带服务端编号 n） */
  /** @param {number} as */
  passkeyList: function (as) {
    return postJSON(IDENTITY_API, { action: 'passkey-list', as: as }).then(function (r) {
      const got = r && r.j && r.j.ok ? r.j : null;
      return got ? { s: r.s, j: { ok: true, keys: got.passkeys || [] } } : r;
    });
  },
  /** @param {number} as */
  passkeyAddChallenge: function (as) { return postJSON(IDENTITY_API, { action: 'passkey-add-challenge', as: as }); },
  /**
   * @param {any} body registerPasskey 给的注册结果 @param {string} handle challenge 里的 user.id（服务端用它对上这次 challenge） @param {number} as
   * @param {any} [proof] 自己的凭据证明（R-34：{ password } 或 { cid, credential }；救援会话不带）
   */
  passkeyAdd: function (body, handle, as, proof) { return postJSON(IDENTITY_API, Object.assign({ action: 'passkey-add' }, body, { handle: handle, as: as }, proof ? { proof: proof } : {})); },
  /** @param {number} n 服务端列表里的编号 @param {number} as @param {any} [proof] 同上 */
  passkeyDelete: function (n, as, proof) { return postJSON(IDENTITY_API, Object.assign({ action: 'passkey-delete', n: n, as: as }, proof ? { proof: proof } : {})); },
});

/** 设备会话（定稿 v5.5 §五：列表 webmaster 档、全站视图；踢出 root 档，站长经 sudo） */
export const devices = Object.freeze({
  list: function () { return call('GET', DEVICES_API); },
  /** @param {number} n 服务端列表里的编号 */
  revoke: function (n) { return call('POST', DEVICES_API + '/' + seg(n) + '/revoke'); },
  revokeAll: function () { return call('POST', DEVICES_API + '/revoke'); },
});

/** 代理订阅（终端 sub；root 档）：方法名同 account 门卫与 ProxyAdmin（动作 + 资源，API 契约 A5） */
export const proxy = Object.freeze({
  /** sub */
  listSources: function () { return call('GET', PROXY_API + '/sources'); },
  /** sub add @param {string} name @param {string} url */
  createSources: function (name, url) { return call('POST', PROXY_API + '/sources', { name: name, url: url }); },
  /** sub mv（{ name }）/ sub on、off（{ enabled }），只带一项 @param {string} name @param {{ name: string } | { enabled: boolean }} patch */
  updateSources: function (name, patch) { return call('PATCH', PROXY_API + '/sources/' + seg(name), patch); },
  /** sub rm @param {string} name */
  deleteSources: function (name) { return call('DELETE', PROXY_API + '/sources/' + seg(name)); },
  /** sub upload @param {string} name @param {string} text */
  uploadSources: function (name, text) { return call('POST', PROXY_API + '/sources/' + seg(name) + '/upload', { text: text }); },
  /** sub update：立即拉一个机场源 @param {string} name */
  refreshSources: function (name) { return call('POST', PROXY_API + '/sources/' + seg(name) + '/refresh'); },
  /** sub map ls @param {string} name */
  listNodes: function (name) { return call('GET', PROXY_API + '/sources/' + seg(name) + '/nodes'); },
  /** sub map */
  listMaps: function () { return call('GET', PROXY_API + '/maps'); },
  /** sub map <源词> [目标词]：没 code = 丢弃词 @param {string} word @param {string} [code] */
  createMaps: function (word, code) { return call('POST', PROXY_API + '/maps', code ? { word: word, code: code } : { word: word }); },
  /** sub map rm @param {string} word */
  deleteMaps: function (word) { return call('DELETE', PROXY_API + '/maps/' + seg(word)); },
  /** sub show */
  getToken: function () { return call('GET', PROXY_API + '/token'); },
  /** sub token reset */
  rotateToken: function () { return call('POST', PROXY_API + '/token/rotate'); },
  /** sub key @param {string} pubkey */
  updateKey: function (pubkey) { return call('PUT', PROXY_API + '/key', { pubkey: pubkey }); },
  /** sub fp */
  getFp: function () { return call('GET', PROXY_API + '/fp'); },
  /** sub fp <值> @param {string} value */
  updateFp: function (value) { return call('PUT', PROXY_API + '/fp', { value: value }); },
});

/** 错误码 → 文案（common.err*，同 auth/post-json.js） */
export { apiErrText as errText };
