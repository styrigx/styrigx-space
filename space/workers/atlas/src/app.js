/**
 * @fileoverview styrigx-atlas：内容层接口 Worker（Atlas 后端合并，2026-11-14 设计稿第一项）。
 *
 * 奇趣（src/curio/）、日刻（src/daymark/）两份代码 2026-11-14 从旧两个 Worker 原样平移过来（合并进 atlas），
 * 本文件只按公开地址前缀分流，不碰各自的访问档、守卫、路由表：
 *   /curio/api/*   → src/curio/app.js（X-Curio-Runtime）
 *   /daymark/api/* → src/daymark/index.js（X-Daymark-Runtime）
 *   /music/api/*   → 同样交给 src/curio/app.js（music 搬家设计稿 v1.0 第 2 步：音乐的 handler 还在 curio/api/ 下，路由表 src/music/routes.js；
 *                    第 4 步删掉了旧 /curio/api/music*，不留别名）
 *   /games/api/*   → 同样交给 src/curio/app.js（奇趣重组设计稿 v1.0 第三节 PR 1：路由表 src/games/routes.js，handler 复用奇趣的数据层与照片规则；
 *                    奇趣重组 PR 3 删掉了旧 /curio/api/items、/curio/api/photo 和 /curio/api/movies）
 *   /book/api/*    → src/book/app.js（X-Book-Runtime；书库，设计稿 space-tasks「2026-11-28 书库并入 space 设计稿-v1.0」：路由表 src/book/routes.js）
 *   其他           → 404
 * 所有响应另打 X-Atlas-Runtime: worker（从外部确认接口走了本 Worker；产品头 X-Curio-Runtime / X-Daymark-Runtime 照旧）。
 * 公开路径不变，前端无感。旧 Worker 已下线、旧目录已删，两份代码只在这里改。
 */
import curio, { runHourly as runCurioHourly } from './curio/app.js';
import daymark from './daymark/index.js';
import book from './book/app.js';
import { rebuildSearchIndex as rebuildDaymarkIndex } from './daymark/search-index.js';
import { isFrozen, frozenResponse, FREEZE_RETRY_AFTER } from './common/freeze.js';
import { fail } from './common/http.js';

const NO_STORE = 'private, no-store';
const HSTS = 'max-age=31536000';

/** 公开地址的前缀 → 归哪个产品；不是 Atlas 的接口返回 '' */
export function productOf(pathname) {
  const p = String(pathname || '');
  if (p.startsWith('/curio/api/')) return 'curio';
  if (p.startsWith('/daymark/api/')) return 'daymark';
  if (p.startsWith('/music/api/')) return 'music';
  if (p.startsWith('/games/api/')) return 'games';
  if (p.startsWith('/book/api/')) return 'book';
  return '';
}

function notFound() {
  return new Response(JSON.stringify({ ok: false, error: 'not-found' }), {
    status: 404,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': NO_STORE,
      'X-Atlas-Runtime': 'worker',
      'X-Content-Type-Options': 'nosniff',
      'Strict-Transport-Security': HSTS,
    },
  });
}

/** 给产品的响应补上 X-Atlas-Runtime（响应头可能不可改，复制一份再设） */
export function tag(res) {
  if (!res || res.status === 101) return res;
  const out = new Response(res.body, res);
  out.headers.set('X-Atlas-Runtime', 'worker');
  return out;
}

/**
 * 每小时任务：先奇趣（搜索索引兜底 + 清扫时段的照片清扫），再日刻（搜索索引兜底）。
 * 一边失败不影响另一边；返回各自结果。
 * @param {Record<string, any>} env @param {number} at
 */
export async function runHourly(env, at) {
  /* 写入冻结（common/freeze.js）：整轮跳过，算成功，不让 status 报错 */
  if (isFrozen(env)) { console.log('[atlas] hourly skipped: write freeze'); return { curio: true, daymark: true, frozen: true }; }
  const out = { curio: true, daymark: true };
  try { await runCurioHourly(env, at); } catch (e) { out.curio = false; console.error('[atlas] curio hourly failed', e && /** @type {any} */ (e).name); }
  try { await rebuildDaymarkIndex(env, Date.now(), { skipUnchanged: true }); } catch (e) { out.daymark = false; console.error('[atlas] daymark hourly failed', e && /** @type {any} */ (e).name); }
  return out;
}

/**
 * 写入冻结的回答，已套信封的产品用（API 契约 A4 起：book、curio、daymark）：503 common.unavailable，detail.reason 'write_freeze'，Retry-After 同 frozenResponse。
 * 还没套信封的产品照旧用 frozenResponse()，A4 各批接上后合并成这一个。
 */
export function frozenEnvelope() {
  return fail('common.unavailable', { reason: 'write_freeze', retry_after_ms: FREEZE_RETRY_AFTER * 1000 });
}

/** 入口兜底（报告修复 PR 5，2026-11-23）：handler 抛错只记错误名，回 500 JSON，不泄栈 */
const internal = () => new Response(JSON.stringify({ ok: false, error: 'internal' }), {
  status: 500, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});

export default {
  /**
   * @param {Request} request
   * @param {Record<string, any>} env
   * @param {{ waitUntil(p: Promise<any>): void }} ctx
   */
  async fetch(request, env, ctx) {
    try {
      const product = productOf(new URL(request.url).pathname);
      /* 写入冻结（common/freeze.js）：Atlas 的接口除 GET/HEAD 外一律 503，不进各产品 */
      if (product && request.method !== 'GET' && request.method !== 'HEAD' && isFrozen(env)) return tag(product === 'book' || product === 'curio' || product === 'daymark' ? frozenEnvelope() : frozenResponse());
      if (product === 'curio' || product === 'music' || product === 'games') return tag(await curio.fetch(request, env, ctx));
      if (product === 'daymark') return tag(await daymark.fetch(request, env, ctx));
      if (product === 'book') return tag(await book.fetch(request, env, ctx));
      return notFound();
    } catch (e) {
      console.error('[atlas] fetch failed', e && /** @type {any} */ (e).name);
      return internal();
    }
  },

  /** Cron 入口（不挂 Cron，每小时由 status 调 HourlyJob；这里留给手动触发） */
  async scheduled(controller, env, ctx) {
    const p = runHourly(env, Number(controller && controller.scheduledTime) || Date.now());
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(p);
    await p;
  },
};
