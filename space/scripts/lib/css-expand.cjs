/**
 * @fileoverview 展开 CSS 里的 @import './x.css';（只认相对路径、按出现顺序、整行一条），给不走 Tailwind 的子站样式用（书库 assets/book/css/input.css）。
 * 规则同博客 space/scripts/blog/build-css.mjs 的 expand：每段前加一行「---- 文件名 ----」注释，循环引用 / 找不到文件直接抛错；不压缩（Hugo 压缩 + 加指纹）。
 */
const fs = require('fs');
const path = require('path');

/**
 * @param {string} file 入口文件（绝对路径）
 * @param {string} [base] 段注释里的路径相对谁（默认入口所在目录）
 * @param {Set<string>} [seen]
 * @returns {string}
 */
function expandImports(file, base, seen) {
  const root = base || path.dirname(file);
  const s = seen || new Set();
  if (s.has(file)) throw new Error('循环 @import：' + file);
  s.add(file);
  return fs.readFileSync(file, 'utf8').replace(/^@import\s+'(\.[^']+)';\s*$/gm, (_, rel) => {
    const f = path.resolve(path.dirname(file), rel);
    if (!fs.existsSync(f)) throw new Error('找不到 ' + rel + '（' + file + '）');
    return '/* ---- ' + path.relative(root, f) + ' ---- */\n' + expandImports(f, root, s);
  });
}

module.exports = { expandImports };
