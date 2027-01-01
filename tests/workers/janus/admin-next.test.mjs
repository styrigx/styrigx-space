/**
 * safeAdminNext（管理页 GUI 登录设计稿 v1.2 §十二 12.4）：网关唯一的一份 next 校验（space/workers/janus/src/lib/admin-next.js，gate.js 转出）。
 * 向量照 12.4 的表，外加每一条规则的边界。网关怎么用它见 admin-gate.test.mjs。
 * 运行：node --test tests/workers/janus/admin-next.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const REPO = new URL('../../../', import.meta.url).pathname;
const N = await import(REPO + 'space/workers/janus/src/lib/admin-next.js');
const G = await import(REPO + 'space/workers/janus/src/gate.js');

test('gate.js 转出的就是 lib/admin-next.js 那一份（只有一份实现）', () => {
  assert.equal(G.safeAdminNext, N.safeAdminNext);
});

test('登录页与默认页：同语言（中文前缀 /zh/admin/，12.1 第 1 条）', () => {
  assert.equal(N.adminLoginPath(false), '/admin/login/');
  assert.equal(N.adminLoginPath(true), '/zh/admin/login/');
  assert.equal(N.adminHome(false), '/admin/');
  assert.equal(N.adminHome(true), '/zh/admin/');
});

test('12.4 表：合格的原样', () => {
  for (const v of ['/admin/daymark/', '/zh/admin/daymark/quotes/12/?tab=a&x=1', '/admin', '/zh/admin', '/admin/', '/admin/curio/links/12/', '/admin/a.b_c~d-e/']) {
    assert.equal(N.safeAdminNext(v, false), v, v);
    assert.equal(N.safeAdminNext(v, true), v, v);
  }
});

test('12.4 表：空 / 缺省 → 同语言默认页', () => {
  for (const v of [null, undefined, '']) {
    assert.equal(N.safeAdminNext(v, false), '/admin/');
    assert.equal(N.safeAdminNext(v, true), '/zh/admin/');
  }
});

test('12.4 表：外站、协议相对、反斜杠 → 回落', () => {
  for (const v of ['https://evil.example/', '//evil.example/', '/\\evil.example', '\\\\evil', '///admin/', '//admin/', 'admin/', 'javascript:alert(1)']) {
    assert.equal(N.safeAdminNext(v, false), '/admin/', v);
    assert.equal(N.safeAdminNext(v, true), '/zh/admin/', v);
  }
});

test('12.4 表：点段与编码绕法 → 回落', () => {
  for (const v of ['/admin/../blog/', '/admin/./x', '/admin/%2e%2e/', '/admin%2f..%2fblog', '/admin/%5cx', '/admin/%252e', '/admin/..', '/admin/.', '/zh/admin/../../blog/', '/admin/x%20y']) {
    assert.equal(N.safeAdminNext(v, false), '/admin/', v);
  }
});

test('12.4 表：/admin 以外（相近路径、子站下、旧 /en/）→ 回落', () => {
  for (const v of ['/blog/', '/administrator/', '/zh/admins/', '/book/admin/', '/en/admin/', '/', '/zh/', '/zhadmin/', '/zh/zh/admin/', '/admins']) {
    assert.equal(N.safeAdminNext(v, false), '/admin/', v);
  }
});

test('12.4 表：登录页本身 → 回落（防止自己跳自己）', () => {
  for (const v of ['/admin/login/', '/zh/admin/login', '/admin/login', '/zh/admin/login/', '/admin/login/?next=%2Fadmin%2F']) {
    assert.equal(N.safeAdminNext(v, false), '/admin/', v);
    assert.equal(N.safeAdminNext(v, true), '/zh/admin/', v);
  }
  /* 登录页下面的路径、名字相近的不算登录页本身 */
  assert.equal(N.safeAdminNext('/admin/logins/', false), '/admin/logins/');
  assert.equal(N.safeAdminNext('/admin/login/x/', false), '/admin/login/x/');
});

test('12.4 表：大小写精确、空白 / 换行 / # / 非 ASCII / 控制字符 → 回落', () => {
  for (const v of ['/ADMIN/', '/Admin/daymark/', '/ZH/admin/', '/admin/ x', '/admin/\nx', '/admin/\tx', '/admin/#x', '/admin/?a=1#b', '/admin/日刻/', '/admin/\u0000', '/admin/\u007f', '/admin/?q=\u00e9']) {
    assert.equal(N.safeAdminNext(v, false), '/admin/', JSON.stringify(v));
  }
});

test('12.4 第 1 条：长度 ≤ 2048；2049 个字符回落', () => {
  const ok = '/admin/?' + 'a'.repeat(2048 - 8);
  assert.equal(ok.length, 2048);
  assert.equal(N.safeAdminNext(ok, false), ok);
  const long = ok + 'a';
  assert.equal(long.length, 2049);
  assert.equal(N.safeAdminNext(long, false), '/admin/');
});

test('12.4 第 7 条：查询串原样保留（只要满足可打印 ASCII、没有 # 与 \\）；语言不一致照样放行', () => {
  assert.equal(N.safeAdminNext('/admin/daymark/?a=%2F..%2F&b=//x', false), '/admin/daymark/?a=%2F..%2F&b=//x');
  assert.equal(N.safeAdminNext('/zh/admin/x', false), '/zh/admin/x');
  assert.equal(N.safeAdminNext('/admin/x', true), '/admin/x');
  assert.equal(N.safeAdminNext('/admin/?a\\b', false), '/admin/');
});

test('非字符串（防御）→ 回落', () => {
  for (const v of [123, {}, [], true]) assert.equal(N.safeAdminNext(/** @type {any} */ (v), false), '/admin/');
});
