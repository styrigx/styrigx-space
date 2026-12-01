#!/usr/bin/env node
/**
 * CSP 内联脚本哈希 + Pages 安全头（2026-10-25，PR D）。
 *
 * 从生产构建（hugo --minify -s space/web，产物在 space/web/public/）里找出所有页面会执行的内联 <script>，取并集
 * （没有 src，type 为空 / text/javascript / module；application/json 等数据块不算），算 sha256，写两处：
 * （含各子站页面：书库阅读器 /book/read/ 强制的 script-src 要用到书库页面的哈希，设计稿 space-tasks「2026-12-01 书库阅读器 CSP 设计稿」3.1）
 *   1. 各 Worker 自己的 csp-hashes.js（站点核心 workers/space-core/src/lib/、账号 workers/account/src/lib/，
 *      2026-10-30 起各自一份、内容相同；分享链接进站 v3 L2 并入 space-core）—— 各自 Report-Only CSP 用
 *   2. space/web/static/_headers 里 @gen-security-headers 那一段 —— Pages 静态响应的同一套安全头
 *      （值取自网关 src/lib/security-headers.js 的 mainSiteHeaderList()，两边不会不一致；
 *      书库阅读器路径 BOOK_READER_PATTERNS 各一条：先 detach 两条 CSP，再写 bookReaderHeaderList() 里的阅读器值）
 * 同时检查：HTML 里不许有 on*="…" 事件属性和 javascript: 链接（CSP 没法用哈希放行它们）。
 *
 * 哈希依赖 Hugo 版本和 --minify（压缩会改内联脚本的空白），CI 和部署都是同一条构建命令、同一个 HUGO_VERSION。
 * 改了 baseof.html 等模板里的内联脚本，就要重新生成：
 *   hugo --minify -s space/web && node space/scripts/gen/gen-csp.mjs
 * 用法：node space/scripts/gen/gen-csp.mjs            重新生成（先构建）
 *       node space/scripts/gen/gen-csp.mjs --check    只核对（CI quality，在「Build site」之后跑；不一致 exit 1）
 *       --public <目录>                      构建产物目录（默认 space/web/public）
 */
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseHeaders } from '../lib/pages-headers.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const HASHES_FILES = Object.freeze([
  path.join(REPO, 'workers/space-core/src/lib/csp-hashes.js'),
  path.join(REPO, 'workers/account/src/lib/csp-hashes.js'),
]);
export const HEADERS_FILE = path.join(REPO, 'space/web/static/_headers');
const SECURITY = path.join(REPO, 'workers/space-core/src/lib/security-headers.js');
export const GEN_START = '# @gen-security-headers start';
export const GEN_END = '# @gen-security-headers end';
/* CF 文档：_headers 每行最多 2000 字符 */
const MAX_LINE = 2000;

const EXEC_TYPES = new Set(['', 'text/javascript', 'application/javascript', 'module']);

/** 子站目录（和主站同一棵 public/）。子站页面的内联脚本同样进哈希并集，这张表只用来在注释里标「出自哪个站」 */
export const SUBSITE_DIRS = Object.freeze(['blog', 'curio', 'daymark', 'music', 'games', 'book']);

/** 相对 public/ 的路径属于哪个站（子站目录名，其余算「主站」） @param {string} rel */
export function siteOf(rel) {
  const top = rel.split('/')[0];
  return SUBSITE_DIRS.includes(top) ? top : '主站';
}

/** 全部 HTML，按文件名排序（生成结果和注释里的「首见页面」不随文件系统顺序变） @param {string} dir @param {string[]} [out] */
function htmlFiles(dir, out = []) {
  for (const e of readdirSync(dir).sort()) {
    const p = path.join(dir, e);
    if (statSync(p).isDirectory()) htmlFiles(p, out);
    else if (p.endsWith('.html')) out.push(p);
  }
  return out;
}

/**
 * 一份 HTML 里会执行的内联脚本正文（原样，不 trim：CSP 哈希按字节算）。
 * @param {string} html
 * @returns {string[]}
 */
export function inlineScripts(html) {
  const out = [];
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const attrs = m[1];
    if (/(^|\s)src\s*=/i.test(attrs)) continue;
    const tm = attrs.match(/(?:^|\s)type\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const type = tm ? (tm[1] ?? tm[2] ?? tm[3] ?? '').trim().toLowerCase() : '';
    if (!EXEC_TYPES.has(type)) continue;
    out.push(m[2]);
  }
  return out;
}

