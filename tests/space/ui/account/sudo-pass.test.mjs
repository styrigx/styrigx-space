/**
 * GUI 通行密钥单次票（account/identity/sudo-pass.js，v6.5.5 第 17 条；前后台分离 v1.4 §十二第 8、9 条）：
 * root 不领票、非 sudoers / 访客 / 网络错直接拒、只认通行密钥（取消 = { cancelled }，什么都不发）、票只绑 {method, path}、installSudoPass 只挂一次。
 * 运行：node --test tests/space/ui/account/sudo-pass.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const SRC = 'space/web/assets/common/js/frame/account/identity/sudo-pass.js';
const { sudoPass, installSudoPass, SUDO_HEADER } = await import(join(ROOT, SRC));

/** 替身：记下每一次 post / passkeyProof */
function deps(user, opts) {
  const o = opts || {};
  const calls = { post: [], proof: [] };
  return {
    calls,
    d: {
      whoami: async () => user,
      hasPasskey: () => o.hasPasskey !== false,
      passkeyProof: async (a) => { calls.proof.push(a); if (o.proofErr) throw o.proofErr; return { cid: 'c1', credential: { id: 'k' } }; },
      post: async (a, f) => { calls.post.push([a, f]); return o.grant || { s: 200, j: { ok: true, ticket: 'T-1' } }; },
    },
  };
}

test('root → 空串，不弹通行密钥、不领票', async () => {
  const { d, calls } = deps({ root: true, sudoers: false });
  assert.equal(await sudoPass({ method: 'get', path: '/curio/api/links/export' }, d), '');
  assert.deepEqual(calls, { post: [], proof: [] });
});

test('sudoers → sudo-challenge 断言后 sudo-grant {command:{method 大写, path}, cid, credential}，回票', async () => {
  const { d, calls } = deps({ root: false, sudoers: true });
  const t = await sudoPass({ method: 'post', path: '/curio/api/links/import' }, d);
  assert.equal(t, 'T-1');
  assert.deepEqual(calls.proof, ['sudo-challenge']);
  assert.equal(calls.post.length, 1, '只领一次票');
  assert.deepEqual(calls.post[0], ['sudo-grant', { command: { method: 'POST', path: '/curio/api/links/import' }, cid: 'c1', credential: { id: 'k' } }]);
});

test('非 sudoers → common.forbidden；访客 → common.unauthorized；网络错 → common.unavailable；都不弹通行密钥', async () => {
  for (const [user, code] of [[{ root: false, sudoers: false }, 'common.forbidden'], [null, 'common.unauthorized'], [undefined, 'common.unavailable']]) {
    const { d, calls } = deps(user);
    await assert.rejects(sudoPass({ method: 'GET', path: '/x' }, d), (e) => e.code === code);
    assert.deepEqual(calls, { post: [], proof: [] }, String(code));
  }
});

test('取消通行密钥 → { cancelled: true }，sudo-grant 不发（不退回密码或终端）', async () => {
  const { d, calls } = deps({ sudoers: true }, { proofErr: { cancelled: true } });
  await assert.rejects(sudoPass({ method: 'GET', path: '/x' }, d), (e) => e.cancelled === true && !e.code);
  assert.deepEqual(calls.post, []);
});

test('断言失败 → account.passkey_unverified；设备没有通行密钥 → { unavailable }；两者都不领票', async () => {
  let r = deps({ sudoers: true }, { proofErr: { message: '' } });
  await assert.rejects(sudoPass({ method: 'GET', path: '/x' }, r.d), (e) => e.code === 'account.passkey_unverified');
  assert.deepEqual(r.calls.post, []);
  r = deps({ sudoers: true }, { hasPasskey: false });
  await assert.rejects(sudoPass({ method: 'GET', path: '/x' }, r.d), (e) => e.unavailable === true);
  assert.deepEqual(r.calls, { post: [], proof: [] });
});

test('sudo-grant 拒了 → 透出账号 Worker 的错误码；没票 → common.unavailable', async () => {
  let r = deps({ sudoers: true }, { grant: { s: 403, j: { ok: false, error: 'account.bad_credentials' } } });
  await assert.rejects(sudoPass({ method: 'GET', path: '/x' }, r.d), (e) => e.code === 'account.bad_credentials');
  r = deps({ sudoers: true }, { grant: { s: 200, j: { ok: true } } });
  await assert.rejects(sudoPass({ method: 'GET', path: '/x' }, r.d), (e) => e.code === 'common.unavailable');
});

test('缺 method / path → common.bad_params，连 whoami 都不问', async () => {
  let asked = 0;
  const d = { whoami: async () => { asked++; return { root: true }; } };
  await assert.rejects(sudoPass({ method: 'GET' }, d), (e) => e.code === 'common.bad_params');
  await assert.rejects(sudoPass(null, d), (e) => e.code === 'common.bad_params');
  assert.equal(asked, 0);
});

test('installSudoPass：挂 window.SgxSudoPass {ticket, HEADER}，冻结，重复调用不重挂', () => {
  const win = {};
  installSudoPass(win);
  const first = win.SgxSudoPass;
  assert.equal(typeof first.ticket, 'function');
  assert.equal(first.HEADER, SUDO_HEADER);
  assert.equal(SUDO_HEADER, 'X-Sgx-Sudo');
  assert.ok(Object.isFrozen(first));
  installSudoPass(win);
  assert.equal(win.SgxSudoPass, first);
  installSudoPass(null);
});

test('源码：票不打印、不存（没有 console.log / localStorage / sessionStorage）；只 import 本组', () => {
  const s = readFileSync(join(ROOT, SRC), 'utf8');
  assert.doesNotMatch(s, /console\.log|localStorage|sessionStorage/);
  const imports = [...s.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(imports.sort(), ['./api.js', './whoami.js']);
});
