/**
 * v6 路由全量盘点（space/workers/account/src/access/route-access.js ROUTE_ACCESS）：
 * - 全量：网关 API_ROUTES / 转发表、账号 API_ROUTES / 头像、奇趣、日刻、代理订阅的每个「方法 + 路径」都在表里，表里每一行都有处理函数
 *   （新加接口不进表 → 这里红；删接口不删表 → 这里也红）
 * - 只经服务绑定的入口（ai、status）不进表，列在 SERVICE_ONLY
 * - 多 action 接口：源码里出现的 action / op 都在表的 actions 里
 * - 档都合法；删除两级：del:'item' 只在写组或更低的档上，del:'bulk' 只属 root；原来要 reauth 的操作是 root
 * - 默认拒绝：不在表里 → null；主站 /s/ 一段（分享短链，v6 P4 删）不在表里，代理主机两段 = 订阅；多一段 / 换方法 / 编码都对不上
 * - 摘要快照：各档条数（改表时这里跟着改，评审一眼看见）
 *
 * 运行：node --test tests/workers/account/identity-route-access.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { routeAccess as RA, groups as G } from './_identity.mjs';

const REPO = new URL('../../../', import.meta.url).pathname;
const W = REPO + 'space/workers/';
const gw = await import(W + 'janus/src/router.js');
const acc = await import(W + 'account/src/router.js');
const curio = await import(W + 'atlas/src/curio/routes.js');
const music = await import(W + 'atlas/src/music/routes.js');
const games = await import(W + 'atlas/src/games/routes.js');
const book = await import(W + 'atlas/src/book/routes.js');
const daymark = await import(W + 'atlas/src/daymark/routes.js');
const proxy = await import(W + 'proxy/src/router.js');
const ai = await import(W + 'ai/src/router.js');

const METHODS = ['Get', 'Post', 'Put', 'Delete', 'Head', 'Patch', 'Options'];
/** 模块显式导出的方法（onRequest<Method>） @param {Record<string, any>} mod */
const methodsOf = (mod) => METHODS.filter((m) => typeof mod['onRequest' + m] === 'function').map((m) => m.toUpperCase());

/** 所有「有处理函数」的 主机 + 方法 + 路径（主站路径都是公开地址） */
function handled() {
  /** @type {Array<{host:string, path:string, methods:string[], generic:boolean, file:string}>} */
  const out = [];
  const add = (path, mod, file, host = RA.MAIN_HOST) => out.push({ host, path, methods: methodsOf(mod), generic: typeof mod.onRequest === 'function', file });
  for (const [p, mod] of gw.API_ROUTES) add(p, mod, 'janus/src/http' + p.slice(4) + '.js');
  for (const [p, mod] of acc.API_ROUTES) add(p, mod, 'account/src/http/' + (p.startsWith('/proxy/api/') ? 'proxy' : p.startsWith('/api/devices') ? 'devices' : p.slice(5)) + '.js');
  out.push({ host: RA.MAIN_HOST, path: '/avatar/:file', methods: ['GET'], generic: false, file: 'account/src/http/avatar-file.js' });
  for (const [p, mod] of curio.API_ROUTES) add('/curio' + p, mod, 'atlas/src/curio/api' + p.slice(4) + '.js');
  /* 音乐：/music/api/*（atlas/src/music/routes.js，handler 在 music/api/；路径按 API 契约 A4 music） */
  for (const [p, mod] of music.API_ROUTES) add('/music' + p, mod, 'atlas/src/music/api' + p.slice(4).replace(/:(\w+)/g, '[$1]') + '.js');
  for (const [p, mod] of daymark.API_ROUTES) add('/daymark' + p, mod, 'atlas/src/daymark/api' + p.slice(4).replace(/:(\w+)/g, '[$1]') + '.js');
  /* 游戏：/games/api/*（奇趣重组 PR 1；atlas/src/games/routes.js，handler 在 games/api/，复用奇趣的数据层与照片规则） */
  for (const [p, mod] of games.API_ROUTES) add('/games' + p, mod, 'atlas/src/games/api' + p.slice(4) + '.js');
  /* 书库：/book/api/*（atlas/src/book/routes.js，handler 在 book/api/） */
  for (const [p, mod] of book.API_ROUTES) add('/book' + p, mod, 'atlas/src/book/api' + p.slice(4).replace(/:(\w+)/g, '[$1]') + '.js');
  return out;
}

