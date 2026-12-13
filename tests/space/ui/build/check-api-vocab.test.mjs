/**
 * space/scripts/check/check-api-vocab.mjs（SGX-API-001 §2、SGX-API-002）：读词表、路径、RPC 方法名。
 * 运行：node --test tests/space/ui/build/check-api-vocab.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseVocabulary, readVocabulary, checkPath, checkRpc, extractRpc, splitCamel } from '../../../../space/scripts/check/check-api-vocab.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');

const MD = [
  '## 2. 域', '', '| 域 | 宿主 | 说明 |', '|---|---|---|', '| `book` | atlas | 书库 |', '| `account` | account | 身份 |', '',
  '## 3. 动作', '', '| 动作 | 说明 |', '|---|---|', '| `list` | 列表 |', '| `complete` | 完成 |', '| `revoke` | 吊销 |', '',
  '## 4. 资源', '', '| 资源 | 域 | 现行路径 | 默认排序 | 状态 |', '|---|---|---|---|---|',
  '| `books` | book | x | — | 已定 |', '| `uploads` | book | x | — | 已定 |', '| `devices` | account | x | — | 已定 |', '| `file` | book | x | — | 待定（A4） |', '',
  '## 5. CLI 保留命令族', '', '| 命令 | action | 语义 |', '|---|---|---|', '| `su` | `su-challenge`、`su` | 换身份 |', '',
].join('\n');

test('读词表：域、动作、已定与待定资源、保留命令族', () => {
  const v = parseVocabulary(MD);
  assert.deepEqual(v.domains, ['book', 'account']);
  assert.deepEqual(v.actions, ['list', 'complete', 'revoke']);
  assert.deepEqual(v.resources, { book: ['books', 'uploads'], account: ['devices'] });
  assert.deepEqual(v.pending, { book: ['file'] });
  assert.deepEqual(v.reserved, ['su']);
  assert.deepEqual(v.reservedActions, ['su-challenge', 'su']);
});

test('仓库里的词表读得出来：九个域（games 2026-12-13 删）、common 不在域表里、保留族含 su 与 rescue', () => {
  const v = readVocabulary(ROOT);
  assert.equal(v.domains.length, 9);
  assert.ok(!v.domains.includes('games'), 'games 域随游戏删了');
  assert.ok(!v.domains.includes('common'));
  for (const c of ['su', 'sudo', 'passwd', 'rescue']) assert.ok(v.reserved.includes(c), c);
});

test('路径：权限段、产品名前缀、未登记词都报；合规路径不报', () => {
  const v = parseVocabulary(MD);
  assert.deepEqual(checkPath({ method: 'POST', path: '/book/api/uploads/:id/complete' }, v), []);
  assert.deepEqual(checkPath({ method: 'GET', path: '/book/api/books' }, v), []);
  assert.ok(checkPath({ method: 'GET', path: '/book/api/private/books' }, v).some((e) => e.includes('权限段')));
  assert.ok(checkPath({ method: 'GET', path: '/book/api/book-cover' }, v).some((e) => e.includes('产品名前缀')));
  assert.ok(checkPath({ method: 'GET', path: '/book/api/file' }, v).some((e) => e.includes('`file`')));
  assert.deepEqual(checkPath({ method: 'GET', path: '/healthz' }, v), []);
});

test('RPC：动作 + 资源的 camelCase', () => {
  const v = parseVocabulary(MD);
  assert.deepEqual(splitCamel('revokeDevices'), ['revoke', 'devices']);
  assert.deepEqual(checkRpc('account', 'X', 'revokeDevices', v), []);
  assert.deepEqual(checkRpc('atlas', 'X', 'listBooks', v), []);
  assert.ok(checkRpc('account', 'X', 'mapLs', v).length > 0);
  assert.ok(checkRpc('account', 'X', 'listBooks', v).some((e) => e.includes('books')));
  /* 不带资源词的只有 admit、notify、run、ping（A6 起 ping：巡检健康探测）；动作本身仍要登记 */
  const v2 = parseVocabulary(MD.replace('| `revoke` | 吊销 |\n', '| `revoke` | 吊销 |\n| `admit` | 准入 |\n| `notify` | 通知 |\n| `run` | 跑 |\n| `ping` | 探测 |\n'));
  for (const m of ['admit', 'notify', 'run', 'ping']) assert.deepEqual(checkRpc('account', 'X', m, v2), []);
  assert.ok(checkRpc('account', 'X', 'list', v2).some((e) => e.includes('没有资源词')));
});

test('RPC：方法名是本模块的已定单例资源词 → 读取（单例标记从「现行路径」读）', () => {
  const md = MD.replace("| `devices` | account | x | — | 已定 |", "| `devices` | account | x | — | 已定 |\n| `today` | book | x（单例：今天） | — | 已定 |\n| `shelf` | book | x（单例） | — | 待定（A4） |");
  const v = parseVocabulary(md);
  assert.deepEqual(v.singletons, { book: ['today'] }, '待定行不算');
  assert.deepEqual(checkRpc('atlas', 'X', 'today', v), []);
  assert.ok(checkRpc('atlas', 'X', 'books', v).length > 0, '非单例的资源词不能当方法名');
  assert.ok(checkRpc('account', 'X', 'today', v).length > 0, '别的模块的单例不算');
  assert.ok(checkRpc('atlas', 'X', 'shelf', v).length > 0);
});

test('仓库词表：§5 终端命令表登记了现有终端命令，第二列不进 reservedActions', () => {
  const v = readVocabulary(ROOT);
  for (const c of ['ask', 'device', 'sub', 'ls', 'cd', 'pwd', 'cat', 'clear', 'history', 'man', 'open', 'theme']) assert.ok(v.reserved.includes(c), c);
  for (const w of ['answers', 'devices', 'sources']) assert.ok(!v.reservedActions.includes(w), w);
  assert.ok((v.singletons.daymark || []).includes('today'));
});

test('extractRpc：只取 WorkerEntrypoint 类的公开方法，fetch 不算', () => {
  const src = 'export class A extends WorkerEntrypoint {\n  async fetch(r) { return r; }\n  async listBooks() {\n    if (x) { return 1; }\n  }\n  #priv() {}\n}\nclass B { foo() {} }\n';
  assert.deepEqual(extractRpc(src), [{ cls: 'A', methods: ['listBooks'] }]);
});
