// workers/atlas-core/src/book/api/_lib.js
// 书库共用：建表语句、书目行映射、R2 键规则、Range 解析、R2 文件响应、上传上限。下划线开头：不是接口（路由表见 ../routes.js）。
// JSON 响应 / 错误形状用奇趣的 _lib.js（{ok:false, error}，private, no-store），和 atlas-core 其他产品一致；
// 「看不到就 404」与「不存在」同一个回答（common/visibility.js privateNotFound 回的也是 not-found）。
import { json, err } from '../../curio/api/_lib.js';

/**
 * 书库三张表（D1_BOOKS，库 styrigx-atlas-core）。线上由 migrations/0003_book.sql 建，这里的语句与它一致（core.test.mjs 核对），运行时不建表。
 * - book_items：书目；sha256 唯一（去重、秒传判断）；visibility private / public；in_shelf 1 = 上书单
 * - book_progress：阅读进度，一本一行（book_id 主键，upsert）
 * - book_upload_sessions：分片上传会话（uploadId ↔ R2 键，2 小时内有效；续传靠它）
 */
export const BOOK_SCHEMA = Object.freeze([
  `CREATE TABLE book_items (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  author TEXT DEFAULT '',
  lang TEXT DEFAULT '',
  format TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL UNIQUE,
  r2_key TEXT NOT NULL,
  cover_key TEXT,
  pages INTEGER DEFAULT 0,
  tags TEXT DEFAULT '[]',
  visibility TEXT DEFAULT 'private' CHECK(visibility IN ('private','public')),
  in_shelf INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
)`,
  'CREATE INDEX book_items_visibility ON book_items (visibility)',
  'CREATE INDEX book_items_created ON book_items (created_at DESC)',
  `CREATE TABLE book_progress (
  book_id TEXT PRIMARY KEY,
  location TEXT DEFAULT '',
  percent REAL DEFAULT 0,
  updated_at INTEGER NOT NULL
)`,
  `CREATE TABLE book_upload_sessions (
  upload_id TEXT PRIMARY KEY,
  r2_key TEXT NOT NULL,
  created_at INTEGER NOT NULL
)`,
]);

/** 书目对外的列（不含内部 r2_key） */
export const BOOK_COLUMNS = 'id,title,author,lang,format,size,sha256,cover_key,pages,tags,visibility,in_shelf,created_at,updated_at';

/** 单文件上传上限：500 MB（init 按客户端报的 size 拦） */
export const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;

/* ---------- R2 键（R2_BOOKS，桶 styrigx-atlas-core，统一在 book/ 下） ----------
 * 书文件：book/files/<uuid>.epub|pdf（uuid 由 init 生成，也是书的 id）
 * 封面：  book/covers/<uuid>.webp（uuid 由客户端生成，按格式严格校验） */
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
 * D1 行 → 对外书目（不暴露 r2_key）。
 * percent / progress_updated_at 只在查询带了进度列时才有（/api/private/books LEFT JOIN book_progress；公开列表不带）。
 */
export function rowToBook(row) {
  if (!row) return null;
  const book = {
    id: row.id,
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
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
  if (row.percent !== undefined) book.percent = row.percent == null ? null : Number(row.percent);
  if (row.progress_updated_at !== undefined) book.progress_updated_at = row.progress_updated_at ?? null;
  return book;
}

/* ---------- 存储 ----------
 * 存储可用 = 绑了 R2_BOOKS。没绑时：上传 / 写入类 503 storage；读取类 404（当文件不存在）；删除只删 D1。 */
export function storageEnabled(env) {
  return !!(env && env.R2_BOOKS);
}

export function storageDisabledResponse() {
  return err('storage', 503);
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
 * 从 R2 取文件回给浏览器，支持单段 Range（206 + Content-Range / Accept-Ranges，范围不合法 416）。
 * 存储不可用 / 对象不在 → 404 not-found。cacheControl 给私密书用（private, no-store）；公开书不加。
 * @param {Record<string, any>} env @param {string} r2Key @param {string} contentType @param {string|null} rangeHeader @param {string} [cacheControl]
 */
export async function serveR2File(env, r2Key, contentType, rangeHeader, cacheControl) {
  if (!storageEnabled(env)) return err('not-found', 404);
  const meta = await env.R2_BOOKS.head(r2Key);
  if (!meta) return err('not-found', 404);
  const size = meta.size;
  const range = parseRange(rangeHeader, size);
  const cache = cacheControl ? { 'Cache-Control': cacheControl } : {};

  if (range === 'unsatisfiable') {
    return new Response(null, {
      status: 416,
      headers: { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes */${size}`, ...cache },
    });
  }

  if (range) {
    const { start, end } = range;
    const obj = await env.R2_BOOKS.get(r2Key, { range: { offset: start, length: end - start + 1 } });
    if (!obj) return err('not-found', 404);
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
  if (!obj) return err('not-found', 404);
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

/** 读 JSON body；坏 JSON → { response: 400 bad-json } @param {Request} request */
export async function readJson(request) {
  try {
    return { body: await request.json() };
  } catch {
    return { response: err('bad-json', 400) };
  }
}

export { json, err };