test('全量：每个处理函数的方法都在表里；表里主站的每一行都有处理函数', () => {
  const h = handled();
  const rules = RA.ROUTE_ACCESS.filter((r) => r.host === RA.MAIN_HOST);
  for (const x of h) {
    const listed = rules.filter((r) => r.path === x.path).map((r) => r.method);
    for (const m of x.methods) assert.ok(listed.includes(m), '漏了 ' + m + ' ' + x.path);
    if (!x.methods.length) assert.ok(listed.length > 0, '漏了 ' + x.path + '（只有 onRequest）');
    if (x.path === '/daymark/api/today') assert.deepEqual(listed.sort(), ['GET', 'PUT'], 'A4 daymark：同源，不再有 HEAD / OPTIONS（CORS）');
  }
  for (const r of rules) {
    const x = h.find((y) => y.path === r.path);
    assert.ok(x, '表里有、代码里没有：' + r.method + ' ' + r.path);
    assert.ok(x.methods.includes(r.method) || x.generic, '没有处理函数：' + r.method + ' ' + r.path);
  }
  /* 网关转发表里的前缀都落在账号路由上 */
  for (const f of gw.FORWARDING) assert.ok(rules.some((r) => r.path === f.path || r.path.startsWith(f.path)), '转发前缀 ' + f.path);
});

test('奇趣、日刻：旧访问表（v5）里的每一条在 v6 表里都有', () => {
  for (const r of curio.ROUTE_ACCESS) assert.ok(RA.ruleOf(r.method, '/curio' + r.path), 'curio ' + r.method + ' ' + r.path);
  for (const r of daymark.ROUTE_ACCESS) assert.ok(RA.ruleOf(r.method, '/daymark' + r.path), 'daymark ' + r.method + ' ' + r.path);
  for (const r of music.ROUTE_ACCESS) assert.ok(RA.ruleOf(r.method, '/music' + r.path), 'music ' + r.method + ' ' + r.path);
  for (const r of games.ROUTE_ACCESS) assert.ok(RA.ruleOf(r.method, '/games' + r.path), 'games ' + r.method + ' ' + r.path);
  for (const r of book.ROUTE_ACCESS) assert.ok(RA.ruleOf(r.method, '/book' + r.path), 'book ' + r.method + ' ' + r.path);
  assert.equal(RA.levelOf('POST', '/curio/api/links/import'), 'root', '原来要账号复验的导入 → sudo = root（旧结论的 REAUTH_ROUTES 随 conclusion() 删除）');
});

test('代理主机：订阅两段、规则集、健康检查；ai / status 只经服务绑定，在 SERVICE_ONLY', () => {
  assert.equal(RA.levelOf('GET', '/s/tok123/clash', { host: RA.PROXY_HOST }), 'public');
  assert.equal(RA.levelOf('HEAD', '/s/tok123/clash', { host: RA.PROXY_HOST }), 'public');
  assert.equal(RA.levelOf('GET', '/s/tok123', { host: RA.PROXY_HOST }), null, '代理主机上一段 /s/ 不是订阅');
  assert.equal(RA.levelOf('POST', '/s/tok/clash', { host: RA.PROXY_HOST }), null);
  assert.equal(RA.levelOf('GET', '/meta/geo/geosite/cn.mrs', { host: RA.PROXY_HOST }), 'public');
  for (const p of proxy.ROUTES.keys()) assert.ok(RA.ruleOf('GET', p, { host: PROXY() }), p);
  for (const p of ai.ROUTES.keys()) assert.ok(RA.SERVICE_ONLY.some((s) => s.worker === 'ai' && s.entry.endsWith(' ' + p)), 'ai ' + p);
  assert.ok(RA.SERVICE_ONLY.some((s) => s.worker === 'status' && s.entry === 'GET /summary'));
  assert.equal(RA.levelOf('GET', '/ask'), null, 'ai 的内部路径在主站上对不上表');
});
function PROXY() { return RA.PROXY_HOST; }

test('主站 /s/ 一段（分享短链）v6 P4 删除、不在表里；主站两段不在表里；代理订阅两段保留', () => {
  assert.equal(RA.ruleOf('GET', '/s/AbCdEf0123456789abcdEF'), null);
  assert.equal(RA.ruleOf('HEAD', '/s/AbCdEf0123456789abcdEF'), null);
  assert.equal(RA.ruleOf('GET', '/s/a/b'), null);
  assert.equal(RA.ruleOf('GET', '/s/'), null);
  const sub = RA.ROUTE_ACCESS.filter((r) => r.path === '/s/:token/:source');
  assert.ok(sub.length === 2 && sub.every((r) => r.host === RA.PROXY_HOST && !r.retire), '代理订阅保留');
});

test('默认拒绝与精确匹配', () => {
  assert.equal(RA.levelOf('GET', '/api/nope'), null);
  assert.equal(RA.levelOf('DELETE', '/api/status'), null, '换方法');
  assert.equal(RA.levelOf('GET', '/api/status/x'), null, '多一段');
  assert.equal(RA.levelOf('GET', '/api/%73tatus'), null, '编码');
  assert.equal(RA.levelOf('GET', '/API/status'), null, '大小写');
  assert.equal(RA.levelOf('GET', '/api/status/'), 'status-use', '结尾一个 / 算同一条');
  assert.equal(RA.levelOf('GET', '/avatar/96.webp'), 'public');
  assert.equal(RA.levelOf('GET', '/avatar/a/b'), null);
});

