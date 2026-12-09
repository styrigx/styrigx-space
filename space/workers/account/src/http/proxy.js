/**
 * 代理订阅管理（终端 sub）：/proxy/api/<资源>（API 契约 A2 拆资源路径，A5 资源词对齐 sub 与代理订阅设计稿 v1.14 §7、§8）。
 * 本 Worker 只做门卫：v6 会话、路由档 root（permits 判过；sudo 借来的 root 也算；没有 → 401），然后经服务绑定 PROXY 调
 * styrigx-proxy 的命名入口 ProxyAdmin。本 Worker 不绑代理订阅的 D1、不绑 SGX_PROXY_DB_KEY，也不留任何订阅数据。
 *
 * | 方法与路径                                  | 终端             | ProxyAdmin      |
 * |---------------------------------------------|------------------|-----------------|
 * | GET    /proxy/api/sources                    | sub              | listSources     | 公钥头尾、令牌状态 none | sealed | hash-only、各源
 * | POST   /proxy/api/sources { name, url }      | sub add          | createSources   | 加机场 / 同名改链接（先试拉，回新旧域名，不回链接）
 * | PATCH  /proxy/api/sources/:name { name }     | sub mv           | updateSources   | 改名，不刷新
 * | PATCH  /proxy/api/sources/:name { enabled }  | sub on / off     | updateSources   |
 * | DELETE /proxy/api/sources/:name              | sub rm           | deleteSources   |
 * | POST   …/sources/:name/upload { text }       | sub upload       | uploadSources   | 上传文件 / 同名覆盖（只抽 proxies）
 * | POST   …/sources/:name/refresh               | sub update       | refreshSources  | 立即拉这一个机场源
 * | GET    …/sources/:name/nodes                 | sub map ls       | listNodes       | 该源没加上国旗的节点原名
 * | GET    /proxy/api/maps                       | sub map          | listMaps        | 映射词与丢弃词
 * | POST   /proxy/api/maps { word, code? }       | sub map <词> [码] | createMaps     | 没 code 加丢弃词，有 code 加 / 改映射
 * | DELETE /proxy/api/maps/:word                 | sub map rm       | deleteMaps      |
 * | GET    /proxy/api/token                      | sub show         | getToken        | 令牌原文 + base（服务端封存，随时可重印）；下载地址 = base + 令牌 + '/' + 来源名
 * | POST   /proxy/api/token/rotate               | sub token reset  | rotateToken     | 换新令牌（旧链接全部失效）+ base
 * | PUT    /proxy/api/key { pubkey }             | sub key          | updateKey       | 换公钥（只收 age1… X25519），自动重加密
 * | GET    /proxy/api/fp                         | sub fp           | getFp           |
 * | PUT    /proxy/api/fp { value }               | sub fp <值>      | updateFp        |
 *
 * 改动类都在 ProxyAdmin 里自动刷新一次，回的结果里带 refresh。成功：data = ProxyAdmin 的回答去掉 ok；
 * 失败：ProxyAdmin 回的 error 就是登记码（proxy.* / common.*，本 Worker src/errors.js 登记同一组），其余字段原样放进 detail。
 * 本层自己的参数检查回 common.bad_params + detail.field。
 * 读以外的都在身份审计记 sub <子命令> [源名]（不记链接、文件、公钥、令牌）。
 */
import { ok, fail } from '../lib/http.js';
import { enter, guarded, clientAddress, auditActor } from './_request.js';
import { writeUserAudit } from '../users/audit.js';
import { dbReady } from '../lib/db.js';

export const SUB_BASE = 'https://proxy.styrigx.com/s/';
const MAX_TEXT = 2 * 1024 * 1024;

/** @param {any} env */
const proxyReady = (env) => !!(env && env.PROXY && typeof env.PROXY.listSources === 'function');

/** @param {unknown} v @param {number} max */
const str = (v, max) => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null);

/** 路径参数（:name、:word）：解码后再按长度收 @param {any} context @param {string} k @param {number} max */
function param(context, k, max) {
  const raw = context.params && typeof context.params[k] === 'string' ? context.params[k] : '';
  try { return str(decodeURIComponent(raw), max); } catch (e) { return null; }
}

/** ProxyAdmin 的回答 → 信封：失败的 error 是登记码，其余字段进 detail @param {any} r */
function proxyResponse(r) {
  const { ok: done, error, ...rest } = r;
  if (done) return ok(rest);
  return fail(typeof error === 'string' ? error : 'common.upstream', Object.keys(rest).length ? rest : undefined);
}

/**
 * 一条管理接口：进门（v6 root）→ 参数 → 调 ProxyAdmin → 审计 → 信封。
 * @param {boolean} write 写请求（同源、读 body）
 * @param {(P:any, body:Record<string, any>, context:any) => ({call: () => Promise<any>, audit?: string}|Response)} plan
 *   参数不对回 Response（400）；audit 有值就在身份审计记 sub <audit>
 */
