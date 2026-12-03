/**
 * 存储绑定名（2026-10-24）：绑定名 = <类型>_<存放的内容>；同一资源几套数据就绑几个名字，id 相同；预览与正式同名。
 * 运行：node --test tests/workers/janus/binding-names.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL('../../../' + p, import.meta.url), 'utf8');
/** [[...]] 块里 binding 与 id / database_id 的对应 */
function bindings(toml) {
  const out = {};
  for (const block of toml.split(/\n(?=\[\[)/)) {
    const b = block.match(/^binding = "([A-Z0-9_]+)"/m);
    const id = block.match(/^(?:id|database_id) = "([0-9a-f-]+)"/m);
    if (b && id) out[b[1]] = id[1];
  }
  return out;
}

/* 2026-10-27 起网关认证状态全部在 D1 styrigx-auth-gateway，不再绑任何 KV。
   账号拆分 PR3：网关只剩锁屏域 D1_JANUS（D1_ROOT_AUTH 删掉，库里的账号旧行 PR4 已删）。
   Pages 预览跑的是组合入口（tests/space/e2e/helpers/preview-worker.js：网关 + 账号 Worker 代码），所以预览另绑 D1_ACCOUNT 给账号那一半
   （命名 v2：账号库一个名字），同一个测试库 styrigx-test-preview。 */
/* 进站 v3 L2b：分享链接和进站同一个绑定 D1_JANUS（L2 的第二个绑定 D1_SHARE_LINK 并掉） */
const AUTH = { 'space/workers/janus/wrangler.toml': ['D1_JANUS'], 'space/web/wrangler.toml': ['D1_JANUS', 'D1_ACCOUNT'] };
/* 以前的认证 KV / 重置开关 D1 绑定名：网关和 Pages 预览都不能再出现 */
const AUTH_GONE = ['KV_LOCK_DOOR', 'KV_ACCOUNT_LOGIN', 'D1_LOCK_RESET', 'D1_LOCK_DOOR', 'D1_ACCOUNT_LOGIN'];
/* 命名 v2：账号库以前三个名字指向同一个库，现在只叫 D1_ACCOUNT；旧名哪里都不许再绑 */
const ACCOUNT_GONE = ['D1_ACCOUNT_AUTH', 'D1_SETTINGS_SYNC', 'D1_WELLBEING'];
/* 2026-10-24 起在账号 Worker styrigx-account（space/workers/account），网关和 Pages 预览都不再绑定 */
const ACCOUNT = ['KV_PROFILE'].concat(ACCOUNT_GONE);
const OLD = /\b(OWNER_KV|ACCOUNT_KV|SGX_D1|SEARCH_KV|STATUS_DB)\b|"CF_USAGE_TOKEN"/;
/** 去掉 # 注释（注释里可以提旧名字，绑定里不行） */
const code = (toml) => toml.split('\n').map((l) => l.replace(/#.*$/, '')).join('\n');

test('styrigx-janus 正式只绑 D1_JANUS（库 styrigx-janus，命名稿二 0b）；Pages 预览（组合入口）另绑 D1_ACCOUNT，同一个库；没有任何 KV；不绑 D1_ROOT_AUTH / 账号资料库', () => {
  for (const p of ['space/workers/janus/wrangler.toml', 'space/web/wrangler.toml']) {
    const toml = read(p);
    const src = code(toml);
    assert.doesNotMatch(toml, OLD, p);
    const m = bindings(toml);
    const d1 = [...src.matchAll(/^\[\[(?:env\.preview\.)?d1_databases\]\]\s*\nbinding = "([A-Z0-9_]+)"/gm)].map((x) => x[1]);
    assert.deepEqual(d1.slice().sort(), AUTH[p].slice().sort(), p + '：D1 绑定恰好是这几个');
    for (const n of AUTH[p]) assert.equal(m[n], m.D1_JANUS, p + '：' + n + ' 与 D1_JANUS 同一个库');
    assert.equal(m.D1_ROOT_AUTH, undefined, p + '：D1_ROOT_AUTH 已删（根域并入锁屏域）');
    /* 正式 = styrigx-janus（2026-12-02 命名稿二 0b 由旧库迁来）；Pages 预览 = 所有 Worker 预览共用的测试库 styrigx-test-preview（2026-10-29） */
    const dbName = p === 'space/web/wrangler.toml' ? 'styrigx-test-preview' : 'styrigx-janus';
    assert.match(src, new RegExp('^database_name = "' + dbName + '"$', 'm'), p);
    for (const db of src.match(/^database_name = ".*"$/gm) || []) assert.equal(db, 'database_name = "' + dbName + '"', p + ' ' + db);
    /* 没有 KV：不绑 kv_namespaces，也没有任何 KV_* 绑定名 */
    assert.doesNotMatch(src, /^\[\[(?:env\.preview\.)?kv_namespaces\]\]/m, p + '：不应再有 kv_namespaces');
    assert.doesNotMatch(src, /^binding = "KV_/m, p + '：不应再有 KV_* 绑定');
    for (const n of AUTH_GONE) assert.ok(!new RegExp('\\b' + n + '\\b').test(src), p + ' 不该再绑 ' + n);
    for (const n of ACCOUNT) assert.equal(m[n], undefined, p + ' 不该再绑 ' + n);
    assert.equal((src.match(/^migrations_dir = /gm) || []).length, 1, p + '：migrations_dir 只配在 D1_JANUS 一块');
    /* migrations_dir 在 D1_JANUS 那一块 */
    const lockBlock = src.split(/\n(?=\[\[)/).find((blk) => /^binding = "D1_JANUS"/m.test(blk)) || '';
    assert.match(lockBlock, /^migrations_dir = /m, p + '：migrations_dir 写在 D1_JANUS');
  }
});

test('账号 Worker 正式 / 预览：只有一个 D1 绑定 D1_ACCOUNT（styrigx-account），KV 只剩头像 KV_PROFILE，不碰网关认证库', () => {
  const toml = read('space/workers/account/wrangler.toml');
  assert.doesNotMatch(toml, OLD);
  const [prod, preview] = toml.split(/^\[env\.preview\]$/m);
  const m = bindings(code(prod));
  assert.equal(m.KV_SETTINGS_SYNC, undefined, 'KV_SETTINGS_SYNC 已删（2026-10-27 设置同步搬到 D1）');
  assert.equal(m.KV_PROFILE, 'b20701f5f48e498e897bc6f0bd81643f');
  /* 命名 v2：设置同步 / 数字健康 / 账号身份是同一个库，只叫 D1_ACCOUNT（功能靠表名分：settings_sync、wb_daily、account_*） */
  assert.equal(m.D1_ACCOUNT, '03f60d23-9c2f-4f3d-a692-764ccaac6f5d', 'D1_ACCOUNT = 账号库 styrigx-account');
  assert.notEqual(m.D1_ACCOUNT, '6931d1da-3502-480d-b0bd-de1bc4829d1d', '不许指向网关认证库');
  const d1 = (src) => [...code(src).matchAll(/^\[\[(?:env\.preview\.)?d1_databases\]\]\s*\nbinding = "([A-Z0-9_]+)"/gm)].map((x) => x[1]);
  assert.deepEqual(d1(prod), ['D1_ACCOUNT'], '正式只有一个 D1 绑定');
  assert.deepEqual(d1(preview), ['D1_ACCOUNT'], '预览只有一个 D1 绑定');
  for (const n of ['D1_JANUS', 'D1_ROOT_AUTH'].concat(AUTH_GONE, ACCOUNT_GONE)) assert.equal(m[n], undefined, '账号 Worker 不该绑 ' + n);
  const pm = bindings(code(preview));
  for (const n of ['D1_JANUS', 'D1_ROOT_AUTH'].concat(AUTH_GONE, ACCOUNT_GONE)) assert.equal(pm[n], undefined, '账号 Worker 预览不该绑 ' + n);
  assert.equal(pm.KV_PROFILE, 'afce172dc44841d289d7b64e01c81a01', '预览 KV = 测试专用 namespace');
  assert.equal(pm.KV_SETTINGS_SYNC, undefined);
  /* 预览 D1 = 测试库 styrigx-test-preview（2026-10-29），绝不是正式库 */
  assert.equal(pm.D1_ACCOUNT, '43a59672-58f2-451c-8a4c-6067f93b2e0b');
  assert.notEqual(pm.D1_ACCOUNT, m.D1_ACCOUNT);
});

test('搜索 / 监测：KV_SEARCH_INDEX（P4-2b 起只在 ai）、D1_UPTIME_MONITOR + D1_CLOUDFLARE_USAGE、SGX_CF_USAGE_TOKEN', () => {
  const s = read('space/workers/ai/wrangler.toml');
  assert.doesNotMatch(s, OLD);
  assert.ok(bindings(s).KV_SEARCH_INDEX);
  const st = read('space/workers/status/wrangler.toml');
  assert.doesNotMatch(st, OLD);
  const m = bindings(st);
  assert.ok(m.D1_UPTIME_MONITOR);
  assert.equal(m.D1_UPTIME_MONITOR, m.D1_CLOUDFLARE_USAGE);
  assert.match(st, /binding = "SGX_CF_USAGE_TOKEN"\nstore_id = "[0-9a-f]+"\nsecret_name = "SGX_CF_USAGE_TOKEN"/);
});

test('预览统一用测试资源（2026-10-29）：站点核心 / 账号的预览 D1 都是 styrigx-test-preview，迁移记录表各不相同，CI 两套迁移都跑', () => {
  const TEST_D1 = '43a59672-58f2-451c-8a4c-6067f93b2e0b';
  const files = { 'space/web/wrangler.toml': 'space/workers/janus/wrangler.toml', 'space/workers/account/wrangler.toml': null };
  /* 每个文件预览块用到的迁移记录表（站点核心一份基线、记录表 d1_migrations_core，同正式；2026-12-02 库改名 styrigx-janus，记录表名不改） */
  const WANT_TABLES = { 'space/web/wrangler.toml': ['d1_migrations_core'], 'space/workers/account/wrangler.toml': ['d1_migrations_account'] };
  const tables = new Set();
  for (const [p, prodPath] of Object.entries(files)) {
    const src = code(read(p));
    const parts = src.split(/^\[env\.preview\]$/m);
    const prod = prodPath ? code(read(prodPath)) : parts[0];
    const preview = prodPath ? src : parts[1];
    const blocks = preview.split(/\n(?=\[\[)/).filter((b) => /^\[\[env\.preview\.d1_databases\]\]/.test(b));
    assert.ok(blocks.length > 0, p + '：预览要有 D1');
    const tbl = new Set();
    for (const b of blocks) {
      assert.match(b, /^database_name = "styrigx-test-preview"$/m, p);
      assert.equal((b.match(/^database_id = "([0-9a-f-]+)"$/m) || [])[1], TEST_D1, p);
      /* 只算跑迁移的块（有 migrations_dir 或 migrations_table）；只为代码读写的第二个名字（D1_ACCOUNT 在组合入口里）不算 */
      if (/^migrations_(dir|table) = /m.test(b)) tbl.add((b.match(/^migrations_table = "([a-z0-9_]+)"$/m) || [, 'd1_migrations'])[1]);
    }
    /* 每套迁移目录一张记录表；不同 Worker 不能共用 */
    assert.deepEqual([...tbl].sort(), WANT_TABLES[p], p + '：' + [...tbl].join(','));
    for (const t of tbl) {
      assert.ok(!tables.has(t), p + '：迁移记录表 ' + t + ' 和别的 Worker 重了');
      tables.add(t);
    }
    /* 正式块：不出现测试库。迁移记录表：账号（独立库 styrigx-account）不设；站点核心 d1_migrations_core（库名 2026-12-02 改 styrigx-janus，记录表名不改） */
    const prodTop = prod.split(/^\[env\.preview\]$/m)[0];
    assert.ok(!prodTop.includes(TEST_D1), p + '：正式不许指向测试库');
    const wantProdTable = { 'space/web/wrangler.toml': 'd1_migrations_core', 'space/workers/account/wrangler.toml': null }[p];
    if (wantProdTable) assert.match(prodTop, new RegExp('^migrations_table = "' + wantProdTable + '"$', 'm'), p);
    else assert.doesNotMatch(prodTop, /^migrations_table = /m, p + '：正式不设 migrations_table');
  }
  /* 旧的预览资源一个都不许再出现（代码里，注释也不许） */
  for (const p of Object.keys(files).concat(['.github/workflows/deploy.yml'])) {
    assert.doesNotMatch(read(p), /styrigx-auth-gateway-preview|d417e421-75bb-4425-bdc8-54856b88578f|03e1f9f4-dd7e-47cc-abe7-79dc5afe3e81|a5ee2a75f00d4308959b2bea55247ff6|5084ea8ef2444156ba48203220b93df6/, p);
  }
  /* CI：部署预览前对测试库跑两套迁移（站点核心在 space/web/，账号在自己目录，都 --env preview） */
  const wf = read('.github/workflows/deploy.yml');
  const step = wf.slice(wf.indexOf('- name: Apply D1 migrations to preview'), wf.indexOf('- name: Deploy to preview'));
  assert.match(step, /working-directory: space\/web\n/);
  assert.match(step, /\n {10}npx --yes "wrangler@\$WRANGLER_VERSION" d1 migrations apply styrigx-test-preview --remote --env preview\n/);
  assert.ok(step.includes('(cd ../workers/account && npx --yes "wrangler@$WRANGLER_VERSION" d1 migrations apply styrigx-test-preview --remote --env preview)'), 'account');
  assert.ok(!step.includes('D1_SHARE_LINK'), 'share 不再单独跑');
  for (const t of tables) assert.ok(step.includes('FROM ' + t + ' '), 'CI 列出 ' + t);
});

test('站点核心 D1 = styrigx-janus（命名稿二 0b，记录表沿用 d1_migrations_core）、搜索索引 KV = styrigx-search，监测 D1 = 自己的 styrigx-status；搜索索引 KV 读写两边一起换；账号 D1 / KV 不动；旧库只剩脚本里的来源', () => {
  const CORE_D1 = '00566475-b85f-4ea0-98f7-1a64372b45a5';
  const STATUS_D1 = 'ee1246de-2233-431a-8819-ba2931347a32';
  const CORE_KV = '4bcdb84f205541b9b6c8d230bc2b106f';
  const OLD_SPACE = /39d037fe-6ab3-410d-a090-4d7ce8d48d83|608cf3e27184481cbca2922950506d87|styrigx-space-gateway/;
  const top = (p) => code(read(p)).split(/^\[env\.preview\]$/m)[0];
  const want = [['space/workers/janus/wrangler.toml', 'D1_JANUS', 'styrigx-janus', CORE_D1, 'migrations', 'd1_migrations_core'],
    ['space/workers/status/wrangler.toml', 'D1_UPTIME_MONITOR', 'styrigx-status', STATUS_D1, 'migrations', 'd1_migrations_status']];
  for (const [p, first, name, id, dir, table] of want) {
    const src = top(p);
    for (const db of src.match(/^database_name = ".*"$/gm)) assert.equal(db, 'database_name = "' + name + '"', p);
    for (const x of src.match(/^database_id = ".*"$/gm)) assert.equal(x, 'database_id = "' + id + '"', p);
    const blk = src.split(/\n(?=\[\[)/).find((b) => new RegExp('^binding = "' + first + '"', 'm').test(b));
    assert.match(blk, new RegExp('^migrations_dir = "' + dir + '"\nmigrations_table = "' + table + '"$', 'm'), p + ' ' + first);
    assert.equal((src.match(/^migrations_table = /gm) || []).length, 1, p);
    assert.doesNotMatch(src, OLD_SPACE, p + '：绑定里不再有旧库 styrigx-space-gateway');
  }
  /* 旧库 id 不再出现在任何绑定里 */
  for (const p of want.map((w) => w[0])) assert.doesNotMatch(code(read(p)), /6931d1da-3502-480d-b0bd-de1bc4829d1d|59bddcea-17cb-466a-90c9-16606d5b4b7e|31970da7-4b8f-4180-ad93-c170649188dc/, p);
  /* 搜索索引 KV：读的 ai 和写的 atlas（奇趣 / 日刻）都在 KV styrigx-search（ID 4bcdb84f，2026-12-02 改过名；只换一边会读写两个命名空间） */
  for (const p of ['space/workers/ai/wrangler.toml', 'space/workers/atlas/wrangler.toml']) {
    assert.equal(bindings(code(read(p))).KV_SEARCH_INDEX, CORE_KV, p);
    assert.doesNotMatch(code(read(p)), /bd1babcc3fe74d58994e254c74d34ced|608cf3e27184481cbca2922950506d87/, p);
  }
  /* 账号独立：D1 styrigx-account、KV_PROFILE 不动 */
  const acct = top('space/workers/account/wrangler.toml');
  assert.doesNotMatch(acct, new RegExp(CORE_D1 + '|' + STATUS_D1 + '|' + CORE_KV + '|styrigx-janus|styrigx-janus|styrigx-space-gateway'));
  assert.equal(bindings(acct).D1_ACCOUNT, '03f60d23-9c2f-4f3d-a692-764ccaac6f5d');
  assert.equal(bindings(acct).KV_PROFILE, 'b20701f5f48e498e897bc6f0bd81643f');
  /* 两个新库的表不重名（搬迁脚本按表名分来源） */
  const names = (f) => [...readFileSync(new URL('../../../' + f, import.meta.url), 'utf8').matchAll(/CREATE (?:UNIQUE )?(?:TABLE|INDEX) IF NOT EXISTS (\w+)/g)].map((m) => m[1]);
  const core = names('space/workers/janus/migrations/0001_baseline.sql');
  const status = names('space/workers/status/migrations/0001_baseline.sql');
  assert.ok(status.every((n) => n.startsWith('status_')), status.join(','));
  assert.ok(!core.some((n) => n.startsWith('status_')), core.join(','));
});

