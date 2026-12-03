#!/usr/bin/env node
/**
 * @fileoverview wrangler.toml 声明与代码读点对照（docs/guides/contributing/docs-discipline.md 第 10 节）。违反任一条 exit 1。
 *
 *  1. toml 里声明的每个变量与绑定（[vars]、各类 binding、[[send_email]] / [[ratelimits]] 的 name，含 [env.*] 下的），
 *     在该 toml 对应的代码里有读点：`env.NAME`、`env?.NAME`、`env['NAME']`，或从 env 解构出 NAME。
 *  2. 代码里读的 `env.NAME`（NAME 全大写）在对应 toml 里有声明（space/web 的 Pages toml 不查这条，见 TOML_CODE）。
 *  读不到的声明、未声明的读点，只能写进白名单 `space/scripts/check/toml-reads-allow.json`，每条带理由；白名单里用不上的条目也报错。
 *
 * 用法：node space/scripts/check/check-toml-reads.mjs [--root <仓库根>]
 * 规则函数导出给 tests/space/ui/build/check-toml-reads.test.mjs 用。
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * space/workers/ 以外的 toml 与它对应的代码（相对仓库根）。Pages 的预览环境跑站点核心 + 账号 Worker 的组合入口，
 * 只给 passkey-e2e 用、只绑 D1，其余绑定由组合入口换成进程内适配器或按缺失处理，所以只查第 1 条（声明 → 读点）。
 */
export const TOML_CODE = Object.freeze({
  'space/web/wrangler.toml': Object.freeze({ dirs: Object.freeze(['space/workers/janus/src', 'space/workers/account/src', 'tests/space/e2e/helpers/preview-worker.js']), reverse: false }),
});

/** toml 路径 → { dirs: 代码路径, reverse: 是否查第 2 条 }；space/workers/<名字>/wrangler.toml 对 space/workers/<名字>/src */
export function tomlTargets(root) {
  /** @type {Map<string,{dirs:string[], reverse:boolean}>} */
  const m = new Map();
  const wdir = join(root, 'space/workers');
  if (existsSync(wdir)) {
    for (const n of readdirSync(wdir).sort()) {
      const t = 'space/workers/' + n + '/wrangler.toml';
      if (existsSync(join(root, t))) m.set(t, { dirs: ['space/workers/' + n + '/src'], reverse: true });
    }
  }
  for (const [t, o] of Object.entries(TOML_CODE)) if (existsSync(join(root, t))) m.set(t, { dirs: [...o.dirs], reverse: o.reverse });
  return m;
}

const NAME_KEY_SECTIONS = /^(?:env\.[^.]+\.)?(?:send_email|ratelimits)$/;
const VARS_SECTION = /^(?:env\.[^.]+\.)?vars$/;

/**
 * 从 toml 文本里取声明的名字（去重）。只认本仓库用到的写法：节头 `[x]` / `[[x]]`、`key = value` 单行。
 * @param {string} text @returns {string[]}
 */
export function declaredNames(text) {
  const out = new Set();
  let sec = '';
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\s+#.*$/, '').trim();
    if (!line || line.startsWith('#')) continue;
    const h = /^\[\[?([^\]]+)\]\]?$/.exec(line);
    if (h) { sec = h[1].trim(); continue; }
    const kv = /^([A-Za-z0-9_]+)\s*=\s*(.+)$/.exec(line);
    if (!kv) continue;
    const [, k, v] = kv;
    const str = /^["']([^"']+)["']/.exec(v);
    if (VARS_SECTION.test(sec)) out.add(k);
    else if (k === 'binding' && str) out.add(str[1]);
    else if (k === 'name' && str && NAME_KEY_SECTIONS.test(sec)) out.add(str[1]);
  }
  return [...out].sort();
}

/** 去掉 JS 注释（粗略：块注释与行首 / 空白后的 //），只为不把注释里的名字当读点。 @param {string} s */
export function stripComments(s) {
  return s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
}

