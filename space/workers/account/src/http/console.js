/**
 * GET /api/console —— 控制台入口资格（v6.5.4 第 5b 条，Gray 2026-12-12 21:56）。
 *
 * 路由表（access/route-access.js）里唯一一条 console 档的路由，不标救援：网关 /admin 守卫的 ADMIN_PROBE 只问它
 * （janus/src/admit/identity-admit.js；网关只问 admit、不执行这条路由）。直接请求时：门（src/gate.js identityDenial →
 * admitRoute → permits）放行才到这里，只回 204，不带数据、不改任何东西。
 * 进得去 ≠ 改得了（v6.5.4 第 5 条）：这里不回任何能力；能管什么看各 manage 组。
 */

/** @returns {Promise<Response>} */
export async function onRequestGet() {
  return new Response(null, { status: 204, headers: { 'Cache-Control': 'private, no-store' } });
}
