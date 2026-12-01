/**
 * 书库 e2e 用的小书：在内存里现做一本 EPUB（不压缩的 zip，mimetype 放第一个）和一本两页的 PDF（xref 偏移现算），不进仓库、不放二进制文件。
 * 两本都比 3 KB 大一点，上传 e2e 用 1 KB 分片时能切出好几片。
 */

/** CRC-32（zip 用） */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
/** @param {Uint8Array} b */
function crc32(b) {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * 不压缩的 zip（store）：每个文件一个本地头 + 数据，最后中央目录和结尾记录。日期固定 1980-01-01。
 * @param {Array<[string, string]>} files [文件名, 内容]
 */
export function storedZip(files) {
  const enc = new TextEncoder();
  const chunks = [];
  const central = [];
  let off = 0;
  for (const [name, text] of files) {
    const nm = enc.encode(name), data = enc.encode(text), crc = crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0, 6); lh.writeUInt16LE(0, 8);
    lh.writeUInt16LE(0, 10); lh.writeUInt16LE(0x21, 12); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nm.length, 26); lh.writeUInt16LE(0, 28);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0, 8); ch.writeUInt16LE(0, 10);
    ch.writeUInt16LE(0, 12); ch.writeUInt16LE(0x21, 14); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(nm.length, 28); ch.writeUInt16LE(0, 30); ch.writeUInt16LE(0, 32); ch.writeUInt16LE(0, 34); ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38); ch.writeUInt32LE(off, 42);
    chunks.push(lh, Buffer.from(nm), Buffer.from(data));
    central.push(ch, Buffer.from(nm));
    off += 30 + nm.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(0, 4); end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16); end.writeUInt16LE(0, 20);
  return new Uint8Array(Buffer.concat([...chunks, cd, end]));
}

const para = (n, word) => Array.from({ length: n }, (_, i) => `<p>${word} ${i + 1}. The quick brown fox jumps over the lazy dog; 敏捷的棕色狐狸跳过了懒狗。</p>`).join('\n');

/**
 * 章节脚本（o.script，阅读器 CSP e2e 用）：第一章里一段内联 <script>（foliate 不剥脚本，章节进 blob: iframe，sandbox 含 allow-scripts allow-same-origin）。
 * 能跑的话会在章节自己和父页面（阅读器）的 <html> 上写 data-epub-script；阅读器强制的 script-src 应该把它拦下。
 * （外链 <script src> 不用测：foliate 的 Loader.allowScript 默认 false，manifest 里的脚本文件根本不会被换成 blob: 地址。）
 */
export const EPUB_SCRIPT_INLINE = "try { parent.document.documentElement.setAttribute('data-epub-script', 'ran'); } catch (e) { /* 忽略 */ }\ndocument.documentElement.setAttribute('data-epub-script', 'ran');";

/** 两章的小 EPUB（EPUB 3：nav 目录、书名、作者、语言） @param {{title?: string, author?: string, script?: boolean}} [o] */
export function tinyEpub(o = {}) {
  const title = o.title || 'Tiny Book';
  const author = o.author || 'Test Author';
  const scripts = o.script ? `<script>//<![CDATA[\n${EPUB_SCRIPT_INLINE}\n//]]></script>\n` : '';
  const xhtml = (t, body) => `<?xml version="1.0" encoding="utf-8"?>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en"><head><title>${t}</title></head><body><h1>${t}</h1>\n${body}\n</body></html>`;
  return storedZip([
    ['mimetype', 'application/epub+zip'],
    ['META-INF/container.xml', '<?xml version="1.0"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'],
    ['OEBPS/content.opf', `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">urn:uuid:00000000-0000-4000-8000-00000000e2e0</dc:identifier><dc:title>${title}</dc:title><dc:creator>${author}</dc:creator><dc:language>en</dc:language><meta property="dcterms:modified">2026-11-29T00:00:00Z</meta></metadata>
<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"${o.script ? ' properties="scripted"' : ''}/><item id="c2" href="ch2.xhtml" media-type="application/xhtml+xml"/></manifest>
<spine><itemref idref="c1"/><itemref idref="c2"/></spine>
</package>`],
    ['OEBPS/nav.xhtml', xhtml('Contents', '<nav epub:type="toc"><ol><li><a href="ch1.xhtml">Chapter One</a></li><li><a href="ch2.xhtml">Chapter Two</a></li></ol></nav>')],
    ['OEBPS/ch1.xhtml', xhtml('Chapter One', scripts + para(14, 'Lantern'))],
    ['OEBPS/ch2.xhtml', xhtml('Chapter Two', para(14, 'Harbor'))],
  ]);
}

/** 两页的小 PDF（Info 里有书名、作者；每页几行 Helvetica 文字） @param {{title?: string, author?: string}} [o] */
export function tinyPdf(o = {}) {
  const title = o.title || 'Tiny PDF';
  const author = o.author || 'Test Author';
  const page = (n) => {
    const lines = Array.from({ length: 24 }, (_, i) => `BT /F1 12 Tf 56 ${760 - i * 26} Td (Page ${n} line ${i + 1}: the quick brown fox jumps over the lazy dog) Tj ET`);
    return lines.join('\n');
  };
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    null, null,
    `<< /Title (${title}) /Author (${author}) >>`,
  ];
  const streams = { 6: page(1), 7: page(2) };
  let out = '%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n';
  const offsets = [];
  for (let i = 0; i < objs.length; i++) {
    const id = i + 1;
    offsets.push(Buffer.byteLength(out, 'latin1'));
    const body = streams[id] != null ? `<< /Length ${Buffer.byteLength(streams[id], 'latin1')} >>\nstream\n${streams[id]}\nendstream` : objs[i];
    out += `${id} 0 obj\n${body}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((n) => String(n).padStart(10, '0') + ' 00000 n \n').join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 8 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, 'latin1'));
}
