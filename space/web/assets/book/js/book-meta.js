/**
 * @fileoverview 书文件的本地处理（上传页、书架「从书里重新提取封面」共用）：文件头校验、SHA-256、读元数据和封面、图片压成 WebP。
 * EPUB 用 foliate-js、PDF 用 pdf.js，都是 /book/vendor/ 下的本地副本（space/scripts/gen/sync-book-vendor.mjs 从 node_modules 拷），按需动态 import。
 * vendor 地址由页面给（<main data-bo-vendor>），这里不写死，构建时也不打包第三方库。
 */

/** 单本上限：500 MB（和接口 init 的 MAX_UPLOAD_BYTES 一致） */
export const MAX_BYTES = 500 * 1024 * 1024;

let vendorBase = '/book/vendor/';
/** @param {string} base 以 / 结尾的 vendor 地址 */
export function setVendorBase(base) { if (base) vendorBase = base; }
/** @param {string} rel */
export function vendorUrl(rel) { return vendorBase + rel; }

/** 动态 import 一个 vendor 模块（地址是运行时拼的，打包器不碰） @param {string} rel */
export function importVendor(rel) {
  const url = vendorUrl(rel);
  return import(url);
}

let pdfjs = null;
/** pdf.js（只加载一次；worker 同在 vendor 目录） */
export async function loadPdfjs() {
  if (!pdfjs) {
    pdfjs = await importVendor('pdfjs/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = vendorUrl('pdfjs/pdf.worker.min.mjs');
  }
  return pdfjs;
}

/**
 * 文件头校验（接口第 1 片也会再验一次）：.epub = zip（PK\x03\x04）且前 8 KB 里有 application/epub+zip；.pdf = %PDF。
 * @param {Blob & {name?: string}} file
 * @returns {Promise<{ok: true, format: 'epub'|'pdf'} | {ok: false, why: 'ext'|'magic'|'mimetype'}>}
 */
export async function checkMagic(file) {
  const name = String(file.name || '').toLowerCase();
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  const isZip = head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
  const isPdf = head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46;
  if (name.endsWith('.epub')) {
    if (!isZip) return { ok: false, why: 'magic' };
    const s = new TextDecoder('latin1').decode(new Uint8Array(await file.slice(0, 8192).arrayBuffer()));
    if (s.indexOf('application/epub+zip') === -1) return { ok: false, why: 'mimetype' };
    return { ok: true, format: 'epub' };
  }
  if (name.endsWith('.pdf')) return isPdf ? { ok: true, format: 'pdf' } : { ok: false, why: 'magic' };
  return { ok: false, why: 'ext' };
}

/** 整个文件的 SHA-256（十六进制小写；接口用它去重） @param {Blob} file */
export async function sha256hex(file) {
  const d = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(d), (x) => x.toString(16).padStart(2, '0')).join('');
}

/** 图片 → 宽 600 的 WebP（封面统一规格） @param {Blob} blob */
export async function toWebp600(blob) {
  const bmp = await createImageBitmap(blob);
  const w = 600, h = Math.max(1, Math.round(bmp.height * (600 / bmp.width)));
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  /** @type {CanvasRenderingContext2D} */ (cv.getContext('2d')).drawImage(bmp, 0, 0, w, h);
  if (bmp.close) bmp.close();
  const webp = await new Promise((res) => cv.toBlob(res, 'image/webp', 0.85));
  if (!webp) throw new Error('webp');
  return /** @type {Blob} */ (webp);
}

/** 多语言元数据字段（字符串 / {und: …} / {zh: …}）取一个字符串 @param {any} v */
function langStr(v) {
  if (!v) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'object') return v.und || Object.values(v)[0] || '';
  return String(v);
}

/** foliate-js 的 EPUB 要的 loader（zip.js 读 Blob；不开 web worker） @param {Blob} file */
async function zipLoader(file) {
  const zip = await importVendor('foliate-js/vendor/zip.js');
  zip.configure({ useWebWorkers: false });
  const reader = new zip.ZipReader(new zip.BlobReader(file));
  const entries = await reader.getEntries();
  const map = new Map(entries.map((e) => [e.filename, e]));
  const load = (f) => (name, ...args) => (map.has(name) ? f(map.get(name), ...args) : null);
  return {
    loadText: load((entry) => entry.getData(new zip.TextWriter())),
    loadBlob: load((entry, type) => entry.getData(new zip.BlobWriter(type))),
    getSize: (name) => { const e = map.get(name); return e ? (e.uncompressedSize || 0) : 0; },
  };
}

/**
 * EPUB 元数据：书名（没有用文件名）、作者（多位用 , 连）、语言、封面（WebP 600，没有 null）、页数（= 章节数）。
 * @param {Blob & {name?: string}} file
 */
export async function parseEpub(file) {
  const mod = await importVendor('foliate-js/epub.js');
  const book = await new mod.EPUB(await zipLoader(file)).init();
  const md = book.metadata || {};
  const title = langStr(md.title) || String(file.name || '').replace(/\.epub$/i, '');
  /* foliate 会把单元素数组压成标量：author 可能是字符串 / 对象 / 数组 */
  const authors = md.author == null ? [] : (Array.isArray(md.author) ? md.author : [md.author]);
  const author = authors.map((a) => langStr(a && a.name !== undefined ? a.name : a)).filter(Boolean).join(', ');
  const lang = Array.isArray(md.language) ? (md.language[0] || '') : (md.language || '');
  let coverBlob = null, pages = 0;
  try { const cb = await book.getCover(); if (cb) coverBlob = await toWebp600(cb); } catch (e) { /* 没封面 / 解不开就不要 */ }
  try { pages = (book.sections || []).length; } catch (e) { pages = 0; }
  try { if (book.destroy) book.destroy(); } catch (e) { /* 忽略 */ }
  return { title, author, lang: String(lang), coverBlob, pages };
}

/**
 * PDF 元数据：书名 / 作者（Info 字典，没有用文件名）、页数、封面（第 1 页渲染成 WebP 宽 600）。
 * @param {Blob & {name?: string}} file
 */
export async function parsePdf(file) {
  const lib = await loadPdfjs();
  const doc = await lib.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise;
  let title = '', author = '';
  try { const m = await doc.getMetadata(); if (m && m.info) { title = m.info.Title || ''; author = m.info.Author || ''; } } catch (e) { /* 没 Info */ }
  const pages = doc.numPages || 0;
  let coverBlob = null;
  try {
    const page = await doc.getPage(1);
    const vp = page.getViewport({ scale: 600 / page.getViewport({ scale: 1 }).width });
    const cv = document.createElement('canvas');
    cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
    await page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
    coverBlob = await new Promise((res) => cv.toBlob(res, 'image/webp', 0.85));
  } catch (e) { /* 渲染失败就没封面 */ }
  try { doc.destroy(); } catch (e) { /* 忽略 */ }
  return { title: title || String(file.name || '').replace(/\.pdf$/i, ''), author, lang: '', coverBlob, pages };
}

/**
 * 从书文件重新提取封面（书架详情「从书里重新提取」）：EPUB 取内嵌封面，PDF 取第 1 页；没有返回 null。
 * @param {Blob} blob 下载下来的书文件 @param {string} format epub | pdf
 */
export async function extractCover(blob, format) {
  const pdf = String(format || '').toLowerCase() === 'pdf';
  const named = new File([blob], 'book.' + (pdf ? 'pdf' : 'epub'));
  const meta = pdf ? await parsePdf(named) : await parseEpub(named);
  return (meta && meta.coverBlob) || null;
}
