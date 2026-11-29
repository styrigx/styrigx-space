#!/usr/bin/env node
/**
 * 书库阅读器的第三方库：从 node_modules 拷到 space/web/static/book/vendor/（发布在 /book/vendor/…，不走 CDN），产物进仓库。
 * 版本只在根 package.json 的 devDependencies 定（foliate-js、pdfjs-dist，写死版本号）；升级 = 改版本 → npm install → 重跑本脚本。
 * 只拷阅读器和上传解析实际用到的文件（白名单），第三方库自己的 LICENSE 一并保留：
 *   foliate-js：只处理 EPUB（view / epub / 分页 / 搜索 …，zip.js 与 fflate 解压）；dict / fb2 / mobi / comic-book 等格式和演示杂项不拷。
 *   pdfjs-dist：只要压缩版的库和 worker（pdf.min.mjs / pdf.worker.min.mjs）。
 * 用法：node space/scripts/gen/sync-book-vendor.mjs          重新拷一遍（先清空目标目录）
 *       node space/scripts/gen/sync-book-vendor.mjs --check  只核对（缺文件、多文件、内容不同都报错；CI 用）
 */
import { copyFileSync, mkdirSync, rmSync, existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const OUT = path.join(REPO, 'space/web/static/book/vendor');

/** 目标子目录 → { 源目录（node_modules 里）, 文件清单（相对源目录，拷到目标子目录同名位置） } */
export const VENDOR = Object.freeze({
  'foliate-js': {
    src: 'node_modules/foliate-js',
    files: ['view.js', 'epub.js', 'epubcfi.js', 'progress.js', 'overlayer.js', 'text-walker.js', 'paginator.js', 'search.js', 'tts.js', 'fixed-layout.js',
      'vendor/zip.js', 'vendor/fflate.js', 'LICENSE'],
  },
  pdfjs: {
    src: 'node_modules/pdfjs-dist',
    files: ['build/pdf.min.mjs', 'build/pdf.worker.min.mjs', 'LICENSE'],
    /* build/ 下的文件拷到目标目录根上（页面引 /book/vendor/pdfjs/pdf.min.mjs） */
    flatten: 'build/',
  },
});

/** 某个清单文件在目标目录里的相对路径 */
function dstOf(dir, spec, f) {
  return path.join(dir, spec.flatten && f.startsWith(spec.flatten) ? f.slice(spec.flatten.length) : f);
}

function listFiles(dir, base = dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? listFiles(p, base) : [path.relative(base, p)];
  });
}

function run(check) {
  const errors = [];
  for (const [dir, spec] of Object.entries(VENDOR)) {
    const src = path.join(REPO, spec.src);
    if (!existsSync(src)) { errors.push(`缺 ${spec.src}，先 npm install`); continue; }
    const dst = path.join(OUT, dir);
    const want = new Set(spec.files.map((f) => path.relative(dst, dstOf(dst, spec, f))));
    if (check) {
      for (const f of spec.files) {
        const a = path.join(src, f), b = dstOf(dst, spec, f);
        if (!existsSync(a)) errors.push(`${spec.src}/${f} 不存在（版本变了？）`);
        else if (!existsSync(b)) errors.push(`缺 ${path.relative(REPO, b)}`);
        else if (!readFileSync(a).equals(readFileSync(b))) errors.push(`${path.relative(REPO, b)} 和 ${spec.src}/${f} 不一致`);
      }
      for (const f of listFiles(dst)) if (!want.has(f)) errors.push(`多出 ${path.relative(REPO, path.join(dst, f))}（不在白名单里）`);
      continue;
    }
    rmSync(dst, { recursive: true, force: true });
    for (const f of spec.files) {
      const a = path.join(src, f);
      if (!existsSync(a)) { errors.push(`${spec.src}/${f} 不存在`); continue; }
      const b = dstOf(dst, spec, f);
      mkdirSync(path.dirname(b), { recursive: true });
      copyFileSync(a, b);
    }
    console.log('book vendor:', spec.src, '→', path.relative(REPO, dst));
  }
  return errors;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  const errors = run(check);
  if (errors.length) {
    for (const e of errors) console.error('✗ ' + e);
    console.error(check ? '书库 vendor 不同步：node space/scripts/gen/sync-book-vendor.mjs 重新拷' : '书库 vendor 拷贝失败');
    process.exit(1);
  }
  console.log(check ? 'OK: book vendor in sync' : 'book vendor: done');
}