test('action：源码里出现的 action / op 都在表里；没写 action 用路由档；不认识的 action → null', () => {
  const pick = (file) => {
    const src = readFileSync(W + file, 'utf8');
    return new Set([...src.matchAll(/action (?:===|!==) '([a-z0-9-]+)'/g)].map((m) => m[1]));
  };
  /* API 契约 A2：设备会话与代理订阅管理按资源路径拆开，处理函数里不再有 action 分支 */
  for (const f of ['account/src/http/devices.js', 'account/src/http/proxy.js']) assert.deepEqual([...pick(f)], [], f + ' 不再按 action 分支');
  /* API 契约 A4 music：音乐按资源路径拆开（删专辑、合并 / 删歌手各是一条 root 路由），不再有 op 分支 */
  assert.equal(RA.levelOf('DELETE', '/music/api/albums/7'), 'root');
  assert.equal(RA.levelOf('DELETE', '/music/api/tracks/7'), 'music-manage');
  /* M4（音乐 v1.19 十二 M4 第 1 条）：改歌手信息 music-manage（组权限 v1.1 §六，原 curio-write）；合并、删歌手 root（一次性票） */
  assert.equal(RA.levelOf('PATCH', '/music/api/artists/7'), 'music-manage');
  assert.equal(RA.levelOf('POST', '/music/api/artists/7/merge'), 'root');
  assert.equal(RA.levelOf('DELETE', '/music/api/artists/7'), 'root');
  /* 定稿 v5.5 §五 / §七：踢出属后台控制（root，站长 sudo）；v6.5.4 第 27 条：列表由 webmaster 档改挂 site-manage；A2 起各是一条路由 */
  assert.equal(RA.levelOf('GET', '/api/devices'), 'site-manage');
  assert.equal(RA.levelOf('POST', '/api/devices/3/revoke'), 'root');
  assert.equal(RA.levelOf('POST', '/api/devices/revoke'), 'root', '字面路径优先，revoke 不当成 :id');
  assert.equal(RA.ruleOf('POST', '/api/devices/revoke').path, '/api/devices/revoke');
  assert.equal(RA.levelOf('GET', '/api/devices/3'), null);
  assert.equal(RA.levelOf('POST', '/api/devices//revoke'), null, '参数段不能为空');
  assert.equal(RA.ruleOf('POST', '/api/account/devices'), null, 'A2 拆掉');
  assert.equal(RA.ruleOf('POST', '/api/account/proxy'), null, 'A2 拆掉');
  /* 代理订阅管理：/proxy/api/* 全部 root（Gray 2026-11-11），带参数的逐段比对 */
  for (const [m, p] of [['GET', '/proxy/api/sources'], ['POST', '/proxy/api/sources'], ['PATCH', '/proxy/api/sources/jc'], ['DELETE', '/proxy/api/sources/jc'],
    ['POST', '/proxy/api/sources/jc/upload'], ['POST', '/proxy/api/sources/jc/refresh'], ['GET', '/proxy/api/sources/jc/nodes'], ['GET', '/proxy/api/maps'],
    ['POST', '/proxy/api/maps'], ['DELETE', '/proxy/api/maps/%E9%A6%99%E6%B8%AF'], ['GET', '/proxy/api/token'], ['POST', '/proxy/api/token/rotate'],
    ['PUT', '/proxy/api/key'], ['GET', '/proxy/api/fp'], ['PUT', '/proxy/api/fp']]) assert.equal(RA.levelOf(m, p), 'root', m + ' ' + p);
  assert.deepEqual(RA.paramsOf('/proxy/api/sources/:name/nodes', '/proxy/api/sources/jc/nodes/'), { name: 'jc' });
  assert.equal(RA.paramsOf('/proxy/api/sources/:name', '/proxy/api/sources'), null);
});

test('档合法；删除两级；sudo 继任；root 不能从访客直接登录', () => {
  const rank = (lv) => (lv === 'root' ? 2 : 1);
  for (const r of RA.ROUTE_ACCESS) {
    assert.ok(G.ACCESS_LEVELS.includes(r.level), r.path);
    assert.ok(Object.isFrozen(r));
    if (r.del === 'bulk') assert.equal(r.level, 'root', '结构删除只属 root：' + r.method + ' ' + r.path);
    if (r.del === 'item' && r.method === 'DELETE') assert.ok(rank(r.level) === 1, '单条删除归 manage 组：' + r.path);
    assert.ok(typeof r.why === 'string' && r.why.length > 0);
  }
  assert.equal(RA.levelOf('POST', '/curio/api/links/import'), 'root');
  for (const p of ['/api/account/session', '/api/account/reauth', '/api/account/reset', '/api/account/keys', '/api/account/grants']) assert.equal(RA.ruleOf('POST', p), null, p + '（v6 P4 删）');
  assert.equal(RA.levelOf('POST', '/api/identity', { action: 'su' }), 'public', 'su root 的 wheel 要求在接口内（身份命令），不在路由档');
  assert.equal(RA.levelOf('DELETE', '/daymark/api/quotes/abc'), 'daymark-manage');
  assert.equal(RA.levelOf('DELETE', '/daymark/api/collections/abc'), 'root');
  for (const p of ['/curio/api/items', '/curio/api/movies', '/curio/api/photo']) assert.equal(RA.ruleOf('GET', p), null, p + '（奇趣重组 PR 3 删）');
});

