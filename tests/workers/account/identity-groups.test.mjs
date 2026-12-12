/**
 * v6 组模型与集中权限判断（space/workers/account/src/access/groups.js）：
 * - 组：特殊组、use 组、manage 组三类，styrigx 默认组钉死（组权限重设计 v1.1 §五）；manage 包含 use（permits 第 3 步）
 * - permits 顺序固定（P2，定稿 v4 §三）：救援 → root → 路由档；public 谁都行；访客只有 public；user = 任一已登录身份；
 *   root 只有 uid 0；组名：root 全过、普通用户要在组里；不认识的档拒绝；webmaster 档已删（v6.5.4 第 28 条）；本人 = opts.self（第 26 条）
 * - 特殊组护栏（v6.5.4 第 5a 条）：console 硬护栏（谁都移不掉 styrigx），wheel / sudoers 两档（styrigx 不能自己退出）；console 代码强制
 * - 救援会话：只放标了 rescue 的路由，其余一律拒绝（即使是 root、即使是 public）
 * - canJoinGroup：普通用户（uid 1001 起，含临时用户；定稿 v5.5 §四）进不了 wheel / sudoers / manage 组；站长不受限；root 不进组；不认识的组拒绝
 * - 档的取值不和组名重名
 *
 * 运行：node --test tests/workers/account/identity-groups.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groups as G } from './_identity.mjs';

const styrigx = { uid: 1000, name: 'styrigx', groups: [...G.STYRIGX_DEFAULT_GROUPS], rescue: false };
const alice = { uid: 1001, name: 'alice', groups: ['music-use'], rescue: false };
const nobody = { uid: 1002, name: 'temp', groups: [], rescue: false };
const root = { uid: 0, name: 'root', groups: [], rescue: false };
const rescue = { uid: 0, name: 'root', groups: [], rescue: true };

test('组与默认组钉死', () => {
  assert.equal(G.ROOT_UID, 0);
  assert.equal(G.STYRIGX_UID, 1000);
  assert.equal(G.FIRST_USER_UID, 1001);
  assert.deepEqual([...G.GROUPS], ['wheel', 'sudoers', 'console', 'music-use', 'curio-use', 'daymark-use', 'status-use', 'ai-use', 'games-use', 'book-use', 'music-manage', 'curio-manage', 'daymark-manage', 'games-manage', 'book-manage', 'site-manage', 'ai-manage']);
  assert.deepEqual([...G.SPECIAL_GROUPS], ['wheel', 'sudoers', 'console'], 'v6.5.4 第四节：console 是第三个特殊组');
  assert.equal(G.CONSOLE_GROUP, 'console');
  assert.deepEqual([...G.STYRIGX_FORCED_GROUPS], ['console'], 'v6.5.4 第 5a 条：代码强制');
  assert.deepEqual([...G.USE_GROUPS], ['music-use', 'curio-use', 'daymark-use', 'status-use', 'ai-use', 'games-use', 'book-use'], '新产品缀在最后：games（奇趣重组 PR 1）、book（书库）');
  assert.deepEqual([...G.MANAGE_GROUPS], ['music-manage', 'curio-manage', 'daymark-manage', 'games-manage', 'book-manage', 'site-manage', 'ai-manage'], 'v6.5.4 第 27 条加 site-manage、ai-manage');
  assert.deepEqual(Object.keys(G.ACCESS).sort(), ['PUBLIC', 'ROOT', 'USER'], 'v6.5.4 第 28 条：webmaster 档删除（user 档随各站搬迁删）');
  assert.ok(!G.ACCESS_LEVELS.includes('webmaster'));
  assert.equal(G.PRIVILEGED_GROUPS, undefined, '旧名 PRIVILEGED_GROUPS 改名 SPECIAL_GROUPS');
  assert.equal(G.WRITE_GROUPS, undefined, '旧名 WRITE_GROUPS 改名 MANAGE_GROUPS');
  assert.deepEqual([...G.STYRIGX_DEFAULT_GROUPS], ['wheel', 'sudoers', 'console', 'music-use', 'curio-use', 'daymark-use', 'status-use', 'ai-use', 'games-use', 'book-use', 'music-manage', 'curio-manage', 'daymark-manage', 'games-manage', 'book-manage', 'site-manage', 'ai-manage']);
  assert.ok(Object.isFrozen(G.GROUPS) && Object.isFrozen(G.ACCESS_LEVELS));
  for (const v of Object.values(G.ACCESS)) assert.ok(!G.GROUPS.includes(v), v + ' 不许是组名');
  assert.ok(!G.GROUPS.includes('delete'), '删除不做组');
});

test('permits：public / 访客 / user / root / 组', () => {
  for (const id of [null, undefined, styrigx, alice, root]) assert.equal(G.permits(id, 'public'), true);
  for (const lv of ['user', 'root', 'ai-use', 'wheel']) assert.equal(G.permits(null, lv), false, '访客 ' + lv);
  assert.equal(G.permits({ uid: '1000', groups: ['ai-use'] }, 'ai-use'), false, 'uid 不是整数 = 不是身份');
  assert.equal(G.permits(nobody, 'user'), true, '无组的临时用户也是已登录身份');
  assert.equal(G.permits(nobody, 'music-use'), false);
  assert.equal(G.permits(alice, 'music-use'), true);
  assert.equal(G.permits(alice, 'ai-use'), false);
  assert.equal(G.permits(alice, 'music-manage'), false, 'use 不含 manage');
  for (const g of G.GROUPS) assert.equal(G.permits(styrigx, g), true, 'styrigx ' + g);
  assert.equal(G.permits(styrigx, 'root'), false, 'styrigx 不是 root（要 su / sudo）');
  /* v6.5.4 第 28 条：webmaster 档删除——不认识的档，谁都拒（root 也拒：第 0 步先于 root 放行） */
  for (const id of [styrigx, root, alice, null]) assert.equal(G.permits(id, 'webmaster'), false, 'webmaster 已不是档');
  /* v6.5.4 第 1 节：身份不带权限——styrigx 不在某组就没有那组的能力 */
  assert.equal(G.permits({ ...styrigx, groups: ['console'] }, 'site-manage'), false, '只有 console 的 styrigx 改不了站点设置');
  assert.equal(G.permits({ ...styrigx, groups: ['console'] }, 'console'), true);
  for (const lv of G.ACCESS_LEVELS) assert.equal(G.permits(root, lv), true, 'root ' + lv);
  for (const bad of ['entry', 'music', 'admin', '', 'ROOT', 'curio.write', 'listen', 'ai', 'status', 'curio-write', 'daymark-write']) assert.equal(G.permits(root, bad), false, '不认识的档 ' + bad);
});

