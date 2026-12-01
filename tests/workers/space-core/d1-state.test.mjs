/**
 * src/core/d1-state.js 与 D1 上的网关状态（2026-10-27 全部从 KV 搬来；网关不再绑定 KV，运行时不读 KV、没有回落）。
 * - 迁移账本（migrations/）：空库从头跑完只剩 attempt_limit，与 workers/space-core/README.md「现状表」一致；0003、0004 只删表
 * - 代码不建表：表不存在 → 照常抛错（fail closed）
 * - 出错一律抛（D1 没绑）；网关只有锁屏域：只经 D1_SPACE，'account' / 'root' 一律 bad realm
 * - 源码扫描：网关和共享模块 workers/space-core/src/lib/ 任何源码都不用 withSession（安全读只走主库）
 *
 * 运行：node --test tests/workers/space-core/d1-state.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { onAuthDb, realmOf, sweepExpired } from '../../../workers/space-core/src/core/d1-state.js';
import { REALM_LOCK } from '../../../workers/space-core/src/core/realms.js';
import { makeAuthD1, forbiddenKV } from '../_harness.mjs';

const MIG_DIR = new URL('../../../workers/space-core/migrations/', import.meta.url);
const GATEWAY = fileURLToPath(new URL('../../../workers/space-core/', import.meta.url));
const envOf = (db) => ({ D1_SPACE: db });

/** 去掉 -- 注释、压空白，按分号拆成语句 */
function statements(sql) {
  return sql.split('\n').map((l) => l.replace(/--.*$/, '')).join(' ').split(';').map((x) => x.replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')').trim()).filter(Boolean);
}

/** 0003 删掉的表（线上已由 docs/archive/ops/ 的手工 SQL 删过） */
const LEGACY8 = ['epoch', 'passkey', 'password', 'user_handle', 'challenge', 'device', 'kv_migration', 'lock_reset_switch'];
const DROPPED = [...LEGACY8, 'share_link', 'share_fail'];

/** README「现状表」一节第一列里反引号包着的表名 */
function readmeTables() {
  const md = readFileSync(new URL('../README.md', MIG_DIR), 'utf8');
  const sec = md.split(/^#{2,3} /m).find((x) => x.startsWith('现状表'));
  assert.ok(sec, 'README 有「现状表」一节');
  return sec.split('\n').filter((l) => /^\| `[a-z_]+` \|/.test(l)).map((l) => /^\| `([a-z_]+)`/.exec(l)[1]).sort();
}

test('账本：四份迁移；空库跑完只剩 attempt_limit（无索引），与 README「现状表」一致', () => {
  assert.deepEqual(readdirSync(MIG_DIR).filter((f) => f.endsWith('.sql')).sort(), ['0001_baseline.sql', '0002_drop_tempkey.sql', '0003_drop_legacy.sql', '0004_drop_audit.sql']);
  const db = makeAuthD1();
  const tables = db.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((r) => r.name);
  assert.deepEqual(tables, ['attempt_limit']);
  assert.deepEqual(readmeTables(), tables);
  const idx = db.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name);
  assert.deepEqual(idx, []);
  const cols = db.raw.prepare('PRAGMA table_info(attempt_limit)').all().map((c) => c.name);
  assert.ok(cols.includes('realm'), 'attempt_limit 缺 realm 列');
});

