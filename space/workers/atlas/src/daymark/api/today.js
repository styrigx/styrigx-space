// space/workers/atlas/src/daymark/api/today.js
// /api/today —— 今日一句（单例，API 契约 A4 daymark）。「一天」按北京时间（Asia/Shanghai，UTC+8，没有夏令时）切。
//
// GET（public，不验会话）：主站首页小组件、顶栏面板、本站余响都用它（同源）。
//   当天第一次请求挑好一句写进 D1（daily_pick，见 _today.js），当天之后都读这一句——新增句子不会让当天的句子变。
//   只出对外可见的句子，不分登录状态；记下的那句被删了或被关掉了，就重挑并重新锁住。只给今天，不收参数（查询串全部忽略）。
//   data {picked_on: 'YYYY-MM-DD', quote|null}（quote 只带 id/text/trans/author/source/source_type/tags；随手一笔 note、use、百味归属一律不带）。
//   缓存：Cache-Control: public, max-age=N, s-maxage=N，N = min(60, 离北京时间零点的秒数)，不会跨过换天；
//   边缘用 caches.default 存一份（键带当天日期，换天自然失效），首页的匿名流量大多不碰 D1。
//   主人改了今日（或增删改了句子）后，本机房的边缘缓存当场清掉；别的机房和浏览器最多一分钟跟上。
//   权限变量 daymark.today（v6.5.5 第 34 条 (d)）：变量判断在守卫里（common/switch.js switchGuard），先于这里读 caches.default——
//   变量关时访客走不到这里（404）；成员走到这里也不读、不写内部缓存（switchOff），响应由 index.js 改成 private, no-store。
//   拨关以后最多 60 秒处处生效（别的机房边缘和浏览器里已存的那份等过期）。
// PUT（daymark-manage + 同源，同其他写接口）：余响「设为今日」。body {quote_id}，改写北京时间今天的那一句 → data 同 GET。
//   错误：400 common.bad_request / common.bad_params（detail.field quote_id）/ common.bad_json；401 common.unauthorized；
//   403 common.origin_denied / common.forbidden；404 common.not_found；409 daymark.quote_hidden（对外不可见的句子不能设为今日）。
import { ok, fail, methodNotAllowed } from '../../common/http.js';
import { dayInShanghai, ID_RE } from './_quotes.js';
import { resolveDay, setPick, publicQuote, publicRow } from './_today.js';
import { guardWrite, readJson } from './_rest.js';
import { isFrozen } from '../../common/freeze.js';
import { switchOff } from '../../common/switch.js';

const MAX_AGE = 60;
const DAY_MS = 86400000;
const SHANGHAI_OFFSET_MS = 8 * 3600 * 1000;

/** 缓存秒数：最多 60 秒，而且不跨过北京时间零点（换天后第一时间拿到新的一句） */
export function cacheSeconds(now = Date.now()) {
  const left = DAY_MS - ((now + SHANGHAI_OFFSET_MS) % DAY_MS);
  return Math.max(0, Math.min(MAX_AGE, Math.floor(left / 1000)));
}

function headers(now = Date.now()) {
  const n = cacheSeconds(now);
  return {
    'Cache-Control': n > 0 ? `public, max-age=${n}, s-maxage=${n}` : 'public, max-age=0, must-revalidate',
  };
}

/** 边缘缓存（Workers 的 caches.default；本地 / 测试没有就不用） */
function edgeCache() {
  return typeof caches !== 'undefined' && caches && caches.default ? caches.default : null;
}

/** 缓存键：同一主机 + 当天日期（查询串全部不进键，加参数也打不穿缓存；换天换键） */
function cacheKey(request, day) {
  return new Request(new URL('/daymark/api/today?day=' + day, request.url).toString(), { method: 'GET' });
}

/**
 * 清掉本机房今天这份边缘缓存（设为今日、增删改句子之后调；出错只吞掉，不影响响应）。
 * 没有边缘缓存（本地 / 测试）→ 返回 null，调用方不用排 waitUntil。
 * @returns {Promise<void> | null}
 */
export function purgeTodayCache(request, now = Date.now()) {
  const cache = edgeCache();
  if (!cache) return null;
  return Promise.resolve()
    .then(() => cache.delete(cacheKey(request, dayInShanghai(now))))
    .then(() => {}, () => console.error('[daymark-today] purge failed'));
}

export async function onRequestGet(context) {
  const { request } = context;
  const now = Date.now();
  const today = dayInShanghai(now);
  /* 零点前最后一秒不读也不存边缘缓存；变量 daymark.today 关着（只有成员走得到这里）也不读不存（v6.5.5 第 34 条 (d)） */
  const cache = cacheSeconds(now) > 0 && !switchOff(context) ? edgeCache() : null;
  const key = cache ? cacheKey(request, today) : null;
  if (cache) {
    const hit = await cache.match(key).catch(() => null);
    if (hit) {
      /* 命中时按现在重算 Cache-Control：存进去时的 max-age 到现在可能会跨过零点 */
      const out = new Response(hit.body, hit);
      out.headers.set('Cache-Control', headers(now)['Cache-Control']);
      return out;
    }
  }
  return fresh(context, today, now, cache, key);
}

/** 读 D1 出今天这句；给了边缘缓存就存一份 */
async function fresh(context, today, now, cache, key) {
  const { env } = context;
  const row = await resolveDay(env.D1_QUOTES, today, { persist: !isFrozen(env), now });
  const res = ok({ picked_on: today, quote: publicQuote(row) }, { headers: headers(now) });
  if (cache && key) {
    const put = cache.put(key, res.clone()).catch(() => console.error('[daymark-today] cache put failed'));
    if (typeof context.waitUntil === 'function') context.waitUntil(put);
  }
  return res;
}

export async function onRequestPut(context) {
  const { request, env } = context;
  const denied = await guardWrite(context);
  if (denied) return denied;
  const { body, response } = await readJson(request);
  if (response) return response;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail('common.bad_request');
  const id = typeof body.quote_id === 'string' ? body.quote_id : '';
  if (!ID_RE.test(id)) return fail('common.bad_params', { field: 'quote_id' });
  const db = env.D1_QUOTES;
  const exists = await db.prepare('SELECT id FROM quotes WHERE id = ?1').bind(id).first();
  if (!exists) return fail('common.not_found');
  const row = await publicRow(db, id);
  if (!row) return fail('daymark.quote_hidden');
  const now = Date.now();
  const day = dayInShanghai(now);
  await setPick(db, day, id, now);
  await purgeTodayCache(request, now);
  return ok({ picked_on: day, quote: publicQuote(row) });
}

export function onRequest() {
  return methodNotAllowed('GET, PUT');
}
