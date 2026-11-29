/**
 * 书库 e2e 的接口：page.route('**\/book/api/**') 把页面发出的请求原样（方法、查询串、Content-Type、请求体）转给真的 atlas-core 书库代码，
 * 环境是 tests/workers/atlas-core/_book-env.mjs 的内存 D1 / R2 + v6 替身（同书库接口单测）。每个请求按线上同源的样子带
 * Origin https://styrigx.com 和 sgx-session cookie（没有这个 cookie atlas-core 不问网关）；身份由 be.who 定（null 访客 / reader 只有 book-use / keeper 只有 book-manage / styrigx 站长）。
 * be.fault(url) 返回 true 时这次请求按断网处理（route.abort），上传续传用。主站地址（头像等）一律 204，不出网。
 */
import { worker, bookSpace, makeD1, makeR2, ORIGIN, CTX, seedBook, UUID } from '../../workers/atlas-core/_book-env.mjs';

export { seedBook, UUID, ORIGIN };

/**
 * @typedef {Object} Backend
 * @property {any} db
 * @property {any} r2
 * @property {string|null} who
 * @property {string[]} log 每个转过去的请求：「方法 路径[#分片号] 状态」
 * @property {((u: URL) => boolean)|null} fault
 */

/** @param {string|null} [who] @returns {Backend} */
export function backend(who = null) {
  return { db: makeD1(), r2: makeR2(), who, log: [], fault: null };
}

/** @param {import('@playwright/test').Page} page @param {Backend} be */
export async function routeBook(page, be) {
  await page.route('https://styrigx.com/**', (r) => r.fulfill({ status: 204 }));
  await page.route('**/book/api/**', async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    const tag = req.method() + ' ' + u.pathname + (u.searchParams.get('partNumber') ? '#' + u.searchParams.get('partNumber') : '');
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
    const res = await worker.fetch(new Request(ORIGIN + u.pathname + u.search, { method, headers, body }), { SPACE: bookSpace(be.who), D1_BOOKS: be.db, R2_BOOKS: be.r2 }, CTX);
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
