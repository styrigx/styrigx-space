/**
 * space/scripts/check/check-readme.mjs（docs/guides/contributing/docs-discipline.md 第 5–9 节）：
 * 头部三项、模板小节与顺序、现状表子节、历史词组按词组匹配（不误伤「原则」「原因」）、豁免清单（已达标还留着报错）、多余 README 报错。
 * 运行：node --test tests/space/ui/build/check-readme.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { checkReadme, run, HISTORY_PHRASES } from '../../../../space/scripts/check/check-readme.mjs';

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

test('run：缺 README、多余 README、豁免已达标都报；豁免未达标的跳过', () => {
  const root = mkdtempSync(join(tmpdir(), 'readme-'));
  for (const d of ['.github/actions', 'docs/archive', 'space', 'tests', 'workers/a/migrations', 'space/extra']) mkdirSync(join(root, d), { recursive: true });
  writeFileSync(join(root, 'tests/README.md'), ROOT_OK);
  writeFileSync(join(root, 'space/extra/README.md'), ROOT_OK);
  writeFileSync(join(root, 'workers/a/README.md'), WORKER_OK);
  const ex = { '.github/README.md': '第 4 批', '.github/actions/README.md': '第 4 批', 'docs/README.md': '第 4 批', 'docs/archive/README.md': '第 4 批', 'space/README.md': '第 4 批', 'workers/README.md': '第 4 批', 'workers/a/migrations/README.md': '第 1 批', 'workers/a/README.md': '第 1 批' };
  const p = run(root, ex);
  assert.ok(p.some((x) => x.startsWith('space/extra/README.md') && x.includes('不该有')));
  assert.ok(p.some((x) => x.startsWith('workers/a/README.md') && x.includes('划掉')));
  assert.equal(p.length, 2, p.join('\n'));
  delete ex['workers/a/migrations/README.md'];
  assert.ok(run(root, ex).some((x) => x.startsWith('workers/a/migrations/README.md') && x.includes('缺')));
});
