/**
 * v6.5.5 权限变量的定义（v6.5 权限设计稿 第 32、34、36 条，Gray 2026-12-13）：组管人，变量管对访客开放的程度，成员管内容。
 *
 * - 变量定义在代码里（本文件）：名字 `<产品>.<变量>`、所在 manage 组、默认值、管哪几条路由、父变量。
 *   值存在账号库 account_group_switches (grp, name, value)（迁移 0015 建表并写入默认值；读写见 access/switches.js）。
 * - 默认值 = 现有行为（上线前后访客看到的不变，第 32 条）。
 * - 路由行（access/route-access.js）声明 switch: '<变量名>'；表自检核对两边一致（本文件的 routes 与路由行的 switch 一一对应）。
 * - 子变量的实际值 = 子 && 父（第 34 条 (b)）；父关时子路由一律按关处理。
 * - 变量开 = 访客能用（私密行照样过滤）；关 = 只有该 manage 组成员能用，访客 404、从不出锁卡（第 31 条）。判断只在 permits（opts.switch）。
 * - 不设变量的（第 33 条）：书库阅读进度（book-manage，D4）、写接口与私密行（只认 manage 成员）、基础路由。
 *
 * 只 import access/groups.js（纯数据 + 纯函数，不碰库）。
 */
import { PRODUCT_MANAGE_GROUPS } from './groups.js';

/**
 * @typedef {{ name: string, product: string, key: string, group: string, default: boolean, parent: string|null,
 *   routes: ReadonlyArray<string> }} SwitchDef
 *   name = `<product>.<key>`；routes = '方法 路径'（账号路由表的规范路径，主站主机）。
 */

/** @param {string} name @param {boolean} dflt @param {string|null} parent @param {string[]} routes @returns {Readonly<SwitchDef>} */
const S = (name, dflt, parent, routes) => {
  const dot = name.indexOf('.');
  const product = name.slice(0, dot);
  const group = product + '-manage';
  if (dot <= 0 || PRODUCT_MANAGE_GROUPS.indexOf(group) === -1) throw new Error('switch-defs: bad switch ' + name);
  return Object.freeze({ name, product, key: name.slice(dot + 1), group, default: dflt, parent, routes: Object.freeze(routes.slice()) });
};

/** 15 个权限变量（第 32 条的表，顺序 = 展示顺序） @type {ReadonlyArray<Readonly<SwitchDef>>} */
export const SWITCHES = Object.freeze([
  S('music.playlist', true, null, ['GET /music/api/albums', 'GET /music/api/albums/:id/cover']),
  S('music.artists', true, null, ['GET /music/api/artists', 'GET /music/api/artists/:id/avatar']),
  S('music.listen', false, 'music.playlist', ['POST /music/api/albums/:id/play', 'GET /music/api/tracks/:id/audio', 'HEAD /music/api/tracks/:id/audio']),
  S('ai.ask', false, null, ['POST /api/answers']),
  S('ai.models', false, 'ai.ask', ['GET /api/models']),
  S('status.summary', false, null, ['GET /api/status']),
  S('book.catalog', true, null, ['GET /book/api/books']),
  S('book.cover', true, 'book.catalog', ['GET /book/api/books/:id/cover']),
  S('book.read', true, 'book.catalog', ['GET /book/api/books/:id/file']),
  S('curio.links', true, null, ['GET /curio/api/categories', 'GET /curio/api/links']),
  S('curio.icon', true, 'curio.links', ['GET /curio/api/links/:id/icon']),
  S('daymark.list', true, null, ['GET /daymark/api/quotes']),
  S('daymark.collections', true, null, ['GET /daymark/api/collections']),
  S('daymark.days', true, null, ['GET /daymark/api/days']),
  S('daymark.today', true, null, ['GET /daymark/api/today']),
]);

/** 变量名 → 定义 */
export const SWITCH_BY_NAME = new Map(SWITCHES.map((s) => [s.name, s]));
/** 全部变量名 */
export const SWITCH_NAMES = Object.freeze(SWITCHES.map((s) => s.name));

/** 变量名的写法（终端 switch <组>.<变量>、RPC）：小写字母开头，`<产品>.<变量>` */
export const SWITCH_NAME_RE = /^[a-z][a-z0-9]*\.[a-z][a-z0-9]*$/;

/* 定义自检（模块加载时）：父必须先定义、同组、自己不能有父的父（只一层，第 32 条的表）；路由不重复 */
{
  const seen = new Set();
  const routes = new Set();
  for (const s of SWITCHES) {
    if (seen.has(s.name)) throw new Error('switch-defs: duplicate ' + s.name);
    if (s.parent !== null) {
      const p = SWITCH_BY_NAME.get(s.parent);
      if (!p || !seen.has(p.name) || p.group !== s.group || p.parent !== null) throw new Error('switch-defs: bad parent ' + s.parent + ' for ' + s.name);
    }
    for (const r of s.routes) {
      if (routes.has(r)) throw new Error('switch-defs: route ' + r + ' in two switches');
      routes.add(r);
    }
    seen.add(s.name);
  }
}

/**
 * 库里的原始值 → 每个变量的实际值（子 && 父，第 34 条 (b)）。缺的变量 = false（fail closed，第 36 条）。
 * @param {Readonly<Record<string, boolean>>|Map<string, boolean>} raw 变量名 → 库里的值（读到的才有）
 * @returns {Record<string, boolean>}
 */
export function effectiveSwitches(raw) {
  const get = (/** @type {string} */ n) => (raw instanceof Map ? raw.get(n) : raw && Object.prototype.hasOwnProperty.call(raw, n) ? raw[n] : undefined) === true;
  /** @type {Record<string, boolean>} */
  const out = {};
  for (const s of SWITCHES) out[s.name] = get(s.name) && (s.parent === null || get(s.parent));
  return out;
}

/** 全关（读不到值时的 fail closed 结果） @returns {Record<string, boolean>} */
export function allOff() {
  /** @type {Record<string, boolean>} */
  const out = {};
  for (const s of SWITCHES) out[s.name] = false;
  return out;
}