/** @param {string} body */
export function sha256(body) {
  return 'sha256-' + createHash('sha256').update(body, 'utf8').digest('base64');
}

/**
 * CSP 放行不了的写法：on*="…" 事件属性、href/src="javascript:…"。
 * @param {string} html
 * @returns {string[]}
 */
export function unhashable(html) {
  const bad = [];
  const noScripts = html.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '');
  for (const m of noScripts.matchAll(/<[a-z][^>]*\s(on[a-z]+)\s*=/gi)) bad.push(m[1] + '=');
  for (const m of noScripts.matchAll(/\s(?:href|src|action|formaction)\s*=\s*["']?\s*javascript:/gi)) bad.push(m[0].trim());
  return bad;
}

/**
 * 扫一遍构建产物。
 * @param {string} publicDir
 */
export function scan(publicDir) {
  if (!existsSync(path.join(publicDir, 'index.html'))) {
    throw new Error(publicDir + ' 里没有 index.html：先跑 hugo --minify -s space/web');
  }
  /** @type {Map<string, {count: number, sample: string, file: string, sites: Set<string>}>} */
  const hashes = new Map();
  const problems = [];
  for (const f of htmlFiles(publicDir)) {
    const html = readFileSync(f, 'utf8');
    const rel = path.relative(publicDir, f).split(path.sep).join('/');
    for (const s of inlineScripts(html)) {
      const h = sha256(s);
      const e = hashes.get(h);
      if (e) { e.count++; e.sites.add(siteOf(rel)); }
      else hashes.set(h, { count: 1, sample: s.trim().slice(0, 60).replace(/\s+/g, ' '), file: rel, sites: new Set([siteOf(rel)]) });
    }
    for (const b of unhashable(html)) problems.push(path.relative(publicDir, f) + ': ' + b);
  }
  return { hashes, problems };
}

/** @param {ReturnType<typeof scan>['hashes']} hashes */
export function renderHashesFile(hashes) {
  const rows = [...hashes.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const siteRank = (x) => (x === '主站' ? -1 : SUBSITE_DIRS.indexOf(x));
  const lines = rows.map(([h, e]) => {
    const sites = [...(e.sites || [])].sort((a, b) => siteRank(a) - siteRank(b)).join('、');
    return `  '${h}', // ${e.file} 等 ${e.count} 页（${sites}）: ${e.sample.replace(/\*\//g, '* /')}`;
  });
  return [
    '/**',
    ' * @fileoverview 生成文件，别手改：node space/scripts/gen/gen-csp.mjs（先 hugo --minify -s space/web）。CI 用 --check 核对。',
    ' * 生产构建里所有页面（主站 + 各子站）每段会执行的内联 <script> 的 sha256 并集；注释是首见页面、出现页数、所在站。',
    ' * 给 security-headers.js 用：主站 Content-Security-Policy-Report-Only，书库阅读器 /book/read/ 强制的 script-src。',
    ' */',
    'export const INLINE_SCRIPT_HASHES = Object.freeze([',
    ...lines,
    ']);',
    '',
  ].join('\n');
}

/**
 * _headers 里生成的那一段：/* 的安全头；再给每条特例路径（书库阅读器）写一条规则。
 * 特例规则排在 /* 后面，和 /* 不同值的头先 `! 名字` 去掉 /* 加上的那份、再写自己的值（CF 文档：规则按文件顺序生效，
 * detach 只去掉前面规则已加上的头），所以每个头仍恰好一份、不逗号拼接。
 * @param {Array<[string, string]>} list mainSiteHeaderList()
 * @param {Array<{patterns: readonly string[], list: Array<[string, string]>}>} [special] 例如 [{ patterns: BOOK_READER_PATTERNS, list: bookReaderHeaderList() }]
 */
export function renderHeadersBlock(list, special = []) {
  const base = new Map(list);
  const extra = [];
  for (const { patterns, list: own } of special) {
    const diff = own.filter(([k, v]) => base.get(k) !== v);
    for (const pat of patterns) {
      extra.push(pat, ...diff.filter(([k]) => base.has(k)).map(([k]) => '  ! ' + k), ...diff.map(([k, v]) => '  ' + k + ': ' + v));
    }
  }
  return [
    GEN_START + '（space/scripts/gen/gen-csp.mjs 按 workers/space-core/src/lib/security-headers.js 生成，别手改）',
    '/*',
    ...list.map(([k, v]) => '  ' + k + ': ' + v),
    ...extra,
    GEN_END,
  ].join('\n');
}

/**
 * 按 security-headers.js 渲染生成段（--check 和生成共用）。
 * @param {{ mainSiteHeaderList: () => Array<[string, string]>, bookReaderHeaderList: () => Array<[string, string]>, BOOK_READER_PATTERNS: readonly string[] }} sh
 */
export function renderSecurityBlock(sh) {
  return renderHeadersBlock(sh.mainSiteHeaderList(), [{ patterns: sh.BOOK_READER_PATTERNS, list: sh.bookReaderHeaderList() }]);
}

/** @param {string} text @param {string} block */
export function spliceBlock(text, block) {
  const a = text.indexOf(GEN_START);
  const b = text.indexOf(GEN_END);
  if (a < 0 || b < a) throw new Error('_headers 里找不到 ' + GEN_START + ' / ' + GEN_END);
  const lineEnd = text.indexOf('\n', b);
  return text.slice(0, a) + block + (lineEnd < 0 ? '' : text.slice(lineEnd));
}

async function main() {
  const args = process.argv.slice(2);
  const check = args.includes('--check');
  const pi = args.indexOf('--public');
  const publicDir = pi >= 0 ? path.resolve(args[pi + 1]) : path.join(REPO, 'space/web/public');

  const { hashes, problems } = scan(publicDir);
  if (problems.length) {
    console.error('gen-csp: 有 CSP 没法用哈希放行的写法（改成模块里 addEventListener）：\n  ' + problems.join('\n  '));
    process.exit(1);
  }
  if (!hashes.size) {
    console.error('gen-csp: 构建产物里一段内联脚本都没找到，不对劲（baseof 的首屏脚本应该在）');
    process.exit(1);
  }
  const hashesText = renderHashesFile(hashes);

  if (check) {
    let ok = true;
    for (const f of HASHES_FILES) {
      const cur = existsSync(f) ? readFileSync(f, 'utf8') : '';
      if (cur !== hashesText) {
        ok = false;
        console.error('gen-csp --check: ' + path.relative(REPO, f) + ' 和构建产物对不上（内联脚本改过？）。重新生成：hugo --minify -s space/web && node space/scripts/gen/gen-csp.mjs');
      }
    }
    const sh = await import(pathToFileURL(SECURITY).href);
    const headersText = readFileSync(HEADERS_FILE, 'utf8');
    const want = spliceBlock(headersText, renderSecurityBlock(sh));
    if (want !== headersText) {
      ok = false;
      console.error('gen-csp --check: space/web/static/_headers 的安全头和 security-headers.js 对不上。重新生成：node space/scripts/gen/gen-csp.mjs');
    }
    for (const [i, l] of headersText.split('\n').entries()) {
      if (l.length > MAX_LINE) {
        ok = false;
        console.error('gen-csp --check: _headers:' + (i + 1) + ' 超过 ' + MAX_LINE + ' 字符（CF 上限）');
      }
    }
    parseHeaders(headersText);
    if (!ok) process.exit(1);
    console.log('gen-csp: in sync（' + hashes.size + ' 段内联脚本）');
    return;
  }

  for (const f of HASHES_FILES) writeFileSync(f, hashesText);
  /* 先写哈希再 import：security-headers.js 读的是刚写好的 csp-hashes.js */
  const sh = await import(pathToFileURL(SECURITY).href);
  const headersText = readFileSync(HEADERS_FILE, 'utf8');
  const next = spliceBlock(headersText, renderSecurityBlock(sh));
  writeFileSync(HEADERS_FILE, next);
  for (const [i, l] of next.split('\n').entries()) {
    if (l.length > MAX_LINE) throw new Error('_headers:' + (i + 1) + ' 超过 ' + MAX_LINE + ' 字符（CF 上限）');
  }
  console.log('gen-csp: 写好 ' + HASHES_FILES.map((f) => path.relative(REPO, f)).join('、') + '（' + hashes.size + ' 段内联脚本）和 space/web/static/_headers');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error('gen-csp: ' + (e && e.message ? e.message : e));
    process.exit(1);
  });
}
