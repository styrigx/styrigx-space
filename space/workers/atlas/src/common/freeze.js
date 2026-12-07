/**
 * @fileoverview 写入冻结开关（命名设计稿 0c，M1）：库与桶搬家的窗口里，让 atlas 不再写旧 D1 / R2。
 *
 * 开关是 secret ATLAS_WRITE_FREEZE：值不为空就是冻结，没设或为空就不冻结，这时行为和没有这个开关时完全一样。
 * 冻结时：
 *   - 入口（app.js）对非 GET/HEAD 一律回 503 frozen，带 Retry-After；
 *   - 每小时任务（runHourly：HTTP 的 scheduled 与 HourlyJob.run 都走它）整轮跳过；
 *   - 会顺手写库或写桶的读接口改成只读：日刻「今日一句」（GET /daymark/api/today、DaymarkReader RPC）不回写 daily_pick，
 *     奇趣图标（GET /curio/api/links/:id/icon）不往 R2 写缓存，也不记 miss。
 * 窗口结束后删掉这个 secret，就恢复原样。
 */

/** 冻结窗口预计 15 分钟，客户端隔这么久再试 */
export const FREEZE_RETRY_AFTER = 900;

/** @param {Record<string, any> | null | undefined} env */
export function isFrozen(env) {
  const v = env && env.ATLAS_WRITE_FREEZE;
  return typeof v === 'string' ? v.trim() !== '' : false;
}

/** 冻结时写请求的回应（503 + Retry-After，不缓存） */
export function frozenResponse() {
  return new Response(JSON.stringify({ ok: false, error: 'frozen', retryAfter: FREEZE_RETRY_AFTER }), {
    status: 503,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Retry-After': String(FREEZE_RETRY_AFTER),
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
