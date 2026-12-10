/**
 * 默认 handler：fetch（路径分发在 router.js）+ scheduled（每 6 小时刷新代理订阅，wrangler.toml 的 crons）。
 */
import { route } from './router.js';
import { runRefresh } from './sub/pipeline.js';
import { dbReady } from './sub/store.js';
import { text, fail, isSubPath } from './lib/http.js';

/**
 * 入口兜底：handler 抛错只记错误名，回 500，不泄栈。/s/ 下回信封 common.internal，其余（规则集、/、/healthz）纯文本。
 * @param {Request} request
 */
function internal(request) {
  let path = '';
  try { path = new URL(request.url).pathname; } catch (e) { /* 坏 URL 走纯文本 */ }
  return isSubPath(path) ? fail('common.internal') : text('Internal Server Error', 500);
}

export default {
  async fetch(request, env, ctx) {
    try {
      return await route(request, env, ctx);
    } catch (e) {
      console.error('[proxy] fetch failed', e && /** @type {any} */ (e).name);
      return internal(request);
    }
  },
  async scheduled(controller, env, ctx) {
    if (!dbReady(env)) return;
    ctx.waitUntil(runRefresh(env).then((r) => {
      if (!r.ok) console.log('[proxy] refresh: ' + r.reason);
      else console.log('[proxy] refresh: ' + r.sources.map((s) => s.name + '=' + (s.ok ? s.nodes : s.reason)).join(' '));
    }));
  },
};
