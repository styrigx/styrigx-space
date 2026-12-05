/**
 * 分层检查器（space/scripts/check/check-layers.mjs）和前端规范检查器（space/scripts/check/check-frontend.mjs）的单测。
 *
 * - 本仓库现在两者都通过
 * - 解析不到文件的相对 import 报错（以前记成 unknown 放行）
 * - 前端：lib/ → auth/shell/apps、auth/ → shell/apps、shell/ → apps/、前端 → functions/、lib/ 里出现鉴权接口或 navigator.credentials
 * - 每个 Worker 只能 import 自己目录 space/workers/<名字>/ 下的文件；账号和网关互相不许 import；没有共享目录（2026-10-30）
 * - 注释（含 JSDoc 的 import('…') 类型）不算 import
 * - Worker 边界（账号拆分 PR3e）：规则 15 不许有 space/workers/shared；规则 16 网关源码（含 wrangler.toml，注释除外）不许出现账号鉴权标识；
 *   规则 17 账号 Worker 的 wrangler.toml 不许有路由。每条都故意违反一次，检查必须报错
 * - check-frontend：'https://…' 之后同一行的 alert( 查得到；window['alert'] / globalThis.confirm 查得到；注释里的不算
 * - check-frontend 规则 3：openSheet( 只许白名单文件（P4-3 §6.7 不做底部弹出窗口）
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const layers = await import(join(REPO, 'space/scripts/check/check-layers.mjs'));
const frontend = await import(join(REPO, 'space/scripts/check/check-frontend.mjs'));

/** 在临时目录造一个最小仓库：files = { 相对路径: 源码 } */
function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), 'sgx-layers-'));
  for (const [rel, src] of Object.entries(files)) {
    const p = join(root, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, src);
  }
  return root;
}

const GW = 'space/workers/janus/';

/** 规则 19–21 要的骨架文件（README.md、带 name 的 package.json）：fixture 里的 Worker 目录有 wrangler.toml 时补上，免得干扰别的规则 @param {string} dir 如 'space/workers/account/' */
const skeletonFiles = (dir) => ({ [dir + 'README.md']: '# x\n', [dir + 'package.json']: '{"name":"x","private":true,"type":"module"}' });
const FE = 'space/web/assets/common/js/';

test('check-layers：本仓库通过', () => {
  const { files, errors } = layers.checkRepo(REPO);
  assert.deepEqual(errors, []);
  assert.ok(files > 130, '扫描了各 Worker 的 src/ 和前端：' + files);
});

test('check-frontend：本仓库通过（含 space/web/shared/shell）', () => {
  const { files, errors } = frontend.checkRepo(REPO);
  assert.deepEqual(errors, []);
  assert.ok(files > 80, String(files)); /* 2026-11-08 账号整页（apps/account*.js 7 个 + entries 6 个）删了，账号终端在 shell/account/ */
});

test('check-layers：网关禁止的 import（外部包、账号、其他 Worker）', () => {
  const bad = [
    [GW + 'src/api/geo.js', "import x from 'some-package';", /只能 import 相对路径或 cloudflare:workers/],
    [GW + 'src/api/geo.js', "import { json } from '../../../account/src/lib/http.js';", /账号和网关互相不许 import/],
    [GW + 'src/api/geo.js', "import { json } from '../../../status/src/index.js';", /网关目录以外/],
  ];
  for (const [rel, code, re] of bad) {
    const errs = layers.checkFile(REPO, join(REPO, rel), code);
    assert.equal(errs.length, 1, rel + ' ' + code + ' → ' + JSON.stringify(errs));
    assert.match(errs[0], re);
  }
});

const AC = 'space/workers/account/';

test('check-layers：layerOf 认每个 Worker 目录', () => {
  assert.deepEqual(layers.layerOf(REPO, join(REPO, AC + 'src/lib/http.js')), { area: 'worker', layer: 'account', rel: AC + 'src/lib/http.js', worker: 'account' });
  assert.deepEqual(layers.layerOf(REPO, join(REPO, GW + 'src/lib/http.js')), { area: 'gateway', layer: 'src', rel: GW + 'src/lib/http.js', worker: 'janus' });
  assert.equal(layers.layerOf(REPO, join(REPO, 'space/workers/chat/src/index.js')).worker, 'chat');
});

