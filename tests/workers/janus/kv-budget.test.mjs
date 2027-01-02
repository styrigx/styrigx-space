/**
 * passkey-e2e 的预览状态：space/scripts/check/kv-budget.mjs（清预览 D1 只清干扰本次运行的表、每次运行估算）和 deploy.yml 里的接线。
 *
 * 2026-10-27 起网关认证状态全部在 D1 styrigx-auth-gateway(-preview)，不再绑定 KV：清预览只碰 D1，估算里 KV 操作全为 0。
 * PR 与 main 都走测试空间的真实预览；本地模拟器（tests/space/e2e/helpers/preview-emulator.cjs）只在 PASSKEY_E2E_MODE=emulator（手动）或 Dependabot 触发的 PR 上跑（#616）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import * as budget from '../../../space/scripts/check/kv-budget.mjs';
import { REALM_LOCK } from '../../../space/workers/janus/src/admit/realms.js';

const { PER_RUN_ESTIMATE, RESET_D1_TABLES, d1DatabaseId, previewD1Id } = budget;
const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const require = createRequire(import.meta.url);
const yaml = require('js-yaml');

test('kv-budget.mjs 只管 D1：不再导出 KV 清理（selectResetKeys / RESET_EXACT / RESET_PREFIXES），源码不调 KV REST', () => {
  for (const n of ['selectResetKeys', 'RESET_EXACT', 'RESET_PREFIXES']) assert.equal(budget[n], undefined, n);
  const src = readFileSync(path.join(REPO, 'space/scripts/check/kv-budget.mjs'), 'utf8').split('\n').filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l)).join('\n');
  assert.doesNotMatch(src, /storage\/kv|kv\/namespaces/, '不调 KV REST');
  assert.match(src, /\/d1\/database\//);
});

test('清预览 D1：只清网关 attempt_limit 和账号的 passkey / password / attempt_limit（「是否已设置」和输错计数）；审计与网关旧进站表不清', () => {
  assert.deepEqual([...RESET_D1_TABLES], ['attempt_limit', 'account_passkey', 'account_password', 'account_attempt_limit']);
  for (const t of ['passkey', 'password', 'epoch', 'kv_migration', 'lock_reset_switch', 'recovery_switch', 'user_handle', 'audit', 'challenge', 'device', 'account_epoch', 'account_user_handle', 'account_audit', 'account_grant']) {
    assert.ok(!RESET_D1_TABLES.includes(t), t + ' 不清');
  }
  /* 每张要清的表都真的在迁移里（不会清错表名） */
  const mig = readFileSync(path.join(REPO, 'space/workers/janus/migrations/0001_baseline.sql'), 'utf8');
  const acct = readFileSync(path.join(REPO, 'space/workers/account/migrations/0005_account_tables.sql'), 'utf8');
  for (const t of RESET_D1_TABLES) assert.match(t.startsWith('account_') ? acct : mig, new RegExp('CREATE TABLE IF NOT EXISTS ' + t + ' \\('), t);
});

test('清预览 D1：库 id 取 space/web/wrangler.toml 预览的 D1_JANUS，和组合预览账号那一半的 D1_ACCOUNT 同一个库，且不是正式库', () => {
  const pvToml = readFileSync(path.join(REPO, 'space/web/wrangler.toml'), 'utf8');
  const prodToml = readFileSync(path.join(REPO, 'space/workers/janus/wrangler.toml'), 'utf8');
  const pv = previewD1Id(REPO);
  assert.equal(pv, d1DatabaseId(pvToml, REALM_LOCK.d1Binding));
  assert.equal(pv, d1DatabaseId(pvToml, 'D1_ACCOUNT'), '预览两个 D1 名字同一个库');
  assert.equal(d1DatabaseId(pvToml, 'D1_ACCOUNT_AUTH'), '', 'D1_ACCOUNT_AUTH 已改名 D1_ACCOUNT');
  assert.equal(d1DatabaseId(pvToml, 'D1_ROOT_AUTH'), '', 'D1_ROOT_AUTH 已删');
  assert.notEqual(pv, d1DatabaseId(prodToml, 'D1_JANUS'));
  assert.equal(d1DatabaseId('[[d1_databases]]\nbinding = "X"\ndatabase_id = "ab-cd"\n', 'X'), 'ab-cd');
  assert.equal(d1DatabaseId('[[kv_namespaces]]\nbinding = "X"\nid = "abcd"\n', 'X'), '', '只认 d1_databases 块');
});

