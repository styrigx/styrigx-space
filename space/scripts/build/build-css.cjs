/* CSS 构建脚本，分两步：
   1. Tailwind CLI 单独构建 tw-input.css → 临时文件；
   2. 把整份 Tailwind 产物包进 @layer tw { }，再拼接自定义分层 CSS（input.css）。
   两步构建最初是因为 Tailwind 3 会把 @layer 里的 @media 变体提升到层外（优先级高于所有层）；
   现在是 Tailwind 4（产物自带 theme / base / components / utilities 层，包进 tw 后成为其子层），
   是否还必须两步没有重新验证，先保持不变。
   合站（2026-11）起顺带构建子站的样式（同一个 Hugo 站要全部样式才能构建），各自一份、互不扫描：
     博客  node space/scripts/blog/build-css.mjs → space/web/assets/blog/css/main.css
     奇趣 / 日刻 / 音乐 / 游戏  tailwindcss -i space/web/assets/<站>/css/input.css -o space/web/assets/<站>/css/main.css --minify
     书库  不用 Tailwind：space/web/assets/book/css/input.css 按 @import 顺序展开（space/scripts/lib/css-expand.cjs）→ space/web/assets/book/css/main.css（Hugo 压缩）
   子站样式一律压缩（同合站前），--minify 只管主站。--main-only：只构建主站。
   用法：node space/scripts/build/build-css.cjs [--minify] [--main-only] */
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..', 'web');
const minify = process.argv.includes('--minify');
const tmpTw = path.join(root, 'assets/common/css/.tw-out.css');

execSync(
  `npx @tailwindcss/cli -i assets/common/css/tw-input.css -o "${tmpTw}"${minify ? ' --minify' : ''}`,
  { cwd: root, stdio: 'inherit' }
);

const tw = fs.readFileSync(tmpTw, 'utf8');
const src = fs.readFileSync(path.join(root, 'assets/common/css/input.css'), 'utf8');
fs.unlinkSync(tmpTw);
/* 2026-10-24 PR3：--minify 时自定义分层 CSS 也压缩（以前只压了 Tailwind 那段，input.css 的注释和缩进原样进 main.css）。
   只去注释、收空白（space/scripts/lib/css-min.cjs），不改任何选择器 / 属性 / 值 / 顺序；单测核对压缩前后逐条声明一致。 */
const custom = minify ? require('../lib/css-min.cjs').minifyCss(src) : src;

const out =
  '@layer tw, reset, tokens, sgx-base, sgx-components, sgx-utilities, overrides;\n' +
  '@layer tw{\n' + tw + '\n}\n' +
  custom;

fs.writeFileSync(path.join(root, 'assets/common/css/main.css'), out);
console.log('CSS built:', out.length, 'bytes');

/* Tailwind 实际安装版本 → data/common/tailwind.json（设置 › 关于 页显示）。
   Hugo 只能读网站目录内的文件，读不到根目录的 package-lock.json，所以在这里转一手。 */
const lock = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'package-lock.json'), 'utf8'));
const twPkg = (lock.packages || {})['node_modules/tailwindcss'];
fs.writeFileSync(path.join(root, 'data/common/tailwind.json'), JSON.stringify({ version: twPkg ? twPkg.version : '' }) + '\n');

/* 子站的样式（合站 2026-11；合站前在 space/scripts/build-sites.mjs 里各站构建前跑；music 搬家第 3 步加 music） */
if (!process.argv.includes('--main-only')) {
  const repo = path.join(__dirname, '..', '..', '..');
  execSync(`"${process.execPath}" space/scripts/blog/build-css.mjs`, { cwd: repo, stdio: 'inherit' });
  /* music：music 搬家第 3 步（2026-11-21）起的第四个子站，assets/music/css/input.css（只要主题 + 工具类，音乐页同时引奇趣的 main.css） */
  /* games：奇趣重组 PR 2（2026-11-22）起的第五个子站，assets/games/css/input.css（同 music：只要主题 + 工具类 + 游戏自己的规则，游戏页同时引奇趣的 main.css） */
  for (const site of ['curio', 'daymark', 'music', 'games']) {
    execSync(`npx --no-install tailwindcss -i space/web/assets/${site}/css/input.css -o space/web/assets/${site}/css/main.css --minify`, { cwd: repo, stdio: 'inherit' });
  }
  /* book：书库（设计稿 space-tasks「2026-11-28 书库并入 space 设计稿-v1.0」）是第六个子站，样式全是自己写的 bo- 类，只 @import 共享外壳的 tokens.css / frame.css，不过 Tailwind */
  const bookCss = path.join(root, 'assets/book/css');
  const book = require('../lib/css-expand.cjs').expandImports(path.join(bookCss, 'input.css'));
  fs.writeFileSync(path.join(bookCss, 'main.css'), book);
  console.log('CSS built:', book.length, 'bytes → space/web/assets/book/css/main.css');
}
