/**
 * 书库接口单测共用（tests/workers/atlas-core/book*.test.mjs）：node:sqlite 包成 D1、内存 R2（含分片上传）、网关 SpaceVerifier 的 v6 替身、发请求。
 *
 * v6 替身用真的账号路由表 + permits（同 ../_v6admit.mjs admitFor 的判断），身份按「谁」：
 * - null      没有 v6 身份（访客）
 * - 'reader'  只有 book-use（看得到私密书、能记进度，管不了）
 * - 'keeper'  只有 book-manage（manage 包含 use）
 * - 'alice'   只有 music-use（别的产品的组，对书库等于没组）
 * - 'temp'    有身份、没有组
 * - 'styrigx' 站长（默认组，含 book-use / book-manage）
 * - 'root'    root
 * 请求里都带 sgx-session cookie（没有这个 cookie 不问网关）。
 */
import '../account/_cf-workers.mjs'; /* cloudflare:workers 替身：src/app.js 经日刻 index.js 再导出 HourlyJob（WorkerEntrypoint） */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const SRC = REPO + '/workers/atlas-core/src';
const ACC = REPO + '/workers/account/src/access/';
const RA = await import(ACC + 'route-access.js');
const AD = await import(ACC + 'admit.js');
const G = await import(ACC + 'groups.js');

export const worker = (await import(SRC + '/app.js')).default;

const WHO = Object.freeze({
  reader: { uid: 1004, name: 'reader', groups: ['book-use'], rescue: false },
  keeper: { uid: 1000, name: 'styrigx', groups: ['book-manage'], rescue: false },
  alice: { uid: 1001, name: 'alice', groups: ['music-use'], rescue: false },
  temp: { uid: 1002, name: 'temp', groups: [], rescue: false },
  styrigx: { uid: 1000, name: 'styrigx', groups: [...G.STYRIGX_DEFAULT_GROUPS], rescue: false },
  root: { uid: 0, name: 'root', groups: [], rescue: false },
});

/** 网关 SpaceVerifier 的替身（admit 只认真路由表 + permits）；calls 记每次 admit @param {string|null} who @param {any[]} [calls] */
export function bookSpace(who, calls) {
  const id = who && WHO[who] ? WHO[who] : null;
  return {
    async admit(cookie, method, p, opts) {
      if (calls) calls.push({ method, path: p, opts });
      const asked = !!(opts && opts.action !== undefined);
      const action = asked ? String(opts.action) : '';
      const rule = RA.ruleOf(method, p);
      if (asked && !(rule && rule.actions && Object.prototype.hasOwnProperty.call(rule.actions, action))) return { allowed: false, uid: id ? id.uid : null, action };
      const level = RA.levelOf(method, p, asked ? { action } : undefined);
      if (!rule || !level) return { allowed: false, uid: null, action };
      const allowed = AD.admitDecision(id, level, { rescue: false });
      return { allowed, uid: id ? id.uid : null, root: !!id && id.uid === 0, rescue: false, action };
    },
  };
}

