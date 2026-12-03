/**
 * @fileoverview styrigx-janus（站点核心 Worker）的部署入口（wrangler.toml 的 main）：只接线，不放逻辑。
 * - default：公网请求（handler.js；整站页面、接口）
 * - JanusVerifier：给 styrigx-atlas 的服务绑定 RPC（rpc/janus-verifier.js，绑定名 JANUS）
 * 单测 import handler.js / router.js / gate.js / admit/ / limit/ 等，不经过这里（cloudflare:workers 只在 Workers 里有）。
 */
export { default } from './handler.js';
export { JanusVerifier } from './rpc/janus-verifier.js';
