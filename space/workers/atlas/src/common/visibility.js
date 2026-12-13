/**
 * @fileoverview atlas 公用：私密行与管理权限的统一做法（组权限重设计 v1.1 §八，Gray 2026-11-20 23:59 认可）。
 *
 * 组仍是唯一的权限单位，判断仍只在账号 Worker 的 permits()；本文件不比组，只问两档、回 404：
 * - visibility(context) → { showPrivate, canManage }：分别按 action 'private'、'manage' 问（v6.5.5 第 30 条起两档都 = `<产品>-manage`：私密行只认 manage 成员），
 *   问 v6（账号 Worker 路由表按行上的 product 推组名）。产品取 context.data.route（app.js / index.js 命中的本 Worker 路由行）的 product，
 *   不另传；没有命中行 / 行上没有 product / 没有问 v6 的函数（context.data.ask）→ 两样都 false（fail closed）。
 *   奇趣、日刻、音乐的公开读接口都只调它（取代原来 curio / daymark 两份 _auth.js 里重复的 readAccess：
 *   原来只问一次 private，结果同时当 showPrivate 和 canWrite；两档仍分开问，路由表可以让它们不同）。
 * - 权限变量（v6.5.5 第 31、36 条：访客能不能用某个读接口）不在这里：common/switch.js（守卫 + /me 的变量）。/me 的形状 {manage, <变量>: bool}（第 37 条）。
 * - canManage(context)：只问 'manage' 一档（已接入前后台分离的产品用：日刻 U1、奇趣 U2，v1.4 §四，该产品 manage 组成员读全部，v6.5.4 第 25 条）。
 * - canSeePrivate(context)：只问 'private' 一档（附件：照片、图标，每张图一个请求，不多问一次 manage；奇趣图标按 use 规则判「对外不可见」后才问）。
 * - privateNotFound(context, isPrivate, respond)：附件「看不到就 404」，同不存在（不让人探出私密条目在不在）；各产品列表的私密过滤写在自己的 SQL 里。
 *
 * 响应字段叫 canManage（v1.1 §八「不再用 write 这个词」，旧名 canWrite 不留别名）。
 *
 * 叶子模块：不 import 任何东西（问 v6 的函数由各产品的 app 放进 context.data.ask，同一个请求每个 action 最多问一次）。
 */

/** 看不到、也管不了 */
export const NO_VISIBILITY = Object.freeze({ showPrivate: false, canManage: false });

/** @param {any} context @returns {{product: string, ask: Function}|null} */
function asker(context) {
  const d = context && context.data;
  const route = d && d.route;
  const product = route && typeof route.product === 'string' ? route.product : '';
  if (!product || typeof d.ask !== 'function') return null;
  return { product, ask: d.ask };
}

/** @param {any} v */
function allowed(v) {
  return !!(v && v.allowed === true);
}

/**
 * 公开读接口的两个布尔：showPrivate（私密行，action 'private'）、canManage（管理入口提示，action 'manage'）；v6.5.5 起两档都 = `<产品>-manage`。
 * 两档分开问（v6.5.5 第 29 条：没有 manage ⊇ use 了，组名由账号路由表推）。永不抛错。
 * @param {any} context
 * @returns {Promise<{showPrivate: boolean, canManage: boolean}>}
 */
export async function visibility(context) {
  const a = asker(context);
  if (!a) return NO_VISIBILITY;
  try {
    const [p, m] = await Promise.all([a.ask(context, 'private'), a.ask(context, 'manage')]);
    return { showPrivate: allowed(p), canManage: allowed(m) };
  } catch (e) {
    return NO_VISIBILITY;
  }
}

/**
 * 只问私密那一档（附件用：照片、图标）。永不抛错。
 * @param {any} context @returns {Promise<boolean>}
 */
export async function canSeePrivate(context) {
  const a = asker(context);
  if (!a) return false;
  try {
    return allowed(await a.ask(context, 'private'));
  } catch (e) {
    return false;
  }
}

/**
 * 只问管理那一档（action 'manage' = `<产品>-manage`）。已接入前后台分离的产品（日刻、奇趣，v1.4 §四）读接口只分两种状态：
 * 是该产品 manage 组成员（能管，v6.5.4 第 25 条）就回全部，否则只回对外可见的。永不抛错。
 * @param {any} context @returns {Promise<boolean>}
 */
export async function canManage(context) {
  const a = asker(context);
  if (!a) return false;
  try {
    return allowed(await a.ask(context, 'manage'));
  } catch (e) {
    return false;
  }
}

/**
 * 附件「看不到就 404」：这一条是私密的、而这个请求看不到私密 → 404 响应；否则 null（接着往下走）。
 * 只在私密时才问 v6（公开条目不多问一次）。
 * respond：产品自己的 404（信封 common.not_found），要和「不存在」那条回答一模一样。
 * @param {any} context @param {boolean} isPrivate @param {() => Response} respond
 * @returns {Promise<Response|null>}
 */
export async function privateNotFound(context, isPrivate, respond) {
  if (!isPrivate) return null;
  if (await canSeePrivate(context)) return null;
  return respond();
}
