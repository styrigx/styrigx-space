#!/usr/bin/env node
/**
 * @fileoverview README 结构检查（docs/guides/contributing/docs-discipline.md 第 5–9 节）。违反任一条 exit 1。
 *
 *  1. 第 5 节列的 README 都在；别的目录（仓库根除外）没有 README.md。
 *  2. 头部：第一行 `# <路径或名字>：<定位>`，其后引用块含「> 范围：」「> 依据：」「> 对账：」三项。
 *  3. 小节：`## ` 标题名与顺序和第 7 节模板一致；Worker 有 migrations/ 时 `## 数据与迁移` 下有 `### 现状表`。
 *  4. 历史词组（第 8 节）不出现在 README 里。账本（docs/decisions/、各 migrations/、docs/archive/ 的归档件）不扫；migrations/README.md 是固定三句，也不扫。
 *  5. 项目介绍（根 README.md / README.en.md，第 4–5 节）不套模板，只核三个硬事实（checkIntro）：
 *     产品清单 = space/web/content/ 下的子站目录，每个 `/<站>/` 都写到；Worker 数 = space/workers/ 下的目录数；
 *     docs/decisions/ 的每个 ADR 编号都写到。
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

/** `.github/` 不在内：GitHub 主页按 .github/ > 根目录 > docs/ 取 README，放了会顶掉项目介绍（docs-discipline.md 第 5 节） */
const ROOT_DIRS = ['docs', 'space', 'tests', 'space/workers'];

/** 项目介绍：两份文件 → 技术栈里写 Worker 数的句式 */
export const INTRO_FILES = Object.freeze({
  'README.md': /Cloudflare Workers（(\d+) 个）/,
  'README.en.md': /Cloudflare Workers \((\d+)\)/,
});
/** space/web/content/ 下不是子站的目录 */
const NOT_SUBSITES = new Set(['tags', 'zh']);
const SKIP_DIRS = new Set(['node_modules', '.git', 'public', 'resources', '.hugo_build.lock']);

/** @param {string} root 第 5 节要求的 README：相对路径 → 模板类型 */
export function requiredReadmes(root) {
  /** @type {Map<string,string>} */
  const m = new Map();
  for (const d of ROOT_DIRS) m.set(d + '/README.md', 'root');
  m.set('.github/actions/README.md', 'actions');
  m.set('docs/archive/README.md', 'archive');
  const wdir = join(root, 'space/workers');
  if (existsSync(wdir)) {
    for (const n of readdirSync(wdir).sort()) {
      const p = join(wdir, n);
      if (!statSync(p).isDirectory()) continue;
      m.set('space/workers/' + n + '/README.md', 'worker');
      if (existsSync(join(p, 'migrations'))) m.set('space/workers/' + n + '/migrations/README.md', 'migrations');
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

/** 项目介绍要核的硬事实 @param {string} root */
export function introFacts(root) {
  const dirs = (d) => (existsSync(d) ? readdirSync(d).filter((n) => statSync(join(d, n)).isDirectory()).sort() : []);
  const subsites = dirs(join(root, 'space/web/content')).filter((n) => !NOT_SUBSITES.has(n));
  const workers = dirs(join(root, 'space/workers')).length;
  const ddir = join(root, 'docs/decisions');
  const adrs = existsSync(ddir) ? readdirSync(ddir).map((n) => (/^(ADR-\d{4})-/.exec(n) || [])[1]).filter(Boolean).sort() : [];
  return { subsites, workers, adrs };
}

/**
 * 查一份项目介绍。回问题列表（空 = 达标）。
 * @param {string} text @param {RegExp} workerRe @param {{subsites: string[], workers: number, adrs: string[]}} f
 */
export function checkIntro(text, workerRe, f) {
  const errs = [];
  for (const s of f.subsites) if (!text.includes('/' + s + '/')) errs.push('产品清单缺子站 /' + s + '/');
  const m = workerRe.exec(text);
  if (!m) errs.push('技术栈里找不到 Worker 数');
  else if (Number(m[1]) !== f.workers) errs.push('Worker 数写 ' + m[1] + '，实际 ' + f.workers);
  for (const a of f.adrs) if (!text.includes(a)) errs.push('文档表缺 ' + a);
  return errs;
}

/** @param {string} root */
export function run(root) {
  const problems = [];
  const req = requiredReadmes(root);
  const all = new Set(allReadmes(root));
  for (const p of all) {
    if (p === 'README.md') continue;
    if (p === '.github/README.md') problems.push(p + '：不能有——GitHub 仓库主页会优先显示它，顶掉根目录的项目介绍（docs-discipline.md 第 5 节）');
    else if (!req.has(p)) problems.push(p + '：此目录不该有 README（docs-discipline.md 第 5 节）');
  }
  for (const [p, type] of req) {
    const errs = all.has(p) ? checkReadme(readFileSync(join(root, p), 'utf8'), type, { hasMigrations: req.has(p.replace(/README\.md$/, 'migrations/README.md')) }) : ['缺这份 README'];
    for (const e of errs) problems.push(p + '：' + e);
  }
  const facts = introFacts(root);
  for (const [p, re] of Object.entries(INTRO_FILES)) {
    const errs = all.has(p) || existsSync(join(root, p)) ? checkIntro(readFileSync(join(root, p), 'utf8'), re, facts) : ['缺这份项目介绍'];
    for (const e of errs) problems.push(p + '：' + e);
  }
  return problems;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const i = process.argv.indexOf('--root');
  const root = resolve(i > 0 ? process.argv[i + 1] : join(fileURLToPath(new URL('.', import.meta.url)), '../../..'));
  const problems = run(root);
  if (problems.length) {
    for (const p of problems) console.error('check-readme: ' + p);
    process.exit(1);
  }
  console.log('check-readme.mjs: 通过（要求 ' + requiredReadmes(root).size + ' 份）');
}
