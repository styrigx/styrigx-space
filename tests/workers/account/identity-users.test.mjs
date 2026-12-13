/**
 * v6 用户的期限、组与 epoch（space/workers/account/src/users/users.js）：
 * - 自己改凭据：epoch +1，当前会话续命（快照刷新，admit 仍有效），别的会话作废并删行
 * - root 替人重置：epoch +1，该用户会话全部作废（含别人会话里压着的这一层）
 * - 加组 / 删组：epoch +1、会话全部作废；没变化不动 epoch；不认识的组（含旧 *-use）、root 拒
 * - v6.5.5 第 38 条：期限（useradd -e / usermod -e）与到期删除随临时用户删除——expiryFromDate、setUserExpiry、deleteUserRows 都没了
 * - 每次变更一个 batch：+1 与作废要么都成要么都不成
 *
 * 运行：node --test tests/workers/account/identity-users.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { users as U, idSession as S, identityEnv, seedBase, seedUser, seedSession, pushRoot, NOW, DAY, all } from './_identity.mjs';

const epoch = (env, uid) => all(env, 'SELECT epoch FROM account_users WHERE uid = ?', uid)[0].epoch;
const sessions = (env, uid) => all(env, 'SELECT id FROM account_sessions WHERE uid = ? ORDER BY id', uid).map((r) => r.id);

test('v6.5.5 第 38 条：期限与删用户的函数随普通用户 / 临时用户删除', () => {
  for (const gone of ['expiryFromDate', 'SHANGHAI_OFFSET_MS', 'setUserExpiry', 'deleteUserRows']) assert.equal(gone in U, false, gone);
});

test('isUserActive', () => {
  assert.equal(U.isUserActive({ uid: 1, name: 'a', avatar: '', expiresAt: 0, epoch: 0, disabled: false }, NOW), true);
  assert.equal(U.isUserActive({ uid: 1, name: 'a', avatar: '', expiresAt: NOW, epoch: 0, disabled: false }, NOW), false);
  assert.equal(U.isUserActive({ uid: 1, name: 'a', avatar: '', expiresAt: 0, epoch: 0, disabled: true }, NOW), false);
  assert.equal(U.isUserActive(null, NOW), false);
});

test('自己改凭据：epoch +1，当前会话续命，其他会话（含它们压着的层）删掉', async () => {
  const env = identityEnv();
  seedBase(env);
  const mine = await seedSession(env, { uid: 1000 });
  const other = await seedSession(env, { uid: 1000 });
  pushRoot(env, other.id);
  const e = await U.credentialsChanged(env, 1000, { sessionId: mine.id });
  assert.equal(e, 1);
  assert.deepEqual(sessions(env, 1000), [mine.id]);
  assert.equal(all(env, 'SELECT COUNT(*) AS n FROM account_session_stack')[0].n, 0);
  const a = await S.admitSession(env, mine.token, NOW);
  assert.equal(a.ok, true, '当前会话仍有效');
  assert.equal((await S.admitSession(env, other.token, NOW)).ok, false);
});

test('root 自己在 su 层里改 root 密码：root 层续命，root 别处压着的层作废', async () => {
  const env = identityEnv();
  seedBase(env);
  const mine = await seedSession(env, { uid: 1000 });
  pushRoot(env, mine.id);
  const other = await seedSession(env, { uid: 1000 });
  pushRoot(env, other.id);
  await U.credentialsChanged(env, 0, { sessionId: mine.id });
  assert.equal((await S.admitSession(env, mine.token, NOW)).identity.uid, 0, '本会话 root 层还在');
  assert.equal((await S.admitSession(env, other.token, NOW)).identity.uid, 1000, '别的会话弹回 styrigx');
  assert.equal(epoch(env, 1000), 0, 'styrigx 不受影响');
});

test('root 替别人重置：epoch +1、该用户会话全部作废', async () => {
  const env = identityEnv();
  seedBase(env);
  const a = await seedSession(env, { uid: 1000 });
  const b = await seedSession(env, { uid: 1000 });
  pushRoot(env, b.id);
  assert.equal(await U.credentialsChanged(env, 1000, {}), 1);
  assert.deepEqual(sessions(env, 1000), []);
  assert.equal(all(env, 'SELECT COUNT(*) AS n FROM account_session_stack')[0].n, 0);
  assert.equal((await S.admitSession(env, a.token, NOW)).ok, false);
  await assert.rejects(() => U.credentialsChanged(env, 4242, {}), /user-missing/);
});

test('加组 / 删组：变了才 +1 并作废会话；不认识的组（含旧 *-use、games-manage）与 root 拒', async () => {
  const env = identityEnv();
  seedBase(env);
  env.D1_ACCOUNT.raw.prepare('DELETE FROM account_user_groups WHERE uid = 1000').run();
  const s = await seedSession(env, { uid: 1000 });
  assert.deepEqual(await U.addToGroup(env, 1000, 'music-manage', NOW), { ok: true, changed: true });
  assert.equal(epoch(env, 1000), 1);
  assert.deepEqual(sessions(env, 1000), [], '组变了 → 会话作废');
  assert.equal((await S.admitSession(env, s.token, NOW)).ok, false);
  assert.deepEqual(await U.addToGroup(env, 1000, 'music-manage', NOW), { ok: true, changed: false });
  assert.equal(epoch(env, 1000), 1, '没变化不动 epoch');
  for (const g of ['music-use', 'ai-use', 'games-manage', 'ai']) assert.deepEqual(await U.addToGroup(env, 1000, g, NOW), { ok: false, reason: 'unknown-group' }, g);
  assert.deepEqual(await U.addToGroup(env, 0, 'wheel', NOW), { ok: false, reason: 'root' });
  assert.deepEqual(await U.addToGroup(env, 4242, 'wheel', NOW), { ok: false, reason: 'no-user' });
  assert.deepEqual(await U.getGroups(env, 1000), ['console', 'music-manage']);
  assert.deepEqual(await U.removeFromGroup(env, 1000, 'music-manage'), { ok: true, changed: true });
  assert.equal(epoch(env, 1000), 2);
  assert.deepEqual(await U.removeFromGroup(env, 1000, 'music-manage'), { ok: true, changed: false });
});

test('原子：batch 里任一句失败，epoch 与会话都不变', async () => {
  const env = identityEnv();
  seedBase(env);
  await seedSession(env, { uid: 1000 });
  env.D1_ACCOUNT.raw.exec("CREATE TRIGGER boom BEFORE DELETE ON account_sessions BEGIN SELECT RAISE(ABORT, 'boom'); END");
  await assert.rejects(() => U.credentialsChanged(env, 1000, {}), /boom/);
  assert.equal(epoch(env, 1000), 0);
  assert.equal(sessions(env, 1000).length, 1);
});
