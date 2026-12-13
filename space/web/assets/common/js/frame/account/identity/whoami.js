/**
 * @fileoverview 轻量 whoami（前后台分离设计稿 v1.4 §十一第 11 条：身份读取从终端模块拆出）：POST /api/identity {action: 'whoami'}。
 * 浏览页的顶栏（盾牌、提示符、AI 窗口登入登出标签）只 import 这一个文件，不带终端与通行密钥代码；管理页的终端（topbar/admin.js）也用它。
 *
 * 只 import auth/（check-layers 规则 3）。
 */
import { postJSON } from '../../../auth/post-json.js';

/** 接口地址 */
export const IDENTITY_API = '/api/identity';

/** 一次 whoami 的回答（信封已拆）：{ ok, user, switches } / undefined（网络错） @returns {Promise<any>} */
function ask() {
  return postJSON(IDENTITY_API, { action: 'whoami' }).then(function (r) { return r && r.j && r.j.ok ? r.j : undefined; }, function () { return undefined; });
}

/**
 * 正在路上的那一问（身份与权限变量是同一个回答）：首帧盾牌 / 提示符问 whoami、顶栏问 switches 时合成一个请求，
 * 不为同一件事发两次（问到了之后再问身份照旧发新的）。
 * @type {{p: Promise<any>, done: boolean}|null}
 */
let cur = null;
/** 发一问并记下 @returns {Promise<any>} */
function askNew() {
  const c = { p: /** @type {Promise<any>} */ (Promise.resolve()), done: false };
  c.p = ask().then(function (j) { c.done = true; return j; });
  cur = c;
  return c.p;
}

/** 当前 v6 身份：user（对象）/ null（访客）/ undefined（没问到，网络错）。有一问正在路上就跟它合用 @returns {Promise<any>} */
export function whoami() {
  const p = cur && !cur.done ? cur.p : askNew();
  return p.then(function (j) { return j ? (j.user || null) : undefined; });
}

/** 权限变量的全部名字（v6.5 权限设计稿 第 32 条，同账号 Worker access/switch-defs.js SWITCHES；单测核对两边一致） */
export const SWITCH_NAMES = Object.freeze([
  'music.playlist', 'music.artists', 'music.listen', 'ai.ask', 'ai.models', 'status.summary',
  'book.catalog', 'book.cover', 'book.read', 'curio.links', 'curio.icon',
  'daymark.list', 'daymark.collections', 'daymark.days', 'daymark.today',
]);

/**
 * whoami 回答里的 switches → 15 个变量的布尔（v6.5.5 第 37 条、D3：值 = 当前调用者能不能用；成员恒为 true，访客 = 变量的实际值）。
 * 回答里缺的变量 = false（fail closed，同服务端读不到值按关）。回答整个没有（网络错）→ undefined：调用方不改界面（入口照首帧的样子）。
 * @param {any} j @returns {Record<string, boolean>|undefined}
 */
export function switchesOf(j) {
  if (!j || typeof j !== 'object') return undefined;
  const raw = j.switches && typeof j.switches === 'object' ? j.switches : {};
  /** @type {Record<string, boolean>} */
  const out = {};
  for (const n of SWITCH_NAMES) out[n] = raw[n] === true;
  return out;
}

/**
 * 当前调用者能用哪些权限变量（POST /api/identity whoami 的 switches；D3：顶栏入口、AI、状态、余响 / 顶栏的今日一句读这里）。
 * 一页只问一次（各处共用最近那一问的回答，含 whoami() 发的那一问）；fresh = true（su / exit / lock 之后身份变了）重问——
 * 有一问正在路上就跟它合用。网络错 → undefined。
 * @param {boolean} [fresh] @returns {Promise<Record<string, boolean>|undefined>}
 */
export function switches(fresh) {
  const p = cur && (!cur.done || !fresh) ? cur.p : askNew();
  return p.then(switchesOf);
}
