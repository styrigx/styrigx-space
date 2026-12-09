/**
 * 代理订阅管理 /proxy/api/*（API 契约 A2 起的资源路径，原 POST /api/account/proxy { action }；经 AccountService 命名入口；终端 sub 指令 v3.1）
 * ——只认 v6 会话（root 档）：
 * - 没有 v6 会话 / 不够 root（styrigx）→ 401 common.unauthorized，都不调 PROXY
 * - 门卫通过才调服务绑定 PROXY（styrigx-proxy 的 ProxyAdmin）：路径不认识 404、方法不对 405、参数不对 400 common.bad_params、
 *   没绑 503 common.unavailable、RPC 抛错 / 回的不是对象 502 common.upstream
 * - 回答一律是信封（SGX-API-001 §4）：成功 data = ProxyAdmin 的回答去掉 ok；失败 ProxyAdmin 回的 error 就是登记码（API 契约 A5），
 *   其余字段原样进 detail；本层自己的参数检查回 common.bad_params + detail.field
 * 运行：node --test tests/workers/account/api-proxy.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serviceCall } from './_auth.mjs';
import { makeAccountD1 } from './_d1.mjs';

const SRC = new URL('../../../space/workers/account/src/', import.meta.url).pathname;
const { _resetSecretCache } = await import(SRC + 'secrets.js');
const { makePasswordRecord } = await import(SRC + 'identity/password.js');
const ORIGIN = 'https://styrigx.com';
const PEP = 'pepper-account-test';
const PW = { root: 'root-pass-01', styrigx: 'sty-pass-01' };
let ipN = 0;

function fakeProxy() {
  const calls = [];
  const rec = (name, ret) => async (...args) => { calls.push([name, ...args]); return typeof ret === 'function' ? ret(...args) : ret; };
  return {
    calls,
    listSources: rec('listSources', { ok: true, sources: [] }),
    updateKey: rec('updateKey', (k) => (k.startsWith('age1pq1') ? { ok: false, error: 'proxy.key_unsupported' } : { ok: true })),
    getToken: rec('getToken', { ok: true, token: 'S'.repeat(43) }),
    rotateToken: rec('rotateToken', { ok: true, token: 'T'.repeat(43) }),
    createSources: rec('createSources', { ok: false, error: 'proxy.fetch_failed', reason: 'status', kept: true, oldHost: 'a.example.com', host: 'sub.example.com' }),
    uploadSources: rec('uploadSources', { ok: true, nodes: 1 }),
    updateSources: rec('updateSources', { ok: true }),
    deleteSources: rec('deleteSources', { ok: false, error: 'common.not_found' }),
    refreshSources: rec('refreshSources', { ok: false, error: 'proxy.source_disabled' }),
    listNodes: rec('listNodes', { ok: true, names: [] }),
    listMaps: rec('listMaps', { ok: true, flags: [], drop: [] }),
    createMaps: rec('createMaps', { ok: false, error: 'proxy.limit_reached', limit: 50 }),
    deleteMaps: rec('deleteMaps', { ok: true, word: 'x' }),
    getFp: rec('getFp', { ok: true, fp: 'chrome' }),
    updateFp: rec('updateFp', { ok: false, error: 'common.bad_params', field: 'value' }),
  };
}
/** 库里两个用户（root、styrigx，都有密码）；token(env, 'root') = styrigx 登录后 su root 的会话，token(env, 'styrigx') = 只有 styrigx */
async function makeEnv(proxy = fakeProxy()) {
  _resetSecretCache();
  const env = { SGX_ENV: 'production', SGX_RP_ID: 'styrigx.com', SGX_ORIGIN: ORIGIN, SGX_ACCOUNT_PASSWORD_PEPPER: PEP, D1_ACCOUNT: makeAccountD1(), PROXY: proxy };
  const raw = env.D1_ACCOUNT.raw;
  for (const [uid, name, groups] of [[0, 'root', []], [1000, 'styrigx', ['wheel', 'sudoers']]]) {
    raw.prepare("INSERT INTO account_users (uid, name, avatar, expires_at, epoch, disabled, created_at) VALUES (?, ?, '', 0, 0, 0, 1)").run(uid, name);
    for (const g of groups) raw.prepare('INSERT INTO account_user_groups (uid, grp, added_at) VALUES (?, ?, 1)').run(uid, g);
    raw.prepare("INSERT INTO account_user_password (uid, record, pepper_id, must_change, expires_at) VALUES (?, ?, 'account', 0, 0)").run(uid, JSON.stringify(await makePasswordRecord(PW[name], PEP)));
  }
  const sty = await identity(env, { action: 'su', user: 'styrigx', password: PW.styrigx });
  const rt = await identity(env, { action: 'su', user: 'styrigx', password: PW.styrigx });
  await identity(env, { action: 'su', user: 'root', password: PW.root }, rt);
  return { proxy, env, ROOT: 'sgx-session=' + rt, STY: 'sgx-session=' + sty };
}
async function identity(env, body, token) {
  const headers = { Origin: ORIGIN, 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.' + (++ipN % 250) };
  if (token) headers.Cookie = 'sgx-session=' + token;
  const res = await serviceCall(new Request(ORIGIN + '/api/identity', { method: 'POST', headers, body: JSON.stringify(body) }), env);
  assert.equal(res.status, 200, JSON.stringify(body));
  const c = res.headers.getSetCookie().find((x) => x.startsWith('sgx-session='));
  return token || c.split(';')[0].slice('sgx-session='.length);
}
/** 调一条管理接口（API 契约 A2 的资源路径 /proxy/api/…）；回 { status, body（原样信封） } */
async function call(ctx, method, path, body, cookie = ctx.ROOT) {
  const headers = { Origin: ORIGIN };
  if (cookie) headers.Cookie = cookie;
  const init = { method, headers };
  if (body !== undefined) { headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
  const res = await serviceCall(new Request(ORIGIN + '/proxy/api' + path, init), ctx.env);
  let json = null;
  try { json = await res.json(); } catch (e) {}
  return { status: res.status, body: json };
}

test('门卫：没有 v6 会话 401；styrigx（不是 root）401；都不调 PROXY', async () => {
  const ctx = await makeEnv(); const { proxy } = ctx;
  assert.equal((await call(ctx, 'GET', '/sources', undefined, '')).status, 401);
  assert.equal((await call(ctx, 'GET', '/sources', undefined, 'sgx-account-session=a.b.c')).status, 401, '旧账号会话 cookie 不算');
  const sty = await call(ctx, 'GET', '/sources', undefined, ctx.STY);
  assert.deepEqual([sty.status, sty.body], [401, { ok: false, error: { code: 'common.unauthorized' } }], 'styrigx 不是 root');
  assert.equal((await call(ctx, 'DELETE', '/sources/F', undefined, ctx.STY)).status, 401);
  assert.deepEqual(proxy.calls, []);
});

test('root：各资源路径转给对应的 ProxyAdmin 方法（名字一一对应），成功回信封 data（去掉 ok）', async () => {
  const ctx = await makeEnv(); const { proxy } = ctx;
  for (const [method, path, body, name] of [
    ['GET', '/sources', undefined, 'listSources'],
    ['POST', '/sources/F/upload', { text: 'proxies: []' }, 'uploadSources'],
    ['PATCH', '/sources/F', { name: 'G' }, 'updateSources'],
    ['PATCH', '/sources/F', { enabled: true }, 'updateSources'],
    ['PATCH', '/sources/F', { enabled: false }, 'updateSources'],
    ['GET', '/sources/F/nodes', undefined, 'listNodes'],
    ['GET', '/maps', undefined, 'listMaps'],
    ['DELETE', '/maps/x', undefined, 'deleteMaps'],
    ['GET', '/fp', undefined, 'getFp'],
  ]) {
    const r = await call(ctx, method, path, body);
    assert.equal(r.status, 200, method + ' ' + path);
    assert.equal(r.body.ok, true);
    assert.equal(proxy.calls.at(-1)[0], name);
  }
  assert.deepEqual((await call(ctx, 'GET', '/sources')).body, { ok: true, data: { sources: [] } });
  assert.deepEqual(proxy.calls.filter((c) => c[0] === 'updateSources').map((c) => c.slice(1)), [['F', { name: 'G' }], ['F', { enabled: true }], ['F', { enabled: false }]]);
  assert.deepEqual(proxy.calls.find((c) => c[0] === 'uploadSources').slice(1), ['F', 'proxies: []']);
  /* 路径参数按一段解码 */
  await call(ctx, 'PATCH', '/sources/' + encodeURIComponent('机场 A'), { enabled: true });
  assert.deepEqual(proxy.calls.at(-1), ['updateSources', '机场 A', { enabled: true }]);
});

test('ProxyAdmin 回的登记码原样成信封，其余字段进 detail（API 契约 A5）', async () => {
  const ctx = await makeEnv(); const { proxy } = ctx;
  const rm = await call(ctx, 'DELETE', '/sources/Nope');
  assert.deepEqual([rm.status, rm.body], [404, { ok: false, error: { code: 'common.not_found' } }]);
  const add = await call(ctx, 'POST', '/sources', { name: 'Linkcube', url: 'https://sub.example.com/x' });
  assert.deepEqual([add.status, add.body], [502, { ok: false, error: { code: 'proxy.fetch_failed', detail: { reason: 'status', kept: true, oldHost: 'a.example.com', host: 'sub.example.com' } } }]);
  assert.deepEqual(proxy.calls.find((c) => c[0] === 'createSources').slice(1), ['Linkcube', 'https://sub.example.com/x']);
  const up = await call(ctx, 'POST', '/sources/A/refresh');
  assert.deepEqual([up.status, up.body], [409, { ok: false, error: { code: 'proxy.source_disabled' } }]);
  const map = await call(ctx, 'POST', '/maps', { word: 'x' });
  assert.deepEqual([map.status, map.body], [409, { ok: false, error: { code: 'proxy.limit_reached', detail: { limit: 50 } } }]);
  assert.deepEqual(proxy.calls.find((c) => c[0] === 'createMaps').slice(1), ['x', undefined]);
  const fp = await call(ctx, 'PUT', '/fp', { value: 'opera' });
  assert.deepEqual([fp.status, fp.body], [400, { ok: false, error: { code: 'common.bad_params', detail: { field: 'value' } } }]);
});

test('token / rotate 回令牌和下载地址前缀；PUT key 转给 updateKey，拒绝 → 400 proxy.key_unsupported', async () => {
  const ctx = await makeEnv(); const { proxy } = ctx;
  const sh = await call(ctx, 'GET', '/token');
  assert.deepEqual([sh.status, sh.body], [200, { ok: true, data: { token: 'S'.repeat(43), base: 'https://proxy.styrigx.com/s/' } }]);
  const tk = await call(ctx, 'POST', '/token/rotate');
  assert.deepEqual([tk.status, tk.body], [200, { ok: true, data: { token: 'T'.repeat(43), base: 'https://proxy.styrigx.com/s/' } }]);
  assert.deepEqual(proxy.calls.map((c) => c[0]), ['getToken', 'rotateToken']);
  assert.equal((await call(ctx, 'PUT', '/key', { pubkey: 'age1abc' })).status, 200);
  const pq = await call(ctx, 'PUT', '/key', { pubkey: 'age1pq1abc' });
  assert.deepEqual([pq.status, pq.body], [400, { ok: false, error: { code: 'proxy.key_unsupported' } }]);
});

test('路由与参数：表里没有的方法 + 路径 401；缺参数 400 common.bad_params；没绑 PROXY 503；RPC 抛错 / 回的不是对象 502 upstream', async () => {
  const ctx = await makeEnv();
  /* 访问表里没有的「方法 + 路径」在纵深门就 401（fail closed，同网关），到不了路由表 */
  for (const [m, p] of [['POST', '/nuke'], ['DELETE', '/sources'], ['GET', '/sources/F/upload'], ['GET', '/sources/F/nodes/x'], ['POST', '/key'], ['POST', '/fp'], ['GET', '/mappings']]) {
    assert.equal((await call(ctx, m, p, m === 'GET' ? undefined : {})).status, 401, m + ' ' + p);
  }
  for (const [method, path, body, field] of [['POST', '/sources', { name: 'A' }, 'url'], ['POST', '/sources', { url: 'https://x.example.com/' }, 'name'],
    ['POST', '/sources/A/upload', {}, 'text'], ['PATCH', '/sources/A', {}, 'name'], ['PATCH', '/sources/A', { name: 'B', enabled: true }, 'enabled'],
    ['PATCH', '/sources/A', { enabled: 'yes' }, 'enabled'], ['PUT', '/key', {}, 'pubkey'], ['POST', '/maps', { word: 'x', code: 'TOOLONG' }, 'code'],
    ['POST', '/maps', {}, 'word'], ['PUT', '/fp', {}, 'value']]) {
    const r = await call(ctx, method, path, body);
    assert.deepEqual([r.status, r.body], [400, { ok: false, error: { code: 'common.bad_params', detail: { field } } }], method + ' ' + path + ' ' + JSON.stringify(body));
  }
  const bad = await call(ctx, 'POST', '/sources', '[1]');
  assert.equal(bad.status, 400);
  const bare = await makeEnv();
  delete bare.env.PROXY;
  const r = await call(bare, 'GET', '/sources');
  assert.deepEqual([r.status, r.body.error.code], [503, 'common.unavailable']);
  const boom = await makeEnv({ ...fakeProxy(), listSources: async () => { throw new Error('rpc'); } });
  const r2 = await call(boom, 'GET', '/sources');
  assert.deepEqual([r2.status, r2.body.error.code], [502, 'common.upstream']);
  const odd = await makeEnv({ ...fakeProxy(), listSources: async () => null });
  const r3 = await call(odd, 'GET', '/sources');
  assert.deepEqual([r3.status, r3.body.error.code], [502, 'common.upstream']);
});

test('写请求要同源：跨源 403 common.origin_denied，不调 PROXY', async () => {
  const ctx = await makeEnv(); const { proxy } = ctx;
  const res = await serviceCall(new Request(ORIGIN + '/proxy/api/sources/F', { method: 'DELETE', headers: { Origin: 'https://evil.example', Cookie: ctx.ROOT } }), ctx.env);
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { ok: false, error: { code: 'common.origin_denied' } });
  assert.deepEqual(proxy.calls, []);
});