test('摘要快照：各档路由数（改表必须改这里）', () => {
  const count = {};
  for (const r of RA.ROUTE_ACCESS) count[r.level] = (count[r.level] || 0) + 1;
  assert.deepEqual(count, { public: 33, 'ai-use': 2, 'status-use': 1, root: 24, 'site-manage': 6, console: 1, 'curio-manage': 9, 'music-manage': 8, 'music-use': 3, 'daymark-manage': 7, 'games-manage': 6, 'book-use': 2, 'book-manage': 9 },
    'P4-3（定稿 v5.5 §五）：avatar PUT / DELETE、prefs POST、devices 由 user 改 webmaster；组权限 v1.1 §六：音乐的 POST music / music-upload 从 curio-write 拆到 music-manage；music 搬家第 2 步加 /music/api/* 7 行、第 4 步删旧 /curio/api/music* 7 行（音乐：public 2、music-manage 2、music-use 3）；奇趣重组 PR 1 加 /games/api/* 5 行（public 2、games-manage 3）；PR 3 删 /curio/api/items、movies、photo 7 行（public 3、curio-manage 4）；书库加 /book/api/* 23 行（public 8、book-use 6、book-manage 9）；API 契约 A2 拆设备会话（webmaster 1 + root 2）与代理订阅管理（root 15），代替原来的两条（webmaster 1、root 1）；API 契约 A4 book 把书库 23 行收成 16 行（public 8 → 5、book-use 6 → 2、book-manage 9 → 9）；A4 daymark 日刻 13 行换成新路径的 13 行（public 6 → 5、daymark-manage 6 → 7、root 1 → 1）；A4 music 音乐 7 行换成资源路径 19 行（public 2 → 5、music-manage 2 → 8、music-use 3 → 3、root 0 → 3）；v6.5.4 第 27、28 条：webmaster 5 + user 1 → site-manage 6，第 5b 条加 console 1（GET /api/console）');
  assert.equal(RA.ROUTE_ACCESS.length, 111, 'v6 P4 删旧入口 20 条（78 → 58），应用授权 /api/account/grants 删除（58 → 57），数字健康 POST / GET /api/wellbeing 删除（57 → 55），music 搬家第 2 步加 /music/api/* 7 行（55 → 62），第 4 步删旧 /curio/api/music* 7 行（62 → 55），奇趣重组 PR 1 加 /games/api/* 5 行（55 → 60），PR 3 删 /curio/api/items、movies、photo 7 行（60 → 53），书库加 /book/api/* 23 行（53 → 76），API 契约 A2 拆 /api/account/devices（1 → 3）与 /api/account/proxy（1 → 15）（76 → 92），A4 book 书库 23 → 16 行（92 → 85），A4 curio 奇趣 6 → 15 行（85 → 94），A4 daymark 日刻 13 行换成新路径的 13 行（94 不变），A4 music 音乐 7 → 19 行（94 → 106），A4 games 游戏 5 → 9 行（106 → 110），v6.5.4 第 5b 条加 GET /api/console（110 → 111）');
  assert.equal(RA.ROUTE_ACCESS.filter((r) => r.decided).length, 29, 'Gray 2026-11-11 定稿的 17 条，P4 删 lock-all-devices 后 16 条，数字健康两条删除后 14 条，奇趣重组 PR 3 删 GET /curio/api/items、movies 后 12 条；A2 拆设备会话（1 → 3）与代理订阅管理（1 → 15）后 28 条；v6.5.4 第 5b 条 GET /api/console 后 29 条');
  assert.equal(RA.ROUTE_ACCESS.filter((r) => 'doubt' in r).length, 0, '不再有存疑');
  assert.equal(RA.levelOf('GET', '/curio/api/links/export'), 'root', '导出含私密 → root（Gray 2026-11-11）');
  assert.equal(RA.levelOf('PUT', '/api/profile'), 'site-manage', 'v6.5.4 第 27 条：名片只有一份，改它要 site-manage（root 由 permits 放行）');
  assert.equal(RA.levelOf('GET', '/api/profile'), 'public', '主页名片公开');
  /* v6.5.4 第 27 条：站点设置（头像、设置读写、设备列表）由 webmaster / user 档改挂 site-manage；第 28 条：表里不再有 webmaster、user 档的行 */
  assert.equal(RA.levelOf('PUT', '/api/avatar'), 'site-manage');
  assert.equal(RA.levelOf('DELETE', '/api/avatar'), 'site-manage');
  assert.equal(RA.levelOf('PUT', '/api/prefs'), 'site-manage', 'A2 起写设置云同步是 PUT（同 profile、avatar）');
  assert.equal(RA.levelOf('POST', '/api/prefs'), null);
  assert.equal(RA.levelOf('GET', '/api/prefs'), 'site-manage', 'v6.5.4 第 27 条（原冲突 C6）：读也挂 site-manage');
  for (const r of RA.ROUTE_ACCESS) for (const l of [r.level].concat(r.actions ? Object.values(r.actions) : [])) assert.ok(l !== 'webmaster' && l !== 'user', r.method + ' ' + r.path + ' ' + l);
});

