/**
 * 书库 e2e 的接口：page.route('**\/book/api/**') 把页面发出的请求原样（方法、查询串、Content-Type、请求体）转给真的 atlas 书库代码，
 * 环境是 tests/workers/atlas/_book-env.mjs 的内存 D1 / R2 + v6 替身（同书库接口单测）。每个请求按线上同源的样子带
 * Origin https://styrigx.com 和 sgx-session cookie（没有这个 cookie atlas 不问网关）；身份由 be.who 定（null 访客 / reader 只有 book-use / keeper 只有 book-manage / styrigx 站长）。
 * be.fault(url) 返回 true 时这次请求按断网处理（route.abort），上传续传用。主站地址（头像等）一律 204，不出网。
 *
 * 阅读器页面的安全头（设计稿 space-tasks「2026-12-01 书库阅读器 CSP 设计稿」3.3）：serve-static.mjs 不加任何头、网关也不在链路上，
 * 所以 /book/read/、/book/zh/read/ 的文档响应在这里按部署产物里的 _headers（space/web/public/_headers，和 Pages 同一套合并规则：
 * space/scripts/lib/pages-headers.mjs）补上头再交给浏览器，阅读器的所有 e2e 都跑在线上同一套 CSP 下。
 * 网关给同一路径的头和 _headers 逐字相同，由 tests/workers/janus/security-headers.test.mjs 守着。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { worker, bookSpace, makeD1, makeR2, ORIGIN, CTX, seedBook, UUID } from '../../workers/atlas/_book-env.mjs';
import { parseHeaders, headersFor } from '../../../space/scripts/lib/pages-headers.mjs';

export { seedBook, UUID, ORIGIN };

/**
 * @typedef {Object} Backend
 * @property {any} db
 * @property {any} r2
 * @property {string|null} who
 * @property {string[]} log 每个转过去的请求：「方法 路径 状态」；分片记成「PUT /book/api/uploads/<id>/parts#<n> 状态」
 * @property {((u: URL) => boolean)|null} fault
 */

/** @param {string|null} [who] @returns {Backend} */
export function backend(who = null) {
  return { db: makeD1(), r2: makeR2(), who, log: [], fault: null };
}

const PUBLIC_HEADERS = fileURLToPath(new URL('../../../space/web/public/_headers', import.meta.url));
/** @type {ReturnType<typeof parseHeaders>|null} */
let rules = null;

/** 阅读器页面路径（同 security-headers.js 的 BOOK_READER_PATTERNS） */
export const READER_PATH = /^\/book\/(zh\/)?read\//;

/**
 * 部署产物 _headers 对这个路径给出的头（小写名字 → 值）。
 * @param {string} pathname
 * @returns {Record<string, string>}
 */
export function pagesHeaders(pathname) {
  rules ??= parseHeaders(readFileSync(PUBLIC_HEADERS, 'utf8'));
  return Object.fromEntries(headersFor(rules, pathname).headers);
}

/**
 * @param {import('@playwright/test').Page} page @param {Backend} be
 * @param {{ headers?: boolean }} [o] headers: false 时阅读器页面不补 _headers 的头（只给 CSP e2e 的对照组用）
 */
export async function routeBook(page, be, o = {}) {
  if (o.headers !== false) {
    await page.route((u) => READER_PATH.test(u.pathname), async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, headers: { ...res.headers(), ...pagesHeaders(new URL(route.request().url()).pathname) } });
    });
  }
  await page.route('https://styrigx.com/**', (r) => r.fulfill({ status: 204 }));
  await page.route('**/book/api/**', async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    const pn = /\/parts\/(\d+)$/.exec(u.pathname);
    const tag = req.method() + ' ' + (pn ? u.pathname.slice(0, pn.index) + '/parts#' + pn[1] : u.pathname);
    if (be.fault && be.fault(u)) {
      be.log.push(tag + ' net');
      return route.abort('failed');
    }
    const method = req.method();
    /** @type {Record<string, string>} */
    const headers = { Cookie: 'sgx-session=x', Origin: ORIGIN };
    const ct = req.headers()['content-type'];
    if (ct) headers['Content-Type'] = ct;
    const body = method === 'GET' || method === 'HEAD' ? undefined : (req.postDataBuffer() || undefined);
    const res = await worker.fetch(new Request(ORIGIN + u.pathname + u.search, { method, headers, body }), { JANUS: bookSpace(be.who), D1_BOOKS: be.db, R2_BOOKS: be.r2 }, CTX);
    be.log.push(tag + ' ' + res.status);
    /** @type {Record<string, string>} */
    const h = {};
    res.headers.forEach((v, k) => { h[k] = v; });
    await route.fulfill({ status: res.status, headers: h, body: Buffer.from(await res.arrayBuffer()) });
  });
}

/** 书库里的书（直接读内存库） @param {Backend} be */
export function rows(be) {
  return be.db.raw.prepare('SELECT id, title, author, format, size, visibility, in_shelf, cover_key, pages FROM book_items ORDER BY created_at').all();
}
