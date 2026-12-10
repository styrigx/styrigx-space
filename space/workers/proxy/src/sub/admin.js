/**
 * 管理操作（RPC ProxyAdmin 调；鉴权在 account Worker：会话 / reauth）。
 * 每个改动之后自动刷新一次（由调用方 waitUntil 或直接 await）。回给 account 的只有状态，不回机场链接和节点内容；
 * 下载令牌只在 getToken（sub show）/ rotateToken（sub token reset）回原文。
 * 失败回登记码（src/errors.js：proxy.* / common.*），补充放在回答里平铺（field、limit、reason、as…）。
 */
import { NAME_RE, MAX_SOURCES, MAX_BYTES, MAX_URL, MAX_MAP_WORDS, MAX_DROP_WORDS, MAX_WORD } from './config.js';
import { getMeta, setMeta, setToken, listSources, listSourcesFull, getSourceFull, countSources, insertSource, replaceAirport, renameSource, updateFileNodes, setEnabled as dbSetEnabled, deleteSource, clearAllArmor, loadMap, findCountry, findWord, countWords, addDrop, setFlag, removeWord } from './store.js';
import { processNodes, countDropped, normWord, FP_VALUES, FP_DEFAULT } from './nodes.js';
import { busy } from './lock.js';
import { airportHost, fetchAirport } from './airport.js';
import { userAgent } from './ua.js';
import { extractProxies } from './parse.js';
import { aad, airportRules } from './pipeline.js';
import { importDbKey, seal, open } from '../lib/aes.js';
import { isX25519Recipient } from '../lib/age.js';
import { newToken, hashToken, TOKEN_AAD } from '../lib/token.js';
import { readDbKey } from '../secrets.js';

/** 失败回答：error 是登记码（src/errors.js），detail 平铺在回答里，account 门卫原样转成信封的 detail */
const fail = (error, detail) => ({ ok: false, error, ...(detail || {}) });
/** 参数不对：field = HTTP 请求里对应的字段名 @param {string} field */
const bad = (field) => fail('common.bad_params', { field });
const unavailable = () => fail('common.unavailable');
const notFound = () => fail('common.not_found');

/** 公钥只显示头尾 @param {string|null} k */
export const keyHint = (k) => (k ? k.slice(0, 10) + '…' + k.slice(-6) : '');

/** @param {any} env @param {number} [now] */
export async function status(env, now = Date.now()) {
  const pubkey = await getMeta(env, 'pubkey');
  const rows = await listSources(env);
  return {
    ok: true,
    pubkey: keyHint(pubkey),
    hasKey: !!pubkey,
    token: await tokenState(env),
    refreshing: await busy(env, now),
    sources: rows.map((r) => ({
      name: r.name, type: r.type, enabled: Number(r.enabled) === 1, host: r.type === 'airport' ? r.host : '',
      nodes: Number(r.node_count) || 0, unmatched: r.type === 'airport' ? Number(r.unmatched) || 0 : 0, ready: Number(r.ready) === 1, lastOkAt: r.last_ok_at || 0, error: r.last_error || '', gen: r.gen || 0,
    })),
  };
}

/** @param {any} env @param {unknown} pub */
export async function setKey(env, pub) {
  const k = typeof pub === 'string' ? pub.trim() : '';
  if (k.startsWith('age1pq1')) return fail('proxy.key_unsupported');
  if (!isX25519Recipient(k)) return fail('proxy.key_invalid');
  await setMeta(env, 'pubkey', k);
  await clearAllArmor(env);
  return { ok: true, pubkey: keyHint(k) };
}

/**
 * 令牌状态：none 没生成过；sealed 能用 sub show 重印；hash-only 只有哈希（封存上线前生成的，下载照常，要重印就 sub token reset 换一个）
 * @param {any} env @returns {Promise<'none'|'sealed'|'hash-only'>}
 */
async function tokenState(env) {
  if (!(await getMeta(env, 'token_hash'))) return 'none';
  return (await getMeta(env, 'token_sealed')) ? 'sealed' : 'hash-only';
}

async function dbKey(env) {
  try { return await importDbKey(await readDbKey(env)); } catch (e) { return null; }
}

/** 换下载令牌（sub token reset）：旧令牌的所有链接立即失效；回新令牌原文 @param {any} env */
export async function rotateToken(env) {
  const key = await dbKey(env);
  if (!key) return unavailable();
  const t = newToken();
  await setToken(env, await hashToken(t), await seal(key, TOKEN_AAD, t));
  return { ok: true, token: t };
}

/** 重印令牌（sub show）：解封存的原文；没生成过 no-token，只有哈希 token-unsealed @param {any} env */
export async function showToken(env) {
  const state = await tokenState(env);
  if (state === 'none') return fail('proxy.token_missing');
  if (state === 'hash-only') return fail('proxy.token_unsealed');
  const key = await dbKey(env);
  if (!key) return unavailable();
  try {
    return { ok: true, token: await open(key, TOKEN_AAD, await getMeta(env, 'token_sealed') || '') };
  } catch (e) {
    return unavailable();
  }
}

