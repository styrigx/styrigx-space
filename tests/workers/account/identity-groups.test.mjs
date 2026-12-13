/**
 * v6 组模型与集中权限判断（space/workers/account/src/access/groups.js）：
 * - 组（v6.5.5 第四节 4.1）：特殊组 3 个（wheel、sudoers、console）+ 产品 manage 组 6 个（status-manage 新增）+ site-manage
 * - use 概念删除（第 29 条）：没有 use 组、没有 manage ⊇ use；旧 *-use、games-manage 一律当不认识的组（fail closed）
 * - permits 顺序固定（P2，定稿 v4 §三）：救援 → root → 本人 → 权限变量（opts.switch）→ 路由档；public 谁都行；访客只有 public；
 *   root 只有 uid 0；组名：root 全过、别人要在组里；不认识的档拒绝；webmaster 档、user 档已删（v6.5.4 第 28 条、v6.5.5 第 38 条）
 * - 特殊组护栏（v6.5.4 第 5a 条）：console 硬护栏（谁都移不掉 styrigx），wheel / sudoers 两档（styrigx 不能自己退出）；console 代码强制
 * - 救援会话：只放标了 rescue 的路由，其余一律拒绝（即使是 root、即使是 public）
 * - canJoinGroup：不认识的组拒绝、root 不进组；普通用户 / 临时用户那支随普通用户删除（第 38 条）
 * - 档的取值不和组名重名
 *
 * 运行：node --test tests/workers/account/identity-groups.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groups as G } from './_identity.mjs';

const styrigx = { uid: 1000, name: 'styrigx', groups: [...G.STYRIGX_DEFAULT_GROUPS], rescue: false };
/* 已登录、只带旧组名（v6.5.5 第 29 条：不再被认）的身份——测试用，生产没有普通用户 */
const alice = { uid: 1001, name: 'alice', groups: ['music-use'], rescue: false };
const nobody = { uid: 1002, name: 'temp', groups: [], rescue: false };
const root = { uid: 0, name: 'root', groups: [], rescue: false };
const rescue = { uid: 0, name: 'root', groups: [], rescue: true };

test('组与默认组钉死（v6.5.5 第四节 4.1 的组表）', () => {
  assert.equal(G.ROOT_UID, 0);
  assert.equal(G.STYRIGX_UID, 1000);
  assert.equal(G.FIRST_USER_UID, undefined, 'v6.5.5 第 38 条：普通用户删除，没有起始 uid');
  const all = ['wheel', 'sudoers', 'console', 'music-manage', 'curio-manage', 'daymark-manage', 'status-manage', 'ai-manage', 'book-manage', 'site-manage'];
  assert.deepEqual([...G.GROUPS], all);
  /* 设计稿第四节 4.1 标题写「11 个组」，但它列出的表是 特殊 3 + 产品 manage 6 + site-manage 1 = 10 个（17 − 7 个 use − games-manage + status-manage = 10）；按表实现 */
  assert.equal(G.GROUPS.length, 10);
  assert.deepEqual([...G.SPECIAL_GROUPS], ['wheel', 'sudoers', 'console'], 'v6.5.4 第四节：console 是第三个特殊组');
  assert.equal(G.CONSOLE_GROUP, 'console');
  assert.deepEqual([...G.STYRIGX_FORCED_GROUPS], ['console'], 'v6.5.4 第 5a 条：代码强制');
  assert.equal(G.USE_GROUPS, undefined, 'v6.5.5 第 29 条：use 组删除');
  assert.equal(G.useGroupOf, undefined);
  assert.equal(G.isTemporary, undefined, '临时用户删除');
  assert.deepEqual([...G.PRODUCT_MANAGE_GROUPS], ['music-manage', 'curio-manage', 'daymark-manage', 'status-manage', 'ai-manage', 'book-manage'], 'status-manage 新增；games-manage 不进表（D1）');
  assert.deepEqual([...G.MANAGE_GROUPS], [...G.PRODUCT_MANAGE_GROUPS, 'site-manage']);
  assert.deepEqual(Object.keys(G.ACCESS).sort(), ['PUBLIC', 'ROOT'], 'webmaster 档（v6.5.4 第 28 条）、user 档（v6.5.5 第 38 条）删除');
  assert.ok(!G.ACCESS_LEVELS.includes('webmaster') && !G.ACCESS_LEVELS.includes('user'));
  assert.equal(G.PRIVILEGED_GROUPS, undefined, '旧名 PRIVILEGED_GROUPS 改名 SPECIAL_GROUPS');
  assert.equal(G.WRITE_GROUPS, undefined, '旧名 WRITE_GROUPS 改名 MANAGE_GROUPS');
  assert.equal(G.STYRIGX_DEFAULT_GROUPS, G.GROUPS, 'STYRIGX_DEFAULT_GROUPS = GROUPS');
  assert.ok(Object.isFrozen(G.GROUPS) && Object.isFrozen(G.ACCESS_LEVELS));
  for (const v of Object.values(G.ACCESS)) assert.ok(!G.GROUPS.includes(v), v + ' 不许是组名');
  assert.ok(!G.GROUPS.includes('delete'), '删除不做组');
});

