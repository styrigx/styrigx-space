/**
 * @fileoverview 阅读器的纯逻辑（没有 DOM，Node 单测直接 import：tests/book/book-core.test.mjs）：设置的默认值与钳制、页边距换算、
 * 本地 / 接口两份进度取新的、文件格式判断、EPUB 样式表。reader.js 只管渲染和事件。
 */

/** localStorage 键：阅读设置（全部书共用）、单本进度（sgx-book-progress-<id>） */
export const LS_SETTINGS = 'sgx-book-reader';
export const lsProgressKey = (/** @type {string} */ id) => 'sgx-book-progress-' + id;

/** 页边距滑块的范围（px 刻度，换算成 foliate 的左右 gap 百分比） */
export const MARGIN_MIN = 16;
export const MARGIN_MAX = 120;
export const MARGIN_DEF = 48;
/** foliate 的上下 margin（页眉页脚高度）：固定，必须带单位 */
export const CHROME_MARGIN = '32px';

export const DEFAULTS = Object.freeze({ fontSize: 18, lineHeight: 1.8, margin: MARGIN_DEF, flow: 'paginated', pdfMode: 'width', pdfScale: 1 });

const clamp = (/** @type {number} */ v, /** @type {number} */ a, /** @type {number} */ b) => Math.min(b, Math.max(a, v));
const num = (/** @type {any} */ v, /** @type {number} */ d) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d);

/**
 * 读到的设置（可能缺键、类型不对）→ 合法设置。
 * @param {any} raw
 * @returns {{fontSize: number, lineHeight: number, margin: number, flow: 'paginated'|'scrolled', pdfMode: 'width'|'page'|'custom', pdfScale: number}}
 */
export function sanitizeSettings(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    fontSize: clamp(Math.round(num(r.fontSize, DEFAULTS.fontSize)), 14, 26),
    lineHeight: Math.round(clamp(num(r.lineHeight, DEFAULTS.lineHeight), 1.4, 2.6) * 10) / 10,
    margin: clamp(num(r.margin, MARGIN_DEF), MARGIN_MIN, MARGIN_MAX),
    flow: r.flow === 'scrolled' ? 'scrolled' : 'paginated',
    pdfMode: r.pdfMode === 'page' || r.pdfMode === 'custom' ? r.pdfMode : 'width',
    pdfScale: Math.round(clamp(num(r.pdfScale, 1), 0.3, 4) * 100) / 100,
  };
}

/** 页边距（16–120）→ foliate gap（4%–14%） @param {number} m */
export function marginToGap(m) {
  const v = clamp(num(m, MARGIN_DEF), MARGIN_MIN, MARGIN_MAX);
  return (4 + (v - MARGIN_MIN) * (10 / (MARGIN_MAX - MARGIN_MIN))).toFixed(1) + '%';
}

/** 进度时间 → 毫秒（数字、数字串、ISO 串都认；认不出 0） @param {any} v */
function ms(v) {
  if (v == null || v === '') return 0;
  if (typeof v === 'number') return v;
  const n = Number(v);
  if (Number.isFinite(n)) return n;
  const t = Date.parse(String(v));
  return Number.isFinite(t) ? t : 0;
}

/**
 * 本地和接口两份进度取新的（接口没有记录时回 {}）；都没有 null。
 * @param {any} local {location, percent, updated_at} @param {any} remote 同上
 */
export function pickProgress(local, remote) {
  const ok = (/** @type {any} */ p) => p && typeof p === 'object' && p.location != null && p.location !== '';
  const l = ok(local) ? local : null, r = ok(remote) ? remote : null;
  if (!l) return r;
  if (!r) return l;
  return ms(r.updated_at) >= ms(l.updated_at) ? r : l;
}

/** EPUB 的进度位置是 CFI；不是就 null @param {any} p */
export function epubLocation(p) {
  const loc = p && typeof p.location === 'string' ? p.location : '';
  return loc.indexOf('epubcfi(') === 0 ? loc : null;
}

/** PDF 的进度位置是页码（接口存成字符串）；钳到 1–n，没有 1 @param {any} p @param {number} n */
export function pdfLocation(p, n) {
  const v = p ? Number(p.location) : NaN;
  return Number.isFinite(v) && v >= 1 ? clamp(Math.round(v), 1, Math.max(1, n)) : 1;
}

/**
 * 文件格式：书目的 format 优先，没有再看文件头（%PDF / PK）。
 * @param {string} format @param {ArrayBuffer|Uint8Array} buf
 * @returns {'epub'|'pdf'|''}
 */
export function detectFormat(format, buf) {
  const f = String(format || '').toLowerCase();
  if (f.indexOf('epub') >= 0) return 'epub';
  if (f.indexOf('pdf') >= 0) return 'pdf';
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf.slice(0, 4));
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return 'pdf';
  if (b[0] === 0x50 && b[1] === 0x4b) return 'epub';
  return '';
}

/**
 * EPUB 正文的样式表（foliate renderer.setStyles）：字号、行距，颜色取共享外壳调色板的当前值（页面底色 / 正文色 / 主题色）。
 * @param {{fontSize: number, lineHeight: number}} s @param {{bg: string, fg: string, link: string, dark: boolean}} c
 */
export function epubCss(s, c) {
  return '@namespace epub "http://www.idpf.org/2007/ops";\n'
    + 'html{font-size:' + s.fontSize + 'px;background:' + c.bg + ';color:' + c.fg + ';color-scheme:' + (c.dark ? 'dark' : 'light') + '}\n'
    + 'body{color:' + c.fg + ';background:transparent}\n'
    + 'p,li,blockquote,dd{line-height:' + s.lineHeight + ';text-align:justify;-webkit-hyphens:manual;hyphens:manual;hanging-punctuation:allow-end last;widows:2;orphans:2}\n'
    + 'a:link,a:visited{color:' + c.link + '}\n'
    + 'img,svg,video{max-width:100%}\n'
    + 'pre{white-space:pre-wrap!important}\n';
}

/** 屏幕横坐标落在正文哪一区：左 32% 上一页、右 32% 下一页、中间显隐上下栏 @param {number} x @param {number} left @param {number} width @param {number} [edge] */
export function tapZone(x, left, width, edge) {
  if (!(width > 0)) return 'mid';
  const r = (x - left) / width, e = edge || 0.32;
  if (r < e) return 'prev';
  if (r > 1 - e) return 'next';
  return 'mid';
}
