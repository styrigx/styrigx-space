// space/workers/atlas/src/book/api/_lib.js
// 书库共用：书目行映射、R2 键规则、Range 解析、R2 文件响应、上传上限、按 id 读一本。下划线开头：不是接口（路由表见 ../routes.js）。
// 响应一律信封（API 契约 A4 book，SGX-API-001 §4；atlas 公用 common/http.js 的 ok / fail，码登记在 src/errors.js）；
// 书文件、封面不套信封，开始写 body 之前出的错照样回失败信封（§4.3）。
// 「看不到就 404」与「不存在」同一个回答：common.not_found（privateNotFound 用本文件的 notFound）。
import { ok, fail, methodNotAllowed, NO_STORE } from '../../common/http.js';
import { isoOf } from '../../common/time.js';


/** 书目对外的列（不含内部 r2_key） */
export const BOOK_COLUMNS = 'id,title,author,lang,format,size,sha256,cover_key,pages,tags,visibility,in_shelf,created_at,updated_at';

/** 单文件上传上限：500 MB（init 按客户端报的 size 拦） */
export const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;

/* ---------- R2 键（R2_BOOKS，桶 styrigx-atlas，统一在 book/ 下） ----------
 * 书文件：book/files/<uuid>.epub|pdf（uuid 由 POST /api/uploads 生成，也是书的 id）
 * 封面：  book/covers/<uuid>.webp（uuid 由 POST /api/covers 生成；早期的封面是 book/covers/<书 id>.webp，补封面认这种） */
export const FILE_PREFIX = 'book/files/';
export const COVER_PREFIX = 'book/covers/';
export const FILE_KEY_RE = /^book\/files\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(epub|pdf)$/;
export const COVER_KEY_RE = /^book\/covers\/[a-f0-9-]+\.webp$/;

/** 书文件键里的 id（book/files/<id>.<ext> → <id>） @param {string} key */
export function idOfFileKey(key) {
  return key.slice(FILE_PREFIX.length, key.lastIndexOf('.'));
}

/** 书是不是私密（visibility 不是 public 一律按私密） @param {any} row */
export function isPrivateBook(row) {
  return !row || row.visibility !== 'public';
}

export function safeParseTags(raw) {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/**
 * D1 行 → 对外书目（不暴露 r2_key）。id 是字符串，时间是 ISO（SGX-API-001 §6）。
 * percent / progress_updated_at 只在查询带了进度列时才有（GET /api/books 给能看私密的人 LEFT JOIN book_progress；访客不带）。
 */
export function rowToBook(row) {
  if (!row) return null;
  const book = {
    id: String(row.id),
    title: row.title,
    author: row.author ?? '',
    lang: row.lang ?? '',
    format: row.format,
    size: row.size,
    sha256: row.sha256,
    cover_key: row.cover_key ?? null,
    pages: row.pages ?? 0,
    tags: safeParseTags(row.tags),
    visibility: row.visibility,
    in_shelf: row.in_shelf ? 1 : 0,
    created_at: isoOf(row.created_at),
    updated_at: isoOf(row.updated_at),
  };
  if (row.percent !== undefined) book.percent = row.percent == null ? null : Number(row.percent);
  if (row.progress_updated_at !== undefined) book.progress_updated_at = isoOf(row.progress_updated_at);
  return book;
}

/* ---------- 存储 ----------
 * 存储可用 = 绑了 R2_BOOKS。没绑时：上传 / 写入类 503 book.storage_unavailable；读取类 404（当文件不存在）；删除只删 D1。
 * 没绑 D1_BOOKS：一律 503 common.unavailable。 */
export function storageEnabled(env) {
  return !!(env && env.R2_BOOKS);
}

export function storageDisabledResponse() {
  return fail('book.storage_unavailable');
}

/** 没绑 D1 → 503 响应；绑了 → null */
export function dbMissing(env) {
  return env && env.D1_BOOKS ? null : fail('common.unavailable');
}

/** 404 common.not_found（不存在、看不到的私密书都是它） */
export function notFound() {
  return fail('common.not_found');
}

export function contentTypeForFormat(format) {
  return format === 'pdf' ? 'application/pdf' : 'application/epub+zip';
}

/**
 * 解析 Range 头。返回 {start,end} | 'unsatisfiable'（416） | null（没有头或格式不对 → 按整个文件 200）。
 * @param {string|null} header @param {number} size
 */
export function parseRange(header, size) {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null;
  const [, s, e] = m;
  if (s === '' && e === '') return null;
  let start;
  let end;
  if (s === '') {
    /* bytes=-N：最后 N 个字节 */
    const tail = parseInt(e, 10);
    if (!Number.isFinite(tail) || tail <= 0) return null;
    start = Math.max(0, size - tail);
    end = size - 1;
  } else {
    start = parseInt(s, 10);
    end = e === '' ? size - 1 : parseInt(e, 10);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
    if (start >= size || start > end) return 'unsatisfiable';
    end = Math.min(end, size - 1);
  }
  return { start, end };
}

/**
 * 从 R2 取文件回给浏览器（不套信封），支持单段 Range（206 + Content-Range / Accept-Ranges）。
 * 开始写 body 之前的错回失败信封：存储不可用 / 对象不在 → 404 common.not_found；范围不合法 → 416 book.range_not_satisfiable。
 * cacheControl 给私密书用（private, no-store）；公开书不加。
 * @param {Record<string, any>} env @param {string} r2Key @param {string} contentType @param {string|null} rangeHeader @param {string} [cacheControl]
 */
export async function serveR2File(env, r2Key, contentType, rangeHeader, cacheControl) {
  if (!storageEnabled(env)) return notFound();
  const meta = await env.R2_BOOKS.head(r2Key);
  if (!meta) return notFound();
  const size = meta.size;
  const range = parseRange(rangeHeader, size);
  const cache = cacheControl ? { 'Cache-Control': cacheControl } : {};

  if (range === 'unsatisfiable') {
    return fail('book.range_not_satisfiable', { size }, { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes */${size}` });
  }

  if (range) {
    const { start, end } = range;
    const obj = await env.R2_BOOKS.get(r2Key, { range: { offset: start, length: end - start + 1 } });
    if (!obj) return notFound();
    return new Response(obj.body, {
      status: 206,
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(end - start + 1),
        'Content-Range': `bytes ${start}-${end}/${size}`,
        'Accept-Ranges': 'bytes',
        'Content-Disposition': 'inline',
        ...cache,
      },
    });
  }

  const obj = await env.R2_BOOKS.get(r2Key);
  if (!obj) return notFound();
  return new Response(obj.body, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Content-Length': String(size),
      'Accept-Ranges': 'bytes',
      'Content-Disposition': 'inline',
      ...cache,
    },
  });
}

/** 读 JSON body；坏 JSON → { response: 400 common.bad_json } @param {Request} request */
export async function readJson(request) {
  try {
    return { body: await request.json() };
  } catch {
    return { response: fail('common.bad_json') };
  }
}

/** 400 common.bad_params，detail.field 指出是哪个参数 @param {string} field */
export function badParam(field) {
  return fail('common.bad_params', { field });
}

/** 路径里的 <id>（books/<id>…）：app.js 已解码；空 → '' @param {any} context */
export function idParam(context) {
  const id = context && context.params ? context.params.id : '';
  return typeof id === 'string' ? id : '';
}

export { ok, fail, methodNotAllowed, NO_STORE };