test('permits：public / 访客 / root / 组；旧组名（*-use、games-manage）与 user 档不认（fail closed）', () => {
  for (const id of [null, undefined, styrigx, alice, root]) assert.equal(G.permits(id, 'public'), true);
  for (const lv of ['root', 'ai-manage', 'wheel']) assert.equal(G.permits(null, lv), false, '访客 ' + lv);
  assert.equal(G.permits({ uid: '1000', groups: ['ai-manage'] }, 'ai-manage'), false, 'uid 不是整数 = 不是身份');
  assert.equal(G.permits(nobody, 'music-manage'), false);
  for (const old of ['user', 'music-use', 'curio-use', 'daymark-use', 'status-use', 'ai-use', 'book-use', 'games-use', 'games-manage']) {
    for (const id of [styrigx, root, alice, null]) assert.equal(G.permits(id, old), false, '旧档 / 旧组名 ' + old + ' 谁都拒（root 也拒：第 0 步先于 root）');
  }
  assert.equal(G.permits({ ...styrigx, groups: ['music-use'] }, 'music-manage'), false, '身上的旧 music-use 不给 music-manage');
  for (const g of G.GROUPS) assert.equal(G.permits(styrigx, g), true, 'styrigx ' + g);
  assert.equal(G.permits(styrigx, 'root'), false, 'styrigx 不是 root（要 su / sudo）');
  for (const id of [styrigx, root, alice, null]) assert.equal(G.permits(id, 'webmaster'), false, 'webmaster 已不是档');
  assert.equal(G.permits({ ...styrigx, groups: ['console'] }, 'site-manage'), false, '只有 console 的 styrigx 改不了站点设置');
  assert.equal(G.permits({ ...styrigx, groups: ['console'] }, 'console'), true);
  for (const lv of G.ACCESS_LEVELS) assert.equal(G.permits(root, lv), true, 'root ' + lv);
  for (const bad of ['entry', 'music', 'admin', '', 'ROOT', 'curio.write', 'listen', 'ai', 'status', 'curio-write', 'daymark-write']) assert.equal(G.permits(root, bad), false, '不认识的档 ' + bad);
});

