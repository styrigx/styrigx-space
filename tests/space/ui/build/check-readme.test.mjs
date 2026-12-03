/**
 * space/scripts/check/check-readme.mjs（docs/guides/contributing/docs-discipline.md 第 5–9 节）：
 * 头部三项、模板小节与顺序、现状表子节、历史词组按词组匹配（不误伤「原则」「原因」）、缺 README 与多余 README 报错；
 * 项目介绍（根 README 两份）只核子站清单、Worker 数、ADR 编号三个硬事实。
 * 运行：node --test tests/space/ui/build/check-readme.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { checkReadme, checkIntro, introFacts, run, HISTORY_PHRASES, INTRO_FILES, ROUTE_TABLE_WORKERS, readmeRouteRows, resourceOf, checkRouteColumns, loadRouteAccess } from '../../../../space/scripts/check/check-readme.mjs';

const HEAD = (t) => '# ' + t + '：定位\n\n> 范围：x\n> 依据：y\n> 对账：2026-11-30（#1）\n';
const ROOT_OK = HEAD('tests/') + '\n## 职责\n无。\n## 目录结构\n无。\n## 约定\n无。\n## 检查\n无。\n';
const WORKER_OK = HEAD('w') + '\n## 职责\n## 入口\n## 路由\n## 绑定\n## 钥匙\n## 数据与迁移\n### 现状表\n| `t` | x |\n## 部署\n';
const MIG_OK = HEAD('migrations/') + '\n本目录是执行账本。已执行的文件不改、不删、不改名。现状表见 ../README.md。\n';

test('达标的三类模板都过', () => {
  assert.deepEqual(checkReadme(ROOT_OK, 'root'), []);
  assert.deepEqual(checkReadme(WORKER_OK, 'worker', { hasMigrations: true }), []);
  assert.deepEqual(checkReadme(MIG_OK, 'migrations'), []);
});

test('头部缺项、小节顺序错、缺现状表都报', () => {
  assert.ok(checkReadme(ROOT_OK.replace('> 对账：2026-11-30（#1）\n', ''), 'root').some((e) => e.includes('对账')));
  assert.ok(checkReadme(ROOT_OK.replace('## 约定\n无。\n## 检查', '## 检查\n无。\n## 约定'), 'root').some((e) => e.includes('小节')));
  assert.ok(checkReadme(WORKER_OK.replace('### 现状表\n', ''), 'worker', { hasMigrations: true }).some((e) => e.includes('现状表')));
  assert.ok(checkReadme('标题\n' + ROOT_OK, 'root').some((e) => e.includes('第一行')));
});

test('历史词组按词组匹配：「原来」报，「原则」「原因」「发起」不报', () => {
  assert.ok(HISTORY_PHRASES.includes('原来'));
  assert.ok(checkReadme(ROOT_OK + '原来叫 x\n', 'root').some((e) => e.includes('原来')));
  assert.deepEqual(checkReadme(ROOT_OK + '原则：按原因发起。\n', 'root'), []);
});

test('run：缺 README、多余 README、不达标都报；全部达标时为空', () => {
  const root = mkdtempSync(join(tmpdir(), 'readme-'));
  for (const d of ['.github/actions', 'docs/archive', 'space', 'space/web', 'tests', 'space/workers/a/migrations', 'space/extra']) mkdirSync(join(root, d), { recursive: true });
  const INTRO_ZH = 'Cloudflare Workers（1 个）\n';
  const INTRO_EN = 'Cloudflare Workers (1)\n';
  const ARCHIVE_OK = HEAD('docs/archive/') + '\n## 职责\n## 命名与文件头\n## 索引\n';
  for (const d of ['.github/actions', 'docs', 'space', 'space/web', 'tests', 'space/workers']) writeFileSync(join(root, d, 'README.md'), ROOT_OK);
  writeFileSync(join(root, 'docs/archive/README.md'), ARCHIVE_OK);
  writeFileSync(join(root, 'space/workers/a/README.md'), WORKER_OK);
  writeFileSync(join(root, 'space/workers/a/migrations/README.md'), MIG_OK);
  writeFileSync(join(root, 'README.md'), INTRO_ZH);
  writeFileSync(join(root, 'README.en.md'), INTRO_EN);
  assert.deepEqual(run(root), []);
  writeFileSync(join(root, 'space/extra/README.md'), ROOT_OK);
  writeFileSync(join(root, 'space/workers/a/README.md'), WORKER_OK.replace('### 现状表\n', ''));
  rmSync(join(root, 'space/workers/a/migrations/README.md'));
  const p = run(root);
  assert.ok(p.some((x) => x.startsWith('space/extra/README.md') && x.includes('不该有')));
  assert.ok(p.some((x) => x.startsWith('space/workers/a/README.md') && x.includes('现状表')));
  assert.ok(p.some((x) => x.startsWith('space/workers/a/migrations/README.md') && x.includes('缺')));
  assert.equal(p.length, 3, p.join('\n'));
  writeFileSync(join(root, '.github/README.md'), ROOT_OK);
  assert.ok(run(root).some((x) => x.startsWith('.github/README.md') && x.includes('仓库主页')), '.github/README.md 会抢仓库主页，必须报');
});

const FACTS = { subsites: ['blog', 'book'], workers: 6, adrs: ['ADR-0001', 'ADR-0007'] };
const INTRO_GOOD = '/blog/ /book/ Cloudflare Workers（6 个） ADR-0001 ADR-0007';

test('项目介绍：三个硬事实齐了才过', () => {
  assert.deepEqual(checkIntro(INTRO_GOOD, INTRO_FILES['README.md'], FACTS), []);
  assert.ok(checkIntro(INTRO_GOOD.replace('/book/ ', ''), INTRO_FILES['README.md'], FACTS).some((e) => e.includes('/book/')));
  assert.ok(checkIntro(INTRO_GOOD.replace('6 个', '7 个'), INTRO_FILES['README.md'], FACTS).some((e) => e.includes('实际 6')));
  assert.ok(checkIntro(INTRO_GOOD.replace(' ADR-0007', ''), INTRO_FILES['README.md'], FACTS).some((e) => e.includes('ADR-0007')));
  assert.deepEqual(checkIntro('/blog/ /book/ Cloudflare Workers (6) ADR-0001 ADR-0007', INTRO_FILES['README.en.md'], FACTS), []);
});

test('项目介绍：硬事实按仓库现状取（子站目录去掉 tags、zh）', () => {
  const root = mkdtempSync(join(tmpdir(), 'intro-'));
  for (const d of ['space/web/content/blog', 'space/web/content/tags', 'space/web/content/zh', 'space/workers/a', 'space/workers/b', 'docs/decisions']) mkdirSync(join(root, d), { recursive: true });
  writeFileSync(join(root, 'space/workers/README.md'), '');
  writeFileSync(join(root, 'docs/decisions/ADR-0001-x.md'), '');
  assert.deepEqual(introFacts(root), { subsites: ['blog'], workers: 2, adrs: ['ADR-0001'] });
  rmSync(root, { recursive: true, force: true });
});

/* 第 6 条：路由列（SGX-API-001 §10.3） */
const ROUTES = [
  { method: 'GET', path: '/api/geo', level: 'public', worker: 'w' },
  { method: 'GET', path: '/api/audits', level: 'root', worker: 'w' },
  { method: 'POST', path: '/api/identity', level: 'public', worker: 'other' },
];
const ROUTE_TABLE = '| 方法 | 路径 | 资源 | 档位 |\n|---|---|---|---|\n| GET | `/api/geo` | `geo` | `public` |\n| GET | `/api/audits` | `audits` | `root` |\n';
const WORKER_ROUTES = WORKER_OK.replace('## 路由\n', '## 路由\n| pattern | 做什么 |\n|---|---|\n| `x/*` | y |\n\n' + ROUTE_TABLE);

