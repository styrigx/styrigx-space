#!/usr/bin/env node
/**
 * @fileoverview 错误码对账（SGX-API-001 §4、ADR-0009）。A0 起只报告；A7 起加 --strict 进 CI 拦截。
 *
 *  1. 收码：space/workers/<模块>/src/ 下每个 .js 里返回的错误码——`error: <表达式>` 里的字符串字面量、
 *     `apiError(<状态>, '<码>')`、`err('<码>', <状态>)`（atlas）、`fail('<码>')`、SSE 的 `sendError(<表达式>)` 和 `code: <表达式>` 里带命名空间的字面量（A3）；能看出状态的（apiError、json(状态, {…})、json({…}, 状态)、{ status, body }）一起记下。
 *     拼接出来的码（`error: 'bad-' + x`）记为「动态码」。
 *  2. 登记表：每个模块一份 space/workers/<模块>/src/errors.js，导出 `ERRORS = { '<ns>.<码>': <状态> }`。
 *  3. 报告（--strict 时任一条非空即 exit 1）：
 *     - 未带命名空间的码（不是 `<ns>.<snake_case>`，ns 取 api-vocabulary.md 的域或 common）；
 *     - 代码里用到、登记表里没有的码；登记表里有、代码里用不到的码（转发的码除外：登记在转发方、由命名空间同名的模块产生，如 account 转 proxy.*）；
 *     - 一个码对多个 HTTP 状态；动态码；
 *     - 各模块登记表的 common.* 不一致；
 *     - GUI 文案表（space/web/data/common/frame/i18n/<语言>.yaml 的 errors 节）缺码、多码，中英两份不一致。
 *
 * 用法：node space/scripts/check/check-error-codes.mjs [--root <仓库根>] [--strict] [--json]
 * 规则函数导出给 tests/space/ui/build/check-error-codes.test.mjs 用。
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import yaml from 'js-yaml';
import { readVocabulary } from './check-api-vocab.mjs';

/** 合法码：`<ns>.<snake_case>` */
export const CODE_RE = /^([a-z][a-z0-9]*)\.([a-z][a-z0-9_]*)$/;
/** 像错误码的字面量（旧码有连字符、下划线；排除空串、句子、路径） */
const LITERAL_RE = /^[a-z][a-z0-9_.-]{1,47}$/;
/** 文案表的语言 */
export const COPY_LANGS = Object.freeze(['zh', 'en']);

/**
 * 从 `start` 起读一个 JS 表达式，读到同层的 `,`、`}`、`)`、`;` 或换行后的新属性为止；跳过字符串和模板。
 * @param {string} src @param {number} start @returns {string}
 */
export function readExpr(src, start) {
  let depth = 0;
  for (let i = start; i < src.length; i++) {
    const c = src[i];
    if (c === "'" || c === '"' || c === '`') {
      const q = c;
      for (i++; i < src.length && src[i] !== q; i++) if (src[i] === '\\') i++;
      continue;
    }
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') { if (depth === 0) return src.slice(start, i); depth--; }
    else if ((c === ',' || c === ';') && depth === 0) return src.slice(start, i);
  }
  return src.slice(start);
}

/**
 * 一个文件里返回的错误码。
 * @param {string} src
 * @returns {{ code: string, status: number|null }[] & { dynamic?: string[] }}
 */
