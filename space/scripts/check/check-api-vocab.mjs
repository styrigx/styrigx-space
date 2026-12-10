#!/usr/bin/env node
/**
 * @fileoverview 词表对账（SGX-API-001 §2、SGX-API-002、ADR-0009）。CI 用 --strict 拦截（A7 起）。
 *
 * 读 docs/architecture/api-vocabulary.md 第 2–5 节的表（域、动作、资源、CLI 保留命令族），对照：
 *  1. 路径：account 的 ROUTE_ACCESS 里每条 `/api/` 路径，`api/` 后面的每一段（参数段除外）是本域已定的资源或已登记的动作；
 *     写法是小写加连字符；不许有 `admin`、`private` 权限段，不许用产品名当前缀（`music-cover`）。
 *  2. RPC：space/workers/<模块>/src/ 下继承 WorkerEntrypoint 的类，每个公开方法名是 `动作 + 资源` 的 camelCase，
 *     动作已登记、资源是该模块所辖域里已定的资源（`fetch` 不算）；方法名正好是本模块的已定单例资源词（第 4 节「现行路径」写了「单例」的行）算读取。
 *  3. CLI：space/web/assets/common/js/frame/term/cmds/ 下每条命令（`name: '<命令>'`）是第 5 节登记的命令（身份命令、终端命令），或是已定的资源词。
 *  4. `/api/identity` 的 action 值都在保留命令族的 action 列里。
 * --strict 时任一条有报告即 exit 1。
 *
 * 用法：node space/scripts/check/check-api-vocab.mjs [--root <仓库根>] [--strict] [--json]
 * 规则函数导出给 tests/space/ui/build/check-api-vocab.test.mjs 用。
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const VOCAB_FILE = 'docs/architecture/api-vocabulary.md';
/** atlas 是五个产品域的宿主 */
export const HOSTS = Object.freeze({ atlas: Object.freeze(['book', 'curio', 'daymark', 'games', 'music']) });
/** 权限不进路径（SGX-API-001 §3） */
export const PERMISSION_SEGMENTS = Object.freeze(['admin', 'private']);

/** 一节里的表格行（去掉表头和分隔行），每行是去掉首尾竖线的单元格数组 */
export function tableRows(md, headingPrefix) {
  const lines = md.split('\n');
  const start = lines.findIndex((l) => l.startsWith('## ') && l.slice(3).startsWith(headingPrefix));
  if (start < 0) return [];
  const rows = [];
  for (let i = start + 1; i < lines.length && !lines[i].startsWith('## '); i++) {
    const l = lines[i].trim();
    if (!l.startsWith('|')) continue;
    const cells = l.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
    if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
    rows.push(cells);
  }
  return rows.slice(1);
}