/**
 * 加机场 / 同名改链接。改链接先试拉（设计稿 v1.10 §5）：新链接只在内存里拉一次、抽 proxies（同刷新的超时、体积、每源上限），
 * 成功才一条语句换链接和节点，回 id 给调用方只为这个源重出成品（不再重拉）；失败什么都不换、不写 last_error，回 { ok:false, error, kept:true }。
 * @param {any} env @param {unknown} name @param {unknown} url @param {number} [now] @param {typeof fetch} [fetchFn]
 */
export async function addAirport(env, name, url, now = Date.now(), fetchFn = fetch) {
  if (typeof name !== 'string' || !NAME_RE.test(name)) return bad('name');
  if (typeof url !== 'string' || url.length > MAX_URL) return bad('url');
  const host = airportHost(url);
  if (!host) return bad('url');
  const key = await dbKey(env);
  if (!key) return unavailable();
  const old = await getSourceFull(env, name);
  if (old && old.type !== 'airport') return bad('name');
  if (old) {
    const got = await fetchAirport(url.trim(), await userAgent(env, now, fetchFn), fetchFn);
    if (!got.ok) return fail('proxy.fetch_failed', { reason: got.reason, kept: true, oldHost: old.host || '', host });
    const ex = extractProxies(got.text, { links: true });
    if (!ex.ok) return fail('proxy.fetch_failed', { reason: ex.reason, kept: true, oldHost: old.host || '', host });
    await replaceAirport(env, old.id, host, await seal(key, aad(old.id, 'url'), url.trim()),
      await seal(key, aad(old.id, 'nodes'), JSON.stringify(ex.proxies)), ex.proxies.length, now);
    return { ok: true, updated: true, oldHost: old.host || '', host, nodes: ex.proxies.length, id: old.id };
  }
  if ((await countSources(env)) >= MAX_SOURCES) return fail('proxy.limit_reached', { limit: MAX_SOURCES });
  const id = crypto.randomUUID();
  await insertSource(env, { id, name, type: 'airport', host, url_enc: await seal(key, aad(id, 'url'), url.trim()), created_at: now });
  return { ok: true, updated: false, host };
}

/** 上传文件 / 同名覆盖：只抽 proxies，原文不落库 @param {any} env @param {unknown} name @param {unknown} text @param {number} [now] */
export async function upload(env, name, text, now = Date.now()) {
  if (typeof name !== 'string' || !NAME_RE.test(name)) return bad('name');
  if (typeof text !== 'string' || !text) return bad('text');
  if (new TextEncoder().encode(text).length > MAX_BYTES) return fail('common.too_large');
  const ex = extractProxies(text);
  if (!ex.ok) return fail('proxy.file_invalid', { reason: ex.reason });
  const key = await dbKey(env);
  if (!key) return unavailable();
  const old = await getSourceFull(env, name);
  if (old && old.type !== 'file') return bad('name');
  const json = JSON.stringify(ex.proxies);
  if (old) {
    await updateFileNodes(env, old.id, await seal(key, aad(old.id, 'nodes'), json), ex.proxies.length, now);
    return { ok: true, updated: true, nodes: ex.proxies.length };
  }
  if ((await countSources(env)) >= MAX_SOURCES) return fail('proxy.limit_reached', { limit: MAX_SOURCES });
  const id = crypto.randomUUID();
  await insertSource(env, { id, name, type: 'file', last_nodes_enc: await seal(key, aad(id, 'nodes'), json), node_count: ex.proxies.length, last_ok_at: now, created_at: now });
  return { ok: true, updated: false, nodes: ex.proxies.length };
}

/** @param {any} env @param {unknown} name @param {boolean} on */
export async function setEnabled(env, name, on) {
  if (typeof name !== 'string' || !NAME_RE.test(name)) return bad('name');
  return (await dbSetEnabled(env, name, !!on)) ? { ok: true } : notFound();
}

/** @param {any} env @param {unknown} name */
export async function remove(env, name) {
  if (typeof name !== 'string' || !NAME_RE.test(name)) return bad('name');
  return (await deleteSource(env, name)) ? { ok: true } : notFound();
}

/** 改名（sub mv）：只改名、不刷新；新名已存在 exists、旧名不存在 not-found、新旧相同不动作 @param {any} env @param {unknown} from @param {unknown} to */
export async function rename(env, from, to) {
  if (typeof from !== 'string' || !NAME_RE.test(from) || typeof to !== 'string' || !NAME_RE.test(to)) return bad('name');
  if (from === to) return { ok: true, same: true };
  if (!(await getSourceFull(env, from))) return notFound();
  if (await getSourceFull(env, to)) return fail('proxy.conflict');
  return (await renameSource(env, from, to)) ? { ok: true } : fail('proxy.conflict');
}

