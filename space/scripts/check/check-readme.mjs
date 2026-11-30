#!/usr/bin/env node
/**
 * @fileoverview README 结构检查（docs/guides/contributing/docs-discipline.md 第 5–9 节）。违反任一条 exit 1。
 *
 *  1. 第 5 节列的 README 都在；别的目录（仓库根除外）没有 README.md。
 *  2. 头部：第一行 `# <路径或名字>：<定位>`，其后引用块含「> 范围：」「> 依据：」「> 对账：」三项。
 *  3. 小节：`## ` 标题名与顺序和第 7 节模板一致；Worker 有 migrations/ 时 `## 数据与迁移` 下有 `### 现状表`。
 *  4. 历史词组（第 8 节）不出现在 README 里。账本（docs/decisions/、各 migrations/、docs/archive/ 的归档件）不扫；migrations/README.md 是固定三句，也不扫。
 * 豁免：space/scripts/check/readme-exempt.json 的 exempt 里的文件跳过 1–4；但已达标的还留在清单里也报错。
 *
 * 用法：node space/scripts/check/check-readme.mjs [--root <仓库根>]
 * 规则函数导出给 tests/space/ui/build/check-readme.test.mjs 用。
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** 第 8 节的历史词组 */
export const HISTORY_PHRASES = Object.freeze(['改名', '原名', '原来', '搬自', '并入', '曾经', '以前', '已删除', '已下线', '已退役', '不再']);

/** 第 7 节模板：类型 → 小节名（按顺序） */
export const TEMPLATES = Object.freeze({
  root: Object.freeze(['职责', '目录结构', '约定', '检查']),
  worker: Object.freeze(['职责', '入口', '路由', '绑定', '钥匙', '数据与迁移', '部署']),
  migrations: Object.freeze([]),
  archive: Object.freeze(['职责', '命名与文件头', '索引']),
  actions: Object.freeze(['职责', '目录结构', '约定', '检查']),
});

const ROOT_DIRS = ['.github', 'docs', 'space', 'tests', 'workers'];
const SKIP_DIRS = new Set(['node_modules', '.git', 'public', 'resources', '.hugo_build.lock']);

/** @param {string} root 第 5 节要求的 README：相对路径 → 模板类型 */
export function requiredReadmes(root) {
  /** @type {Map<string,string>} */
  const m = new Map();
  for (const d of ROOT_DIRS) m.set(d + '/README.md', 'root');
  m.set('.github/actions/README.md', 'actions');
  m.set('docs/archive/README.md', 'archive');
  const wdir = join(root, 'workers');
  if (existsSync(wdir)) {
    for (const n of readdirSync(wdir).sort()) {
      const p = join(wdir, n);
      if (!statSync(p).isDirectory()) continue;
      m.set('workers/' + n + '/README.md', 'worker');
      if (existsSync(join(p, 'migrations'))) m.set('workers/' + n + '/migrations/README.md', 'migrations');
    }
  }
  return m;
}

/** 仓库里所有 README.md（相对路径） @param {string} root */
export function allReadmes(root) {
  const out = [];
  const walk = (dir) => {
    for (const n of readdirSync(dir)) {
      if (SKIP_DIRS.has(n)) continue;
      const p = join(dir, n);
      const st = statSync(p);
      if (st.isDirectory()) walk(p);
      else if (n === 'README.md') out.push(relative(root, p).split('\\').join('/'));
    }
  };
  walk(root);
  return out.sort();
}

/**
 * 查一份 README 的头部、小节、历史词组。回问题列表（空 = 达标）。
 * @param {string} text @param {string} type @param {{hasMigrations?: boolean}} [o]
 */
export function checkReadme(text, type, o = {}) {
  const errs = [];
  const lines = text.split('\n');
  if (!/^# \S.*：\S/.test(lines[0] || '')) errs.push('第一行应为「# <路径或名字>：<定位>」');
  const head = lines.slice(1, 10).join('\n');
  for (const k of ['范围', '依据', '对账']) if (!new RegExp('^> ' + k + '：\\S', 'm').test(head)) errs.push('头部缺「> ' + k + '：」');
  const want = TEMPLATES[type] || [];
  const got = lines.filter((l) => /^## /.test(l)).map((l) => l.slice(3).trim());
  if (JSON.stringify(got) !== JSON.stringify(want)) errs.push('小节应为 [' + want.join('、') + ']，实际 [' + got.join('、') + ']');
  if (type === 'worker' && o.hasMigrations) {
    const sec = text.split(/^## /m).find((s) => s.startsWith('数据与迁移'));
    if (!sec || !/^### 现状表\s*$/m.test(sec)) errs.push('「## 数据与迁移」下缺「### 现状表」');
  }
  if (type === 'migrations') {
    for (const k of ['执行账本', '不改', '现状表']) if (!text.includes(k)) errs.push('migrations README 缺「' + k + '」');
  }
  /* migrations README 是固定三句（含「不改名」），不扫历史词组 */
  if (type !== 'migrations') for (const w of HISTORY_PHRASES) {
    lines.forEach((l, i) => { if (l.includes(w)) errs.push('第 ' + (i + 1) + ' 行有历史词组「' + w + '」'); });
  }
  return errs;
}

/** @param {string} root @param {Record<string,string>} exempt */
export function run(root, exempt) {
  const problems = [];
  const req = requiredReadmes(root);
  const all = new Set(allReadmes(root));
  for (const p of all) {
    if (p === 'README.md') continue;
    if (!req.has(p) && !Object.prototype.hasOwnProperty.call(exempt, p)) problems.push(p + '：此目录不该有 README（docs-discipline.md 第 5 节）');
  }
  for (const [p, type] of req) {
    const isExempt = Object.prototype.hasOwnProperty.call(exempt, p);
    const errs = all.has(p) ? checkReadme(readFileSync(join(root, p), 'utf8'), type, { hasMigrations: req.has(p.replace(/README\.md$/, 'migrations/README.md')) }) : ['缺这份 README'];
    if (isExempt) { if (!errs.length) problems.push(p + '：已达标，请从 readme-exempt.json 划掉'); continue; }
    for (const e of errs) problems.push(p + '：' + e);
  }
  for (const p of Object.keys(exempt)) if (!req.has(p)) problems.push(p + '：豁免清单里的文件不在第 5 节要求之列');
  return problems;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const i = process.argv.indexOf('--root');
  const root = resolve(i > 0 ? process.argv[i + 1] : join(fileURLToPath(new URL('.', import.meta.url)), '../../..'));
  const ex = JSON.parse(readFileSync(join(root, 'space/scripts/check/readme-exempt.json'), 'utf8')).exempt || {};
  const problems = run(root, ex);
  if (problems.length) {
    for (const p of problems) console.error('check-readme: ' + p);
    process.exit(1);
  }
  console.log('check-readme.mjs: 通过（要求 ' + requiredReadmes(root).size + ' 份，豁免 ' + Object.keys(ex).length + ' 份）');
}