/** node:sqlite 包成 D1（按 migrations/0003_book.sql 建表） */
export function makeD1() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(REPO + '/workers/atlas-core/migrations/0003_book.sql', 'utf8'));
  const runIt = (sql, args) => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } });
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    run: async () => runIt(sql, args),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async () => db.prepare(sql).get(...args) || null,
    _exec: () => runIt(sql, args),
  });
  return {
    raw: db,
    prepare: (sql) => stmt(sql),
    batch: async (list) => {
      db.exec('BEGIN');
      try { const out = list.map((s) => s._exec()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
}

/**
 * 内存 R2：get（含 range）/ head / put / delete（单个或数组）+ 分片上传（createMultipartUpload / resumeMultipartUpload，
 * uploadPart / abort / complete 是分片对象的方法，桶上没有）。fail：{ uploadPart, complete, head } 换成抛错。
 */
export function makeR2(fail = {}) {
  const m = new Map();
  const uploads = new Map();
  const calls = { abort: 0, uploadPart: 0, complete: 0, deleted: [] };
  let n = 0;
  const bytes = (v) => (v instanceof Uint8Array ? v : new Uint8Array(v));
  const mpu = (key, uploadId) => ({
    key,
    uploadId,
    async uploadPart(partNumber, value) {
      calls.uploadPart++;
      if (fail.uploadPart) throw new Error(fail.uploadPart);
      const u = uploads.get(uploadId);
      if (!u) throw new Error('NoSuchUpload');
      u.parts.set(partNumber, bytes(value));
      return { partNumber, etag: 'etag-' + partNumber };
    },
    async abort() {
      calls.abort++;
      if (!uploads.delete(uploadId)) throw new Error('NoSuchUpload');
    },
    async complete(parts) {
      calls.complete++;
      if (fail.complete) throw new Error(fail.complete);
      const u = uploads.get(uploadId);
      if (!u) throw new Error('NoSuchUpload');
      const chunks = parts.map((p) => u.parts.get(p.partNumber));
      if (chunks.some((c) => !c)) throw new Error('InvalidPart');
      const all = new Uint8Array(chunks.reduce((s, c) => s + c.length, 0));
      let o = 0;
      for (const c of chunks) { all.set(c, o); o += c.length; }
      m.set(key, { bytes: all, httpMetadata: {} });
      uploads.delete(uploadId);
      return {};
    },
  });
  return {
    m,
    uploads,
    calls,
    async put(key, value, opt = {}) { m.set(key, { bytes: bytes(value), httpMetadata: opt.httpMetadata || {} }); },
    async head(key) {
      if (fail.head) throw new Error(fail.head);
      const o = m.get(key);
      return o ? { size: o.bytes.length } : null;
    },
    async get(key, opt) {
      const o = m.get(key);
      if (!o) return null;
      const b = opt && opt.range ? o.bytes.slice(opt.range.offset, opt.range.offset + opt.range.length) : o.bytes;
      return { body: b, size: b.length, httpMetadata: o.httpMetadata };
    },
    async delete(keys) { for (const k of [].concat(keys)) { calls.deleted.push(k); m.delete(k); } },
    async createMultipartUpload(key) {
      const uploadId = 'mpu-' + ++n;
      uploads.set(uploadId, { key, parts: new Map() });
      return mpu(key, uploadId);
    },
    resumeMultipartUpload(key, uploadId) { return mpu(key, uploadId); },
  };
}

export const ORIGIN = 'https://styrigx.com';
export const CTX = { waitUntil() {} };

/** 一套环境：D1_BOOKS + R2_BOOKS（同一个库 / 桶的书库绑定） */
export function bookEnv(fail) {
  return { db: makeD1(), r2: makeR2(fail) };
}

/**
 * 发一个请求到 atlas-core（经 src/app.js 分流到书库）。
 * @param {string} p 公开地址路径（/book/api/...） @param {{who?: string|null, db: any, r2?: any, method?: string, body?: any, origin?: string|null, headers?: Record<string,string>, calls?: any[]}} o
 */
export function call(p, { who = null, db, r2, method = 'GET', body, origin = ORIGIN, headers = {}, calls } = /** @type {any} */ ({})) {
  const h = { Cookie: 'sgx-session=x', ...headers };
  if (origin) h.Origin = origin;
  let b;
  if (body !== undefined) {
    if (body instanceof Uint8Array || body instanceof ArrayBuffer || typeof body === 'string') b = body;
    else { b = JSON.stringify(body); h['Content-Type'] = 'application/json'; }
  }
  const env = { SPACE: bookSpace(who, calls), D1_BOOKS: db };
  if (r2) env.R2_BOOKS = r2;
  return worker.fetch(new Request(ORIGIN + p, { method, headers: h, body: b }), env, CTX);
}

/** 第 i 本书的 id（合 book/files/<uuid> 的格式） @param {number} i */
export const UUID = (i) => `${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`;

/** 直接往库里放一本书（测读接口用）；文件 / 封面同时放进 R2 */
export async function seedBook({ db, r2 }, i, o = {}) {
  const id = o.id || UUID(i);
  const format = o.format || 'epub';
  const key = `book/files/${id}.${format}`;
  const cover = o.cover === false ? null : `book/covers/${id}.webp`;
  const file = o.bytes || new TextEncoder().encode('BOOK-' + i + '-0123456789');
  db.raw.prepare(`INSERT INTO book_items (id,title,author,lang,format,size,sha256,r2_key,cover_key,pages,tags,visibility,in_shelf,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, o.title || '书' + i, o.author || '', '', format, file.length, (o.sha || String(i)).padStart(64, '0'), key, cover, 0, '[]',
    o.visibility || 'public', o.in_shelf ? 1 : 0, 1000 + i, 1000 + i);
  if (r2) {
    await r2.put(key, file);
    if (cover) await r2.put(cover, new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, i]));
  }
  return { id, key, cover };
}