test('check-layers：space/workers/ 下每个目录都是一个 Worker（有自己的 wrangler.toml，没有跨 Worker 的共享目录），扫描覆盖所有 Worker 目录', () => {
  const dirs = readdirSync(join(REPO, 'space/workers'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  assert.ok(dirs.includes('account') && dirs.includes('janus'));
  for (const d of dirs) assert.ok(existsSync(join(REPO, 'space/workers', d, 'wrangler.toml')), d + ' 不是 Worker 目录');
  const root = fixture({
    [AC + 'src/a.js']: "import { b } from './lib/b.js';",
    [AC + 'src/lib/b.js']: 'export const b = 1;',
    ['space/workers/chat/src/index.js']: "import { r } from './lock-identity.js';",
    ['space/workers/chat/src/lock-identity.js']: 'export const r = 1;',
  });
  try {
    const { files, errors } = layers.checkRepo(root);
    assert.equal(files, 4);
    assert.deepEqual(errors, []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('check-layers：交叉 import 一律失败——账号 ↔ 网关（任何层）、Worker 之间、Worker 以外的公共目录', () => {
  const root = fixture({
    [AC + 'src/x.js']: "import { a } from '../../janus/src/lib/http.js';",
    [AC + 'src/y.js']: "export { s } from '../../janus/src/index.js';",
    [GW + 'src/lib/http.js']: 'export const a = 1;',
    [GW + 'src/index.js']: 'export const s = 1;',
    [GW + 'src/core/k.js']: "import { b } from '../../../account/src/lib/b.js';",
    [GW + 'src/api/p.js']: "const m = await import('../../../account/src/lib/b.js');",
    [GW + 'src/v.js']: "import { b } from '../../account/src/lib/b.js';",
    [AC + 'src/lib/b.js']: 'export const b = 1;',
    ['space/workers/share/src/auth.js']: "export { authFor } from '../../account/src/lib/b.js';",
    ['space/workers/chat/src/index.js']: "import { h } from '../../common/lock-identity.js';",
    ['space/workers/common/lock-identity.js']: 'export const h = 1;',
    [GW + 'src/w.js']: "import { h } from '../../common/lock-identity.js';",
  });
  try {
    const { errors } = layers.checkRepo(root);
    const by = (f) => errors.filter((e) => e.startsWith(f + ':'));
    for (const f of [AC + 'src/x.js', AC + 'src/y.js', GW + 'src/core/k.js', GW + 'src/api/p.js', GW + 'src/v.js']) {
      assert.equal(by(f).length, 1, f + ' → ' + JSON.stringify(errors));
      assert.match(by(f)[0], /账号和网关互相不许 import/);
    }
    assert.match(by('space/workers/share/src/auth.js')[0], /只能 import 自己目录 space\/workers\/share\//);
    assert.match(by('space/workers/chat/src/index.js')[0], /只能 import 自己目录 space\/workers\/chat\//);
    assert.match(by(GW + 'src/w.js')[0], /网关禁止 import 网关目录以外的文件/);
    assert.equal(errors.length, 8, errors.join('\n'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('check-layers：Worker 的非相对 import 只认 cloudflare:workers；注释里的不算', () => {
  const f = join(REPO, AC + 'src/rpc/account-service.js');
  assert.deepEqual(layers.checkFile(REPO, f, "import { WorkerEntrypoint } from 'cloudflare:workers';"), []);
  assert.match(layers.checkFile(REPO, f, "import x from 'some-package';")[0], /只能 import 相对路径或 cloudflare:workers/);
  assert.deepEqual(layers.checkFile(REPO, f, "// import { a } from '../../janus/src/index.js';"), []);
  assert.match(layers.checkFile(REPO, f, "import { x } from './no-such-file.js';")[0], /import 的文件不存在/);
});

test('check-layers：解析不到的相对 import 报错（不再按 unknown 放行）', () => {
  const errs = layers.checkFile(REPO, join(REPO, GW + 'src/api/geo.js'), "import { x } from './no-such-file.js';");
  assert.equal(errs.length, 1);
  assert.match(errs[0], /import 的文件不存在/);
  const errs2 = layers.checkFile(REPO, join(REPO, FE + 'shell/nav.js'), "import { x } from './scheduler.js';");
  assert.match(errs2[0], /import 的文件不存在/);
});

test('check-layers：export … from 和动态 import() 也算', () => {
  const a = layers.checkFile(REPO, join(REPO, GW + 'src/api/geo.js'), "export { json } from '../../../account/src/lib/http.js';");
  assert.equal(a.length, 1);
  const b = layers.checkFile(REPO, join(REPO, GW + 'src/api/geo.js'), "const m = await import('../../../share/src/lib/http.js');");
  assert.equal(b.length, 1);
  const c = layers.checkFile(REPO, join(REPO, FE + 'lib/util.js'), "export * from '../shell/core.js';");
  assert.equal(c.length, 1);
});

test('check-layers：注释里的 import（含 JSDoc 类型）不算', () => {
  const code = [
    "/** @param {import('../shell/core.js').X} a */",
    "// import { initCore } from '../shell/core.js';",
    "/* import * as x from '../apps/chat.js'; */",
    "const u = 'https://example.com/x'; // import('../apps/chat.js')",
  ].join('\n');
  assert.deepEqual(layers.checkFile(REPO, join(REPO, FE + 'core/util.js'), code), []);
});

test('check-layers：前端层方向（基础层 → auth → 功能组 → apps → apps/entries）', () => {
  const root = fixture({
    [FE + 'core/a.js']: "import { b } from '../prefs/b.js';\nimport { s } from '../frame/term/s.js';\nimport { x } from '../auth/x.js';\nimport { p } from '../frame/apps/p.js';",
    [FE + 'prefs/b.js']: 'export const b = 1;',
    [FE + 'auth/x.js']: "import { b } from '../prefs/b.js';\nimport { y } from './y.js';\nimport { s } from '../frame/term/s.js';\nimport { p } from '../frame/apps/p.js';",
    [FE + 'auth/y.js']: 'export const y = 1;',
    [FE + 'frame/term/s.js']: "import { x } from '../../auth/x.js';\nimport { b } from '../../prefs/b.js';\nimport { t } from '../topbar/t.js';\nimport { p } from '../apps/p.js';",
    [FE + 'frame/topbar/t.js']: 'export const t = 1;',
    [FE + 'frame/apps/p.js']: "import { s } from '../term/s.js';\nimport { x } from '../../auth/x.js';\nimport { e } from './entries/e.js';",
    [FE + 'frame/apps/entries/e.js']: "import { p } from '../p.js';\nimport { k } from '../../../../../../../workers/janus/src/core/k.js';",
    [GW + 'src/core/k.js']: 'export const k = 1;',
  });
  try {
    const { errors } = layers.checkRepo(root);
    const want = [
      'space/web/assets/common/js/core/a.js: core/ 禁止 import term/',
      'space/web/assets/common/js/core/a.js: core/ 禁止 import auth/',
      'space/web/assets/common/js/core/a.js: core/ 禁止 import apps/',
      'space/web/assets/common/js/auth/x.js: auth/ 禁止 import term/',
      'space/web/assets/common/js/auth/x.js: auth/ 禁止 import apps/',
      'space/web/assets/common/js/frame/term/s.js: term/ 禁止 import apps/',
      'space/web/assets/common/js/frame/apps/p.js: apps/ 禁止 import entries/',
      'space/web/assets/common/js/frame/apps/entries/e.js: 前端禁止 import space/web/assets/common/js/ 以外的文件',
    ];
    for (const w of want) assert.ok(errors.some((e) => e.startsWith(w)), '缺：' + w + '\n' + errors.join('\n'));
    assert.equal(errors.length, want.length, errors.join('\n'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('check-layers：基础层不得包含鉴权逻辑（鉴权接口地址、navigator.credentials）；auth/ 可以', () => {
  const lib = join(REPO, FE + 'core/util.js');
  for (const code of [
    "fetch('/api/lock-now', { method: 'POST' });",
    "fetch('/api/space-auth');",
    "const ACCOUNT_API = '/api/account';",
    'navigator.credentials.get({ publicKey: o });',
  ]) {
    const errs = layers.checkFile(REPO, lib, code);
    assert.equal(errs.length, 1, code);
    assert.match(errs[0], /基础层 core\/ 不得包含鉴权逻辑/);
  }
  assert.deepEqual(layers.checkFile(REPO, lib, "fetch('/api/status'); fetch('/api/accounting-x'); // /api/lock-now"), []);
  assert.deepEqual(layers.checkFile(REPO, join(REPO, FE + 'auth/lock-now.js'), "fetch('/api/lock-now');"), []);
});

test('check-layers：前端 cookie 名 / sgx-lock-shown / storage 存解锁状态', () => {
  const f = join(REPO, FE + 'frame/apps/chat.js');
  assert.match(layers.checkFile(REPO, f, "document.cookie.includes('sgx-space-session')")[0], /sgx-space-session/);
  assert.deepEqual(layers.checkFile(REPO, f, "el.getAttribute('data-sgx-lock-session')"), []);
  assert.match(layers.checkFile(REPO, f, "sessionStorage.setItem('sgx-lock-shown', '1')").join('\n'), /sgx-lock-shown/);
  assert.match(layers.checkFile(REPO, f, "localStorage.setItem('unlocked', '1')")[0], /解锁状态/);
  assert.match(layers.checkFile(REPO, f, "setJSON('sgx-unlock-at', 1)")[0], /setJSON/);
  assert.deepEqual(layers.checkFile(REPO, f, "// localStorage.setItem('unlocked', '1')"), []);
});

test('check-frontend：原生弹窗的各种写法', () => {
  const bad = [
    "alert('x');",
    "window.confirm('x');",
    "globalThis.prompt('x');",
    "self.alert('x');",
    "window['alert']('x');",
    'window["confirm"](1);',
    "const u = 'https://styrigx.com/'; alert(u);",
  ];
  for (const code of bad) {
    const errs = frontend.checkSource('space/web/assets/common/js/frame/apps/x.js', code);
    assert.equal(errs.length, 1, code + ' → ' + JSON.stringify(errs));
    assert.match(errs[0], /禁止原生弹窗/);
  }
  for (const code of [
    "// alert('x')",
    "/* window.confirm('x') */",
    "confirmLockNow();",
    "const u = 'https://a/'; // alert(u)",
  ]) {
    assert.deepEqual(frontend.checkSource('space/web/assets/common/js/frame/apps/x.js', code), [], code);
  }
});

test('check-frontend：行号按原文（多行块注释之后）', () => {
  const errs = frontend.checkSource('space/web/assets/common/js/frame/apps/x.js', "/* a\n b\n c */\nconst s = 'http://x';\nalert(s);");
  assert.equal(errs.length, 1);
  assert.match(errs[0], /^space\/web\/assets\/common\/js\/frame\/apps\/x\.js:5:/);
});

test('check-frontend：独立 token 变量', () => {
  for (const code of ['let token = 1;', 'token = x;', 'function f(token) {}', '(token) => token', 'post({ token: t })', 'post({ a, token })']) {
    assert.equal(frontend.checkSource('space/web/assets/common/js/frame/apps/x.js', code).length, 1, code);
  }
  for (const code of ['const csrfToken = 1;', 'submitToken(token2);', "// let token = 1"]) {
    assert.deepEqual(frontend.checkSource('space/web/assets/common/js/frame/apps/x.js', code), [], code);
  }
});

test('check-frontend 规则 3：openSheet( 只许白名单文件（P4-3 §6.7 不做底部弹出窗口）', () => {
  /* 白名单外：调用、改名 import 都拦；报错带行号和规则号 */
  for (const code of ["openSheet({ title: 'x' });", "import { openSheet } from '../shell/sheet.js';\nopenSheet({});", "import { openSheet as os } from '../shell/sheet.js';", 'const u = 1;\nopenSheet ({})']) {
    const errs = frontend.checkSource('space/web/assets/common/js/frame/apps/new-app.js', code);
    assert.equal(errs.length, 1, code + ' → ' + JSON.stringify(errs));
    assert.match(errs[0], /规则 3/);
  }
  assert.match(frontend.checkSource('space/web/assets/common/js/frame/apps/x.js', 'const u = 1;\nopenSheet({});')[0], /^space\/web\/assets\/common\/js\/frame\/apps\/x\.js:2:/);
  /* 只 import 不调用、注释里、别的名字不算 */
  for (const code of ["import { closeSheet } from '../shell/sheet.js';", '// openSheet({})', '/* openSheet({}) */', 'openSheetLater();', 'reopenSheet();']) {
    assert.deepEqual(frontend.checkSource('space/web/assets/common/js/frame/apps/new-app.js', code), [], code);
  }
  /* 账号页 AI 模型已改行内展开：account-ai.js 不在白名单，再调就拦 */
  assert.equal(frontend.SHEET_ALLOW.has('space/web/assets/common/js/frame/apps/account-ai.js'), false);
  assert.equal(frontend.checkSource('space/web/assets/common/js/frame/apps/account-ai.js', 'openSheet({});').length, 1);
  /* 白名单里照常放行；PR-4b 语言选择改行内后 settings.js 已删、移出白名单，旷野页 space.js 不在白名单 */
  assert.equal(frontend.SHEET_ALLOW.has('space/web/assets/common/js/frame/apps/settings.js'), false);
  assert.equal(frontend.SHEET_ALLOW.has('space/web/assets/common/js/frame/apps/space.js'), false);
  /* 2026-11-08 账号整页删了、头像改成账号终端里的行内选项：白名单只剩 sheet.js 本身 */
  for (const f of ['space/web/assets/common/js/frame/apps/account.js', 'space/web/assets/common/js/frame/apps/account-apps.js', 'space/web/assets/common/js/frame/apps/avatar-edit.js', 'space/web/assets/common/js/frame/account/avatar-edit.js']) {
    assert.equal(frontend.SHEET_ALLOW.has(f), false, f);
  }
  for (const f of ['space/web/assets/common/js/ui/sheet.js']) {
    assert.ok(frontend.SHEET_ALLOW.has(f), f);
    assert.deepEqual(frontend.checkSource(f, 'openSheet({});'), [], f);
  }
  assert.equal(frontend.SHEET_ALLOW.size, 1, '白名单只减不增');
  /* 共享外壳（子站用）也在扫描范围里 */
  assert.equal(frontend.checkSource('space/web/shared/shell/topbar.js', 'openSheet({});').length, 1);
});

/* ---------------- Worker 边界（规则 15-17，账号拆分 PR3e） ---------------- */

test('规则 15：space/workers/shared 目录存在就失败；import space/workers/shared/ 也失败（文件不存在时同样给规则 15 的信息）', () => {
  const root = fixture({
    ['space/workers/shared/lock-identity.js']: 'export const h = 1;',
    ['space/workers/chat/src/index.js']: "import { h } from '../../shared/lock-identity.js';",
    [AC + 'src/a.js']: "import { h } from '../../shared/gone.js';",
  });
  try {
    const { errors } = layers.checkRepo(root);
    assert.ok(errors.includes('space/workers/shared: 不许存在（规则 15：2026-10-30 起没有跨 Worker 的共享目录，每个 Worker 各自实现）'), errors.join('\n'));
    assert.match(errors.find((e) => e.startsWith('space/workers/chat/src/index.js:')), /禁止 import space\/workers\/shared（规则 15/);
    assert.match(errors.find((e) => e.startsWith(AC + 'src/a.js:')), /禁止 import space\/workers\/shared（规则 15/);
    assert.equal(errors.length, 3, errors.join('\n'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  assert.equal(existsSync(join(REPO, 'space/workers/shared')), false, '本仓库没有 space/workers/shared');
});

/* PR3d 的残留 grep 列表（网关里删光的账号鉴权标识），每个都必须被规则 16 抓到 */
const ACCOUNT_AUTH_IDS = [
  'SGX_ACCOUNT_PRIVATE', 'SGX_ACCOUNT_PUBLIC', 'SGX_ACCOUNT_ROOT_KEY', 'SGX_ACCOUNT_RECOVERY_KEY', 'SGX_ACCOUNT_PASSWORD_PEPPER', 'SGX_ROOT_KEY',
  'D1_ACCOUNT', 'D1_ACCOUNT_AUTH', 'D1_ROOT_AUTH', 'REALM_ACCOUNT', 'REALM_ROOT', 'BY_ACCOUNT', 'PASSKEY_ACCOUNT',
  'checkAccountSession', 'verifyAccountSession', 'issueAccountSession', 'clearAccountSession',
  'AccountSessionTicket', 'AccountReauthTicket', 'AccountResetTicket', 'signAccountReauthTicket', 'verifyAccountResetTicket',
  'ACCOUNT_SESSION_TICKET', 'ACCOUNT_REAUTH_TICKET', 'ACCOUNT_RESET_COOKIE', 'ACCOUNT_EPOCH', 'bumpAccountEpoch',
  'accountKeysReady', 'isAccountEffectivelyConfigured',
];

test('规则 16：网关源码里出现任一账号鉴权标识都报错，信息带文件:行号、标识和规则号', () => {
  const f = join(REPO, GW + 'src/rpc/janus-verifier.js');
  for (const id of ACCOUNT_AUTH_IDS) {
    const errs = layers.checkFile(REPO, f, `const x = ${id};`);
    assert.equal(errs.length, 1, id + ' → ' + JSON.stringify(errs));
    assert.equal(errs[0], `${GW}src/rpc/janus-verifier.js:1: 网关源码禁止出现账号鉴权标识 ${id}（规则 16：账号鉴权只在 space/workers/account/，网关只经 ACCOUNT_VERIFIER 的 RPC（admit / admitSudoTickets / listAudits / createAudits）拿结论）`);
  }
  const cookie = layers.checkFile(REPO, join(REPO, GW + 'src/api/lock-now.js'), "clear('sgx-account-reauth');");
  assert.match(cookie[0], /账号鉴权标识 sgx-account-reauth/);
  /* 多行块注释之后，行号仍按原文 */
  const ln = layers.checkFile(REPO, join(REPO, GW + 'src/core/realms.js'), "/* a\n b\n */\nconst ok = 1;\nexport const r = env.SGX_ROOT_KEY;");
  assert.equal(ln.length, 1);
  assert.match(ln[0], /^space\/workers\/janus\/src\/core\/realms\.js:5: .*SGX_ROOT_KEY/);
});

test('规则 16：注释、ACCOUNT_VERIFIER.admit()、首帧提示属性名不算；账号 Worker 自己用这些标识不算', () => {
  const f = join(REPO, GW + 'src/core/account-rpc.js');
  for (const code of [
    '// SGX_ACCOUNT_ROOT_KEY 只绑在账号 Worker',
    '/* 原来的 REALM_ROOT、D1_ROOT_AUTH 已删；AccountReauthTicket 在账号 Worker */',
    '/** @see checkAccountSession */ export const a = 1;',
    "const r = await env.ACCOUNT_VERIFIER.admit(cookie, method, pathname);",
    "html.replace('<html', '<html data-sgx-account-session=\"in\"');",
    "const u = 'https://x/'; // verifyAccountSession",
  ]) {
    assert.deepEqual(layers.checkFile(REPO, f, code), [], code);
  }
  assert.deepEqual(layers.checkFile(REPO, join(REPO, AC + 'src/rpc/account-verifier.js'), "import { verifySession } from '../identity/session.js';\nconst k = env.SGX_ACCOUNT_RECOVERY_KEY;"), []);
});

test('规则 22：账号 Worker / 账号前端里出现退役旧名（含注释）报错；别处不管；名单只在 retired-names.json', () => {
  const errs = layers.checkFile(REPO, join(REPO, AC + 'src/core/session.js'), "// 原来叫 verifyAccountSession\nconst a = 'root-reset';\nconst b = 'reset-recovery-key';");
  assert.deepEqual(errs.map((e) => e.replace(/（.*$/, '')).sort(), [AC + 'src/core/session.js:1: 退役旧名 verifyAccountSession', AC + 'src/core/session.js:2: 退役旧名 root-reset'].sort());
  assert.deepEqual(layers.checkFile(REPO, join(REPO, 'space/web/assets/common/js/frame/account/api.js'), "post('/api/account/session', { action: 'password' })"), []);
  assert.ok(layers.checkFile(REPO, join(REPO, 'space/web/assets/common/js/frame/account/api.js'), "post('/api/account', { action: 'login-password' })").some((e) => /login-password/.test(e)));
  assert.deepEqual(layers.checkFile(REPO, join(REPO, 'space/scripts/x.mjs'), "const a = 'root-reset';"), [], '范围外不管');
  assert.ok(layers.retiredNames().includes('SGX_ACCOUNT_ROOT_KEY'));
});

test('规则 16：网关 wrangler.toml 去掉 # 注释后也查；checkRepo 会读它', () => {
  const rel = GW + 'wrangler.toml';
  assert.deepEqual(layers.checkGatewayAccountAuth(rel, '# 原来的 D1_ACCOUNT_AUTH / D1_ROOT_AUTH 两个绑定名删掉\nbinding = "D1_JANUS" # 不是 SGX_ROOT_KEY', 'toml'), []);
  const bad = layers.checkGatewayAccountAuth(rel, '[[secrets_store_secrets]]\nbinding = "SGX_ACCOUNT_PRIVATE"\nsecret_name = "SGX_ACCOUNT_PRIVATE" # 注释', 'toml');
  assert.equal(bad.length, 2, bad.join('\n'));
  assert.match(bad[0], /^space\/workers\/janus\/wrangler\.toml:2: 网关源码禁止出现账号鉴权标识 SGX_ACCOUNT_PRIVATE（规则 16/);
  const root = fixture({
    [GW + 'wrangler.toml']: 'name = "styrigx-janus"\nmain = "src/index.js"\n[[d1_databases]]\nbinding = "D1_ROOT_AUTH"\n',
    [GW + 'src/index.js']: "export const k = 'SGX_SPACE_RECOVERY_KEY';",
    ...skeletonFiles(GW),
  });
  try {
    const { errors } = layers.checkRepo(root);
    assert.equal(errors.length, 1, errors.join('\n'));
    assert.match(errors[0], /^space\/workers\/janus\/wrangler\.toml:4: .*D1_ROOT_AUTH/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('规则 17：账号 Worker 的 wrangler.toml 不许有路由（[[routes]]、env 下的 routes、route =、非空 routes）；routes = [] 和注释允许', () => {
  const rel = AC + 'wrangler.toml';
  const bad = [
    '[[routes]]\npattern = "styrigx.com/api/prefs*"\nzone_name = "styrigx.com"',
    '[[env.preview.routes]]\npattern = "x.styrigx.com/*"',
    'route = "styrigx.com/avatar/*"',
    'routes = [ { pattern = "styrigx.com/api/avatar*", zone_name = "styrigx.com" } ]',
    'routes = [\n  "styrigx.com/api/wellbeing*",\n]',
    '[env.preview]\nroutes = ["styrigx.com/*"]',
    'env.preview.routes = ["styrigx.com/*"]',
  ];
  for (const src of bad) {
    const errs = layers.checkAccountToml(rel, src);
    assert.equal(errs.length, 1, src + ' → ' + JSON.stringify(errs));
    assert.match(errs[0], /^space\/workers\/account\/wrangler\.toml:\d+: 账号 Worker 不许有公开路由，发现「.+」（规则 17：/);
  }
  for (const src of [
    '[env.preview]\nworkers_dev = false\nroutes = []',
    '# [[routes]] 已删\n# route = "styrigx.com/avatar/*"',
    'name = "styrigx-account" # routes = ["x"]',
    'main = "src/worker.js"',
  ]) {
    assert.deepEqual(layers.checkAccountToml(rel, src), [], src);
  }
  const root = fixture({ [rel]: 'name = "styrigx-account"\nmain = "src/index.js"\n[[routes]]\npattern = "styrigx.com/avatar/*"\n', ...skeletonFiles(AC) });
  try {
    const { errors } = layers.checkRepo(root);
    assert.deepEqual(errors, ['space/workers/account/wrangler.toml:3: 账号 Worker 不许有公开路由，发现「[[routes]]」（规则 17：账号请求只经网关服务绑定 ACCOUNT 进来，路径在 space/workers/janus/src/router.js 登记）']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('规则 16、17：本仓库的网关源码和两个 wrangler.toml 都通过（账号 Worker 0 条路由，网关里没有账号鉴权标识）', () => {
  const gw = layers.walk(join(REPO, GW));
  assert.ok(gw.length >= 20, String(gw.length)); /* v6 P4 删进站签发 / 分享短链 / lock 接口后网关剩 24 个文件 */
  const errs = [];
  for (const f of gw) errs.push(...layers.checkGatewayAccountAuth(f, readFileSync(f, 'utf8')));
  errs.push(...layers.checkGatewayAccountAuth(GW + 'wrangler.toml', readFileSync(join(REPO, GW + 'wrangler.toml'), 'utf8'), 'toml'));
  errs.push(...layers.checkAccountToml(AC + 'wrangler.toml', readFileSync(join(REPO, AC + 'wrangler.toml'), 'utf8')));
  assert.deepEqual(errs, []);
});

test('maskComments：注释换成空格、换行保留；字符串里的 // 不当注释', () => {
  assert.equal(layers.maskComments("a /* x\ny */ b // c\nd"), "a     \n     b     \nd");
  assert.equal(layers.maskComments("u = 'https://x'; // c"), "u = 'https://x';     ");
  assert.equal(layers.stripTomlComments('a = "x#y" # c\n# d\nb = 1'), 'a = "x#y" \n\nb = 1');
});

test('stripComments：字符串里的 // 和 /* 不当注释', () => {
  assert.equal(layers.stripComments("a('https://x/*y') // c\nb"), "a('https://x/*y') \nb");
  assert.equal(frontend.stripComments("x = '//'; // c"), "x = '//';     ");
});

/* ---------------- 规则 18–21：Core 模块的必需文件与防回退 ---------------- */

/** 一个合规的最小 Worker（wrangler.toml main = src/index.js、README.md、带 name 的 package.json） */
const okWorker = (w) => ({
  [`space/workers/${w}/wrangler.toml`]: `name = "styrigx-${w}"\nmain = "src/index.js"\n`,
  [`space/workers/${w}/src/index.js`]: 'export default {};',
  ...skeletonFiles(`space/workers/${w}/`),
});

test('规则 18–21：本仓库每个 Worker 都通过；合规的最小 Worker 不报错', () => {
  assert.deepEqual(layers.checkWorkerSkeleton(REPO), []);
  const root = fixture(okWorker('demo'));
  try {
    assert.deepEqual(layers.checkRepo(root).errors, []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('规则 18：space/workers/** 下出现 functions/ 或 _kernel/（任何深度）都报错', () => {
  const root = fixture({
    ...okWorker('demo'),
    'space/workers/demo/functions/_middleware.js': 'export const a = 1;',
    'space/workers/demo/src/_kernel/lib/http.js': 'export const b = 1;',
  });
  try {
    const errs = layers.checkWorkerSkeleton(root).sort();
    assert.equal(errs.length, 2, errs.join('\n'));
    assert.match(errs[0], /^space\/workers\/demo\/functions: 不许有 functions\/ 目录（规则 18/);
    assert.match(errs[1], /^space\/workers\/demo\/src\/_kernel: 不许有 _kernel\/ 目录（规则 18/);
    assert.ok(layers.checkRepo(root).errors.some((e) => /规则 18/.test(e)), 'checkRepo 也报');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('规则 19：wrangler.toml 的 main 必须是 src/index.js（旧的 src/worker.js、没写都报；注释和 [env.*] 里的不算）', () => {
  for (const [toml, re] of [
    ['name = "styrigx-demo"\nmain = "src/worker.js"\n', /main 必须是 "src\/index\.js"，现在是 "src\/worker\.js"（规则 19）/],
    ['name = "styrigx-demo"\n# main = "src/index.js"\n', /现在是 （没写）（规则 19）/],
    ['name = "styrigx-demo"\n[env.preview]\nmain = "src/index.js"\n', /现在是 （没写）（规则 19）/],
  ]) {
    const root = fixture({ ...okWorker('demo'), 'space/workers/demo/wrangler.toml': toml });
    try {
      const errs = layers.checkWorkerSkeleton(root);
      assert.equal(errs.length, 1, toml + ' → ' + JSON.stringify(errs));
      assert.match(errs[0], re);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test('规则 20、21：缺 README.md、package.json 没有 name（或坏 JSON、没有文件）都报错', () => {
  const root = fixture({
    ...okWorker('a'), ...okWorker('b'), ...okWorker('c'), ...okWorker('d'),
    'space/workers/b/package.json': '{ "private": true, "type": "module" }',
    'space/workers/c/package.json': '{ name: broken',
  });
  rmSync(join(root, 'space/workers/a/README.md'));
  rmSync(join(root, 'space/workers/d/package.json'));
  try {
    const errs = layers.checkWorkerSkeleton(root);
    assert.deepEqual(errs, [
      'space/workers/a: 缺 README.md（规则 20）',
      'space/workers/b/package.json: 必须有 name（规则 21）',
      'space/workers/c/package.json: 必须有 name（规则 21）',
      'space/workers/d/package.json: 必须有 name（规则 21）',
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('规则 19–21 只管带 wrangler.toml 的目录：没有 wrangler.toml 的目录缺 main / README / name 都不报（规则 18 照查）', () => {
  const root = fixture({
    ...okWorker('demo'),
    'space/workers/notes/scratch.txt': 'x',
    'space/workers/notes/package.json': '{ "private": true }',
  });
  try {
    assert.deepEqual(layers.checkWorkerSkeleton(root), []);
    mkdirSync(join(root, 'space/workers/notes/_kernel'), { recursive: true });
    const errs = layers.checkWorkerSkeleton(root);
    assert.equal(errs.length, 1, errs.join('\n'));
    assert.match(errs[0], /^space\/workers\/notes\/_kernel: 不许有 _kernel\/ 目录（规则 18/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('本仓库：space/workers/ 下每个子目录都有 wrangler.toml（规则 19–21 不会因为漏了 toml 而漏查）', () => {
  const dirs = readdirSync(join(REPO, 'space/workers'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  assert.ok(dirs.length >= 6, dirs.join(',')); /* 2026-11-14 curio-core、daymark-core 合并进 atlas 后是 6 个 */
  for (const d of dirs) assert.ok(existsSync(join(REPO, 'space/workers', d, 'wrangler.toml')), `space/workers/${d} 缺 wrangler.toml`);
});

/* ───────── 规则 23–27：UI 骨架契约（space/web/README.md） ───────── */

/** 带 space/web/README.md 和例外表的最小仓库 */
function spaceFixture(files, { exceptions = [] } = {}) {
  return fixture({
    'space/web/README.md': '# space/web\n',
    'space/scripts/check/layers-exceptions.json': JSON.stringify({ exceptions }),
    ...files,
  });
}
const W = 'space/web/';

test('check-layers 23/24：Framework 不依赖 Product UI、Product UI 之间不互相引用（JS、CSS、模板都查）；Product UI 用 Framework 可以', () => {
  const root = spaceFixture({
    [W + 'assets/common/js/a.js']: "import { c } from '../../curio/js/c.js';",
    [W + 'assets/curio/js/c.js']: "import { a } from '../../common/js/a.js';\nimport { d } from '../../daymark/js/d.js';",
    [W + 'assets/daymark/js/d.js']: 'export const d = 1;',
    [W + 'assets/blog/css/x.css']: "@import '../../curio/css/y.css';\n/* @import '../../daymark/css/z.css'; */",
    [W + 'assets/curio/css/y.css']: '',
    [W + 'layouts/index.html']: '{{ partial "curio/x.html" . }}{{ $j := resources.Get "daymark/js/d.js" }}{{ hugo.Data.blog.i18n }}{{ partial "common/ok.html" . }}',
    [W + 'layouts/partials/common/ok.html']: '{{ index hugo.Data "curio" }}',
    [W + 'layouts/partials/curio/x.html']: '{{ partial "blog/p.html" . }}{{ partial "common/ok.html" . }}{{ hugo.Data.common.frame.nav }}{{ hugo.Data.curio.i18n }}',
  });
  try {
    const { errors } = layers.checkSpace(root, { files: [] });
    const want = [
      [/assets\/common\/js\/a\.js: Framework 不许依赖 Product UI curio（规则 23）/],
      [/assets\/curio\/js\/c\.js: Product UI curio 不许引用 Product UI daymark（规则 24）/],
      [/assets\/blog\/css\/x\.css: Product UI blog 不许引用 Product UI curio（规则 24）/],
      [/layouts\/index\.html:1: Framework 不许依赖 Product UI curio（规则 23）.*partial "curio\/x\.html"/],
      [/layouts\/index\.html:1: Framework 不许依赖 Product UI daymark（规则 23）.*resources\.Get/],
      [/layouts\/index\.html:1: Framework 不许依赖 Product UI blog（规则 23）.*hugo\.Data\.blog/],
      [/partials\/common\/ok\.html:1: Framework 不许依赖 Product UI curio（规则 23）.*index hugo\.Data "curio"/],
      [/partials\/curio\/x\.html:1: Product UI curio 不许引用 Product UI blog（规则 24）/],
    ];
    for (const [re] of want) assert.ok(errors.some((e) => re.test(e)), '缺：' + re + '\n' + errors.join('\n'));
    assert.equal(errors.length, want.length, errors.join('\n'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('check-layers 25：前端不许引用 assets/ 以外，相对引用要解析到真实文件', () => {
  const root = spaceFixture({
    [W + 'assets/curio/js/c.js']: "import { k } from '../../../../workers/x/src/k.js';\nimport { n } from './nope.js';",
    'space/workers/x/src/k.js': 'export const k = 1;',
  });
  try {
    const { errors } = layers.checkSpace(root, { files: [] });
    assert.equal(errors.length, 2, errors.join('\n'));
    assert.match(errors[0], /assets\/ 以外的文件.*规则 25/);
    assert.match(errors[1], /不存在.*规则 25/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('check-layers 26：落点白名单', () => {
  const root = spaceFixture({});
  try {
    const files = [
      W + 'assets/common/js/core/moved.js', W + 'assets/curio/js/ok.js', W + 'layouts/index.html', W + 'layouts/common/player.html',
      W + 'layouts/partials/common/p.html', W + 'data/common/frame/nav.json', 'space/scripts/build/build-css.cjs', 'space/README.md', W + 'README.md',
      W + 'assets/js/new.js', W + 'assets/curio/x.js', W + 'layouts/partials/loose.html', W + 'data/loose.yaml', 'space/scripts/loose.mjs',
      W + 'static/anything.txt', W + 'content/blog/a.md',
    ];
    const { errors } = layers.checkSpace(root, { files });
    const want = [
      'assets/js/new.js: 放错了地方', 'assets/curio/x.js: 放错了地方', 'partials/loose.html: 放错了地方',
      'data/loose.yaml: 放错了地方', 'space/scripts/loose.mjs: 放错了地方',
    ];
    for (const w of want) assert.ok(errors.some((e) => e.includes(w)), '缺：' + w + '\n' + errors.join('\n'));
    assert.equal(errors.length, want.length, errors.join('\n'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('check-layers 26：报错指向的 README 按路径分：space/scripts → space/README.md，space/web → space/web/README.md', () => {
  const root = spaceFixture({});
  try {
    const { errors } = layers.checkSpace(root, { files: ['space/scripts/loose.mjs', 'space/scripts/curio/x.mjs', W + 'assets/js/new.js'] });
    assert.equal(errors.length, 3, errors.join('\n'));
    const of = (p) => errors.find((e) => e.startsWith(p + ':'));
    assert.match(of('space/scripts/loose.mjs'), /落点见 space\/README\.md「落点」/);
    assert.match(of('space/scripts/curio/x.mjs'), /落点见 space\/README\.md「落点」/);
    assert.match(of(W + 'assets/js/new.js'), /落点见 space\/web\/README\.md「落点」/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('check-layers 27：例外必须有 reason，用得上才算，用不上的报错', () => {
  const files = {
    [W + 'assets/common/js/a.js']: "import { c } from '../../curio/js/c.js';",
    [W + 'assets/curio/js/c.js']: 'export const c = 1;',
  };
  const ok = spaceFixture(files, { exceptions: [{ rule: '23', file: W + 'assets/common/js/a.js', ref: W + 'assets/curio/js/c.js', reason: '测试：说清楚了原因' }] });
  const noReason = spaceFixture(files, { exceptions: [{ rule: '23', file: W + 'assets/common/js/a.js', reason: ' ' }] });
  const stale = spaceFixture({ [W + 'assets/curio/js/c.js']: '' }, { exceptions: [{ rule: '24', file: W + 'assets/curio/js/c.js', reason: '早就不需要了' }] });
  try {
    assert.deepEqual(layers.checkSpace(ok, { files: [] }).errors, []);
    const e1 = layers.checkSpace(noReason, { files: [] }).errors;
    assert.ok(e1.some((e) => /没写 reason/.test(e)), e1.join('\n'));
    assert.ok(e1.some((e) => /规则 23/.test(e)), '没原因的例外不放行：' + e1.join('\n'));
    const e2 = layers.checkSpace(stale, { files: [] }).errors;
    assert.equal(e2.length, 1, e2.join('\n'));
    assert.match(e2[0], /用不上了/);
  } finally {
    for (const r of [ok, noReason, stale]) rmSync(r, { recursive: true, force: true });
  }
});

test('check-layers 23–27：本仓库有契约文件，checkRepo 默认就查；缺例外表报错', () => {
  assert.ok(existsSync(join(REPO, 'space/web/README.md')));
  const readme = readFileSync(join(REPO, 'space/web/README.md'), 'utf8');
  for (const re of layers.ALLOWED_PLACES) assert.ok(re instanceof RegExp);
  assert.match(readme, /例外/);
  const root = fixture({ 'space/web/README.md': '# x\n' });
  try {
    const { errors } = layers.checkRepo(root);
    assert.ok(errors.some((e) => /缺例外表/.test(e)), errors.join('\n'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('check-layers 28：common 的库不许依赖外壳 frame/；frame 用 common 可以；允许记例外（目录改名定稿 v1.6 §3）', () => {
  const files = {
    [W + 'assets/common/js/core/a.js']: "import { t } from '../frame/term/t.js';",
    [W + 'assets/common/js/ui/b.js']: "import { a } from '../core/a.js';",
    [W + 'assets/common/js/frame/term/t.js']: "import { b } from '../../ui/b.js';\nexport const t = 1;",
    [W + 'assets/common/js/frame/topbar/p.js']: "import { t } from '../term/t.js';",
  };
  const bad = spaceFixture(files);
  const ex = spaceFixture(files, { exceptions: [{ rule: 28, file: W + 'assets/common/js/core/a.js', ref: W + 'assets/common/js/frame/term/t.js', reason: '测试：说清楚了原因' }] });
  try {
    const e1 = layers.checkSpace(bad, { files: [] }).errors;
    assert.equal(e1.length, 1, e1.join('\n'));
    assert.match(e1[0], /common\/js\/core\/a\.js: common 的库不许依赖外壳 frame\/（规则 28）/);
    assert.deepEqual(layers.checkSpace(ex, { files: [] }).errors, []);
  } finally {
    for (const r of [bad, ex]) rmSync(r, { recursive: true, force: true });
  }
});

test('check-layers：frame/ 下的文件按 frame/ 下一级目录判层；identity 并进 account/identity/ 算 account', () => {
  const R = '/r';
  assert.deepEqual(layers.layerOf(R, R + '/space/web/assets/common/js/frame/term/x.js'), { area: 'frontend', layer: 'term', rel: 'space/web/assets/common/js/frame/term/x.js', frame: true });
  assert.equal(layers.layerOf(R, R + '/space/web/assets/common/js/frame/account/identity/api.js').layer, 'account');
  assert.equal(layers.layerOf(R, R + '/space/web/assets/common/js/frame/apps/entries/e.js').layer, 'entries');
  assert.equal(layers.layerOf(R, R + '/space/web/assets/common/js/core/x.js').layer, 'core');
});

/* ───────── 规则 29：Worker 名禁用 -core 后缀（命名稿二 §3.4） ───────── */
const R29 = { pattern: ['space-core', 'atlas-core', 'SPACE_CORE'], keep: [{ text: 'STYRIGX_SPACE_CORE_DEPLOY', why: '测试', file: ['.github/workflows/deploy.yml'] }] };
const r29Used = { rel: '.github/workflows/deploy.yml', src: 'environment: STYRIGX_SPACE_CORE_DEPLOY\n' };

test('规则 29：范围内的文件出现 -core 旧名报错（注释也算）', () => {
  const errors = layers.checkWorkerNames([r29Used, { rel: 'space/workers/janus/src/index.js', src: 'ok\n// 旧名 space-core\n' }, { rel: 'space/web/wrangler.toml', src: 'service = "styrigx-atlas-core"\n' }], R29);
  assert.equal(errors.length, 2, errors.join('\n'));
  assert.match(errors[0], /workers\/janus\/src\/index\.js:2: Worker 旧名 space-core（规则 29/);
  assert.match(errors[1], /space\/web\/wrangler\.toml:1: Worker 旧名 atlas-core/);
});

test('规则 29：keep 里的条目放行，写了 file 的只在那些文件放行', () => {
  assert.deepEqual(layers.checkWorkerNames([r29Used], R29), []);
  const errors = layers.checkWorkerNames([r29Used, { rel: 'space/scripts/x.mjs', src: 'STYRIGX_SPACE_CORE_DEPLOY\n' }], R29);
  assert.equal(errors.length, 1, errors.join('\n'));
  assert.match(errors[0], /space\/scripts\/x\.mjs:1: Worker 旧名 SPACE_CORE/);
});

test('规则 29：不扫 tests/、名单本身、docs/archive 和范围外的扩展名', () => {
  assert.deepEqual(layers.checkWorkerNames([r29Used,
    { rel: 'tests/workers/janus/old-names.test.mjs', src: 'space-core\n' },
    { rel: 'space/scripts/check/retired-names.json', src: '"space-core"\n' },
    { rel: 'docs/archive/x.md', src: 'space-core\n' },
    { rel: 'space/workers/janus/README.md', src: 'space-core\n' },
    { rel: 'space/workers/janus/migrations/0001_baseline.sql', src: '-- space-core\n' }], R29), []);
});

test('规则 29：用不上的 keep 条目报错；缺 why 报错', () => {
  assert.match(layers.checkWorkerNames([], R29).join('\n'), /worker\.keep 第 1 条（STYRIGX_SPACE_CORE_DEPLOY）已经用不上了/);
  assert.match(layers.checkWorkerNames([], { pattern: ['space-core'], keep: [{ text: 'x' }] }).join('\n'), /worker\.keep 第 1 条要写 text 和 why/);
});

test('规则 29：仓库里的名单齐全（pattern 六个写法、keep 已清空）', () => {
  const r = layers.workerNameRules();
  assert.deepEqual(r.pattern, ['space-core', 'atlas-core', 'SpaceCore', 'AtlasCore', 'SPACE_CORE', 'ATLAS_CORE']);
  assert.deepEqual(r.keep, []);
});
