/**
 * @fileoverview styrigx-space-core（站点核心 Worker）的部署入口（wrangler.toml 的 main）：只接线，不放逻辑。
 * - default：公网请求（handler.js；整站页面、接口）
 * - SpaceVerifier：给 styrigx-atlas-core 的服务绑定 RPC（rpc/space-verifier.js，绑定名 SPACE）
 * 单测 import handler.js / router.js / gate.js / admit/ / limit/ 等，不经过这里（cloudflare:workers 只在 Workers 里有）。
 */
export { default } from './handler.js';
export { SpaceVerifier } from './rpc/space-verifier.js';
