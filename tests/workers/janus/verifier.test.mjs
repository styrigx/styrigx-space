/**
 * 服务绑定 RPC 入口 JanusVerifier（space/workers/janus/src/rpc/janus-verifier.js）：
 * - wrangler 入口导出 default 和 JanusVerifier（v6 P4 起 ShareJanitor 随分享短链删除）
 * - v6 P4（定稿 v5.2 §十三）起进站会话删除：session() 没了；conclusion() 随应用授权删除（定稿 v5.3 §十二，奇趣 / 日刻只走 admit()）
 * - admit() / createAudits() 见 v6-cutover.test.mjs
 *
 * 运行：node --test tests/workers/janus/verifier.test.mjs
 */
import '../account/_cf-workers.mjs'; /* cloudflare:workers 替身：JanusVerifier 是 WorkerEntrypoint */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const { JanusVerifier } = await import(REPO + '/space/workers/janus/src/rpc/janus-verifier.js');

test('部署入口只导出 default 和 JanusVerifier（v6 P4：ShareJanitor 随分享短链删除），wrangler main 指向它', () => {
  const toml = readFileSync(REPO + '/space/workers/janus/wrangler.toml', 'utf8');
  assert.match(toml, /^main = "src\/index\.js"$/m);
  const src = readFileSync(REPO + '/space/workers/janus/src/index.js', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(src, /export \{ default \} from '\.\/handler\.js'/);
  assert.match(src, /export \{ JanusVerifier \} from '\.\/rpc\/janus-verifier\.js'/);
  assert.doesNotMatch(src, /ShareJanitor|ShareIssuer|share-/);
  for (const f of ['rpc/share-issuer.js', 'rpc/auth-verifier.js', 'rpc/share-janitor.js']) {
    assert.equal(existsSync(REPO + '/space/workers/janus/src/' + f), false, f);
  }
  const av = readFileSync(REPO + '/space/workers/janus/src/rpc/janus-verifier.js', 'utf8');
  assert.match(av, /class JanusVerifier extends WorkerEntrypoint/);
  assert.doesNotMatch(av, /createLinkKey|revokeLinkKey|openLinkSession|purge|checkLockSession|resolveSecrets/i);
});

test('JanusVerifier：admit / createAudits，没有 session（v6 P4）、conclusion（应用授权删除）、fetch', () => {
  assert.equal(JanusVerifier.prototype.session, undefined);
  assert.equal(JanusVerifier.prototype.lockSession, undefined);
  assert.equal(JanusVerifier.prototype.conclusion, undefined);
  for (const m of ['admit', 'createAudits']) assert.equal(typeof JanusVerifier.prototype[m], 'function', m);
  assert.equal(JanusVerifier.prototype.fetch, undefined);
});