/* ---- 节点处理（设计稿 v1.13）：sub map / sub fp / sub update ---- */

/** 源词：去首尾空白、小写，1–32 字符，不能是 rm、ls @param {unknown} w */
function word(w) {
  const v = normWord(w);
  return v && v.length <= MAX_WORD && v !== 'rm' && v !== 'ls' ? v : '';
}

/** 开着的机场源的原始节点（解密 last_nodes_enc） @param {any} env @param {CryptoKey} key */
async function airportNodes(env, key) {
  const out = [];
  for (const r of await listSourcesFull(env)) {
    if (r.type !== 'airport' || Number(r.enabled) !== 1 || !r.last_nodes_enc) continue;
    try { out.push({ row: r, proxies: JSON.parse(await open(key, aad(r.id, 'nodes'), r.last_nodes_enc)) }); } catch (e) { /* 坏行跳过 */ }
  }
  return out;
}

/** sub map：全部映射词（按顺序，带国旗）和丢弃词 @param {any} env */
export async function mapList(env) {
  const m = await loadMap(env);
  return { ok: true, flags: m.flags.map((f) => ({ word: f.word, code: f.code, flag: f.flag })), drop: m.drop };
}

/**
 * sub map <源词> [目标词]：没目标 = 丢弃词（回会丢掉的节点数）；有目标 = 映射词（两位或三位国家码，存两位；已是映射词即改目标）。
 * 源词两张表合起来唯一：已是丢弃词又给目标、已是映射词又不给目标 → exists（带现在的归属）。
 * @param {any} env @param {unknown} w @param {unknown} [code]
 */
export async function mapSet(env, w, code) {
  const v = word(w);
  if (!v) return bad('word');
  const now = await findWord(env, v);
  if (code === undefined || code === null || code === '') {
    if (now === 'drop') return fail('proxy.conflict', { as: 'drop' });
    if (now) return fail('proxy.conflict', { as: now.code, flag: now.flag });
    if ((await countWords(env, 'map_drop')) >= MAX_DROP_WORDS) return fail('proxy.limit_reached', { limit: MAX_DROP_WORDS });
    const key = await dbKey(env);
    if (!key) return unavailable();
    const old = (await loadMap(env)).drop;
    let dropped = 0;
    for (const a of await airportNodes(env, key)) dropped += countDropped(a.proxies, v, old);
    await addDrop(env, v);
    return { ok: true, word: v, drop: true, dropped };
  }
  if (typeof code !== 'string' || !/^[A-Za-z]{2,3}$/.test(code)) return bad('code');
  const c = await findCountry(env, code);
  if (!c) return bad('code');
  if (now === 'drop') return fail('proxy.conflict', { as: 'drop' });
  if (!now && (await countWords(env, 'map_flag')) >= MAX_MAP_WORDS) return fail('proxy.limit_reached', { limit: MAX_MAP_WORDS });
  await setFlag(env, v, c.a2);
  return { ok: true, word: v, code: c.a2, flag: c.flag, changed: !!now };
}

/** sub map rm <源词> @param {any} env @param {unknown} w */
export async function mapRm(env, w) {
  const v = word(w);
  if (!v) return bad('word');
  return (await removeWord(env, v)) ? { ok: true, word: v } : notFound();
}

/** sub map ls <源名>：该机场源没加上国旗的节点原名（只回名字） @param {any} env @param {unknown} name */
export async function mapLs(env, name) {
  if (typeof name !== 'string' || !NAME_RE.test(name)) return bad('name');
  const row = await getSourceFull(env, name);
  if (!row) return notFound();
  if (row.type !== 'airport') return bad('name');
  if (!row.last_nodes_enc) return { ok: true, names: [] };
  const key = await dbKey(env);
  if (!key) return unavailable();
  let proxies;
  try { proxies = JSON.parse(await open(key, aad(row.id, 'nodes'), row.last_nodes_enc)); } catch (e) { return unavailable(); }
  return { ok: true, names: processNodes(proxies, await airportRules(env)).unmatched };
}

/** sub fp [值]：没值回当前；有值校验后保存 @param {any} env @param {unknown} [value] */
export async function fp(env, value) {
  if (value === undefined || value === null || value === '') return { ok: true, fp: (await getMeta(env, 'fp')) || FP_DEFAULT };
  const v = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (FP_VALUES.indexOf(v) < 0) return bad('value');
  await setMeta(env, 'fp', v);
  return { ok: true, fp: v, changed: true };
}

/** sub update <源名>：只机场源；off 的源报 off；回 id 给调用方只拉这一个 @param {any} env @param {unknown} name */
export async function update(env, name) {
  if (typeof name !== 'string' || !NAME_RE.test(name)) return bad('name');
  const row = await getSourceFull(env, name);
  if (!row) return notFound();
  if (row.type !== 'airport') return bad('name');
  if (Number(row.enabled) !== 1) return fail('proxy.source_disabled');
  return { ok: true, id: row.id };
}