test('救援会话：只放 rescue 路由；不是 rescue 的路由一律拒绝（即使 root 档）', () => {
  assert.equal(G.permits(rescue, 'root'), false);
  assert.equal(G.permits(rescue, 'curio-manage'), false);
  assert.equal(G.permits(rescue, 'user'), false);
  assert.equal(G.permits(rescue, 'root', { rescue: true }), true);
  assert.equal(G.permits(rescue, 'public'), false, '救援先判：public 路由不在白名单也拒（不往下走）');
  assert.equal(G.permits(rescue, 'console'), false, '救援会话不在 console（v6.5.4 第 5a 条：救援只管凭据）');
  assert.equal(G.permits(rescue, 'public', { self: true }), false, '本人也先过救援白名单');
  assert.equal(G.permits(rescue, 'public', { rescue: true, self: true }), true);
  assert.equal(G.permits(rescue, 'public', { rescue: true }), true);
  assert.equal(G.permits(root, 'root', { rescue: true }), true, '普通 root 会话不受 rescue 标记影响');
  assert.deepEqual([...G.RESCUE_COMMANDS], ['passwd', 'passkey', 'whoami', 'groups', 'exit', 'lock'], '不含换钥匙（定稿 v4 §九）');
  assert.ok(!G.RESCUE_COMMANDS.includes('recovery-key'));
  for (const c of ['useradd', 'usermod', 'userdel', 'sudo', 'su']) assert.ok(!G.RESCUE_COMMANDS.includes(c), '救援不建用户不改组 ' + c);
});

test('isTemporary：有期限 = 临时用户', () => {
  assert.equal(G.isTemporary({ expiresAt: 1 }), true);
  assert.equal(G.isTemporary({ expiresAt: 0 }), false);
  assert.equal(G.isTemporary(null), false);
});

test('canJoinGroup：普通用户（uid 1001 起）不进特殊组 / manage 组（有期限 → temporary，无期限 → action 找不到命令，Gray 11-11 22:36）；站长不受限；root 不进组；不认识的组拒绝', () => {
  const temp = { uid: 1001, expiresAt: Date.now() + 86400000 };
  const perm = { uid: 1001, expiresAt: 0 };
  const webmaster = { uid: 1000, expiresAt: 0 };
  for (const u of [temp, perm, { uid: 1042, expiresAt: 0 }]) {
    for (const g of ['wheel', 'sudoers', ...G.MANAGE_GROUPS]) assert.deepEqual(G.canJoinGroup(u, g), { ok: false, reason: u.expiresAt > 0 ? 'temporary' : 'action' }, u.uid + ' ' + g);
    for (const g of G.USE_GROUPS) assert.deepEqual(G.canJoinGroup(u, g), { ok: true }, u.uid + ' ' + g);
  }
  for (const g of G.GROUPS) assert.deepEqual(G.canJoinGroup(webmaster, g), { ok: true }, g);
  assert.deepEqual(G.canJoinGroup({ uid: 0, expiresAt: 0 }, 'wheel'), { ok: false, reason: 'root' });
  assert.deepEqual(G.canJoinGroup(perm, 'admin'), { ok: false, reason: 'unknown-group' });
  assert.deepEqual(G.canJoinGroup(perm, 'root'), { ok: false, reason: 'unknown-group' });
  for (const old of ['listen', 'ai', 'status', 'curio-write', 'daymark-write']) assert.deepEqual(G.canJoinGroup(webmaster, old), { ok: false, reason: 'unknown-group' }, '旧组名不再认 ' + old);
});