test('每次运行的估算：KV 操作全为 0（网关和测试都不碰 KV），D1 语句数有上限', () => {
  for (const t of ['read', 'write', 'delete', 'list']) assert.equal(PER_RUN_ESTIMATE[t], 0, t);
  assert.ok(PER_RUN_ESTIMATE.d1Statements > 0);
});

function passkeyJob() {
  const wf = yaml.load(readFileSync(path.join(REPO, '.github/workflows/deploy.yml'), 'utf8'));
  return wf.jobs['passkey-e2e'];
}

const NOT_PR = "github.event_name != 'pull_request'";
/* 2026-11-28 PR 真实预览：步骤按仓库变量 PASSKEY_E2E_MODE 分路，不按事件分（生产守卫仍按事件：PR 不跑） */
const REAL = "env.PASSKEY_E2E_REAL == 'true'";
const EMU = "env.PASSKEY_E2E_REAL != 'true'";
const GATE = "steps.gate.outputs.run == 'true'";
const PREVIEW_RUN = 'Run WebAuthn E2E (SGX_TEST_SUITE=passkey)';
const EMU_START = 'Start local preview emulator (PASSKEY_E2E_MODE=emulator by hand, or Dependabot PR)';
const EMU_RUN = 'Run WebAuthn E2E on local emulator (SGX_TEST_SUITE=passkey, PASSKEY_E2E_MODE=emulator by hand, or Dependabot PR)';
/* Dependabot 触发的 PR 运行拿不到 Actions secrets（#616）：只按事件 + 身份认，不看 secret、不看结论 */
const DEPENDABOT_PR = "github.event_name == 'pull_request' && github.actor == 'dependabot[bot]'";

test('deploy.yml：没有 KV 预算闸、不清 KV；清预览 D1 用 kv-budget.mjs，只在真实预览路上、且在部署预览 / 跑用例之前', () => {
  const job = passkeyJob();
  const names = job.steps.map((s) => s.name);
  const idx = (prefix) => names.findIndex((n) => n && n.startsWith(prefix));
  assert.equal(idx('KV budget guard'), -1);
  assert.equal(idx('Reset preview KV'), -1, '网关不再绑 KV，不清预览 KV');
  assert.ok(!job.steps.some((s) => s.run && /kv-budget\.mjs guard/.test(s.run)));
  const reset = idx('Reset preview D1');
  assert.ok(reset > 0);
  assert.equal(job.steps[reset].if, GATE + ' && ' + REAL, '只在真实预览路上清预览 D1');
  assert.ok(idx('Setup Node') < reset, 'node 要先装好');
  for (const later of ['Deploy to preview', PREVIEW_RUN]) {
    assert.ok(idx(later) > reset, later + ' 必须在清预览 D1 之后');
  }
  assert.match(job.steps[reset].run, /^node space\/scripts\/check\/kv-budget\.mjs reset-preview\s*$/);
});

test('deploy.yml：只改文档 / 样式才跳过；不复用 PR 运行的结果（main 每次照跑真实预览）', () => {
  const job = passkeyJob();
  assert.deepEqual(job.permissions, { contents: 'read' }, '不再查 artifact / 别的运行，不要 actions: read');
  const scope = job.steps.find((s) => s.id === 'scope');
  const gate = job.steps.find((s) => s.id === 'gate');
  assert.ok(scope && gate);
  assert.ok(job.steps.indexOf(scope) < job.steps.indexOf(gate));
  assert.equal(job.steps.find((s) => s.id === 'reuse'), undefined);
  assert.ok(!job.steps.some((s) => s.id === 'tree' || (s.name && /passing-tree|Record the tree/.test(s.name))));
  assert.doesNotMatch(JSON.stringify(job), /passkey-e2e-ok-/);
  assert.deepEqual(Object.keys(gate.env).sort(), ['DOCS_ONLY', 'EVENT']);
  assert.equal(gate.env.DOCS_ONLY, '${{ steps.scope.outputs.docs_only }}');
  assert.match(gate.run, /if \[ "\$DOCS_ONLY" = true \]; then echo "run=false"/);
  assert.equal((gate.run.match(/run=false/g) || []).length, 1, '只有 docs_only 一种跳过');
  /* gate 之后到最后一个用例步骤：都只在 run == 'true' 时跑（Require Cloudflare secrets 另算，见下一条） */
  const names = job.steps.map((s) => s.name);
  const last = Math.max(names.indexOf(PREVIEW_RUN), names.indexOf(EMU_RUN));
  for (let i = job.steps.indexOf(gate) + 1; i <= last; i++) {
    const s = job.steps[i];
    if (s.name === 'Require Cloudflare secrets') continue;
    assert.ok(typeof s.if === 'string' && /^steps\.gate\.outputs\.run == 'true'( && .+)?$/.test(s.if), s.name + ': ' + s.if);
  }
  /* 生产私密变量守卫：main / 手动运行不跳（只改文档也查），PR 不碰 Cloudflare */
  const prodGuard = job.steps.find((s) => s.name && s.name.startsWith('Guard - no private vars'));
  assert.equal(prodGuard.if, NOT_PR);
  assert.ok(job.steps.indexOf(prodGuard) > last);
});