test('0004_drop_audit.sql：只有 DROP TABLE IF EXISTS audit；在有 audit（含索引）的库上跑完只剩 attempt_limit，再跑一次是空操作', async () => {
  const sql = readFileSync(new URL('0004_drop_audit.sql', MIG_DIR), 'utf8');
  assert.deepEqual(statements(sql), ['DROP TABLE IF EXISTS audit']);
  const { DatabaseSync } = await import('node:sqlite');
  const raw = new DatabaseSync(':memory:');
  raw.exec('CREATE TABLE attempt_limit (x); CREATE TABLE audit (ts INTEGER); CREATE INDEX audit_ts ON audit (ts);');
  raw.exec(sql);
  raw.exec(sql);
  assert.deepEqual(raw.prepare("SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name), ['attempt_limit']);
});

test('0003_drop_legacy.sql：只有 DROP TABLE IF EXISTS，列的是线上手工删过的那些表；线上再跑是空操作', async () => {
  const drop = statements(readFileSync(new URL('0003_drop_legacy.sql', MIG_DIR), 'utf8'));
  assert.deepEqual(drop, DROPPED.map((t) => 'DROP TABLE IF EXISTS ' + t));
  const ops = [...statements(readFileSync(new URL('../../../docs/archive/ops/v6-p4-drop-space-legacy@2026-11-11--2026-11-13.sql', import.meta.url), 'utf8')),
    ...statements(readFileSync(new URL('../../../docs/archive/ops/v6-p4-drop-share@2026-11-11--2026-11-13.sql', import.meta.url), 'utf8'))].filter((x) => x.startsWith('DROP TABLE'));
  assert.deepEqual([...ops].sort(), [...drop].sort());
  const { DatabaseSync } = await import('node:sqlite');
  const raw = new DatabaseSync(':memory:');
  raw.exec('CREATE TABLE attempt_limit (x); CREATE TABLE audit (x);');
  raw.exec(readFileSync(new URL('0003_drop_legacy.sql', MIG_DIR), 'utf8'));
  assert.deepEqual(raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((r) => r.name), ['attempt_limit', 'audit']);
});

test('v5 收尾 0002_drop_tempkey.sql：在装了 0001 且有数据的库上跑——删 tempkey 表和索引、删 share_link.key_id 列（其余列和行原样）、清 attempt_limit 里 kind=tempkey 的行', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const raw = new DatabaseSync(':memory:');
  raw.exec(readFileSync(new URL('0001_baseline.sql', MIG_DIR), 'utf8'));
  raw.prepare("INSERT INTO tempkey (realm, id, name, code_hash, link, created_at, expires_at) VALUES ('lock', 'tk1', 'guest', 'h', 0, 1, 9e15)").run();
  raw.prepare("INSERT INTO share_link (id, code, name, target, session_sec, key_id, created_at, expires_at, opens) VALUES ('L1', 'C1', 'n', '/x', 3600, 'tk2', 5, 9e15, 2)").run();
  for (const [kind, bucket] of [['tempkey', '1.2.3'], ['tempkey', '*'], ['password', '1.2.3'], ['spacekey', '*']]) {
    raw.prepare("INSERT INTO attempt_limit (realm, kind, bucket, count, expires_at) VALUES ('lock', ?, ?, 1, 9e15)").run(kind, bucket);
  }
  raw.exec(readFileSync(new URL('0002_drop_tempkey.sql', MIG_DIR), 'utf8'));
  const names = raw.prepare("SELECT name FROM sqlite_master WHERE type IN ('table', 'index')").all().map((r) => r.name);
  assert.ok(!names.includes('tempkey') && !names.includes('tempkey_code'), names.join(','));
  const cols = raw.prepare('PRAGMA table_info(share_link)').all().map((c) => c.name);
  assert.deepEqual(cols, ['id', 'code', 'name', 'target', 'session_sec', 'created_at', 'expires_at', 'revoked_at', 'opens', 'last_open_at']);
  assert.deepEqual({ ...raw.prepare('SELECT id, code, target, session_sec, created_at, opens FROM share_link').get() }, { id: 'L1', code: 'C1', target: '/x', session_sec: 3600, created_at: 5, opens: 2 });
  assert.ok(names.includes('share_link_created'), '分享链接的索引还在');
  assert.deepEqual(raw.prepare('SELECT kind, bucket FROM attempt_limit ORDER BY kind, bucket').all().map((r) => r.kind + ':' + r.bucket), ['password:1.2.3', 'spacekey:*']);
  /* 不带 key_id 的 INSERT（原 core/share-links.js SQL.insert；v6 P4 分享短链删除后模块删了）在迁移后的表上能跑 */
  raw.prepare('INSERT INTO share_link (id, code, name, target, session_sec, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run('L2', 'C2', '', '/', 0, 6, 9e15);
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM share_link').get().n, 2);
});

test('代码不建表：表不存在照常抛错（fail closed），不会自己把表建出来', async () => {
  const db = makeAuthD1({ migrations: false });
  await assert.rejects(onAuthDb(envOf(db), REALM_LOCK, async (d) => d.prepare('SELECT COUNT(*) AS n FROM attempt_limit').first()), /no such table/);
  assert.deepEqual(db.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all(), []);
});

test('绑定按域：网关只有锁屏域，只经 D1_SPACE；account / root / 别的 realm 一律拒（账号拆分 PR3）', async () => {
  const lockDb = makeAuthD1();
  await assert.rejects(async () => onAuthDb({}, REALM_LOCK, async () => 1), /d1-missing D1_SPACE/);
  await assert.rejects(async () => onAuthDb({ D1_ACCOUNT_AUTH: lockDb }, REALM_LOCK, async () => 1), /d1-missing D1_SPACE/);
  assert.equal(realmOf('lock'), REALM_LOCK);
  for (const bad of ['account', 'root', { id: 'app' }, { id: 'account', d1Binding: 'D1_SPACE' }]) {
    assert.throws(() => realmOf(bad), /bad realm/, JSON.stringify(bad));
  }
  for (const t of ['epoch', 'device', 'audit']) await assert.rejects(sweepExpired(lockDb, t, 'lock'), /bad table/, t);
});

test('没有 KV：env 里的 KV 碰一下就抛错，D1 读写照常', async () => {
  const touched = [];
  const db = makeAuthD1();
  const env = { ...envOf(db), KV_LOCK_DOOR: forbiddenKV('KV_LOCK_DOOR', touched), KV_ACCOUNT_LOGIN: forbiddenKV('KV_ACCOUNT_LOGIN', touched) };
  await onAuthDb(env, REALM_LOCK, (d) => d.prepare("INSERT INTO attempt_limit (realm, kind, bucket, count, expires_at) VALUES ('lock', 'k', 'b', 1, 9e15)").run());
  await onAuthDb(env, REALM_LOCK, (d) => sweepExpired(d, 'attempt_limit', 'lock', 2));
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM attempt_limit').get().n, 1, '没过期的不清');
  assert.deepEqual(touched, []);
});

/** 网关源码（src/）里的 .js */
function gatewaySources() {
  const out = [];
  const walk = (dir) => {
    for (const n of readdirSync(dir)) {
      const p = path.join(dir, n);
      if (statSync(p).isDirectory()) { if (n !== 'node_modules') walk(p); continue; }
      if (/\.(m?js|cjs|ts)$/.test(n)) out.push(p);
    }
  };
  walk(path.join(GATEWAY, 'src'));
  return out;
}
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/.*$/gm, '$1');

test('源码扫描：网关和 workers/space-core/src/lib/ 任何源码都不用 withSession（纪元 / 吊销 / challenge / 计数只读主库）', () => {
  const files = gatewaySources();
  assert.ok(files.length > 20, '扫到了网关源码：' + files.length);
  assert.ok(files.some((f) => f.endsWith(path.join('core', 'd1-state.js'))), '扫到了 workers/space-core/src/core/d1-state.js');
  const bad = [];
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    if (/withSession/.test(stripComments(src))) bad.push(path.relative(GATEWAY, f));
    /* 注释也不许教人用（「必须用 'first-primary'」这类说法会被照抄）；只许说「不用」 */
    for (const line of src.split('\n')) {
      if (/withSession\s*\(/.test(line)) bad.push(path.relative(GATEWAY, f) + ': ' + line.trim());
    }
  }
  assert.deepEqual(bad, []);
  /* 也不读任何 KV 绑定（运行时没有 KV 回落） */
  const kv = files.filter((f) => /\benv\s*(\.|\[\s*['"])KV_/.test(stripComments(readFileSync(f, 'utf8'))));
  assert.deepEqual(kv.map((f) => path.relative(GATEWAY, f)), []);
});