test('组权限 v1.1 §五：三类不重叠、拼起来正好等于 GROUPS；每个 -manage 都有同名 -use；组名都是 <产品>-use|manage 或特殊组', () => {
  const all = [...G.SPECIAL_GROUPS, ...G.USE_GROUPS, ...G.MANAGE_GROUPS];
  assert.deepEqual(all, [...G.GROUPS]);
  assert.equal(new Set(all).size, all.length, '三类不重叠');
  assert.equal(G.STYRIGX_DEFAULT_GROUPS, G.GROUPS, '站长默认 = 全部组');
  /* v6.5.4 第四节：site-manage 没有配对的 use 组（Gray 组表只列 manage）；其余 manage 都有同名 use（ai-manage ↔ ai-use） */
  for (const m of G.MANAGE_GROUPS) if (m !== 'site-manage') assert.ok(G.USE_GROUPS.includes(m.replace(/-manage$/, '-use')), m + ' 有同名 -use');
  assert.ok(!G.USE_GROUPS.includes('site-use'));
  for (const g of G.GROUPS) assert.ok(G.SPECIAL_GROUPS.includes(g) || G.PRODUCT_GROUP_RE.test(g), g);
  for (const g of G.USE_GROUPS) assert.match(g, /-use$/);
  for (const g of G.MANAGE_GROUPS) assert.match(g, /-manage$/);
  assert.deepEqual([...G.PRODUCTS], ['music', 'curio', 'daymark', 'status', 'ai', 'games', 'book']);
  assert.equal(G.useGroupOf('music'), 'music-use');
  assert.equal(G.manageGroupOf('music'), 'music-manage');
  assert.equal(G.manageGroupOf('ai'), 'ai-manage', 'v6.5.4 第 27 条：ai 有 manage 组');
  assert.equal(G.manageGroupOf('status'), null, 'status 没有 manage 组');
  assert.equal(G.useGroupOf('nope'), null);
  for (const g of G.GROUPS) assert.equal(G.isGuardedGroup(g), !G.USE_GROUPS.includes(g), g);
});

test('permits：manage 包含 use（档是 X-use 且身份在 X-manage → 放行）；反过来不行；只认表里的产品', () => {
  const mgr = { uid: 1000, name: 'styrigx', groups: ['curio-manage'], rescue: false };
  assert.equal(G.permits(mgr, 'curio-use'), true, 'curio-manage ⊇ curio-use');
  assert.equal(G.permits(mgr, 'curio-manage'), true);
  assert.equal(G.permits(mgr, 'music-use'), false, '别的产品不放');
  assert.equal(G.permits(mgr, 'daymark-use'), false);
  const user = { uid: 1001, name: 'alice', groups: ['curio-use'], rescue: false };
  assert.equal(G.permits(user, 'curio-use'), true);
  assert.equal(G.permits(user, 'curio-manage'), false, 'use 不含 manage');
  assert.equal(G.permits({ ...mgr, groups: ['ai-manage'] }, 'ai-use'), true, 'v6.5.4 第 27 条：ai-manage ⊇ ai-use');
  assert.equal(G.permits({ ...mgr, groups: ['ai-use'] }, 'ai-manage'), false, 'ai-use 不含 ai-manage');
  assert.equal(G.permits({ ...mgr, groups: ['site-manage'] }, 'status-use'), false, 'site-manage 不是哪个产品的 use');
  assert.equal(G.permits({ ...mgr, rescue: true, uid: 0 }, 'curio-use'), false, '救援先判，不受 manage ⊇ use 影响');
});

test('用户名规则', () => {
  for (const ok of ['styrigx', 'alice', 'a1', 'guest-2026']) assert.match(ok, G.USER_NAME_RE);
  for (const bad of ['', 'A', 'Alice', '1abc', 'a', 'a_b', 'a'.repeat(33), 'root ']) assert.doesNotMatch(bad, G.USER_NAME_RE);
});