test('路由列：读「## 路由」里表头是 方法 / 路径 / 资源 / 档位 的那张表；没有 → null', () => {
  assert.deepEqual(readmeRouteRows(WORKER_ROUTES), [
    { method: 'GET', path: '/api/geo', resource: 'geo', level: 'public' },
    { method: 'GET', path: '/api/audits', resource: 'audits', level: 'root' },
  ]);
  assert.equal(readmeRouteRows(WORKER_OK), null);
  assert.equal(resourceOf('/api/audits'), 'audits');
  assert.equal(resourceOf('/book/api/books/:id'), 'books');
});

test('路由列：与 ROUTE_ACCESS 一致时为空；缺行、多行、档位错、资源错、没表都报', () => {
  assert.deepEqual(checkRouteColumns(readmeRouteRows(WORKER_ROUTES), ROUTES, 'w'), []);
  const rows = readmeRouteRows(WORKER_ROUTES);
  assert.ok(checkRouteColumns(rows.slice(0, 1), ROUTES, 'w').some((e) => e.includes('缺 GET /api/audits')));
  assert.ok(checkRouteColumns([...rows, { method: 'GET', path: '/api/space-audit', resource: 'space-audit', level: 'root' }], ROUTES, 'w').some((e) => e.includes('GET /api/space-audit')));
  assert.ok(checkRouteColumns([rows[0], { ...rows[1], level: 'user' }], ROUTES, 'w').some((e) => e.includes('档位')));
  assert.ok(checkRouteColumns([rows[0], { ...rows[1], resource: 'audit' }], ROUTES, 'w').some((e) => e.includes('资源')));
  assert.ok(checkRouteColumns(null, ROUTES, 'w')[0].includes('§10.3'));
});

test('路由列：仓库现状——janus 在 ROUTE_TABLE_WORKERS 里，README 与 ROUTE_ACCESS 一致', async () => {
  const root = new URL('../../../../', import.meta.url).pathname;
  assert.ok(ROUTE_TABLE_WORKERS.includes('janus'));
  const routes = await loadRouteAccess(root);
  assert.ok(routes.some((r) => r.worker === 'janus' && r.path === '/api/audits'));
  assert.deepEqual(run(root, { routes }).filter((p) => p.includes('路由列') || p.includes('§10.3')), []);
});