function handler(write, plan) {
  return guarded(async function (context) {
    const { request, env } = context;
    const e = await enter(context, write);
    if (!e.ok) return e.response;
    if (!dbReady(env)) return fail('common.internal');
    if (!proxyReady(env)) return fail('common.unavailable');
    const p = plan(env.PROXY, e.body, context);
    if (p instanceof Response) return p;
    let r;
    try { r = await p.call(); } catch (err) { return fail('common.upstream'); }
    if (!r || typeof r !== 'object') return fail('common.upstream');
    if (p.audit) {
      const who = auditActor(e.v);
      await writeUserAudit(env, { uid: who.uid, command: 'sub ' + p.audit + who.suffix, ok: r.ok === true, ip: clientAddress(request) });
    }
    return proxyResponse(r);
  });
}

/** 参数不对：field = 请求里对应的字段名（路径参数也按名字给） @param {string} field */
const bad = (field) => fail('common.bad_params', { field });
/** @param {any} r */
const withBase = (r) => (r && r.ok ? { ...r, base: SUB_BASE } : r);

/** GET /proxy/api/sources（sub） */
export const listSources = handler(false, (P) => ({ call: () => P.listSources() }));

/** POST /proxy/api/sources { name, url }（sub add） */
export const createSources = handler(true, (P, b) => {
  const name = str(b.name, 32); const url = str(b.url, 2048);
  if (!name) return bad('name');
  if (!url) return bad('url');
  return { call: () => P.createSources(name, url), audit: 'add ' + name };
});

/** PATCH /proxy/api/sources/:name { name }（sub mv）或 { enabled }（sub on / off），二者只能给一个 */
export const updateSources = handler(true, (P, b, c) => {
  const from = param(c, 'name', 32);
  if (!from) return bad('name');
  const hasName = b.name !== undefined; const hasEnabled = b.enabled !== undefined;
  if (hasName === hasEnabled) return bad(hasName ? 'enabled' : 'name');
  if (hasName) {
    const to = str(b.name, 32);
    if (!to) return bad('name');
    return { call: () => P.updateSources(from, { name: to }), audit: 'mv ' + from + ' ' + to };
  }
  if (typeof b.enabled !== 'boolean') return bad('enabled');
  return { call: () => P.updateSources(from, { enabled: b.enabled }), audit: (b.enabled ? 'on ' : 'off ') + from };
});

/** DELETE /proxy/api/sources/:name（sub rm） */
export const deleteSources = handler(true, (P, b, c) => {
  const name = param(c, 'name', 32);
  if (!name) return bad('name');
  return { call: () => P.deleteSources(name), audit: 'rm ' + name };
});

/** POST /proxy/api/sources/:name/upload { text }（sub upload） */
export const uploadSources = handler(true, (P, b, c) => {
  const name = param(c, 'name', 32); const text = str(b.text, MAX_TEXT);
  if (!name) return bad('name');
  if (!text) return bad('text');
  return { call: () => P.uploadSources(name, text), audit: 'upload ' + name };
});

/** POST /proxy/api/sources/:name/refresh（sub update） */
export const refreshSources = handler(true, (P, b, c) => {
  const name = param(c, 'name', 32);
  if (!name) return bad('name');
  return { call: () => P.refreshSources(name), audit: 'update ' + name };
});

/** GET /proxy/api/sources/:name/nodes（sub map ls） */
export const listNodes = handler(false, (P, b, c) => {
  const name = param(c, 'name', 32);
  if (!name) return bad('name');
  return { call: () => P.listNodes(name) };
});

/** GET /proxy/api/maps（sub map） */
export const listMaps = handler(false, (P) => ({ call: () => P.listMaps() }));

/** POST /proxy/api/maps { word, code? }（sub map <源词> [目标词]）：没 code 加丢弃词，有 code 加 / 改映射 */
export const createMaps = handler(true, (P, b) => {
  const word = str(b.word, 64);
  const given = b.code !== undefined && b.code !== null && b.code !== '';
  const code = given ? str(b.code, 3) : undefined;
  if (!word) return bad('word');
  if (given && !code) return bad('code');
  return { call: () => P.createMaps(word, code), audit: 'map_set' };
});

/** DELETE /proxy/api/maps/:word（sub map rm） */
export const deleteMaps = handler(true, (P, b, c) => {
  const word = param(c, 'word', 64);
  if (!word) return bad('word');
  return { call: () => P.deleteMaps(word), audit: 'map_rm' };
});

/** GET /proxy/api/token（sub show） */
export const getToken = handler(false, (P) => ({ call: async () => withBase(await P.getToken()), audit: 'show' }));

/** POST /proxy/api/token/rotate（sub token reset） */
export const rotateToken = handler(true, (P) => ({ call: async () => withBase(await P.rotateToken()), audit: 'token' }));

/** PUT /proxy/api/key { pubkey }（sub key） */
export const updateKey = handler(true, (P, b) => {
  const k = str(b.pubkey, 200);
  if (!k) return bad('pubkey');
  return { call: () => P.updateKey(k), audit: 'key' };
});

/** GET /proxy/api/fp（sub fp） */
export const getFp = handler(false, (P) => ({ call: () => P.getFp() }));

/** PUT /proxy/api/fp { value }（sub fp <值>） */
export const updateFp = handler(true, (P, b) => {
  const value = str(b.value, 16);
  if (!value) return bad('value');
  return { call: () => P.updateFp(value), audit: 'fp' };
});