test('Muse v5 注意点 2：「救援 → root」只写一处——precedence() 是唯一实现，permits 与 admit 的 root 快速放行都调它', async () => {
  const { readFileSync } = await import('node:fs');
  const SRC = new URL('../../../space/workers/account/src/access/', import.meta.url).pathname;
  assert.equal(G.precedence(rescue, { rescue: true }), true);
  assert.equal(G.precedence(rescue, {}), false, '救援先判');
  assert.equal(G.precedence(root, {}), true);
  assert.equal(G.precedence(root, { rescue: true }), true);
  assert.equal(G.precedence(styrigx, {}), null);
  assert.equal(G.precedence(null, {}), null);
  const groupsSrc = readFileSync(SRC + 'groups.js', 'utf8');
  const permitsBody = groupsSrc.slice(groupsSrc.indexOf('export function permits('));
  assert.match(permitsBody.slice(0, permitsBody.indexOf('\n}\n')), /precedence\(id, opts\)/, 'permits 调 precedence');
  assert.doesNotMatch(permitsBody.slice(0, permitsBody.indexOf('\n}\n')), /\.rescue === true|uid === ROOT_UID/, 'permits 里不再自写救援 / root 判断');
  const admitSrc = readFileSync(SRC + 'admit.js', 'utf8');
  assert.match(admitSrc, /precedence\(identity, ropts\)/, 'admit 的 root 快速放行调同一个函数');
  assert.doesNotMatch(admitSrc, /rescue === true|uid === ROOT_UID \?|=== ROOT_UID\)\s*return/, 'admit 里没有自写的救援 / root 放行');
  /* 两条路结论一致：每种身份 × 每一档 × 救援标记 */
  for (const id of [null, styrigx, alice, nobody, root, rescue]) {
    for (const lv of G.ACCESS_LEVELS) {
      for (const rs of [false, true]) {
        const pre = G.precedence(id, { rescue: rs });
        const viaFast = pre !== null ? pre : G.permits(id, lv, { rescue: rs });
        assert.equal(viaFast, G.permits(id, lv, { rescue: rs }), JSON.stringify([id && id.name, lv, rs]));
      }
    }
  }
});

test('v6.5.4 第 26 条「本人」：opts.self 只问有没有已登录身份；访客拒；救援仍只看白名单；root 放行', () => {
  for (const id of [styrigx, alice, nobody, root]) assert.equal(G.permits(id, 'public', { self: true }), true, id.name);
  assert.equal(G.permits({ ...styrigx, groups: [] }, 'public', { self: true }), true, '无组的 styrigx 也能管自己的凭据');
  assert.equal(G.permits(null, 'public', { self: true }), false, '访客没有「自己」');
  assert.equal(G.permits(undefined, 'public', { self: true }), false);
  assert.equal(G.permits(rescue, 'public', { self: true }), false, '救援：不在白名单拒');
  assert.equal(G.permits(null, 'public', { self: false }), true, 'self 没标照档判');
  assert.equal(G.permits(styrigx, 'nope', { self: true }), false, '不认识的档仍先拒');
});

test('v6.5.4 第 5a 条：console 代码强制——withForcedGroups 对 styrigx 总补 console，别人原样', () => {
  assert.deepEqual(G.withForcedGroups(1000, []), ['console']);
  assert.deepEqual(G.withForcedGroups(1000, ['wheel', 'console']), ['console', 'wheel'], '不重复、排序');
  assert.deepEqual(G.withForcedGroups(1001, ['music-use']), ['music-use']);
  assert.deepEqual(G.withForcedGroups(0, []), []);
});

test('v6.5.4 第 5a 条：removalGuard——console 硬护栏（root、styrigx 都移不掉 styrigx）；wheel / sudoers 两档（styrigx 不能自己退出，root 能移除）', () => {
  for (const actorUid of [0, 1000, null]) assert.deepEqual(G.removalGuard({ actorUid, targetUid: 1000, group: 'console' }), { ok: false, reason: 'protected-console' }, 'actor ' + actorUid);
  for (const g of ['wheel', 'sudoers']) {
    assert.deepEqual(G.removalGuard({ actorUid: 1000, targetUid: 1000, group: g }), { ok: false, reason: 'self-leave' }, 'styrigx 自己退 ' + g);
    assert.deepEqual(G.removalGuard({ actorUid: 0, targetUid: 1000, group: g }), { ok: true }, 'root 能移除 ' + g);
  }
  for (const g of ['music-manage', 'site-manage', 'ai-manage', 'ai-use']) assert.deepEqual(G.removalGuard({ actorUid: 1000, targetUid: 1000, group: g }), { ok: true }, '普通组不拦 ' + g);
});