export function extractCodes(src) {
  /* 去掉注释，免得注释里的示例码被当真 */
  const code = src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
  /** @type {{code:string,status:number|null}[]} */
  const out = [];
  /** @type {string[]} */
  const dynamic = [];
  const lits = (expr) => [...expr.matchAll(/'([^'\\\n]*)'|"([^"\\\n]*)"/g)].map((m) => m[1] ?? m[2]).filter((s) => LITERAL_RE.test(s));
  for (const m of code.matchAll(/(?<![\w$.])error\s*:\s*/g)) {
    const at = m.index + m[0].length;
    const expr = readExpr(code, at);
    /* 日志字段（`error: String(e.message || 'error')`）不是返回的码 */
    if (/\.message\b/.test(expr)) continue;
    if (/^\s*['"][^'"]*['"]\s*\+/.test(expr)) { dynamic.push(expr.trim()); continue; }
    const found = lits(expr);
    if (!found.length) continue;
    const status = statusAround(code, m.index, at + expr.length);
    for (const c of found) out.push({ code: c, status });
  }
  for (const m of code.matchAll(/apiError\(\s*(\d{3})\s*,\s*'([^']+)'/g)) out.push({ code: m[2], status: Number(m[1]) });
  /* atlas curio / daymark 的 err('<码>', 状态 = 400) */
  for (const m of code.matchAll(/(?<![\w$.])err\(\s*'([^']+)'\s*(?:,\s*(\d{3}))?\s*\)/g)) if (LITERAL_RE.test(m[1])) out.push({ code: m[1], status: m[2] ? Number(m[2]) : 400 });
  for (const m of code.matchAll(/(?<![\w$.])fail\(\s*'([^']+)'/g)) if (LITERAL_RE.test(m[1])) out.push({ code: m[1], status: null });
  /* SSE 流开始以后的错（SGX-API-001 §4.3）：`sendError(<表达式>)`，以及上游结局对象里的 `code: <表达式>`。
     只收带命名空间的字面量（`ai.timeout`），免得把日志、分类字段里的普通词当成码 */
  for (const m of code.matchAll(/(?<![\w$.])(?:sendError\(|code\s*:\s*)/g)) {
    for (const c of lits(readExpr(code, m.index + m[0].length))) if (CODE_RE.test(c)) out.push({ code: c, status: null });
  }
  return Object.assign(out, { dynamic });
}

/** 错误体附近能看出的状态：json(S, {…error…})、json({…error…}, S)、{ status: S, body: {…error…} } */
function statusAround(src, from, to) {
  const before = src.slice(Math.max(0, from - 160), from);
  const after = src.slice(to, to + 200);
  let m = /json\(\s*(\d{3})\s*,\s*\{[^{}]*$/.exec(before);
  if (m) return Number(m[1]);
  m = /status\s*:\s*(\d{3})\s*,\s*body\s*:\s*\{[^{}]*$/.exec(before);
  if (m) return Number(m[1]);
  if (/json\(\s*\{[^{}]*$/.test(before)) {
    m = /^[^;]*?\}\s*,\s*(\d{3})\s*[,)]/.exec(after);
    if (m) return Number(m[1]);
  }
  return null;
}

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.js')) out.push(p);
  }
  return out;
}

/** 模块 = space/workers/ 下有 src/ 的目录 */
export function listModules(root) {
  const wdir = join(root, 'space/workers');
  if (!existsSync(wdir)) return [];
  return readdirSync(wdir, { withFileTypes: true }).filter((e) => e.isDirectory() && existsSync(join(wdir, e.name, 'src'))).map((e) => e.name).sort();
}

/**
 * 全仓收码。
 * @param {string} root
 * @returns {Promise<{ modules: Record<string, { uses: {code:string,status:number|null,file:string}[], dynamic: {file:string,expr:string}[], registry: Record<string,number>|null }> }>}
 */
export async function collect(root) {
  /** @type {Record<string, any>} */
  const modules = {};
  for (const mod of listModules(root)) {
    const src = join(root, 'space/workers', mod, 'src');
    const regFile = join(src, 'errors.js');
    const uses = [];
    const dynamic = [];
    for (const f of walk(src)) {
      if (f === regFile) continue;
      const rel = f.slice(root.length + 1);
      const r = extractCodes(readFileSync(f, 'utf8'));
      for (const u of r) uses.push({ ...u, file: rel });
      for (const d of r.dynamic) dynamic.push({ file: rel, expr: d });
    }
    let registry = null;
    if (existsSync(regFile)) {
      const m = await import(pathToFileURL(regFile).href);
      registry = m.ERRORS ? { ...m.ERRORS } : {};
    }
    modules[mod] = { uses, dynamic, registry };
  }
  return { modules };
}

/** 读 GUI 文案表的 errors 节：{ zh: {code: 文案}, en: {…} }；文件或节不在时为 null */
export function readCopy(root) {
  /** @type {Record<string, Record<string,string>|null>} */
  const out = {};
  for (const lang of COPY_LANGS) {
    const f = join(root, 'space/web/data/common/frame/i18n', lang + '.yaml');
    const doc = existsSync(f) ? /** @type {any} */ (yaml.load(readFileSync(f, 'utf8'))) : null;
    out[lang] = doc && doc.errors && typeof doc.errors === 'object' ? flattenCopy(doc.errors) : null;
  }
  return out;
}

/** errors 节按 `<ns>: { <码>: 文案 }` 写，展开成 `<ns>.<码>` */
export function flattenCopy(node) {
  /** @type {Record<string,string>} */
  const out = {};
  for (const [ns, v] of Object.entries(node || {})) {
    if (v && typeof v === 'object') for (const [k, s] of Object.entries(v)) out[ns + '.' + k] = String(s);
  }
  return out;
}

/**
 * 出报告。
 * @param {{ modules: Record<string, any> }} data
 * @param {{ domains: string[] }} vocab
 * @param {Record<string, Record<string,string>|null>} copy
 */
export function report(data, vocab, copy) {
  const ns = new Set([...vocab.domains, 'common']);
  /** @type {Record<string, string[]>} */
  const r = { unnamespaced: [], unregistered: [], unused: [], multiStatus: [], dynamic: [], commonMismatch: [], copyMissing: [], copyExtra: [], copyLangMismatch: [], noRegistry: [] };
  const all = new Map();
  /** @type {Map<string, Set<number>>} */
  const statuses = new Map();
  let commonRef = null;
  let commonRefMod = '';
  const registered = new Set();
  /* 转发的码（A5：account 的 /proxy/api/* 原样转 ProxyAdmin 回的 proxy.*）：登记在转发方、由同名模块产生，算用得到 */
  /** @type {Map<string, Set<string>>} */
  const usedBy = new Map(Object.entries(data.modules).map(([mod, m]) => [mod, new Set(m.uses.map((u) => u.code))]));
  const forwarded = (mod, c) => { const mm = CODE_RE.exec(c); return !!mm && mm[1] !== mod && usedBy.has(mm[1]) && usedBy.get(mm[1]).has(c); };
  for (const [mod, m] of Object.entries(data.modules)) {
    const used = new Set();
    for (const u of m.uses) {
      const key = u.code;
      used.add(u.code);
      if (!all.has(u.code)) all.set(u.code, new Set());
      all.get(u.code).add(mod);
      if (u.status != null) {
        if (!statuses.has(key)) statuses.set(key, new Set());
        statuses.get(key).add(u.status);
      }
    }
    for (const d of m.dynamic) r.dynamic.push(d.file + '：' + d.expr);
    if (!m.registry) { r.noRegistry.push(mod); }
    else {
      for (const [c, s] of Object.entries(m.registry)) {
        registered.add(c);
        if (!used.has(c) && !c.startsWith('common.') && !forwarded(mod, c)) r.unused.push(mod + '：' + c);
        if (!CODE_RE.test(c) || !ns.has(CODE_RE.exec(c)[1])) r.unnamespaced.push(mod + '（登记表）：' + c);
        if (!Number.isInteger(s)) r.multiStatus.push(mod + '（登记表）：' + c + ' 的状态不是单个整数');
      }
      const common = Object.fromEntries(Object.entries(m.registry).filter(([c]) => c.startsWith('common.')).sort());
      if (commonRef === null) { commonRef = common; commonRefMod = mod; }
      else if (JSON.stringify(common) !== JSON.stringify(commonRef)) r.commonMismatch.push(mod + ' 与 ' + commonRefMod + ' 的 common.* 不一致');
    }
    for (const c of [...used].sort()) {
      const mm = CODE_RE.exec(c);
      if (!mm || !ns.has(mm[1])) r.unnamespaced.push(mod + '：' + c);
      if (m.registry && !Object.prototype.hasOwnProperty.call(m.registry, c)) r.unregistered.push(mod + '：' + c);
    }
  }
  for (const [key, set] of statuses) if (set.size > 1) r.multiStatus.push(key + '（' + [...all.get(key)].join('、') + '）→ ' + [...set].sort().join(' / '));
  for (const lang of COPY_LANGS) {
    const t = copy[lang];
    if (!t) { r.copyMissing.push(lang + '：没有 errors 节'); continue; }
    for (const c of [...registered].sort()) if (!(c in t)) r.copyMissing.push(lang + '：' + c);
    /* 还没有任何登记表时（A0）不报多出的码：文案表先放 common.* 骨架 */
    if (registered.size) for (const c of Object.keys(t).sort()) if (!registered.has(c)) r.copyExtra.push(lang + '：' + c);
  }
  if (copy.zh && copy.en) {
    const a = Object.keys(copy.zh).sort().join('\n');
    const b = Object.keys(copy.en).sort().join('\n');
    if (a !== b) r.copyLangMismatch.push('zh 与 en 的码不一致');
  }
  for (const k of Object.keys(r)) r[k] = [...new Set(r[k])];
  const summary = {
    codes: all.size,
    perModule: Object.fromEntries(Object.entries(data.modules).map(([mod, m]) => [mod, new Set(m.uses.map((u) => u.code)).size])),
    registered: registered.size,
  };
  return { summary, findings: r };
}

/** 报告条目的中文标题（输出用） */
export const TITLES = Object.freeze({
  noRegistry: '没有 src/errors.js 的模块',
  unnamespaced: '未带命名空间的码',
  unregistered: '用到但未登记的码',
  unused: '登记了但用不到的码',
  multiStatus: '一码多状态',
  dynamic: '拼接出来的码',
  commonMismatch: 'common.* 不一致',
  copyMissing: 'GUI 文案表缺码',
  copyExtra: 'GUI 文案表多出的码',
  copyLangMismatch: '文案表中英不一致',
});

/** @param {string[]} argv */
export async function main(argv) {
  const i = argv.indexOf('--root');
  const root = resolve(i >= 0 ? argv[i + 1] : join(fileURLToPath(new URL('.', import.meta.url)), '../../..'));
  const strict = argv.includes('--strict');
  const vocab = readVocabulary(root);
  const { summary, findings } = report(await collect(root), vocab, readCopy(root));
  if (argv.includes('--json')) { console.log(JSON.stringify({ summary, findings }, null, 2)); }
  else {
    console.log('错误码对账（' + (strict ? '拦截' : '只报告') + '）：全仓 ' + summary.codes + ' 个码，已登记 ' + summary.registered + ' 个');
    console.log('  各模块：' + Object.entries(summary.perModule).map(([k, v]) => k + ' ' + v).join('，'));
    for (const [k, list] of Object.entries(findings)) {
      if (!list.length) continue;
      console.log('\n' + TITLES[k] + '（' + list.length + '）');
      for (const x of list) console.log('  - ' + x);
    }
  }
  const bad = Object.values(findings).some((l) => l.length);
  return strict && bad ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(e); process.exit(2); });
}