test('/api/identity（P2）：每个 action 一档；救援白名单 = RESCUE_COMMANDS 对应的 action；rescueOf 只放列出的', () => {
  const lv = (a) => RA.levelOf('POST', '/api/identity', { action: a });
  for (const a of ['whoami', 'su-challenge', 'su', 'exit', 'idle', 'lock']) assert.equal(lv(a), 'public', a);
  /* v6.5.4 第 26 条「本人」：自己的会话与凭据不是档——写 public，selfActions 交给 permits opts.self；passkey-list / add-challenge 也归本人（B5，Gray 2026-12-12 22:32 定） */
  const SELF = ['self-challenge', 'passwd', 'passkey-list', 'passkey-add-challenge', 'passkey-add', 'passkey-delete', 'groups', 'who'];
  for (const a of SELF) {
    assert.equal(lv(a), 'public', a);
    assert.equal(RA.selfOf('POST', '/api/identity', { action: a }), true, a + ' 是本人');
  }
  for (const a of ['whoami', 'su-challenge', 'su', 'exit', 'idle', 'lock', 'rescue', 'sudo', 'sudo-challenge', 'sudo-grant', 'useradd', 'userdel', 'usermod', 'passwd-user']) {
    assert.equal(RA.selfOf('POST', '/api/identity', { action: a }), false, a + ' 不是本人（whoami 仍 public：访客要拿到 user:null）');
  }
  assert.equal(RA.selfOf('POST', '/api/identity'), false, '没给 action 不算');
  assert.equal(RA.selfOf('GET', '/api/console'), false);
  assert.deepEqual([...RA.ROUTE_ACCESS.find((r) => r.path === '/api/identity').selfActions], SELF);
  for (const a of ['sudo', 'sudo-challenge']) assert.equal(lv(a), 'sudoers', a);
  for (const a of ['useradd', 'userdel', 'usermod', 'passwd-user']) assert.equal(lv(a), 'root', a);
  assert.equal(lv('recovery-key'), null, '不认识的 action 拒绝');
  const rescue = RA.ROUTE_ACCESS.find((r) => r.path === '/api/identity').rescueActions;
  const cmdOf = (a) => a.split('-')[0];
  assert.deepEqual([...new Set(rescue.map(cmdOf))].sort(), [...G.RESCUE_COMMANDS].sort(), '救援白名单 = passwd、passkey、whoami、groups、exit、lock');
  for (const a of rescue) assert.equal(RA.rescueOf('POST', '/api/identity', { action: a }), true, a);
  for (const a of ['su', 'sudo', 'useradd', 'userdel', 'usermod', 'who', 'idle', 'self-challenge']) assert.equal(RA.rescueOf('POST', '/api/identity', { action: a }), false, a);
  assert.equal(RA.rescueOf('POST', '/api/identity', { action: 'passwd-user' }), true, 'R-34：救援放 passwd styrigx（目标服务端限定）');
  assert.equal(RA.rescueOf('POST', '/api/identity'), false, '没给 action 不放');
  assert.equal(RA.rescueOf('POST', '/api/account/keys'), false, '/api/account/keys v6 P4 删除');
  assert.equal(RA.rescueOf('GET', '/api/status'), false);
});