/** @param {string} root @param {string[]} paths @returns {string} 代码目录下所有 .js / .mjs 去注释后拼起来 */
export function codeText(root, paths) {
  const parts = [];
  const walk = (p) => {
    const st = statSync(p);
    if (st.isDirectory()) { for (const n of readdirSync(p).sort()) walk(join(p, n)); return; }
    if (/\.(m?js|ts)$/.test(p)) parts.push(stripComments(readFileSync(p, 'utf8')));
  };
  for (const r of paths) { const p = join(root, r); if (existsSync(p)) walk(p); }
  return parts.join('\n');
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 代码里有没有读 NAME @param {string} code @param {string} name */
export function isRead(code, name) {
  const n = esc(name);
  if (new RegExp('\\benv\\??\\.' + n + '\\b').test(code)) return true;
  if (new RegExp('\\benv\\[\\s*[\'"]' + n + '[\'"]\\s*\\]').test(code)) return true;
  /* 名字写成字符串常量、再经 env[常量] 取（secrets.js、任务表、限流表的写法） */
  if (new RegExp('[\'"]' + n + '[\'"]').test(code)) return true;
  /* 解构：const { A, B } = env */
  for (const m of code.matchAll(/\{([^{}]*)\}\s*=\s*(?:[\w.]*\.)?env\b/g)) if (new RegExp('\\b' + n + '\\b').test(m[1])) return true;
  return false;
}

/** 代码里读的全大写 env 名字 @param {string} code */
export function readNames(code) {
  const out = new Set();
  for (const m of code.matchAll(/\benv\??\.([A-Z][A-Z0-9_]+)\b/g)) out.add(m[1]);
  for (const m of code.matchAll(/\benv\[\s*['"]([A-Z][A-Z0-9_]+)['"]\s*\]/g)) out.add(m[1]);
  return [...out].sort();
}

/**
 * @param {string} root
 * @param {{unread?: Record<string,string>, undeclared?: Record<string,string>}} allow 键 `<toml 路径>#<名字>`，值是理由
 */
export function run(root, allow) {
  const problems = [];
  const unread = allow.unread || {};
  const undeclared = allow.undeclared || {};
  const used = new Set();
  for (const [toml, { dirs, reverse }] of tomlTargets(root)) {
    const names = declaredNames(readFileSync(join(root, toml), 'utf8'));
    const code = codeText(root, dirs);
    for (const n of names) {
      const key = toml + '#' + n;
      if (isRead(code, n)) { if (key in unread) problems.push(key + '：代码已读到，请从白名单 unread 删掉'); continue; }
      if (key in unread) { used.add('u:' + key); if (!String(unread[key]).trim()) problems.push(key + '：白名单理由为空'); continue; }
      problems.push(key + '：toml 声明了，代码（' + dirs.join('、') + '）里读不到');
    }
    if (!reverse) continue;
    const declared = new Set(names);
    for (const n of readNames(code)) {
      if (declared.has(n)) continue;
      const key = toml + '#' + n;
      if (key in undeclared) { used.add('d:' + key); if (!String(undeclared[key]).trim()) problems.push(key + '：白名单理由为空'); continue; }
      problems.push(key + '：代码读了 env.' + n + '，toml 没声明');
    }
  }
  for (const k of Object.keys(unread)) if (!used.has('u:' + k) && !problems.some((p) => p.startsWith(k + '：'))) problems.push(k + '：白名单 unread 条目用不上');
  for (const k of Object.keys(undeclared)) if (!used.has('d:' + k)) problems.push(k + '：白名单 undeclared 条目用不上');
  return problems;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const i = process.argv.indexOf('--root');
  const root = resolve(i > 0 ? process.argv[i + 1] : join(fileURLToPath(new URL('.', import.meta.url)), '../../..'));
  const allow = JSON.parse(readFileSync(join(root, 'space/scripts/check/toml-reads-allow.json'), 'utf8'));
  const problems = run(root, allow);
  if (problems.length) {
    for (const p of problems) console.error('check-toml-reads: ' + p);
    process.exit(1);
  }
  const n = Object.keys(allow.unread || {}).length + Object.keys(allow.undeclared || {}).length;
  console.log('check-toml-reads.mjs: 通过（' + tomlTargets(root).size + ' 份 toml，白名单 ' + n + ' 条）');
}