/** 单元格里反引号括起来的词 */
export const ticks = (cell) => [...String(cell || '').matchAll(/`([^`]+)`/g)].map((m) => m[1]);

/**
 * 读词表。
 * @param {string} root
 * @returns {{ domains: string[], hosts: Record<string,string>, actions: string[], resources: Record<string,string[]>, pending: Record<string,string[]>, reserved: string[], reservedActions: string[], singletons: Record<string,string[]> }}
 */
export function readVocabulary(root) {
  const f = join(root, VOCAB_FILE);
  return parseVocabulary(existsSync(f) ? readFileSync(f, 'utf8') : '');
}

/** @param {string} md */
export function parseVocabulary(md) {
  const domains = [];
  /** @type {Record<string,string>} */
  const hosts = {};
  for (const r of tableRows(md, '2.')) { const d = ticks(r[0])[0]; if (d) { domains.push(d); hosts[d] = r[1]; } }
  const actions = tableRows(md, '3.').map((r) => ticks(r[0])[0]).filter(Boolean);
  /** @type {Record<string,string[]>} */
  const resources = {};
  /** @type {Record<string,string[]>} */
  const pending = {};
  /** @type {Record<string,string[]>} */
  const singletons = {};
  for (const r of tableRows(md, '4.')) {
    const d = r[1];
    const settled = /^已定/.test(r[4] || '');
    (settled ? resources : pending)[d] ||= [];
    (settled ? resources : pending)[d].push(...ticks(r[0]));
    if (settled && /单例/.test(r[2] || '')) (singletons[d] ||= []).push(...ticks(r[0]));
  }
  const reserved = [];
  const reservedActions = [];
  for (const r of tableRows(md, '5.')) { reserved.push(...ticks(r[0])); reservedActions.push(...ticks(r[1])); }
  return { domains, hosts, actions, resources, pending, reserved, reservedActions, singletons };
}

/** 一个模块管哪些域 */
export function domainsOf(mod, vocab) {
  if (HOSTS[mod]) return [...HOSTS[mod]];
  return vocab.domains.includes(mod) ? [mod] : [];
}

/**
 * 一条路由的问题。
 * @param {{ method: string, path: string, worker?: string, product?: string }} route
 * @param {ReturnType<typeof parseVocabulary>} vocab
 * @returns {string[]}
 */
export function checkPath(route, vocab) {
  const p = route.path;
  const m = /^(?:\/([a-z]+))?\/api\/(.*)$/.exec(p);
  if (!m) return [];
  const domain = m[1] || route.product || route.worker || '';
  const words = new Set([...(vocab.resources[domain] || []), ...vocab.actions]);
  const errs = [];
  for (const seg of m[2].split('/').filter(Boolean)) {
    if (seg.startsWith(':')) continue;
    if (PERMISSION_SEGMENTS.includes(seg)) { errs.push('权限段 `' + seg + '`'); continue; }
    if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(seg)) errs.push('写法 `' + seg + '`（只许小写加连字符）');
    if (m[1] && seg.startsWith(m[1] + '-')) errs.push('产品名前缀 `' + seg + '`');
    if (!words.has(seg)) errs.push('`' + seg + '` 不是 ' + (domain || '?') + ' 已定的资源或已登记的动作');
  }
  return errs.map((e) => route.method + ' ' + p + '：' + e);
}

/** camelCase → 词数组（小写） */
export const splitCamel = (s) => s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(' ');

/**
 * 一个 RPC 方法名的问题。
 * @param {string} mod @param {string} cls @param {string} method @param {ReturnType<typeof parseVocabulary>} vocab
 */
export function checkRpc(mod, cls, method, vocab) {
  /* 单例资源词本身当方法名 = 读取（SGX-API-002 §1.5） */
  if (domainsOf(mod, vocab).some((d) => (vocab.singletons?.[d] || []).includes(method))) return [];
  const [action, ...rest] = splitCamel(method);
  const resource = rest.join('-');
  const res = new Set(domainsOf(mod, vocab).flatMap((d) => vocab.resources[d] || []));
  const errs = [];
  if (!vocab.actions.includes(action)) errs.push('动作 `' + action + '` 未登记');
  if (!resource) { if (!['admit', 'notify', 'run', 'ping'].includes(action)) errs.push('没有资源词'); }
  else if (!res.has(resource)) errs.push('资源 `' + resource + '` 不是 ' + mod + ' 已定的资源');
  return errs.map((e) => mod + ' ' + cls + '.' + method + '：' + e);
}

/** 文件里继承 WorkerEntrypoint 的类与它们的公开方法 */
export function extractRpc(src) {
  /** @type {{ cls: string, methods: string[] }[]} */
  const out = [];
  for (const m of src.matchAll(/class\s+(\w+)\s+extends\s+WorkerEntrypoint\s*\{/g)) {
    let depth = 1;
    let i = m.index + m[0].length;
    const bodyStart = i;
    for (; i < src.length && depth; i++) { if (src[i] === '{') depth++; else if (src[i] === '}') depth--; }
    const body = src.slice(bodyStart, i - 1);
    const methods = [...body.matchAll(/^ {2}(?:async\s+)?([a-zA-Z_$][\w$]*)\s*\([^)]*\)\s*\{/gm)].map((x) => x[1])
      .filter((n) => !['constructor', 'fetch', 'if', 'for', 'while', 'switch', 'catch'].includes(n));
    out.push({ cls: m[1], methods });
  }
  return out;
}

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.m?js$/.test(e.name)) out.push(p);
  }
  return out;
}

/** CLI 命令名（term/cmds 下 `name: '<命令>'`） */
export function extractCommands(root) {
  const dir = join(root, 'space/web/assets/common/js/frame/term/cmds');
  const out = new Set();
  for (const f of walk(dir)) for (const m of readFileSync(f, 'utf8').matchAll(/^\s*name:\s*'([a-z][\w-]*)'/gm)) out.add(m[1]);
  return [...out].sort();
}

/**
 * 全量报告。
 * @param {string} root
 */
export async function run(root) {
  const vocab = readVocabulary(root);
  /** @type {Record<string,string[]>} */
  const findings = { vocabulary: [], paths: [], rpc: [], cli: [], identity: [] };
  if (!vocab.domains.length) findings.vocabulary.push(VOCAB_FILE + ' 读不到域表');
  const ra = join(root, 'space/workers/account/src/access/route-access.js');
  /** @type {any[]} */
  let routes = [];
  if (existsSync(ra)) routes = (await import(pathToFileURL(ra).href)).ROUTE_ACCESS || [];
  for (const r of routes) findings.paths.push(...checkPath(r, vocab));
  const wdir = join(root, 'space/workers');
  let rpcCount = 0;
  if (existsSync(wdir)) {
    for (const mod of readdirSync(wdir).sort()) {
      for (const f of walk(join(wdir, mod, 'src'))) {
        for (const { cls, methods } of extractRpc(readFileSync(f, 'utf8'))) {
          for (const me of methods) { rpcCount++; findings.rpc.push(...checkRpc(mod, cls, me, vocab)); }
        }
      }
    }
  }
  const allRes = new Set(Object.values(vocab.resources).flat());
  const cmds = extractCommands(root);
  for (const c of cmds) if (!vocab.reserved.includes(c) && !allRes.has(c)) findings.cli.push('`' + c + '` 不在第 5 节登记的命令里，也不是已定的资源词');
  const ident = routes.find((r) => r.path === '/api/identity');
  for (const a of Object.keys(ident?.actions || {})) if (!vocab.reservedActions.includes(a)) findings.identity.push('action `' + a + '` 不在保留命令族的 action 列');
  for (const k of Object.keys(findings)) findings[k] = [...new Set(findings[k])];
  return { summary: { routes: routes.length, rpc: rpcCount, commands: cmds.length }, findings };
}

export const TITLES = Object.freeze({ vocabulary: '词表', paths: '路径', rpc: 'RPC 方法', cli: 'CLI 命令', identity: '/api/identity 的 action' });

/** @param {string[]} argv */
export async function main(argv) {
  const i = argv.indexOf('--root');
  const root = resolve(i >= 0 ? argv[i + 1] : join(fileURLToPath(new URL('.', import.meta.url)), '../../..'));
  const strict = argv.includes('--strict');
  const { summary, findings } = await run(root);
  if (argv.includes('--json')) console.log(JSON.stringify({ summary, findings }, null, 2));
  else {
    console.log('词表对账（' + (strict ? '拦截' : '只报告') + '）：路由 ' + summary.routes + ' 条，RPC 方法 ' + summary.rpc + ' 个，CLI 命令 ' + summary.commands + ' 条');
    for (const [k, list] of Object.entries(findings)) {
      if (!list.length) continue;
      console.log('\n' + TITLES[k] + '（' + list.length + '）');
      for (const x of list) console.log('  - ' + x);
    }
  }
  return strict && Object.values(findings).some((l) => l.length) ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(e); process.exit(2); });
}