test('deploy.yml：PR 与 main 都走测试空间的真实预览；模拟器只由 PASSKEY_E2E_MODE=emulator 手动切换或 Dependabot PR 触发，不自动回退', () => {
  const wf = yaml.load(readFileSync(path.join(REPO, '.github/workflows/deploy.yml'), 'utf8'));
  const job = wf.jobs['passkey-e2e'];
  /* 必需检查：job 名、触发条件、上游不变 */
  assert.ok(wf.on.push && wf.on.pull_request && 'workflow_dispatch' in wf.on);
  assert.equal(job.if, "github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository");
  /* 2026-11-04 CI 拆分：不等 quality（两条路都自己构建；needs 不能按事件区分）。部署 job 仍同时 needs quality 和 passkey-e2e */
  assert.equal(job.needs, undefined);
  for (const [n, j] of Object.entries(wf.jobs)) {
    if (!n.startsWith('deploy-') && n !== 'build-and-deploy') continue;
    const needs = [].concat(j.needs || []);
    if (needs.includes('passkey-e2e')) assert.ok(needs.includes('quality'), n);
  }
  const step = (name) => {
    const s = job.steps.find((x) => x.name === name || (x.name && x.name.startsWith(name)));
    assert.ok(s, name);
    return s;
  };
  const pos = (name) => job.steps.indexOf(step(name));

  /* 模式开关：仓库变量 + Dependabot PR 例外，缺省 = 真实预览；共享预览一队、不取消（定规一） */
  assert.equal(job.env.PASSKEY_E2E_REAL, "${{ vars.PASSKEY_E2E_MODE != 'emulator' && !(" + DEPENDABOT_PR + ") }}");
  assert.equal(job.env.PASSKEY_E2E_DEPENDABOT, '${{ ' + DEPENDABOT_PR + ' }}');
  assert.equal(job.concurrency.group, "${{ (vars.PASSKEY_E2E_MODE == 'emulator' || (" + DEPENDABOT_PR + ")) && format('passkey-e2e-emulator-{0}', github.ref) || 'passkey-e2e-preview' }}");
  /* 除了 Dependabot PR 例外，PR 与 main 同一队，不按事件分 */
  assert.doesNotMatch(job.concurrency.group.replace(DEPENDABOT_PR, ''), /event_name|actor/, 'PR 与 main 同一队，不按事件分');
  assert.doesNotMatch(job.env.PASSKEY_E2E_REAL.replace(DEPENDABOT_PR, ''), /event_name|actor|secrets/, '真实预览只认变量与 Dependabot 例外');
  assert.equal(job.concurrency['cancel-in-progress'], false);
  /* 真实预览那条路的步骤：按模式跑，不按事件（PR 也跑） */
  const guard = step('Guard - no private vars on Pages production');
  for (const n of ['Require Cloudflare secrets', 'Reset preview D1', 'Bundle preview _worker.js',
    'Ensure preview Pages project', 'Set preview test secrets', 'Apply D1 migrations to preview',
    'Write preview deploy marker', 'Deploy to preview', 'Wait until preview alias', PREVIEW_RUN]) {
    assert.ok(String(step(n).if).includes(REAL), n + ': ' + step(n).if);
    assert.doesNotMatch(String(step(n).if), /event_name/, n + ' 不按事件分');
  }
  /* token：预览各步只用测试空间账号级 token STYRIGX_TEST_CI_DEPLOY；主空间的 STYRIGX_SPACE_PAGES_DEPLOY 只给生产守卫，PR 上不跑 */
  const usesSecrets = job.steps.filter((s) => /secrets\./.test(JSON.stringify(s)));
  assert.ok(usesSecrets.length >= 7);
  for (const s of usesSecrets) {
    const txt = JSON.stringify(s);
    if (s === guard) {
      assert.equal(s.if, NOT_PR);
      assert.doesNotMatch(txt, /STYRIGX_TEST_CI_DEPLOY/, '生产守卫不许用测试 token');
      continue;
    }
    assert.ok(String(s.if).includes(REAL), s.name + ': ' + s.if);
    assert.doesNotMatch(txt, /STYRIGX_SPACE_PAGES_DEPLOY/, s.name + ' 不许用主空间 token');
    assert.doesNotMatch(txt, /CLOUDFLARE_STYRIGX_ACCOUNT_ID/, s.name + ' 不许用主空间 id');
  }
  assert.equal(step('Require Cloudflare secrets').env.HAS_PAGES_TOKEN, "${{ secrets.STYRIGX_TEST_CI_DEPLOY != '' }}");
  /* 定规二：不自动回退——模拟器步骤只认模式开关，不挂在失败 / 结论上 */
  const gate = job.steps.find((s) => s.id === 'gate');
  assert.match(gate.run, /PASSKEY_E2E_MODE=emulator/);
  assert.match(gate.run, /GITHUB_STEP_SUMMARY/, '走模拟器时 summary 写明未测真实平台');
  /* Dependabot PR：gate 单独写 warning + summary；缺 secret 的检查仍挂在真实预览上（main、手动、人推的 PR 缺了照样红） */
  assert.match(gate.run, /elif \[ "\$PASSKEY_E2E_DEPENDABOT" = true \]; then/);
  assert.match(gate.run, /::warning::passkey-e2e ran on the LOCAL EMULATOR \(Dependabot PR/);
  assert.match(gate.run, /Dependabot PR 拿不到 Actions secrets.*>> "\$GITHUB_STEP_SUMMARY"/);
  assert.equal(step('Require Cloudflare secrets').if, REAL);
  assert.match(step('Require Cloudflare secrets').run, /exit \$ok\s*$/);
  /* 真实预览的用例步骤：读 space/web/wrangler.toml 的预览地址，用测试空间 token */
  const pv = step(PREVIEW_RUN);
  assert.equal(pv.env.SGX_TEST_CF_TOKEN, '${{ secrets.STYRIGX_TEST_CI_DEPLOY }}');
  assert.match(pv.run, /export SGX_TEST_BASE=/);
  assert.match(pv.run, /npx playwright test --config=tests\/config\/playwright\.config\.js/);
  assert.ok(pos('Deploy to preview') < pos(PREVIEW_RUN));

  /* 两条路共用：凭证生成、Hugo / 依赖 / 浏览器、CSS、建站 */
  for (const n of ['Setup Node', 'Generate preview test credentials', 'Setup Hugo', 'Install dependencies', 'Playwright Chromium', 'Build CSS', 'Build site']) {
    assert.equal(step(n).if, GATE, n);
  }
  assert.equal(step('Build site').run, 'hugo --minify -s space/web');

  /* PR：模拟器 */
  const start = step(EMU_START);
  const emu = step(EMU_RUN);
  for (const s of [start, emu]) {
    assert.equal(s.if, GATE + ' && ' + EMU, s.name + '：只由模式开关触发，不看失败 / 结论');
    const txt = JSON.stringify(s);
    assert.doesNotMatch(txt, /secrets\./, s.name + ' 不许用 secret');
    assert.doesNotMatch(txt, /api\.cloudflare\.com|wrangler|kv-budget/, s.name + ' 不许碰 Cloudflare');
  }
  assert.ok(pos('Build site') < pos(EMU_START) && pos(EMU_START) < pos(EMU_RUN), '先建站、再起模拟器、再跑用例');
  assert.ok(pos('Generate preview test credentials') < pos(EMU_START));
  assert.match(start.run, /node -e "require\('node:sqlite'\)"/);
  /* v6 P4（定稿 v5.3 §十三）：网关的进站钥匙 / 恢复钥匙 / 锁屏 pepper 删除，模拟器只收账号 pepper */
  assert.match(start.run, /node tests\/space\/e2e\/helpers\/preview-emulator\.cjs --port 8788 --account-pepper "\$PREVIEW_TEST_ACCOUNT_PEPPER" > "\$log" 2>&1 &/);
  assert.doesNotMatch(start.run, /--space-key|--recovery-key|--pepper "/);
  assert.match(start.run, /curl -fsS -o \/dev\/null http:\/\/127\.0\.0\.1:8788\/__kv\/stats/, '等它就绪');
  assert.match(start.run, /exit 1\s*$/, '超时就红');
  /* 用例变量按 preview-emulator.cjs 文件头；端口和起模拟器的一致 */
  assert.deepEqual(emu.env, {
    SGX_TEST_SUITE: 'passkey',
    SGX_TEST_BASE: 'http://localhost:8788',
    SGX_TEST_CF_API: 'http://127.0.0.1:8788/client/v4',
    SGX_TEST_CF_TOKEN: 'x',
    SGX_TEST_CF_ACCOUNT: 'x',
    SGX_TEST_PREVIEW_D1_ID: 'local',
    CI: '1',
  });
  assert.match(emu.run, /^npx playwright test --config=tests\/config\/playwright\.config\.js$/m);
  const header = readFileSync(path.join(REPO, 'tests/space/e2e/helpers/preview-emulator.cjs'), 'utf8').split('*/')[0];
  for (const v of ['SGX_TEST_BASE=http://localhost:8788', 'SGX_TEST_CF_API=http://127.0.0.1:8788/client/v4', 'SGX_TEST_PREVIEW_D1_ID=local']) {
    assert.ok(header.includes(v), '模拟器文件头写的运行方式：' + v);
  }

  /* 失败时上传的东西：原来的测试结果 + 模拟器日志 */
  const up = step('Upload test artifacts on failure');
  assert.equal(up.if, 'failure()');
  for (const p of ['test-results/', 'playwright-report/', 'emulator-log/']) assert.ok(up.with.path.includes(p), p);
});

test('deploy.yml：passkey-e2e 的路径过滤是 denylist，做在步骤层，拿不准一律照跑', () => {
  const wf = yaml.load(readFileSync(path.join(REPO, '.github/workflows/deploy.yml'), 'utf8'));
  /* 不用 workflow 级 paths（会让必需检查一直挂着） */
  for (const ev of ['push', 'pull_request']) assert.equal((wf.on[ev] || {}).paths, undefined, ev);
  for (const ev of ['push', 'pull_request']) assert.equal((wf.on[ev] || {})['paths-ignore'], undefined, ev);
  const scope = wf.jobs['passkey-e2e'].steps.find((s) => s.id === 'scope');
  assert.equal(scope['continue-on-error'], true, '本步意外出错也照跑');
  const sh = scope.run;
  assert.match(sh, /pull_request\) a="\$PR_BASE"; b="\$PR_HEAD"/);
  assert.match(sh, /push\) a="\$PUSH_BEFORE"; b="\$PUSH_AFTER"/);
  assert.match(sh, /\*\) verdict false "event/, '其他事件照跑');
  assert.match(sh, /zero='\^0\+\$'/, 'before 全零照跑');
  assert.match(sh, /git merge-base "\$a" "\$b"/, 'PR 比 base...head');
  assert.match(sh, /\[ -n "\$changes" \] \|\| verdict false/, '空 diff 照跑');
  /* 照跑名单在跳过规则之前 */
  const always = sh.indexOf('.github/* | package.json | package-lock.json | space/web/shared/* | space/web/assets/common/js/* | space/workers/janus/src/admit/* | space/workers/janus/src/limit/* | space/workers/janus/src/forward.js | space/workers/janus/src/csp-report.js | space/workers/janus/src/d1-state.js | space/workers/janus/src/lib/*)');
  assert.ok(always > 0 && always < sh.indexOf('*.md | *.css)'));
  assert.match(sh, /\[ "\$st" = M \] \|\| \[ "\$st" = A \] \|\| verdict false/, '删除照跑');
  assert.match(sh, /\*\) verdict false "\$f: run"/, '其余任何文件照跑');
  assert.match(sh, /verdict true/);
  /* 依赖 passkey-e2e 的部署 job：跳过用例时照常部署，上游失败 / 取消不部署 */
  for (const [name, j] of Object.entries(wf.jobs)) {
    const needs = [].concat(j.needs || []);
    if (!needs.includes('passkey-e2e')) continue;
    assert.match(String(j.if), /^\$\{\{ !failure\(\) && !cancelled\(\) && github\.ref == 'refs\/heads\/main'/, name);
  }
});