test('permits 的权限变量（v6.5.5 第 30、34、36 条）：开 = 按档；关 = 只有变量所在组的成员；root 放行；救援先判；不认识的组拒', () => {
  const on = { switch: { group: 'music-manage', on: true } };
  const off = { switch: { group: 'music-manage', on: false } };
  const member = { uid: 1000, name: 'styrigx', groups: ['console', 'music-manage'], rescue: false };
  for (const id of [null, alice, nobody, member, root]) assert.equal(G.permits(id, 'public', on), true, '开：谁都能用 ' + (id && id.name));
  for (const id of [null, alice, nobody, { ...member, groups: ['curio-manage'] }]) assert.equal(G.permits(id, 'public', off), false, '关：非成员拒 ' + (id && id.name));
  assert.equal(G.permits({ ...member, groups: ['music-use'] }, 'public', off), false, '旧 music-use 不算成员');
  assert.equal(G.permits(member, 'public', off), true, '关：成员照常');
  assert.equal(G.permits(root, 'public', off), true, 'root 第 2 步放行');
  assert.equal(G.permits(rescue, 'public', off), false, '救援先判');
  assert.equal(G.permits(member, 'public', { switch: { group: 'site-manage', on: false } }), false, '变量只挂在产品 manage 组上');
  assert.equal(G.permits(styrigx, 'public', { switch: { group: 'site-manage', on: false } }), false);
  assert.equal(G.permits(member, 'public', { switch: { group: 'music-manage' } }), true, 'on 缺 = 关：成员照常');
  assert.equal(G.permits(null, 'public', { switch: { group: 'music-manage' } }), false, 'on 缺 = 关（fail closed）');
  assert.equal(G.permits(null, 'curio-manage', on), false, '开了也还要过档');
});

test('救援会话：只放 rescue 路由；不是 rescue 的路由一律拒绝（即使 root 档）', () => {
  assert.equal(G.permits(rescue, 'root'), false);
  assert.equal(G.permits(rescue, 'curio-manage'), false);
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

test('canJoinGroup（v6.5.5 第 38 条）：不认识的组（含旧 *-use、games-manage）拒；root 不进组；其余都行（没有普通用户 / 临时用户那支了）', () => {
  const webmaster = { uid: 1000 };
  for (const g of G.GROUPS) assert.deepEqual(G.canJoinGroup(webmaster, g), { ok: true }, g);
  assert.deepEqual(G.canJoinGroup({ uid: 0 }, 'wheel'), { ok: false, reason: 'root' });
  assert.deepEqual(G.canJoinGroup(webmaster, 'admin'), { ok: false, reason: 'unknown-group' });
  assert.deepEqual(G.canJoinGroup(webmaster, 'root'), { ok: false, reason: 'unknown-group' });
  for (const old of ['listen', 'ai', 'status', 'curio-write', 'daymark-write', 'music-use', 'ai-use', 'status-use', 'book-use', 'games-manage', 'games-use']) {
    assert.deepEqual(G.canJoinGroup(webmaster, old), { ok: false, reason: 'unknown-group' }, '旧组名不再认 ' + old);
  }
});

test('组的写法：两类不重叠、拼起来正好等于 GROUPS；产品组都是 <产品>-manage；PRODUCTS 由产品 manage 组推出', () => {
  const all = [...G.SPECIAL_GROUPS, ...G.MANAGE_GROUPS];
  assert.deepEqual(all, [...G.GROUPS]);
  assert.equal(new Set(all).size, all.length, '不重叠');
  for (const g of G.GROUPS) assert.ok(G.SPECIAL_GROUPS.includes(g) || G.PRODUCT_GROUP_RE.test(g), g);
  for (const g of G.MANAGE_GROUPS) assert.match(g, /-manage$/);
  assert.ok(!G.PRODUCT_GROUP_RE.test('music-use'), '产品组的写法里没有 -use');
  assert.deepEqual([...G.PRODUCTS], ['music', 'curio', 'daymark', 'status', 'ai', 'book']);
  assert.equal(G.manageGroupOf('music'), 'music-manage');
  assert.equal(G.manageGroupOf('ai'), 'ai-manage');
  assert.equal(G.manageGroupOf('status'), 'status-manage', 'v6.5.5：status 有 manage 组了');
  assert.equal(G.manageGroupOf('site'), null, 'site-manage 不是产品组（不设变量）');
  assert.equal(G.manageGroupOf('games'), null, 'games 不进表（D1）');
  assert.equal(G.isGuardedGroup, undefined, '随普通用户删除');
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
