/**
 * space/scripts/check/check-toml-reads.mjs（docs/guides/contributing/docs-discipline.md 第 10 节）：
 * 取 toml 声明的名字；声明读不到、读了没声明都报；白名单要理由、用不上也报；本仓库现状通过。
 * 运行：node --test tests/space/ui/build/check-toml-reads.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { declaredNames, isRead, readNames, run } from '../../../../space/scripts/check/check-toml-reads.mjs';

const REPO = new URL('../../../../', import.meta.url).pathname;

test('declaredNames：vars、各类 binding、send_email / ratelimits 的 name，含 env.* 下的；不收 database_name 之类', () => {
  const t = [
    'name = "styrigx-x"', '[vars]', 'A = "1" # 注释', '[[d1_databases]]', 'binding = "D1_X"', 'database_name = "db"',
    '[[send_email]]', 'name = "EMAIL"', '[[ratelimits]]', 'name = "RL"', '[ai]', 'binding = "AI"',
    '[env.preview.vars]', 'B = "2"', '[[env.preview.kv_namespaces]]', 'binding = "KV_Y"', '# binding = "NOPE"',
  ].join('\n');
  assert.deepEqual(declaredNames(t), ['A', 'AI', 'B', 'D1_X', 'EMAIL', 'KV_Y', 'RL']);
});

test('isRead / readNames：env.X、env?.X、env[\'X\']、解构、字符串常量算读；注释里的不算', () => {
  assert.ok(isRead('const d = env.D1_X;', 'D1_X'));
  assert.ok(isRead('env?.AI.run()', 'AI'));
  assert.ok(isRead('env["KV_Y"]', 'KV_Y'));
  assert.ok(isRead('const { A, B } = env;', 'B'));
  assert.ok(isRead("export const PEPPER = 'SGX_P';", 'SGX_P'));
  assert.ok(!isRead('const x = 1;', 'A'));
  assert.deepEqual(readNames('env.FOO; env?.BAR; env["BAZ"]; env.lower'), ['BAR', 'BAZ', 'FOO']);
});

test('run：读不到、没声明、白名单空理由与用不上都报', () => {
  const root = mkdtempSync(join(tmpdir(), 'tomlreads-'));
  mkdirSync(join(root, 'space/workers/a/src'), { recursive: true });
  writeFileSync(join(root, 'space/workers/a/wrangler.toml'), '[vars]\nUSED = "1"\nDEAD = "2"\n');
  writeFileSync(join(root, 'space/workers/a/src/index.js'), '/* env.DEAD */\nexport default { fetch(r, env) { return env.USED + env.MISSING; } };\n');
  const p = run(root, { unread: {}, undeclared: {} });
  assert.ok(p.some((x) => x.startsWith('space/workers/a/wrangler.toml#DEAD') && x.includes('读不到')));
  assert.ok(p.some((x) => x.startsWith('space/workers/a/wrangler.toml#MISSING') && x.includes('没声明')));
  assert.equal(p.length, 2, p.join('\n'));
  const ok = run(root, { unread: { 'space/workers/a/wrangler.toml#DEAD': '平台侧' }, undeclared: { 'space/workers/a/wrangler.toml#MISSING': 'secret' } });
  assert.deepEqual(ok, []);
  const stale = run(root, { unread: { 'space/workers/a/wrangler.toml#DEAD': '平台侧', 'space/workers/a/wrangler.toml#GONE': 'x' }, undeclared: { 'space/workers/a/wrangler.toml#MISSING': '' } });
  assert.ok(stale.some((x) => x.includes('#GONE') && x.includes('用不上')));
  assert.ok(stale.some((x) => x.includes('#MISSING') && x.includes('理由为空')));
});

test('本仓库：全部 toml 与代码对得上', () => {
  const allow = JSON.parse(readFileSync(join(REPO, 'space/scripts/check/toml-reads-allow.json'), 'utf8'));
  assert.deepEqual(run(REPO, allow), []);
});