test('盘点文档 docs/architecture/v6-route-inventory.md 与表一致（每一行的方法、路径、档）', () => {
  const doc = readFileSync(REPO + 'docs/architecture/v6-route-inventory.md', 'utf8');
  const lines = doc.split('\n').filter((l) => /^\| [A-Z]+ \| `/.test(l));
  assert.equal(lines.length, RA.ROUTE_ACCESS.length, '行数');
  for (const r of RA.ROUTE_ACCESS) {
    const head = '| ' + r.method + ' | `' + r.path + '` | **' + r.level + '**';
    assert.ok(lines.some((l) => l.startsWith(head)), '文档缺 ' + head);
  }
});

test('组权限 v1.1 §八：带 product 的行组名由 product / kind 推出，推出来的组都在 GROUPS 里；kind 与档一致；覆盖处有 overrideWhy', () => {
  const products = RA.ROUTE_ACCESS.filter((r) => r.product !== undefined);
  assert.ok(products.length >= 30, '产品行');
  for (const r of products) {
    const where = r.method + ' ' + r.path;
    assert.ok(G.PRODUCTS.includes(r.product), where + ' product ' + r.product);
    const d = RA.derivedOf(r);
    for (const l of [d.level].concat(d.actions ? Object.values(d.actions) : []).filter(Boolean)) {
      if (l === 'public') continue;
      assert.ok(G.GROUPS.includes(l), where + ' 推出的组 ' + l + ' 不在 GROUPS 里');
    }
    if (r.kind === 'read') {
      assert.equal(r.level, 'public', where);
      assert.equal(r.actions.private, r.product + '-use', where + ' private = <产品>-use（v1.1 §七 A）');
      assert.equal(r.actions.manage, r.product + '-manage', where + ' manage = <产品>-manage');
    }
    if (r.kind === 'use') assert.equal(r.level, r.product + '-use', where);
    if (r.kind === 'manage') {
      assert.equal(r.level, r.product + '-manage', where);
      for (const [a, l] of Object.entries(r.actions || {})) assert.ok(l === 'root' || l === r.product + '-manage', where + ' ' + a + ' = ' + l + '（manage 行的 action 只能是本产品 manage 或 root）');
    }
    /* 带 product 的行，档里的组名只能是本产品的组 */
    for (const l of [r.level].concat(r.actions ? Object.values(r.actions) : [])) {
      if (['public', 'user', 'root'].includes(l)) continue;
      assert.ok(l === r.product + '-use' || l === r.product + '-manage', where + ' ' + l);
    }
  }
  /* 表里出现的组名档（不论有没有 product）全在 GROUPS 里（旧名 listen / curio-write … 一条都不剩） */
  for (const r of RA.ROUTE_ACCESS) {
    for (const l of [r.level].concat(r.actions ? Object.values(r.actions) : [])) {
      if (['public', 'user', 'root'].includes(l)) continue;
      assert.ok(G.GROUPS.includes(l), r.method + ' ' + r.path + ' ' + l);
    }
  }
  /* 唯一的覆盖：POST /api/answers 的 private = ai-manage（v6.5.4 第 27 条；原 webmaster，v1.1 §六） */
  const over = RA.ROUTE_ACCESS.filter((r) => r.overrideWhy);
  assert.deepEqual(over.map((r) => r.method + ' ' + r.path), ['POST /api/answers']);
  assert.equal(RA.levelOf('POST', '/api/answers', { action: 'private' }), 'ai-manage');
  assert.equal(RA.levelOf('GET', '/api/models'), 'ai-use');
  assert.equal(RA.levelOf('GET', '/api/status'), 'status-use');
  /* 音乐（搬家第 1 步换档；第 4 步起只在 /music/api/*；A4 music 起按资源路径） */
  for (const p of ['/music/api/albums', '/music/api/me']) {
    assert.equal(RA.levelOf('GET', p), 'public', p);
    assert.equal(RA.levelOf('GET', p, { action: 'private' }), 'music-use', p);
    assert.equal(RA.levelOf('GET', p, { action: 'manage' }), 'music-manage', p);
  }
  for (const m of ['POST /music/api/albums', 'PATCH /music/api/albums/1', 'PUT /music/api/albums/1/cover', 'POST /music/api/albums/1/tracks', 'PATCH /music/api/tracks/1',
    'DELETE /music/api/tracks/1', 'PATCH /music/api/artists/1', 'PUT /music/api/artists/1/avatar']) assert.equal(RA.levelOf(...m.split(' ')), 'music-manage', m);
  for (const m of ['POST /music/api/albums/1/play', 'GET /music/api/tracks/1/audio', 'HEAD /music/api/tracks/1/audio']) assert.equal(RA.levelOf(...m.split(' ')), 'music-use', m);
  for (const m of ['GET /music/api/albums/1/cover', 'GET /music/api/artists/1/avatar', 'GET /music/api/artists']) assert.equal(RA.levelOf(...m.split(' ')), 'public', m);
  for (const m of ['DELETE /music/api/albums/1', 'POST /music/api/artists/1/merge', 'DELETE /music/api/artists/1']) {
    assert.equal(RA.levelOf(...m.split(' ')), 'root', m + ' 仍是 root');
    assert.equal(RA.ruleOf(...m.split(' ')).sudoTicket, true, m + ' 发一次性票');
  }
});

test('music：旧 /curio/api/music* 已删（搬家第 4 步）；A4 music 起旧 /music/api/music* 7 行换成资源路径 19 行（不留别名）；/music/api/ 下只有音乐', () => {
  assert.deepEqual(RA.ROUTE_ACCESS.filter((r) => r.path.startsWith('/curio/api/music')), [], '搬家第 4 步删的旧 7 行');
  for (const m of ['GET /curio/api/music', 'POST /curio/api/music', 'GET /curio/api/music-cover', 'POST /curio/api/music-play', 'GET /curio/api/music-stream', 'HEAD /curio/api/music-stream', 'POST /curio/api/music-upload',
    'GET /music/api/music', 'POST /music/api/music', 'GET /music/api/music-cover', 'POST /music/api/music-play', 'GET /music/api/music-stream', 'HEAD /music/api/music-stream', 'POST /music/api/music-upload']) {
    const [method, path] = m.split(' ');
    assert.equal(RA.ruleOf(method, path), null, m);
    assert.equal(RA.levelOf(method, path), null, m + '（不在表里 = admit 回 not-listed，atlas 一律 401）');
  }
  const news = RA.ROUTE_ACCESS.filter((r) => r.path.startsWith('/music/api/'));
  assert.deepEqual(news.map((r) => r.method + ' ' + r.path + ' ' + r.level), [
    'GET /music/api/me public', 'GET /music/api/albums public', 'POST /music/api/albums music-manage', 'PATCH /music/api/albums/:id music-manage',
    'DELETE /music/api/albums/:id root', 'GET /music/api/albums/:id/cover public', 'PUT /music/api/albums/:id/cover music-manage',
    'POST /music/api/albums/:id/tracks music-manage', 'POST /music/api/albums/:id/play music-use', 'PATCH /music/api/tracks/:id music-manage',
    'DELETE /music/api/tracks/:id music-manage', 'GET /music/api/tracks/:id/audio music-use', 'HEAD /music/api/tracks/:id/audio music-use',
    'GET /music/api/artists public', 'PATCH /music/api/artists/:id music-manage', 'DELETE /music/api/artists/:id root',
    'GET /music/api/artists/:id/avatar public', 'PUT /music/api/artists/:id/avatar music-manage', 'POST /music/api/artists/:id/merge root',
  ]);
  for (const r of news) assert.equal(r.product, 'music', r.path);
  assert.deepEqual(news.filter((r) => r.sudoTicket).map((r) => r.method + ' ' + r.path), ['DELETE /music/api/albums/:id', 'DELETE /music/api/artists/:id', 'POST /music/api/artists/:id/merge']);
  /* /music/api/ 下只有音乐：别的产品没有这个前缀的路径 */
  assert.deepEqual(RA.ROUTE_ACCESS.filter((r) => r.path.startsWith('/music/')).map((r) => r.product).filter((x, i, a) => a.indexOf(x) === i), ['music']);
  assert.equal(RA.levelOf('GET', '/music/api/items'), null, '奇趣接口不能从 /music 前缀走');
  assert.equal(RA.levelOf('GET', '/music/api/albums', { action: 'private' }), 'music-use');
  assert.equal(RA.levelOf('GET', '/music/api/albums', { action: 'manage' }), 'music-manage');
  assert.equal(RA.levelOf('DELETE', '/daymark/api/quotes/abc'), 'daymark-manage');
  assert.equal(RA.levelOf('DELETE', '/games/api/games/1/cover'), 'games-manage');
});

test('A4 games：/games/api/* 9 行（资源路径，Gray 2026-12-09 定），product games 推出 games-use / games-manage；/games/api/ 下只有游戏；旧 /games/api/cover 与 /curio/api/items、movies、photo 都不在表里', () => {
  const rows = RA.ROUTE_ACCESS.filter((r) => r.path.startsWith('/games/'));
  assert.deepEqual(rows.map((r) => r.method + ' ' + r.path + ' ' + r.level), [
    'GET /games/api/me public', 'GET /games/api/games public', 'POST /games/api/games games-manage', 'POST /games/api/games/reorder games-manage',
    'PATCH /games/api/games/:id games-manage', 'DELETE /games/api/games/:id games-manage',
    'GET /games/api/games/:id/cover public', 'PUT /games/api/games/:id/cover games-manage', 'DELETE /games/api/games/:id/cover games-manage',
  ]);
  for (const r of rows) {
    assert.equal(r.product, 'games', r.path);
    assert.equal(r.worker, 'atlas', r.path);
    assert.equal(r.sudoTicket, undefined, '没有 root 档，不发票');
  }
  for (const p of ['/games/api/games', '/games/api/games/7/cover']) {
    assert.equal(RA.levelOf('GET', p, { action: 'private' }), 'games-use', p);
    assert.equal(RA.levelOf('GET', p, { action: 'manage' }), 'games-manage', p);
  }
  assert.equal(RA.ruleOf('DELETE', '/games/api/games/7').del, 'item', '删一款按单条算，不走 sudo 票');
  assert.equal(RA.ruleOf('DELETE', '/games/api/games/7/cover').del, 'item');
  assert.equal(RA.levelOf('POST', '/games/api/games/reorder'), 'games-manage', '字面路径 reorder 不当成 :id');
  for (const [m, p] of [['GET', '/games/api/cover'], ['POST', '/games/api/cover'], ['DELETE', '/games/api/cover'], ['GET', '/games/api/games/7']]) assert.equal(RA.ruleOf(m, p), null, m + ' ' + p + '：A4 games 删了 / 没有单条 GET');
  for (const p of ['/games/api/items', '/games/api/photo', '/games/api/links', '/games/api/music', '/games/api/export']) assert.equal(RA.levelOf('GET', p), null, p + '：别的产品不能从 /games 前缀走');
  /* 奇趣重组 PR 3：旧路径整行删掉，不留别名（不在表里 = 拒绝） */
  for (const [m, p] of [['GET', '/curio/api/items'], ['POST', '/curio/api/items'], ['GET', '/curio/api/movies'], ['POST', '/curio/api/movies'],
    ['GET', '/curio/api/photo'], ['POST', '/curio/api/photo'], ['DELETE', '/curio/api/photo']]) assert.equal(RA.ruleOf(m, p), null, m + ' ' + p);
});

test('书库：/book/api/* 16 行（API 契约 A4 book），product book 推出 book-use / book-manage；权限不进路径；公开读的私密书给 book-use，进度 = book-use，管理 = book-manage；/book/api/ 下只有书库', () => {
  const rows = RA.ROUTE_ACCESS.filter((r) => r.path.startsWith('/book/'));
  assert.equal(rows.length, 16);
  const USE = ['GET /book/api/books/:id/progress', 'PUT /book/api/books/:id/progress'];
  const PUBLIC = ['GET /book/api/status', 'GET /book/api/me', 'GET /book/api/books', 'GET /book/api/books/:id/file', 'GET /book/api/books/:id/cover'];
  for (const r of rows) {
    const k = r.method + ' ' + r.path;
    assert.equal(r.product, 'book', r.path);
    assert.equal(r.worker, 'atlas', r.path);
    assert.equal(r.sudoTicket, undefined, '没有 root 档，不发票');
    assert.doesNotMatch(r.path, /\/(admin|private|shelf)(\/|$)/, '权限段、书单都不在路径里：' + k);
    assert.equal(r.level, PUBLIC.includes(k) ? 'public' : USE.includes(k) ? 'book-use' : 'book-manage', k);
  }
  for (const p of ['/book/api/me', '/book/api/books', '/book/api/books/x/file', '/book/api/books/x/cover']) {
    assert.equal(RA.levelOf('GET', p, { action: 'private' }), 'book-use', p);
    assert.equal(RA.levelOf('GET', p, { action: 'manage' }), 'book-manage', p);
  }
  assert.equal(RA.ruleOf('GET', '/book/api/status').actions, undefined, '状态完全公开，不问私密');
  assert.equal(RA.levelOf('GET', '/book/api/books/count'), 'book-manage', '字面路径优先：count 不当成 :id');
  assert.equal(RA.levelOf('PUT', '/book/api/books/x/progress'), 'book-use', '记阅读进度 = 读书本身，归 use');
  assert.equal(RA.ruleOf('DELETE', '/book/api/books/x').del, 'item', '删一本 = 单条删除，归 manage 组');
  assert.equal(RA.levelOf('PUT', '/book/api/uploads/u1/parts/3'), 'book-manage');
  for (const p of ['/book/api/links', '/book/api/music', '/book/api/admin/books', '/book/api/private/books', '/book/api/shelf', '/book/api/shelf/cover', '/book/api/file', '/book/api/cover',
    '/book/api/books/x/y', '/book/api/books//file']) assert.equal(RA.levelOf('GET', p), null, p + '：不在表里 = 拒绝');
  for (const m of ['OPTIONS', 'PUT']) assert.equal(RA.ruleOf(m, '/book/api/books'), null, m + '：书单的 CORS 行删了，PUT 不在表里');
});

test('product / kind 推导：写错就抛（表写错 Worker 起不来）', () => {
  assert.throws(() => RA.derivedOf({ product: 'nope', kind: 'read', method: 'GET', path: '/x' }), /bad product/);
  assert.throws(() => RA.derivedOf({ product: 'curio', kind: 'write', method: 'GET', path: '/x' }), /bad kind/);
  /* v6.5.4 第 27 条：ai 有了 ai-manage；status 仍没有 manage 组 */
  assert.throws(() => RA.derivedOf({ product: 'status', kind: 'manage', method: 'POST', path: '/x' }), /no manage group/);
  assert.deepEqual(RA.derivedOf({ product: 'status', kind: 'read' }), { level: 'public', actions: { private: 'status-use' } }, '没有 manage 组的产品不推 manage');
  assert.deepEqual(RA.derivedOf({ product: 'ai', kind: 'manage' }), { level: 'ai-manage' });
  assert.deepEqual(RA.derivedOf({ product: 'curio' }), {}, '只写 product 不写 kind：不推导');
  assert.deepEqual(RA.derivedOf({}), {});
});

test('v6.5.4 第 5b 条：GET /api/console 是唯一一条 console 档的路由，不标救援，账号 Worker；不在表里的方法 / 子路径一律没有', () => {
  const hits = [];
  for (const r of RA.ROUTE_ACCESS) {
    if (r.level === 'console') hits.push(r.method + ' ' + r.path);
    for (const [a, l] of Object.entries(r.actions || {})) if (l === 'console') hits.push(r.method + ' ' + r.path + ' ' + a);
  }
  assert.deepEqual(hits, ['GET /api/console']);
  const c = RA.ruleOf('GET', '/api/console');
  assert.equal(c.worker, 'account');
  assert.notEqual(c.rescue, true);
  assert.equal(RA.rescueOf('GET', '/api/console'), false);
  assert.equal(RA.levelOf('GET', '/api/console/'), 'console', '结尾斜杠同一条');
  assert.equal(RA.levelOf('POST', '/api/console'), null);
  assert.equal(RA.levelOf('GET', '/api/console/x'), null);
});
