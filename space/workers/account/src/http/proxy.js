/**
 * 代理订阅管理（终端 sub 指令 v3.1）：/proxy/api/<资源>（API 契约 A2：原 POST /api/account/proxy { action } 拆成资源路径，
 * Gray 2026-12-04 定挂 /proxy/api/，同 atlas 产品 /<产品>/api/ 的写法）。本 Worker 只做门卫：v6 会话、路由档 root（permits 判过；
 * sudo 借来的 root 也算；没有 → 401），然后经服务绑定 PROXY 调 styrigx-proxy 的命名入口 ProxyAdmin。
 * 本 Worker 不绑代理订阅的 D1、不绑 SGX_PROXY_DB_KEY，也不留任何订阅数据。
 *
 * | 方法与路径                                  | 终端          | ProxyAdmin        |
 * |---------------------------------------------|---------------|-------------------|
 * | GET    /proxy/api/sources                    | sub status    | status            | 公钥头尾、令牌状态 none | sealed | hash-only、各源
 * | POST   /proxy/api/sources { name, url }      | sub add       | addAirport        | 加机场 / 同名改链接（先试拉，回新旧域名，不回链接）
 * | PATCH  /proxy/api/sources/:name { name }     | sub mv        | rename            | 改名，不刷新
 * | PATCH  /proxy/api/sources/:name { enabled }  | sub on / off  | setEnabled        |
 * | DELETE /proxy/api/sources/:name              | sub rm        | remove            |
 * | POST   …/sources/:name/upload { text }       | sub upload    | upload            | 上传文件 / 同名覆盖（只抽 proxies）
 * | POST   …/sources/:name/refresh               | sub update    | update            | 立即拉这一个机场源（v1.13）
 * | GET    …/sources/:name/nodes                 | sub map ls    | mapLs             | 该源没加上国旗的节点原名
 * | GET    /proxy/api/mappings                   | sub map       | map               | 映射词与丢弃词
 * | POST   /proxy/api/mappings { word, code? }   | sub map set   | mapSet            | 没 code 加丢弃词，有 code 加 / 改映射
 * | DELETE /proxy/api/mappings/:word             | sub map rm    | mapRm             |
 * | GET    /proxy/api/subscriptions              | sub show      | showToken         | 令牌原文 + base（服务端封存，随时可重印）；下载地址 = base + 令牌 + '/' + 来源名
 * | POST   /proxy/api/subscriptions/rotate       | sub token     | rotateToken       | 换新令牌（旧链接全部失效）+ base
 * | POST   /proxy/api/keys { pubkey }            | sub key       | setKey            | 换公钥（只收 age1… X25519），自动重加密
 * | GET    /proxy/api/fingerprints               | sub fp        | fp()              |
 * | POST   /proxy/api/fingerprints { value }     | sub fp <值>   | fp(value)         |
 *
 * 改动类都在 ProxyAdmin 里自动刷新一次，回的结果里带 refresh。成功：data = ProxyAdmin 的回答去掉 ok；
 * 失败按 PROXY_ERRORS 换成登记过的码，其余业务拒绝一律 proxy.rejected + detail.reason（SGX-API-001 §4.5 不拼接码；
 * ProxyAdmin 自己的码与方法名 A5 再改）。
 * 读以外的都在身份审计记 sub <子命令> [源名]（不记链接、文件、公钥、令牌）。
 */
import { ok, fail } from '../lib/http.js';
import { enter, guarded, clientAddress, auditActor } from './_request.js';
import { writeUserAudit } from '../users/audit.js';
import { dbReady } from '../lib/db.js';

export const SUB_BASE = 'https://proxy.styrigx.com/s/';
const MAX_TEXT = 2 * 1024 * 1024;

/** ProxyAdmin 的失败码 → 本 Worker 登记的码（src/errors.js）；没列的是业务拒绝 → proxy.rejected，原因词放 detail.reason */
const PROXY_ERRORS = Object.freeze({ busy: 'common.busy', config: 'common.unavailable', internal: 'common.internal', 'not-found': 'common.not_found', exists: 'proxy.conflict' });

/** @param {any} env */
const proxyReady = (env) => !!(env && env.PROXY && typeof env.PROXY.status === 'function');

/** @param {unknown} v @param {number} max */
const str = (v, max) => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null);

/** 路径参数（:name、:word）：解码后再按长度收 @param {any} context @param {string} k @param {number} max */
function param(context, k, max) {
  const raw = context.params && typeof context.params[k] === 'string' ? context.params[k] : '';
  try { return str(decodeURIComponent(raw), max); } catch (e) { return null; }
}

