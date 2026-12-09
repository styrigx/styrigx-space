/**
 * 规则集反代 + 代理订阅 styrigx-proxy：目录结构（space/workers/README.md 的骨架）。
 * index.js 只接线（默认 handler + 命名入口 ProxyAdmin）；来源一个文件一个；依赖只沿 index → app / rpc → router → api → core → lib；
 * 绑定只有 D1 D1_PROXY、Secrets Store SGX_PROXY_DB_KEY、自绑 SELF、限流 RL_SUB；公网没有管理 / 刷新路径。
 * 运行：node --test tests/workers/proxy/*.test.mjs
 */
import '../account/_cf-workers.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = new URL('../../../space/workers/proxy/', import.meta.url).pathname;
const SRC = join(ROOT, 'src');
const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const imports = (file) => [...strip(readFileSync(file, 'utf8')).matchAll(/^\s*(?:import|export)\b[^'"]*?from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]);
const OWN = (f) => !relative(SRC, f).startsWith('lib/vendor/');

test('文件清单：入口、路由、接口、命名入口、业务、通用件各在各的位置', () => {
  assert.deepEqual(walk(SRC).map((f) => relative(SRC, f)).sort(), [
    'errors.js',
    'handler.js',
    'http/healthz.js',
    'http/rules.js',
    'http/sub.js',
    'index.js',
    'lib/aes.js',
    'lib/age.js',
    'lib/cache.js',
    'lib/content-type.js',
    'lib/http.js',
    'lib/response-headers.js',
    'lib/token.js',
    'lib/upstream.js',
    'lib/vendor/js-yaml.mjs',
    'router.js',
    'rpc/proxy-admin.js',
    'rpc/proxy-refresher.js',
    'secrets.js',
    'sources/index.js',
    'sources/metacubex.js',
    'sources/own-repo.js',
    'sub/admin.js',
    'sub/airport.js',
    'sub/config.js',
    'sub/lock.js',
    'sub/nodes.js',
    'sub/parse.js',
    'sub/pipeline.js',
    'sub/store.js',
    'sub/ua.js',
  ]);
});

test('index.js 只再导出 handler.js 的默认 handler 和命名入口 ProxyAdmin', async () => {
  assert.deepEqual(strip(readFileSync(join(SRC, 'index.js'), 'utf8')).trim().split('\n').map((l) => l.trim()),
    ["export { default } from './handler.js';", "export { ProxyAdmin } from './rpc/proxy-admin.js';", "export { ProxyRefresher } from './rpc/proxy-refresher.js';"]);
  const mod = await import('../../../space/workers/proxy/src/index.js');
  const app = (await import('../../../space/workers/proxy/src/handler.js')).default;
  assert.equal(mod.default, app);
  assert.equal(typeof app.fetch, 'function');
  assert.equal(typeof app.scheduled, 'function');
  assert.equal(typeof mod.ProxyAdmin, 'function');
  assert.equal(typeof mod.ProxyRefresher, 'function');
});

test('依赖方向：只许相对 import（外加 cloudflare:workers、node:crypto）；lib/ 只 import lib/ 和叶子 errors.js，sources/、sub/ 不 import http / rpc / router / handler', () => {
  for (const f of walk(SRC).filter(OWN)) {
    const rel = relative(SRC, f);
    for (const spec of imports(f)) {
      if (spec === 'cloudflare:workers') { assert.ok(rel.startsWith('rpc/'), `${rel}: cloudflare:workers 只在 rpc/`); continue; }
      if (spec === 'node:crypto') { assert.equal(rel, 'lib/age.js'); continue; }
      assert.ok(spec.startsWith('.'), `${rel}: 只许相对 import（${spec}）`);
      const target = relative(SRC, join(f, '..', spec));
      if (rel.startsWith('lib/')) assert.ok(target.startsWith('lib/') || target === 'errors.js', `${rel} → ${target}`);
      if (rel === 'errors.js') assert.fail('errors.js 是叶子模块，不 import');
      if (rel.startsWith('sources/') || rel.startsWith('sub/')) assert.ok(target.startsWith('sources/') || target.startsWith('sub/') || target.startsWith('lib/') || target === 'secrets.js', `${rel} → ${target}`);
      if (rel.startsWith('http/')) assert.ok(!['router.js', 'handler.js', 'index.js'].includes(target) && !target.startsWith('rpc/'), `${rel} → ${target}`);
    }
  }
});

test('wrangler.toml：main 不变，nodejs_compat，6 小时 cron；绑定只有 D1_PROXY / SGX_PROXY_DB_KEY / SELF（自己的 ProxyRefresher）/ RL_SUB，没有 KV、变量', () => {
  const toml = readFileSync(join(ROOT, 'wrangler.toml'), 'utf8').replace(/^\s*#.*$/gm, '');
  assert.match(toml, /^name = "styrigx-proxy"$/m);
  assert.match(toml, /^main = "src\/index\.js"$/m);
  assert.match(toml, /^compatibility_flags = \["nodejs_compat"\]$/m);
  assert.match(toml, /^crons = \["0 \*\/6 \* \* \*"\]$/m);
  assert.match(toml, /^workers_dev = false$/m);
  assert.match(toml, /^preview_urls = false$/m);
  assert.deepEqual([...toml.matchAll(/^(?:binding|name) = "([A-Z0-9_]+)"$/gm)].map((m) => m[1]), ['D1_PROXY', 'SGX_PROXY_DB_KEY', 'SELF', 'RL_SUB']);
  assert.match(toml, /\[\[services\]\]\s*binding = "SELF"\s*service = "styrigx-proxy"\s*entrypoint = "ProxyRefresher"/);
  assert.equal([...toml.matchAll(/^\[\[services\]\]$/gm)].length, 1);
  assert.match(toml, /database_name = "styrigx-proxy"/);
  assert.match(toml, /database_id = "[0-9a-f-]{36}"/);
  for (const k of ['kv_namespaces', 'r2_buckets', 'vars', 'durable_objects', 'queues', 'env'])
    assert.ok(!new RegExp(`^\\[+${k}\\b`, 'm').test(toml), k);
});

test('迁移：基线三张表，预置锁行；没有 nodes 表（成品在 sources 行里，设计 v1.7）；0002 加节点处理三张表（v1.13）', () => {
  assert.deepEqual(readdirSync(join(ROOT, 'migrations')).filter((x) => x.endsWith('.sql')).sort(), ['0001_init.sql', '0002_map.sql']);
  const m2 = readFileSync(join(ROOT, 'migrations/0002_map.sql'), 'utf8');
  assert.deepEqual([...m2.matchAll(/^CREATE TABLE (\w+)/gm)].map((m) => m[1]), ['iso_country', 'map_drop', 'map_flag']);
  assert.match(m2, /^ALTER TABLE sources ADD COLUMN unmatched /m);
  const sql = readFileSync(join(ROOT, 'migrations/0001_init.sql'), 'utf8');
  assert.deepEqual([...sql.matchAll(/^CREATE TABLE (\w+)/gm)].map((m) => m[1]), ['meta', 'sources', 'lock']);
  assert.match(sql, /INSERT INTO lock \(id, owner, expires\) VALUES \(1, NULL, 0\);/);
});

test('账本终态：空库跑完 migrations/ 的表清单 == README「现状表」', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync(join(ROOT, 'migrations')).filter((x) => x.endsWith('.sql')).sort()) db.exec(readFileSync(join(ROOT, 'migrations', f), 'utf8'));
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name);
  const sec = readFileSync(join(ROOT, 'README.md'), 'utf8').split(/^#{2,3} /m).find((x) => x.startsWith('现状表'));
  assert.ok(sec, 'README 有「现状表」');
  const listed = sec.split('\n').filter((l) => /^\| `[a-z_]+` \|/.test(l)).map((l) => /^\| `([a-z_]+)`/.exec(l)[1]).sort();
  assert.deepEqual(listed, tables);
});