/** ProxyAdmin 的回答 → 信封 @param {any} r */
function proxyResponse(r) {
  const { ok: done, error, ...rest } = r;
  if (done) return ok(rest);
  if (Object.prototype.hasOwnProperty.call(PROXY_ERRORS, error)) {
    return fail(PROXY_ERRORS[/** @type {keyof typeof PROXY_ERRORS} */ (error)], Object.keys(rest).length ? rest : undefined);
  }
  return fail('proxy.rejected', { ...rest, reason: typeof error === 'string' && error ? error : 'unknown' });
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

const bad = () => fail('common.bad_params');
/** @param {any} r */
const withBase = (r) => (r && r.ok ? { ...r, base: SUB_BASE } : r);

/** GET /proxy/api/sources */
export const status = handler(false, (P) => ({ call: () => P.status() }));

/** POST /proxy/api/sources { name, url } */
export const addSource = handler(true, (P, b) => {
  const name = str(b.name, 32); const url = str(b.url, 2048);
  if (!name || !url) return bad();
  return { call: () => P.addAirport(name, url), audit: 'add ' + name };
});

/** PATCH /proxy/api/sources/:name { name }（改名）或 { enabled }（开关），二者只能给一个 */
export const updateSource = handler(true, (P, b, c) => {
  const from = param(c, 'name', 32);
  const hasName = b.name !== undefined; const hasEnabled = b.enabled !== undefined;
  if (!from || hasName === hasEnabled) return bad();
  if (hasName) {
    const to = str(b.name, 32);
    if (!to) return bad();
    return { call: () => P.rename(from, to), audit: 'mv ' + from + ' ' + to };
  }
  if (typeof b.enabled !== 'boolean') return bad();
  return { call: () => P.setEnabled(from, b.enabled), audit: (b.enabled ? 'on ' : 'off ') + from };
});

/** DELETE /proxy/api/sources/:name */
export const deleteSource = handler(true, (P, b, c) => {
  const name = param(c, 'name', 32);
  if (!name) return bad();
  return { call: () => P.remove(name), audit: 'rm ' + name };
});

/** POST /proxy/api/sources/:name/upload { text } */
export const uploadSource = handler(true, (P, b, c) => {
  const name = param(c, 'name', 32); const text = str(b.text, MAX_TEXT);
  if (!name || !text) return bad();
  return { call: () => P.upload(name, text), audit: 'upload ' + name };
});

/** POST /proxy/api/sources/:name/refresh */
export const refreshSource = handler(true, (P, b, c) => {
  const name = param(c, 'name', 32);
  if (!name) return bad();
  return { call: () => P.update(name), audit: 'update ' + name };
});

/** GET /proxy/api/sources/:name/nodes */
export const sourceNodes = handler(false, (P, b, c) => {
  const name = param(c, 'name', 32);
  if (!name) return bad();
  return { call: () => P.mapLs(name) };
});

/** GET /proxy/api/mappings */
export const mappings = handler(false, (P) => ({ call: () => P.map() }));

/** POST /proxy/api/mappings { word, code? }：没 code 加丢弃词，有 code 加 / 改映射 */
export const setMapping = handler(true, (P, b) => {
  const word = str(b.word, 64);
  const given = b.code !== undefined && b.code !== null && b.code !== '';
  const code = given ? str(b.code, 3) : undefined;
  if (!word || (given && !code)) return bad();
  return { call: () => P.mapSet(word, code), audit: 'map_set' };
});

/** DELETE /proxy/api/mappings/:word */
export const deleteMapping = handler(true, (P, b, c) => {
  const word = param(c, 'word', 64);
  if (!word) return bad();
  return { call: () => P.mapRm(word), audit: 'map_rm' };
});

/** GET /proxy/api/subscriptions */
export const subscription = handler(false, (P) => ({ call: async () => withBase(await P.showToken()), audit: 'show' }));

/** POST /proxy/api/subscriptions/rotate */
export const rotateSubscription = handler(true, (P) => ({ call: async () => withBase(await P.rotateToken()), audit: 'token' }));

/** POST /proxy/api/keys { pubkey } */
export const setKey = handler(true, (P, b) => {
  const k = str(b.pubkey, 200);
  if (!k) return bad();
  return { call: () => P.setKey(k), audit: 'key' };
});

/** GET /proxy/api/fingerprints */
export const fingerprint = handler(false, (P) => ({ call: () => P.fp(undefined) }));

/** POST /proxy/api/fingerprints { value } */
export const setFingerprint = handler(true, (P, b) => {
  const value = str(b.value, 16);
  if (!value) return bad();
  return { call: () => P.fp(value), audit: 'fp' };
});
