// 音乐接口（/music/api/*；路由表 src/music/routes.js，handler 在 src/music/api/，由 src/curio/app.js 按前缀分流；路径、信封、错误码按 API 契约 A4 music）：
// （原名 curio-movies-music.test.mjs：奇趣重组 PR 3 删掉了电影 /curio/api/movies，电影的用例随之删除，文件改名。）
// - 私人音乐三层（v5 S3）：歌单 / 封面公开（只有元数据，没有任何音频地址）；听（签令牌、取音频）要 v6 music-use 组；
//   上传 / 管理要 v6 music-manage（没有身份 401、档不够 403 forbidden）；
//   上传（音频类型白名单、要 Content-Length、单文件 95 MB 上限、封面看字节）；播放短链（随机令牌存 D1、10 分钟过期、篡改 / 过期 / 别的专辑的曲目 403、
//   Range 206 / 416、整文件 200）；删专辑连 R2 一起删
// - 索引：音乐元数据进搜索索引（= AI 召回读的 KV site:curio）；写音乐触发重建；电影不再进（奇趣重组 PR 3 删）；站点地图模板不列 music / movies
// SQL 用 node:sqlite 真跑。运行：node --test tests/workers/atlas/curio-music.test.mjs
import { migratedDb } from './_atlas-d1.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { whoAuth } from '../_v6who.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const W = REPO + '/space/workers/atlas/src/curio';
const worker = (await import(W + '/app.js')).default;
const MU = await import(REPO + '/space/workers/atlas/src/music/api/_store.js');
const SI = await import(W + '/search-index.js');
const all0 = (x) => JSON.stringify(x);

function makeD1(db = migratedDb()) {
  const isRead = (sql) => /^\s*SELECT/i.test(sql);
  const runIt = (sql, args) => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; };
  const stmt = (sql, args = []) => ({
    sql,
    bind: (...a) => stmt(sql, a),
    run: async () => runIt(sql, args),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async () => db.prepare(sql).get(...args) || null,
    _exec: () => (isRead(sql) ? { results: db.prepare(sql).all(...args) } : runIt(sql, args)),
  });
  return {
    raw: db,
    prepare: (sql) => stmt(sql),
    batch: async (list) => {
      db.exec('BEGIN');
      try { const out = list.map((s) => s._exec()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
}
function makeR2() {
  const m = new Map();
  return {
    m,
    async put(key, value, opt = {}) {
      const bytes = value instanceof ReadableStream ? new Uint8Array(await new Response(value).arrayBuffer()) : new Uint8Array(value);
      m.set(key, { bytes, httpMetadata: opt.httpMetadata || {}, uploaded: new Date(0) });
    },
    async get(key, opt = {}) {
      const o = m.get(key);
      if (!o) return null;
      const r = opt.range;
      const body = r ? o.bytes.slice(r.offset, r.offset + r.length) : o.bytes;
      return { body, size: o.bytes.length, httpMetadata: o.httpMetadata };
    },
    async head(key) { const o = m.get(key); return o ? { size: o.bytes.length } : null; },
    async delete(keys) { for (const k of [].concat(keys)) m.delete(k); },
    async list({ prefix }) { return { objects: [...m.entries()].filter(([k]) => k.startsWith(prefix)).map(([key, o]) => ({ key, uploaded: o.uploaded })), truncated: false }; },
  };
}
const ORIGIN = 'https://styrigx.com';
function makeEnv() {
  const db = makeD1();
  return { db, r2p: makeR2(), r2m: makeR2(), kv: { puts: 0, async put() { this.puts++; }, async get() { return null; } } };
}
function call(e, p, { who = null, method = 'GET', body, origin = ORIGIN, type, headers = {}, length, switches } = {}) {
  const h = { Cookie: 'sgx-session=x', ...headers };
  if (origin) h.Origin = origin;
  if (body !== undefined) h['Content-Type'] = type || 'application/json';
  const b = body === undefined ? undefined : body instanceof Uint8Array || typeof body === 'string' ? body : JSON.stringify(body);
  if (length !== undefined) h['Content-Length'] = String(length);
  else if (b instanceof Uint8Array) h['Content-Length'] = String(b.length);
  const waits = [];
  const env = { JANUS: whoAuth(who, { switches }), D1_FINDS: e.db, D1_MUSIC: e.db, R2_PHOTOS: e.r2p, R2_MUSIC: e.r2m, KV_SEARCH_INDEX: e.kv };
  return worker.fetch(new Request(ORIGIN + p, { method, headers: h, body: b }), env, { waitUntil(x) { waits.push(x); } }).then((r) => { r.waits = waits; return r; });
}
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x10, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20]);
const AUDIO = new Uint8Array(Array.from({ length: 1000 }, (_, i) => i % 256));
/** 音乐接口（A4 music 资源路径）：mu(e, 'PATCH', '/tracks/3', {lrc}) → Response；body 省略 = 不带 body */
const mu = (e, method, path, body, who = 'owner') => call(e, '/music/api' + path, { who, method, body });
/** 信封的错误码 @param {Response} r */
const codeOf = async (r) => (await r.json()).error.code;
/** 歌单全部（跟着 cursor 拉完；ID 是字符串） */
async function albumsOf(e, who = null, limit = 200) {
  let out = [];
  let cursor = '';
  for (;;) {
    const j = await (await call(e, '/music/api/albums?limit=' + limit + (cursor ? '&cursor=' + cursor : ''), { who })).json();
    assert.equal(j.ok, true, JSON.stringify(j));
    out = out.concat(j.data);
    if (!j.page.next_cursor) return out;
    cursor = j.page.next_cursor;
  }
}
/** 歌手表全部 */
async function artistsOf(e, who = null) {
  const j = await (await call(e, '/music/api/artists?limit=200', { who })).json();
  assert.equal(j.ok, true, JSON.stringify(j));
  return j.data;
}

/* ================= 音乐：权限 ================= */

test('音乐三层（v5 S3 → v6.5.5）：歌单 / 封面公开且不带音频地址；听看变量 music.listen（默认关：只有 music-manage）；上传 / 管理要 music-manage；写非同源 403；A4 music 信封', async () => {
  const e = makeEnv();
  /* 管理：没有身份 401 common.unauthorized、档不够 403 common.forbidden、非同源 403 common.origin_denied */
  const manage = [
    ['/music/api/albums', 'POST', { title: 'A' }],
    ['/music/api/albums/1/cover', 'PUT', WEBP],
  ];
  for (const [p, method, body] of manage) {
    const opt = { method, body, type: body instanceof Uint8Array ? 'image/webp' : undefined };
    const r = await call(e, p, { ...opt, who: null });
    assert.equal(r.status, 401, p);
    assert.equal(await codeOf(r), 'common.unauthorized', p);
    for (const who of ['lock', 'noscope']) {
      const s = await call(e, p, { ...opt, who });
      assert.equal(s.status, 403, p + ' ' + who);
      assert.equal(await codeOf(s), 'common.forbidden', p);
    }
    const o = await call(e, p, { ...opt, who: 'owner', origin: 'https://evil.com' });
    assert.equal(o.status, 403, p);
    assert.equal(await codeOf(o), 'common.origin_denied', p);
  }
  /* 有专辑、有曲目、有歌词、有封面时，访客的歌单只有元数据 */
  const add = await mu(e, 'POST', '/albums', { title: 'Absolution', artist: 'Muse', year: 2003 });
  assert.equal(add.status, 201);
  const id = (await add.json()).data.id;
  assert.equal(typeof id, 'string', 'SGX-API-001 §6.3：ID 是字符串');
  const tid = (await (await call(e, `/music/api/albums/${id}/tracks?no=1&title=Intro&duration=22`, { who: 'owner', method: 'POST', body: AUDIO, type: 'audio/mpeg' })).json()).data.id;
  await mu(e, 'PATCH', '/tracks/' + tid, { lrc: '[00:01.00]x' });
  assert.equal((await call(e, `/music/api/albums/${id}/cover`, { who: 'owner', method: 'PUT', body: WEBP, type: 'image/webp' })).status, 200);
  const muse = String(e.db.raw.prepare('SELECT id FROM music_artists WHERE name = ?').get('Muse').id);
  for (const who of [null, 'lock', 'noscope']) {
    const r = await call(e, '/music/api/albums', { who });
    assert.equal(r.status, 200, String(who));
    const text = await r.clone().text();
    assert.deepEqual(await r.json(), { ok: true, data: [{ id, kind: 'album', title: 'Absolution', artist: 'Muse', artist_id: muse, year: 2003, cover: true, tracks: [{ id: tid, no: 1, title: 'Intro', duration: 22, artist: '', artist_id: null }] }], page: { next_cursor: null } }, String(who));
    assert.doesNotMatch(text, /\/audio|music\/|"src"|"key"|r2_key|token|"url"|canManage/, '歌单里没有音频地址 / R2 key / 令牌，也没有 canManage');
    /* 歌手表另一条路径（M4：名字、有没有头像、简介、风格；没有 R2 key） */
    assert.deepEqual(await (await call(e, '/music/api/artists', { who })).json(), { ok: true, data: [{ id: muse, name: 'Muse', avatar: false, bio: '', style: '' }], page: { next_cursor: null } });
    assert.deepEqual((await (await call(e, '/music/api/me', { who })).json()).data, { manage: false, 'music.playlist': true, 'music.artists': true, 'music.listen': false }, String(who));
  }
  assert.deepEqual((await (await call(e, '/music/api/me', { who: 'owner' })).json()).data, { manage: true, 'music.playlist': true, 'music.artists': true, 'music.listen': true });
  const own = await albumsOf(e, 'owner');
  assert.deepEqual(Object.keys(own[0].tracks[0]).sort(), ['artist', 'artist_id', 'duration', 'has_lyrics', 'id', 'no', 'size', 'title', 'type']);
  assert.equal(own[0].tracks[0].has_lyrics, true);
  /* 封面公开（和音频不是同一条路） */
  const cv = await call(e, `/music/api/albums/${id}/cover`);
  assert.equal(cv.status, 200);
  assert.equal(cv.headers.get('Content-Type'), 'image/webp');
  /* 听（v6.5.5 第 32 条 music.listen，默认关）：访客、不在组的都 404（从不出锁卡）；music-manage 成员（站长）能听，响应 no-store；非同源 403 */
  for (const who of [null, 'lock', 'noscope']) {
    const r = await call(e, `/music/api/albums/${id}/play`, { who, method: 'POST' });
    assert.equal(r.status, 404, String(who));
    assert.equal(await codeOf(r), 'common.not_found');
  }
  assert.equal((await call(e, `/music/api/albums/${id}/play`, { who: 'styrigx', method: 'POST', origin: 'https://evil.com' })).status, 403);
  {
    const res = await call(e, `/music/api/albums/${id}/play`, { who: 'styrigx', method: 'POST' });
    assert.equal(res.headers.get('Cache-Control'), 'private, no-store', '变量关时成员的响应 no-store（第 34 条 (a)）');
    const play = await res.json();
    assert.equal(play.ok, true);
    const src = play.data.tracks[0].src;
    assert.match(src, new RegExp(`^/music/api/tracks/${tid}/audio\\?t=[A-Za-z0-9_-]{43}$`));
    const r = await call(e, src, { who: 'styrigx', origin: null });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('Cache-Control'), 'private, no-store');
    assert.equal(r.headers.get('CDN-Cache-Control'), 'no-store');
    /* 拿着有效令牌，但没有 v6 身份（lock / exit 之后）→ 404（变量关：访客当不存在），不给音频 */
    const gone = await call(e, src, { origin: null });
    assert.equal(gone.status, 404);
    assert.equal(gone.headers.get('Content-Type'), 'application/json; charset=utf-8');
    assert.equal(await codeOf(gone), 'common.not_found');
    assert.equal((await call(e, src, { origin: null, method: 'HEAD' })).status, 404);
  }
  /* music.listen 开：访客也能签令牌、取音频（令牌就是凭证）；父 music.playlist 关时 listen 跟着关（子 && 父） */
  {
    const play = await (await call(e, `/music/api/albums/${id}/play`, { method: 'POST', switches: { 'music.listen': true } })).json();
    assert.equal(play.ok, true);
    const r = await call(e, play.data.tracks[0].src, { origin: null, switches: { 'music.listen': true } });
    assert.equal(r.status, 200);
    assert.equal((await call(e, `/music/api/albums/${id}/play`, { method: 'POST', switches: { 'music.listen': true, 'music.playlist': false } })).status, 404);
    assert.equal((await call(e, '/music/api/albums', { switches: { 'music.playlist': false } })).status, 404, '歌单关：访客 404');
    const m = await call(e, '/music/api/albums', { who: 'styrigx', switches: { 'music.playlist': false } });
    assert.equal(m.status, 200, '歌单关：成员照常');
    assert.equal(m.headers.get('Cache-Control'), 'private, no-store');
  }
  /* 精确匹配：路径后面多一段 / 换方法都不是公开的 */
  assert.equal((await call(e, '/music/api/albums/x/y')).status, 401);
  assert.equal((await call(e, `/music/api/albums/${id}/cover/x`)).status, 401);
  assert.equal((await call(e, '/music/api/albums', { method: 'PUT', body: {} })).status, 401);
  assert.equal((await call(e, '/curio/api/access')).status, 401, '/api/access 已删（路由表里没有：一律 401）');
  assert.equal((await call(e, '/curio/api/access', { who: 'owner' })).status, 401);
  /* handler 抛错 → 500 common.internal（信封，不泄栈） */
  const prep = e.db.prepare;
  e.db.prepare = () => { throw new Error('boom'); };
  const boom = await call(e, '/music/api/albums');
  e.db.prepare = prep;
  assert.equal(boom.status, 500);
  assert.deepEqual(await boom.json(), { ok: false, error: { code: 'common.internal' } });
});

/* ================= 音乐：上传 ================= */

async function album(e, extra = {}) {
  const j = await (await mu(e, 'POST', '/albums', { title: 'Blue', artist: 'Joni Mitchell', year: 1971, ...extra })).json();
  return j.data.id;
}
const upTrack = (e, id, q, body = AUDIO, type = 'audio/mpeg', more = {}) => call(e, `/music/api/albums/${id}/tracks?${q}`, { who: 'owner', method: 'POST', body, type, ...more });

test('上传：音频类型白名单（415）、要 Content-Length（411）、单文件上限 95 MB（413）、专辑不在 404；封面看字节、换封面删旧的', async () => {
  const e = makeEnv();
  const id = await album(e);
  assert.equal(MU.MUSIC_LIMITS.trackBytes, 95 * 1024 * 1024);
  assert.equal((await upTrack(e, id, 'no=1&title=All%20I%20Want&duration=212', AUDIO, 'text/html')).status, 415);
  assert.equal((await (await upTrack(e, id, 'no=1&title=x', AUDIO, 'application/octet-stream')).json()).error.code, 'common.unsupported_type');
  const big = await upTrack(e, id, 'no=1&title=x', new Uint8Array(10), 'audio/flac', { length: MU.MUSIC_LIMITS.trackBytes + 1 });
  assert.equal(big.status, 413);
  assert.equal((await big.json()).error.code, 'common.too_large');
  const gone = await upTrack(e, 999, 'no=1&title=x');
  assert.equal(gone.status, 404);
  assert.equal(await codeOf(gone), 'common.not_found');
  assert.deepEqual((await (await upTrack(e, id, 'no=1&title=')).json()).error, { code: 'common.bad_params', detail: { field: 'title' } });
  assert.deepEqual((await (await upTrack(e, id, 'no=abc&title=x')).json()).error, { code: 'common.bad_params', detail: { field: 'no' } });
  const nolen = await upTrack(e, id, 'no=1&title=x', 'abc');
  assert.equal(nolen.status, 411);
  assert.equal(await codeOf(nolen), 'music.length_required');
  const ok = await upTrack(e, id, 'no=1&title=All%20I%20Want&duration=212');
  assert.equal(ok.status, 201);
  assert.equal((await ok.clone().json()).data.album_id, id, '回新曲目（带 album_id）');
  const tid = (await ok.json()).data.id;
  const key = [...e.r2m.m.keys()][0];
  assert.match(key, new RegExp(`^music/${id}/001-\\d+\\.mp3$`));
  assert.deepEqual(e.r2m.m.get(key).bytes, AUDIO);
  assert.equal(e.r2m.m.get(key).httpMetadata.contentType, 'audio/mpeg');
  await upTrack(e, id, 'no=2&title=My%20Old%20Man&duration=215', AUDIO, 'audio/flac');
  /* 封面 */
  const notImg = await call(e, `/music/api/albums/${id}/cover`, { who: 'owner', method: 'PUT', body: new Uint8Array(20), type: 'image/webp' });
  assert.equal(notImg.status, 415);
  assert.equal(await codeOf(notImg), 'common.unsupported_type');
  const put = await call(e, `/music/api/albums/${id}/cover`, { who: 'owner', method: 'PUT', body: WEBP, type: 'image/webp' });
  assert.equal(put.status, 200);
  assert.equal((await put.json()).data.cover, true, '回这一条专辑');
  const c1 = [...e.r2m.m.keys()].find((k) => k.includes('cover-'));
  await new Promise((r) => setTimeout(r, 3));
  await call(e, `/music/api/albums/${id}/cover`, { who: 'owner', method: 'PUT', body: WEBP, type: 'image/webp' });
  const covers = [...e.r2m.m.keys()].filter((k) => k.includes('cover-'));
  assert.equal(covers.length, 1);
  assert.notEqual(covers[0], c1);
  const cov = await call(e, `/music/api/albums/${id}/cover`, { who: 'owner' });
  assert.equal(cov.status, 200);
  assert.equal(cov.headers.get('Cache-Control'), 'private, no-cache');
  /* 列表：按曲序，歌词只给有没有 */
  await mu(e, 'PATCH', '/tracks/' + tid, { lrc: '[00:01.00]I am on a lonely road' });
  const list = (await albumsOf(e, 'owner'));
  assert.equal(list.length, 1);
  assert.deepEqual({ ...list[0], tracks: undefined, artist_id: undefined }, { id, kind: 'album', title: 'Blue', artist: 'Joni Mitchell', artist_id: undefined, year: 1971, cover: true, tracks: undefined });
  assert.deepEqual(list[0].tracks.map((t) => [t.no, t.title, t.duration, t.has_lyrics]), [[1, 'All I Want', 212, true], [2, 'My Old Man', 215, false]]);
});

/* ================= 音乐：播放短链 ================= */

test('播放短链：随机令牌（43 字符 base64url，存 D1）、整文件 200、Range 206（拖进度，同一令牌多次）、416；篡改 / 过期 / 别的专辑曲目 403', async () => {
  const e = makeEnv();
  const id = await album(e);
  const other = await album(e, { title: 'Court and Spark' });
  const t1 = (await (await upTrack(e, id, 'no=1&title=A&duration=10')).json()).data.id;
  const t2 = (await (await upTrack(e, other, 'no=1&title=B&duration=10')).json()).data.id;
  assert.equal((await call(e, `/music/api/albums/${999}/play`, { who: 'owner', method: 'POST' })).status, 404);
  await mu(e, 'PATCH', '/tracks/' + t1, { lrc: '[00:00.50]hi' });
  const playJ = await (await call(e, `/music/api/albums/${id}/play`, { who: 'owner', method: 'POST' })).json();
  assert.equal(playJ.ok, true);
  const play = playJ.data;
  assert.equal(play.ttl_ms, 10 * 60 * 1000);
  assert.match(play.expires_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/, 'expires_at 是 ISO（SGX-API-001 §6.1）');
  assert.ok(Math.abs(Date.parse(play.expires_at) - Date.now() - 600000) < 5000);
  assert.equal(play.tracks.length, 1);
  assert.equal(play.tracks[0].lrc, '[00:00.50]hi');
  const src = play.tracks[0].src;
  const tok = new URL(ORIGIN + src).searchParams.get('t');
  assert.match(tok, MU.TOKEN_RE);
  assert.equal(e.db.raw.prepare('SELECT COUNT(*) AS n FROM music_tokens').get().n, 1);
  /* 两次签发令牌不同（随机） */
  const play2 = await (await call(e, `/music/api/albums/${id}/play`, { who: 'owner', method: 'POST' })).json();
  assert.notEqual(new URL(ORIGIN + play2.data.tracks[0].src).searchParams.get('t'), tok);

  /* 播放看变量 music.listen（默认关：只有 music-manage）+ 令牌（<audio> 也带 sgx-session）；访客 404（守卫在 app.js，令牌之前） */
  assert.equal((await call(e, src)).status, 404);
  const full = await call(e, src, { who: 'styrigx', origin: null });
  assert.equal(full.status, 200);
  assert.equal(full.headers.get('Accept-Ranges'), 'bytes');
  assert.equal(full.headers.get('Content-Length'), '1000');
  assert.equal(full.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(full.headers.get('Content-Type'), 'audio/mpeg');
  assert.deepEqual(new Uint8Array(await full.arrayBuffer()), AUDIO);
  for (const [range, from, to] of [['bytes=0-99', 0, 99], ['bytes=900-', 900, 999], ['bytes=-10', 990, 999], ['bytes=500-5000', 500, 999]]) {
    const r = await call(e, src, { who: 'styrigx', origin: null, headers: { Range: range } });
    assert.equal(r.status, 206, range);
    assert.equal(r.headers.get('Content-Range'), `bytes ${from}-${to}/1000`, range);
    assert.equal(r.headers.get('Content-Length'), String(to - from + 1), range);
    assert.deepEqual(new Uint8Array(await r.arrayBuffer()), AUDIO.slice(from, to + 1), range);
  }
  for (const range of ['bytes=1000-', 'bytes=5-2', 'items=0-1', 'bytes=0-1,5-6']) {
    const r = await call(e, src, { who: 'styrigx', origin: null, headers: { Range: range } });
    assert.equal(r.status, 416, range);
    assert.equal(r.headers.get('Content-Range'), 'bytes */1000');
  }
  const head = await call(e, src, { who: 'styrigx', origin: null, method: 'HEAD', headers: { Range: 'bytes=0-9' } });
  assert.equal(head.status, 206);
  assert.equal(head.headers.get('Content-Length'), '10');
  /* 篡改：改一个字符 / 截短 / 别的专辑的曲目 → 403 token */
  const flip = tok.slice(0, -1) + (tok.endsWith('A') ? 'B' : 'A');
  for (const p of [src.replace(tok, flip), src.replace(tok, tok.slice(1)), src.replace('/tracks/' + t1 + '/', '/tracks/' + t2 + '/'), '/music/api/tracks/' + t1 + '/audio', src.replace('/tracks/' + t1 + '/', '/tracks/abc/')]) {
    const r = await call(e, p, { who: 'styrigx', origin: null });
    assert.equal(r.status, 403, p);
    assert.equal((await r.json()).error.code, 'music.token_invalid', p);
  }
  /* 过期：把令牌过期时间拨到过去 → 403；签新令牌时顺手删掉过期的 */
  e.db.raw.prepare('UPDATE music_tokens SET expires_at = ?1').run(Date.now() - 1);
  assert.equal((await call(e, src, { who: 'styrigx', origin: null })).status, 403);
  assert.equal((await call(e, src, { who: 'styrigx', origin: null, headers: { Range: 'bytes=0-1' } })).status, 403);
  await call(e, `/music/api/albums/${other}/play`, { who: 'owner', method: 'POST' });
  assert.equal(e.db.raw.prepare('SELECT COUNT(*) AS n FROM music_tokens').get().n, 1);
  /* 纯函数 */
  assert.equal(MU.parseRange(null, 10), null);
  assert.deepEqual(MU.parseRange('bytes=2-3', 10), { offset: 2, length: 2 });
  assert.equal(MU.parseRange('bytes=-0', 10), 'invalid');
});

test('删专辑：曲目、令牌、R2 里的音频和封面一起删；删曲目删它的音频', async () => {
  const e = makeEnv();
  const id = await album(e);
  const t1 = (await (await upTrack(e, id, 'no=1&title=A')).json()).data.id;
  await upTrack(e, id, 'no=2&title=B');
  await call(e, `/music/api/albums/${id}/cover`, { who: 'owner', method: 'PUT', body: WEBP, type: 'image/webp' });
  await call(e, `/music/api/albums/${id}/play`, { who: 'owner', method: 'POST' });
  assert.equal(e.r2m.m.size, 3);
  assert.deepEqual(await (await mu(e, 'DELETE', '/tracks/' + t1)).json(), { ok: true, data: { id: t1 } }, '删除回 {id}');
  assert.equal(e.r2m.m.size, 2);
  const r = await (await mu(e, 'DELETE', '/albums/' + id)).json();
  assert.deepEqual(r, { ok: true, data: { id } });
  assert.deepEqual(await albumsOf(e), []);
  assert.equal(e.r2m.m.size, 0);
  assert.equal(e.db.raw.prepare('SELECT COUNT(*) AS n FROM music_tokens').get().n, 0);
  assert.equal(e.db.raw.prepare('SELECT COUNT(*) AS n FROM music_tracks').get().n, 0);
  assert.equal((await (await mu(e, 'DELETE', '/albums/' + id)).json()).error.code, 'common.not_found');
});

/* ================= 索引（2026-11 AI 语义召回：音乐元数据进索引；电影奇趣重组 PR 3 删） ================= */

test('索引：音乐元数据进 site:curio（不标 private，进门即可问；音频 / 封面 / 歌词不进）；写音乐触发重建；电影不进（奇趣重组 PR 3 删）；站点地图模板只列首页', async () => {
  const e = makeEnv();
  const mv = await call(e, '/curio/api/movies', { who: 'owner', method: 'POST', body: { op: 'movie.add', title: '一部电影 moviezz' } });
  assert.equal(mv.status, 401, '电影接口删了：表外路径');
  assert.equal(mv.waits.length, 0, '不重建索引');
  const al = await mu(e, 'POST', '/albums', { title: '私人专辑 musiczz', artist: 'Joni Mitchell', year: 1971 });
  assert.equal(al.waits.length, 1, '写音乐重建索引');
  const id = (await al.json()).data.id;
  const up = await upTrack(e, id, 'no=1&title=' + encodeURIComponent('All I Want') + '&duration=212');
  assert.equal(up.status, 201);
  assert.equal(up.waits.length, 1, '上传曲目重建索引');
  await mu(e, 'PATCH', '/tracks/' + (await albumsOf(e, 'owner'))[0].tracks[0].id, { lrc: '[00:01.00]lyricszz' });
  assert.equal(SI.isContentMutation('/api/movies', 'POST', 200), false, '电影接口删了');
  assert.equal(SI.isContentMutation('/api/items', 'POST', 200), false, '设备 / 游戏旧接口删了');
  assert.equal(SI.isContentMutation('/api/games', 'POST', 200), false, '游戏 2026-12-13 删了');
  for (const [k, m] of [['/api/albums', 'POST'], ['/api/albums/:id', 'PATCH'], ['/api/albums/:id', 'DELETE'], ['/api/albums/:id/tracks', 'POST'], ['/api/tracks/:id', 'PATCH'],
    ['/api/tracks/:id', 'DELETE'], ['/api/artists/:id', 'PATCH'], ['/api/artists/:id', 'DELETE'], ['/api/artists/:id/merge', 'POST']]) assert.equal(SI.isContentMutation(k, m, 200), true, m + ' ' + k);
  for (const [k, m] of [['/api/albums', 'GET'], ['/api/albums/:id/cover', 'PUT'], ['/api/artists/:id/avatar', 'PUT'], ['/api/albums/:id/play', 'POST'], ['/api/music', 'POST'], ['/api/music-upload', 'POST']]) {
    assert.equal(SI.isContentMutation(k, m, 200), false, m + ' ' + k + '（读、换图、签令牌不重建；旧路径删了）');
  }
  assert.equal(SI.isContentMutation('/api/photo', 'POST', 200), false);
  const ix = await SI.buildIndex(e.db);
  assert.equal(ix.items.some((it) => /^(movie|device):/.test(it.id)), false, '索引里没有电影 / 设备');
  const album = ix.items.find((it) => it.id === 'album:' + id);
  assert.equal(album.title, '私人专辑 musiczz');
  assert.equal(album.subtitle, '音乐 · Joni Mitchell · 1971');
  assert.equal(album.text, '歌手: Joni Mitchell\n1. All I Want');
  assert.equal(album.url, 'https://styrigx.com/music/zh/', 'music 搬家第 4 步：专辑链到音乐子站（中文 /music/zh/）');
  assert.equal(ix.items.find((it) => it.id === 'album:' + id + ':en').url, 'https://styrigx.com/music/');
  assert.doesNotMatch(all0(ix), /curio\/(zh\/)?music/, '索引里没有旧的 /curio/music 链接');
  assert.ok(ix.items.filter((it) => /^album:/.test(it.id)).every((it) => it.private === undefined), '没有私密列，不标 private');
  const all = JSON.stringify(ix);
  assert.doesNotMatch(all, /lyricszz|r2_key|music\/\d|\.mp3/, '歌词 / 音频 key 不进');
  /* 站点地图：/curio/sitemap.xml 只列首页两种语言（合站后本站首页是分区页：模板里只有 (site.GetPage "/curio").AllTranslations）；子页不单列（收录：公开子页（含电影页）不带 noindex，只有 404 带，见 tests/curio/layout.test.mjs） */
  const sm = readFileSync(REPO + '/space/web/layouts/curio/section.curiositemap.xml', 'utf8');
  assert.match(sm, /\(site\.GetPage "\/curio"\)\.AllTranslations/);
  assert.doesNotMatch(sm, /music|movies|RegularPages|\.Pages/);
});

/* ================= 只读固定查询（CurioReader，给 styrigx-ai） ================= */

test('reader：listAlbums 认问句里的专辑名 / 歌手名、回曲目表；只读', async () => {
  const RD = await import(W + '/reader.js');
  const e = makeEnv();
  const env = { D1_MUSIC: e.db };
  let r;
  const al = await mu(e, 'POST', '/albums', { title: 'Blue', artist: 'Joni Mitchell', year: 1971 });
  const id = (await al.json()).data.id;
  await upTrack(e, id, 'no=2&title=My%20Old%20Man&duration=215');
  await upTrack(e, id, 'no=1&title=All%20I%20Want&duration=212');
  await mu(e, 'POST', '/albums', { title: 'Hejira', artist: 'Joni Mitchell' });
  r = await RD.listAlbums(env, { q: '专辑 blue 有哪些歌' });
  assert.deepEqual(r.albums.map((a) => a.title), ['Blue']);
  assert.deepEqual(r.albums[0].tracks, [{ no: 1, title: 'All I Want', duration: 212 }, { no: 2, title: 'My Old Man', duration: 215 }]);
  r = await RD.listAlbums(env, { q: 'joni mitchell 的歌' });
  assert.deepEqual(r.albums.map((a) => a.title), ['Blue', 'Hejira']);
  assert.deepEqual((await RD.listAlbums(env, { q: 'x' })).albums, []);
  assert.deepEqual((await RD.listAlbums(env, { q: "'; DROP TABLE music_albums; --" })).albums, [], '参数化：问句只是 bind 的值');
  assert.equal((await RD.listAlbums(env, { q: 'blue' })).albums.length, 1, '表还在');
  assert.deepEqual(await RD.listAlbums({ D1_MUSIC: { prepare() { throw new Error('d1'); } } }, { q: 'blue' }), { ok: false, reason: 'failed' }, '出错只打日志');
  assert.equal(RD.runQuery, undefined, '按名分发删了');
  const src = readFileSync(W + '/reader.js', 'utf8');
  assert.doesNotMatch(src, /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE)\b/, '只读');
  for (const sel of src.match(/SELECT [^'"]+FROM \w+/g)) assert.doesNotMatch(sel, /lrc|r2_key|cover|poster|token/, sel);
  /* 入口：rpc/reader.js 是 WorkerEntrypoint（atlas 的 src/index.js 再导出 CurioReader，见 core.test.mjs） */
  assert.match(readFileSync(W + '/rpc/reader.js', 'utf8'), /class CurioReader extends WorkerEntrypoint \{[\s\S]*async listAlbums\(params\)/);
});

/* ================= 分页（A4 music：SGX-API-001 §5） ================= */

test('分页：GET /albums 按 pos、id 一页一页给（每张带自己的曲目），GET /artists 按名字、id；limit 默认 50、上限 200；坏 limit / cursor 400', async () => {
  const e = makeEnv();
  const ids = [];
  for (let i = 0; i < 5; i++) ids.push(await album(e, { title: 'A' + i, artist: 'Z' + (4 - i) }));
  await upTrack(e, ids[2], 'no=1&title=t2');
  await upTrack(e, ids[3], 'no=1&title=t3');
  const p1 = await (await call(e, '/music/api/albums?limit=2')).json();
  assert.deepEqual(p1.data.map((a) => a.id), ids.slice(0, 2));
  assert.ok(p1.page.next_cursor);
  const p2 = await (await call(e, '/music/api/albums?limit=2&cursor=' + p1.page.next_cursor)).json();
  assert.deepEqual(p2.data.map((a) => [a.id, a.tracks.map((t) => t.title)]), [[ids[2], ['t2']], [ids[3], ['t3']]], '曲目跟着这一页的专辑走');
  const p3 = await (await call(e, '/music/api/albums?limit=2&cursor=' + p2.page.next_cursor)).json();
  assert.deepEqual([p3.data.map((a) => a.id), p3.page.next_cursor], [[ids[4]], null]);
  assert.deepEqual((await albumsOf(e, null, 1)).map((a) => a.id), ids, '拉完 = 全部');
  const r1 = await (await call(e, '/music/api/artists?limit=3')).json();
  assert.deepEqual(r1.data.map((a) => a.name), ['Z0', 'Z1', 'Z2']);
  const r2 = await (await call(e, '/music/api/artists?limit=3&cursor=' + r1.page.next_cursor)).json();
  assert.deepEqual([r2.data.map((a) => a.name), r2.page.next_cursor], [['Z3', 'Z4'], null]);
  for (const q of ['limit=0', 'limit=201', 'limit=x']) assert.deepEqual((await (await call(e, '/music/api/albums?' + q)).json()).error, { code: 'common.bad_params', detail: { field: 'limit' } }, q);
  for (const p of ['/music/api/albums?cursor=bad!', '/music/api/artists?cursor=' + p1.page.next_cursor]) assert.deepEqual((await (await call(e, p)).json()).error, { code: 'common.bad_params', detail: { field: 'cursor' } }, p);
});

/* ================= 迁移 / 配置 ================= */

test('上限按 kind 分开算：专辑 100、单曲 500；单曲记录不占专辑名额', async () => {
  assert.equal(MU.MUSIC_LIMITS.albums, 100);
  assert.equal(MU.MUSIC_LIMITS.singles, 500);
  const db = makeD1();
  const ins = db.raw.prepare("INSERT INTO music_albums (title, kind) VALUES (?, ?)");
  for (let i = 0; i < 99; i++) ins.run('a' + i, 'album');
  for (let i = 0; i < 5; i++) ins.run('s' + i, 'single');
  const ok = await MU.createAlbum(db, MU.parseAlbum({ title: '第 100 张' }, false), Date.now());
  assert.ok(!('error' in ok), JSON.stringify(ok));
  assert.deepEqual(await MU.createAlbum(db, MU.parseAlbum({ title: '第 101 张' }, false), Date.now()), { error: 'music.limit_reached', detail: { limit: 'albums' } });
});

/* ================= 单曲 / 专辑分类（音乐 v1.13 ②；Gray 2026-11-14 17:33 定） ================= */

test('单曲：POST /albums 收 kind（缺省 album、别的值 400 field kind）；listAlbums 每条带 kind；上限按 kind 走（单曲 500 满了 409 music.limit_reached）', async () => {
  assert.deepEqual(MU.parseAlbum({ title: 'A' }, false).fields.kind, 'album');
  assert.deepEqual(MU.parseAlbum({ title: 'A', kind: 'single' }, false).fields.kind, 'single');
  assert.deepEqual(MU.parseAlbum({ title: 'A', kind: 'ep' }, false), { error: 'common.bad_params', detail: { field: 'kind' } });
  const e = makeEnv();
  const a = await mu(e, 'POST', '/albums', { title: 'Blue', artist: 'Joni Mitchell' });
  assert.equal(a.status, 201);
  const s = await mu(e, 'POST', '/albums', { title: 'Both Sides Now', artist: 'Joni Mitchell', kind: 'single' });
  assert.equal(s.status, 201);
  const sj = (await s.json()).data;
  assert.deepEqual([sj.title, sj.kind, sj.tracks], ['Both Sides Now', 'single', []], '写接口只回这一条');
  assert.equal((await mu(e, 'POST', '/albums', { title: 'x', kind: 'ep' })).status, 400);
  const list = await albumsOf(e, null);
  assert.deepEqual(list.map((x) => x.kind), ['album', 'single'], '访客的歌单也带 kind');
  assert.equal(e.db.raw.prepare('SELECT kind FROM music_albums WHERE id = ?').get(sj.id).kind, 'single');
  /* 单曲上限 500，专辑 100：各算各的 */
  const db = makeD1();
  const ins = db.raw.prepare('INSERT INTO music_albums (title, kind) VALUES (?, ?)');
  for (let i = 0; i < 100; i++) ins.run('a' + i, 'album');
  for (let i = 0; i < 499; i++) ins.run('s' + i, 'single');
  assert.deepEqual(await MU.createAlbum(db, MU.parseAlbum({ title: '专辑满了' }, false), Date.now()), { error: 'music.limit_reached', detail: { limit: 'albums' } });
  const ok = await MU.createAlbum(db, MU.parseAlbum({ title: '第 500 首', kind: 'single' }, false), Date.now());
  assert.ok(ok.id, '专辑满了不挡单曲');
  assert.deepEqual(await MU.createAlbum(db, MU.parseAlbum({ title: '第 501 首', kind: 'single' }, false), Date.now()), { error: 'music.limit_reached', detail: { limit: 'singles' } });
});

test('单曲：只能有 1 首，第 2 首 409 music.limit_reached（limit single，不写 R2）；专辑照旧多首；封面不受影响', async () => {
  const e = makeEnv();
  const sid = await album(e, { kind: 'single', title: 'River' });
  const r1 = await upTrack(e, sid, 'no=1&title=River&duration=240');
  assert.equal(r1.status, 201);
  const keys = e.r2m.m.size;
  const r2 = await upTrack(e, sid, 'no=2&title=Again&duration=10');
  assert.equal(r2.status, 409);
  assert.deepEqual(await r2.json(), { ok: false, error: { code: 'music.limit_reached', detail: { limit: 'single' } } });
  assert.equal(e.r2m.m.size, keys, '被拒的那首没写进 R2');
  assert.equal((await call(e, `/music/api/albums/${sid}/cover`, { who: 'owner', method: 'PUT', body: WEBP, type: 'image/webp' })).status, 200);
  const aid = await album(e);
  assert.equal((await upTrack(e, aid, 'no=1&title=a')).status, 201);
  assert.equal((await upTrack(e, aid, 'no=2&title=b')).status, 201);
  const list = await albumsOf(e, 'owner');
  assert.deepEqual(list.map((x) => [x.kind, x.tracks.length]), [['single', 1], ['album', 2]]);
});

test('PATCH /albums/<id> 改 kind：专辑 ≤1 首才能转单曲（否则 409 music.single_has_tracks）；单曲转专辑直接转；两个方向都按目标上限（超限 409 music.limit_reached）；坏值 400 field kind', async () => {
  assert.deepEqual(MU.parseAlbum({ kind: 'x' }, true), { error: 'common.bad_params', detail: { field: 'kind' } });
  assert.deepEqual(MU.parseAlbum({ kind: 'single' }, true), { fields: { kind: 'single' } });
  assert.deepEqual(MU.parseAlbum({}, true), { error: 'common.bad_request' }, '一项都没有');
  const e = makeEnv();
  const edit = ({ id, ...body }) => mu(e, 'PATCH', '/albums/' + id, body);
  const kindOf = (id) => e.db.raw.prepare('SELECT kind FROM music_albums WHERE id = ?').get(id).kind;
  /* 空专辑、1 首的专辑 → 单曲可以 */
  const a0 = await album(e, { title: 'Empty' });
  assert.equal((await edit({ id: a0, kind: 'single' })).status, 200);
  assert.equal(kindOf(a0), 'single');
  const a1 = await album(e, { title: 'One' });
  await upTrack(e, a1, 'no=1&title=x');
  const r = await edit({ id: a1, kind: 'single', title: 'One (single)' });
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).data.kind, 'single');
  assert.equal(e.db.raw.prepare('SELECT title FROM music_albums WHERE id = ?').get(a1).title, 'One (single)', '同时改别的字段照常');
  /* 2 首的专辑 → 单曲 409 single-tracks，没改 */
  const a2 = await album(e, { title: 'Two' });
  await upTrack(e, a2, 'no=1&title=x');
  await upTrack(e, a2, 'no=2&title=y');
  const bad = await edit({ id: a2, kind: 'single' });
  assert.equal(bad.status, 409);
  assert.equal((await bad.json()).error.code, 'music.single_has_tracks');
  assert.equal(kindOf(a2), 'album');
  /* 单曲 → 专辑直接转；转了以后能再传第 2 首 */
  assert.equal((await edit({ id: a1, kind: 'album' })).status, 200);
  assert.equal(kindOf(a1), 'album');
  assert.equal((await upTrack(e, a1, 'no=2&title=z')).status, 201);
  /* 一样的 kind 当没改；不在 404 */
  assert.equal((await edit({ id: a2, kind: 'album' })).status, 200);
  assert.equal((await edit({ id: 999, kind: 'album' })).status, 404);
  /* 按目标上限：专辑满 100 时单曲转不了专辑；单曲满 500 时专辑转不了单曲 */
  const db = makeD1();
  const ins = db.raw.prepare('INSERT INTO music_albums (title, kind) VALUES (?, ?)');
  for (let i = 0; i < 100; i++) ins.run('a' + i, 'album');
  for (let i = 0; i < 500; i++) ins.run('s' + i, 'single');
  const sId = Number(db.raw.prepare("SELECT id FROM music_albums WHERE kind = 'single' LIMIT 1").get().id);
  const aId = Number(db.raw.prepare("SELECT id FROM music_albums WHERE kind = 'album' LIMIT 1").get().id);
  assert.deepEqual(await MU.updateAlbum(db, { id: sId, fields: { kind: 'album' } }, Date.now()), { error: 'music.limit_reached', detail: { limit: 'albums' } });
  assert.deepEqual(await MU.updateAlbum(db, { id: aId, fields: { kind: 'single' } }, Date.now()), { error: 'music.limit_reached', detail: { limit: 'singles' } });
  db.raw.prepare('DELETE FROM music_albums WHERE id = ?').run(aId);
  assert.deepEqual(await MU.updateAlbum(db, { id: sId, fields: { kind: 'album' } }, Date.now()), { removed: [] }, '专辑有空位就能转');
});

test('单曲进索引 / AI 读接口带 kind：索引副标题标「单曲」/ Single；reader 每条带 kind', async () => {
  const e = makeEnv();
  const sid = await album(e, { kind: 'single', title: 'Big Yellow Taxi' });
  await upTrack(e, sid, 'no=1&title=' + encodeURIComponent('Big Yellow Taxi') + '&duration=135');
  const aid = await album(e);
  const ix = await SI.buildIndex(e.db);
  assert.equal(ix.items.find((it) => it.id === 'album:' + sid).subtitle, '音乐 · 单曲 · Joni Mitchell · 1971');
  assert.equal(ix.items.find((it) => it.id === 'album:' + sid + ':en').subtitle, 'Music · Single · Joni Mitchell · 1971');
  assert.equal(ix.items.find((it) => it.id === 'album:' + aid).subtitle, '音乐 · Joni Mitchell · 1971', '专辑照旧');
  const RD = await import(W + '/reader.js');
  const r = await RD.listAlbums({ D1_MUSIC: e.db }, { q: 'joni mitchell 的单曲' });
  assert.deepEqual(r.albums.map((a) => [a.title, a.kind]), [['Big Yellow Taxi', 'single'], ['Blue', 'album']]);
});

/* ================= M1 后端（音乐分层方案 v1.18 十 / 十一 / 7.3 / 7.6） ================= */

const upCover = (e, id) => call(e, `/music/api/albums/${id}/cover`, { who: 'owner', method: 'PUT', body: WEBP, type: 'image/webp' });
/** 库里的一行；id / album_id / artist_id 转成字符串（同接口的 ID，SGX-API-001 §6.3；artist_id 0 = 没有歌手 → '0'） */
const rowOf = (e, t, id) => {
  const r = e.db.raw.prepare(`SELECT * FROM ${t} WHERE id = ?`).get(id);
  if (!r) return r;
  for (const k of ['id', 'album_id', 'artist_id']) if (k in r) r[k] = String(r[k]);
  return r;
};
const artists = (e) => e.db.raw.prepare('SELECT id, name FROM music_artists ORDER BY id').all().map((r) => r.name);
/** 让 D1 下一个写曲目的 batch 在最后多跑一条坏语句：整批真回滚（测原子性和 R2 顺序；搜索索引重建那些只读 batch 不算） */
function failNextBatch(e) {
  const orig = e.db.batch;
  e.db.batch = async (list) => {
    if (!list.some((st) => /^UPDATE music_tracks/.test(st.sql || ''))) return orig(list);
    e.db.batch = orig;
    return orig([...list, e.db.prepare('INSERT INTO no_such_table VALUES (1)')]);
  };
}

test('M1 校验：PATCH /tracks/<id> 收 artist（字符串）/ album_id（专辑 id 字符串 = 移到专辑，null = 移出变单曲）；坏值 400 common.bad_params（detail.field）', () => {
  const bad = (field) => ({ error: 'common.bad_params', detail: { field } });
  assert.deepEqual(MU.parseTrack({ album_id: '5' }), { fields: { album_id: 5 } });
  assert.deepEqual(MU.parseTrack({ album_id: 5 }), { fields: { album_id: 5 } });
  assert.deepEqual(MU.parseTrack({ album_id: null }), { fields: { album_id: 0 } }, 'null = 移出变单曲');
  for (const v of [0, '0', -1, 1.5, 'x', true, '']) assert.deepEqual(MU.parseTrack({ album_id: v }), bad('album_id'), String(v));
  assert.deepEqual(MU.parseTrack({ artist: '  周杰伦  ' }).fields, { artist: '周杰伦' });
  assert.deepEqual(MU.parseTrack({ artist: '' }).fields, { artist: '' });
  assert.deepEqual(MU.parseTrack({ artist: 3 }), bad('artist'));
  assert.deepEqual(MU.parseTrack({}), { error: 'common.bad_request' }, '一项都没有');
  assert.deepEqual(MU.parseAlbum({ artist: {} }, true), bad('artist'));
  assert.deepEqual(MU.parseAlbum({ title: 'A', artist: 1 }, false), bad('artist'));
});

test('M1 十一 1：GET /music/api/albums 每首曲目带歌手名（按 artist_id 对 music_artists；没有 → 空、artist_id null），访客和站长都有', async () => {
  const e = makeEnv();
  const id = await album(e);
  const t1 = (await (await upTrack(e, id, 'no=1&title=A')).json()).data.id;
  const t2 = (await (await upTrack(e, id, 'no=2&title=B')).json()).data.id;
  assert.equal((await mu(e, 'PATCH', '/tracks/' + t1, { artist: 'Joni Mitchell' })).status, 200);
  for (const who of [null, 'owner']) {
    const list = await albumsOf(e, who);
    assert.deepEqual(list[0].tracks.map((t) => [t.id, t.artist]), [[t1, 'Joni Mitchell'], [t2, '']], String(who));
  }
  /* artist_id 指向不存在的歌手（脏数据）→ 空，不报错 */
  e.db.raw.prepare('UPDATE music_tracks SET artist_id = 999 WHERE id = ?').run(t2);
  assert.equal((await albumsOf(e))[0].tracks[1].artist, '');
});

test('M1 十一 4：歌手按名字匹配——去首尾空格后完全一致才算同一个，不合并繁简 / 大小写；没有就建；空 → artist_id 0 不建（POST /albums / PATCH /albums/<id> / PATCH /tracks/<id>）', async () => {
  const e = makeEnv();
  const a = await album(e, { artist: '  周杰伦 ' });
  assert.equal(rowOf(e, 'music_albums', a).artist, '周杰伦', '文本留作显示名');
  const jay = rowOf(e, 'music_albums', a).artist_id;
  assert.ok(jay > 0);
  assert.deepEqual(artists(e), ['周杰伦']);
  const b = await album(e, { title: 'B', artist: '周杰伦' });
  assert.equal(rowOf(e, 'music_albums', b).artist_id, jay, '同名对上同一个');
  const c = await album(e, { title: 'C', artist: '周杰倫' });
  const d = await album(e, { title: 'D', artist: 'jay chou' });
  await album(e, { title: 'E', artist: 'Jay Chou' });
  assert.deepEqual(artists(e), ['周杰伦', '周杰倫', 'jay chou', 'Jay Chou'], '繁简、大小写各算一个');
  assert.notEqual(rowOf(e, 'music_albums', c).artist_id, jay);
  const none = await album(e, { title: 'F', artist: '   ' });
  assert.equal(rowOf(e, 'music_albums', none).artist_id, '0');
  assert.equal((await album(e, { title: 'G', artist: undefined })) > 0, true);
  assert.equal(artists(e).length, 4, '空歌手不建');
  /* PATCH /albums/<id>：改歌手写 artist_id；改成空 → 0；不改歌手不动 artist_id */
  assert.equal((await mu(e, 'PATCH', '/albums/' + d, { artist: '周杰伦' })).status, 200);
  assert.equal(rowOf(e, 'music_albums', d).artist_id, jay);
  assert.equal((await mu(e, 'PATCH', '/albums/' + d, { title: 'D2' })).status, 200);
  assert.equal(rowOf(e, 'music_albums', d).artist_id, jay);
  assert.equal((await mu(e, 'PATCH', '/albums/' + d, { artist: '' })).status, 200);
  assert.deepEqual([rowOf(e, 'music_albums', d).artist, rowOf(e, 'music_albums', d).artist_id], ['', '0']);
  assert.equal((await mu(e, 'PATCH', '/albums/' + c, { artist: 'Muse' })).status, 200);
  assert.equal(artists(e).at(-1), 'Muse', 'PATCH /albums/<id> 没有就建');
  /* PATCH /tracks/<id>：改歌手写 artist_id（同名对上、空 → 0） */
  const t = (await (await upTrack(e, a, 'no=1&title=晴天')).json()).data.id;
  assert.equal(rowOf(e, 'music_tracks', t).artist_id, '0', '旧数据 / 新传的曲目不回填（十一 6）');
  await mu(e, 'PATCH', '/tracks/' + t, { artist: ' 周杰伦' });
  assert.equal(rowOf(e, 'music_tracks', t).artist_id, jay);
  await mu(e, 'PATCH', '/tracks/' + t, { artist: '' });
  assert.equal(rowOf(e, 'music_tracks', t).artist_id, '0');
  assert.equal(artists(e).length, 5);
});

test('M1 十一 6：旧数据 artist_id 不回填——改到哪条补哪条，别的不动', async () => {
  const e = makeEnv();
  const a = await album(e);
  const b = await album(e, { title: 'Hejira' });
  e.db.raw.prepare('UPDATE music_albums SET artist_id = 0').run();
  await mu(e, 'PATCH', '/albums/' + a, { artist: 'Joni Mitchell' });
  assert.ok(rowOf(e, 'music_albums', a).artist_id > 0);
  assert.equal(rowOf(e, 'music_albums', b).artist_id, '0', '没改的那张不动');
});

test('M1 曲目改歌手：单曲里的曲目改歌手，单曲记录的歌手（文本 + artist_id）跟着改；单曲记录改歌手，它的曲目跟着改', async () => {
  const e = makeEnv();
  const s = await album(e, { kind: 'single', title: 'River', artist: '' });
  const t = (await (await upTrack(e, s, 'no=1&title=River')).json()).data.id;
  await mu(e, 'PATCH', '/tracks/' + t, { artist: 'Joni Mitchell' });
  const jm = rowOf(e, 'music_tracks', t).artist_id;
  assert.deepEqual([rowOf(e, 'music_albums', s).artist, rowOf(e, 'music_albums', s).artist_id], ['Joni Mitchell', jm]);
  await mu(e, 'PATCH', '/albums/' + s, { artist: 'Herbie Hancock' });
  assert.equal(rowOf(e, 'music_tracks', t).artist_id, rowOf(e, 'music_albums', s).artist_id);
  assert.notEqual(rowOf(e, 'music_tracks', t).artist_id, jm);
  /* 专辑改歌手不动曲目（专辑里的曲目各有各的歌手） */
  const a = await album(e);
  const t2 = (await (await upTrack(e, a, 'no=1&title=A')).json()).data.id;
  await mu(e, 'PATCH', '/albums/' + a, { artist: 'Someone' });
  assert.equal(rowOf(e, 'music_tracks', t2).artist_id, '0');
});

test('M1 移到专辑：只能移到 kind=album（单曲 400 reason target_single）；本来那张 400 reason same_album（十一 5）；目标不在 404（field album_id）；满 200 首 409；曲序接在最后；移空的专辑保留（十一 3）', async () => {
  const e = makeEnv();
  const a = await album(e, { title: 'A' });
  const b = await album(e, { title: 'B' });
  const s = await album(e, { kind: 'single', title: 'S' });
  const t = (await (await upTrack(e, a, 'no=1&title=x')).json()).data.id;
  await upTrack(e, b, 'no=4&title=y');
  const r1 = await mu(e, 'PATCH', '/tracks/' + t, { album_id: s });
  assert.equal(r1.status, 400);
  assert.deepEqual((await r1.json()).error, { code: 'common.bad_params', detail: { reason: 'target_single' } });
  const r2 = await mu(e, 'PATCH', '/tracks/' + t, { album_id: a, title: 'changed' });
  assert.equal(r2.status, 400);
  assert.deepEqual((await r2.json()).error, { code: 'common.bad_params', detail: { reason: 'same_album' } });
  assert.equal(rowOf(e, 'music_tracks', t).title, 'x', '被拒时别的字段也没改');
  const r3 = await mu(e, 'PATCH', '/tracks/' + t, { album_id: 999 });
  assert.equal(r3.status, 404);
  assert.deepEqual((await r3.json()).error, { code: 'common.not_found', detail: { field: 'album_id' } });
  assert.equal((await mu(e, 'PATCH', '/tracks/' + 999, { album_id: b })).status, 404);
  const ok = await mu(e, 'PATCH', '/tracks/' + t, { album_id: b });
  assert.equal(ok.status, 200);
  assert.deepEqual([(await ok.json()).data].map((x) => [x.id, x.album_id, x.no]), [[t, b, 5]], '回这一首（带新的 album_id）');
  const list = await albumsOf(e);
  assert.deepEqual(list.map((x) => [x.title, x.tracks.map((tr) => [tr.title, tr.no])]), [['A', []], ['B', [['y', 4], ['x', 5]]], ['S', []]]);
  assert.ok(rowOf(e, 'music_albums', a), '专辑最后一首移走：专辑保留');
  /* 满 200 首 */
  const ins = e.db.raw.prepare('INSERT INTO music_tracks (album_id, no, title) VALUES (?, ?, ?)');
  for (let i = 0; i < 199; i++) ins.run(a, i, 'f' + i);
  const t3 = (await (await upTrack(e, a, 'no=1&title=z')).json()).data.id;
  const full = await mu(e, 'PATCH', '/tracks/' + t, { album_id: a });
  assert.equal(full.status, 409);
  assert.deepEqual((await full.json()).error, { code: 'music.limit_reached', detail: { limit: 'tracks' } });
  assert.equal(rowOf(e, 'music_tracks', t).album_id, b);
  assert.ok(t3);
});

test('M1 7.6 单曲划进专辑：空单曲记录（和令牌）删掉、它的封面 R2 文件也删（D1 提交成功之后才删）；曲目用专辑封面', async () => {
  const e = makeEnv();
  const a = await album(e, { title: 'Blue' });
  await upCover(e, a);
  const albumCover = rowOf(e, 'music_albums', a).cover;
  const s = await album(e, { kind: 'single', title: 'River' });
  const t = (await (await upTrack(e, s, 'no=1&title=River')).json()).data.id;
  await new Promise((r) => setTimeout(r, 3));
  await upCover(e, s);
  const singleCover = rowOf(e, 'music_albums', s).cover;
  await call(e, `/music/api/albums/${s}/play`, { who: 'owner', method: 'POST' });
  /* 记下 R2 删封面那一刻 D1 里单曲记录还在不在：必须已经不在（先提交 D1 再删 R2） */
  const seen = [];
  const del = e.r2m.delete.bind(e.r2m);
  e.r2m.delete = async (k) => { seen.push([k, !!rowOf(e, 'music_albums', s)]); return del(k); };
  const r = await mu(e, 'PATCH', '/tracks/' + t, { album_id: a });
  assert.equal(r.status, 200);
  assert.deepEqual(seen, [[singleCover, false]]);
  assert.equal(rowOf(e, 'music_albums', s), undefined, '空单曲记录删了');
  assert.equal(e.db.raw.prepare('SELECT COUNT(*) AS n FROM music_tokens WHERE album_id = ?').get(s).n, 0);
  assert.equal(e.r2m.m.has(singleCover), false, '单曲自己的封面丢弃');
  assert.equal(e.r2m.m.has(albumCover), true);
  assert.equal(rowOf(e, 'music_tracks', t).album_id, a);
  assert.equal((await r.json()).data.album_id, a);
  const j = await albumsOf(e);
  assert.deepEqual(j.map((x) => [x.kind, x.title, x.cover, x.tracks.map((tr) => tr.title)]), [['album', 'Blue', true, ['River']]], '曲目跟专辑走，用专辑封面');
});

test('M1 R2 顺序（失败路径）：单曲划进专辑时 D1 写失败 → 单曲记录、单曲旧封面都不动', async () => {
  const e = makeEnv();
  const a = await album(e, { title: 'Blue' });
  const s = await album(e, { kind: 'single', title: 'River' });
  const t = (await (await upTrack(e, s, 'no=1&title=River')).json()).data.id;
  await upCover(e, s);
  const singleCover = rowOf(e, 'music_albums', s).cover;
  failNextBatch(e);
  const r = await mu(e, 'PATCH', '/tracks/' + t, { album_id: a });
  assert.equal(r.status, 500);
  assert.equal(e.r2m.m.has(singleCover), true, 'D1 没提交，单曲旧封面不删');
  assert.ok(rowOf(e, 'music_albums', s), '单曲记录还在（整批回滚）');
  assert.equal(rowOf(e, 'music_tracks', t).album_id, s);
});

test('M1 十一 2 / 7.6 移出专辑变单曲（album_id null）：回这一首 + 新的 album_id；名 = 曲名、歌手 = 曲目的 artist_id（显示名取歌手表）、年份 = 原专辑、封面复制成新 key、排在最后；原专辑保留；本来是单曲 400 reason already_single', async () => {
  const e = makeEnv();
  const a = await album(e, { title: 'Blue', year: 1971 });
  await upCover(e, a);
  const albumCover = rowOf(e, 'music_albums', a).cover;
  const later = await album(e, { kind: 'single', title: 'Later' });
  const t = (await (await upTrack(e, a, 'no=3&title=River')).json()).data.id;
  await mu(e, 'PATCH', '/tracks/' + t, { artist: 'Joni Mitchell' });
  const jm = rowOf(e, 'music_tracks', t).artist_id;
  const r = await mu(e, 'PATCH', '/tracks/' + t, { album_id: null });
  assert.equal(r.status, 200);
  const back = (await r.json()).data;
  assert.equal(back.id, t, '回的是这一首');
  const sid = back.album_id;
  assert.ok(sid > 0 && sid !== a, '带新单曲的 album_id（前端自己重拉列表）');
  const j = await albumsOf(e);
  const s = rowOf(e, 'music_albums', sid);
  assert.deepEqual([s.kind, s.title, s.artist, s.artist_id, s.year], ['single', 'River', 'Joni Mitchell', jm, 1971]);
  assert.ok(s.cover && s.cover !== albumCover, '封面是新 key，不共用');
  assert.match(s.cover, new RegExp(`^music/t${t}/cover-\\d+\\.webp$`));
  assert.deepEqual(e.r2m.m.get(s.cover).bytes, e.r2m.m.get(albumCover).bytes, '内容是复制的');
  assert.equal(e.r2m.m.get(s.cover).httpMetadata.contentType, 'image/webp');
  assert.deepEqual([rowOf(e, 'music_tracks', t).album_id, rowOf(e, 'music_tracks', t).no], [sid, 1]);
  assert.deepEqual(j.map((x) => [x.id, x.kind, x.tracks.length]), [[a, 'album', 0], [later, 'single', 0], [sid, 'single', 1]], '原专辑空了也保留；新单曲排最后');
  assert.ok(s.pos > rowOf(e, 'music_albums', later).pos);
  /* 删原专辑不连带新单曲的封面 */
  await mu(e, 'DELETE', '/albums/' + a);
  assert.equal(e.r2m.m.has(albumCover), false);
  assert.equal(e.r2m.m.has(s.cover), true);
  /* 本来就是单曲 → 400 already-single */
  const again = await mu(e, 'PATCH', '/tracks/' + t, { album_id: null });
  assert.equal(again.status, 400);
  assert.deepEqual((await again.json()).error, { code: 'common.bad_params', detail: { reason: 'already_single' } });
});

test('M1 移出变单曲：同一请求里改名 / 改歌手照新值建单曲；原专辑没封面 → 单曲没封面；歌手 0 → 单曲歌手空', async () => {
  const e = makeEnv();
  const a = await album(e, { title: 'Blue', year: 0 });
  const t1 = (await (await upTrack(e, a, 'no=1&title=x')).json()).data.id;
  const t2 = (await (await upTrack(e, a, 'no=2&title=y')).json()).data.id;
  const j1 = await (await mu(e, 'PATCH', '/tracks/' + t1, { album_id: null, title: 'New Name', artist: 'Muse' })).json();
  const s1 = rowOf(e, 'music_albums', j1.data.album_id);
  assert.deepEqual([s1.title, s1.artist, s1.cover, s1.year], ['New Name', 'Muse', '', 0]);
  assert.equal(s1.artist_id, rowOf(e, 'music_tracks', t1).artist_id);
  assert.ok(s1.artist_id > 0);
  const j2 = await (await mu(e, 'PATCH', '/tracks/' + t2, { album_id: null })).json();
  const s2 = rowOf(e, 'music_albums', j2.data.album_id);
  assert.deepEqual([s2.title, s2.artist, s2.artist_id], ['y', '', '0']);
  assert.equal(e.r2m.m.size, 2, '只有两首音频，没有凭空的封面');
});

test('M1 移出变单曲：单曲满 500 → 409 music.limit_reached（不复制封面）', async () => {
  const e = makeEnv();
  const a = await album(e);
  await upCover(e, a);
  const t = (await (await upTrack(e, a, 'no=1&title=x')).json()).data.id;
  const ins = e.db.raw.prepare("INSERT INTO music_albums (title, kind) VALUES (?, 'single')");
  for (let i = 0; i < 500; i++) ins.run('s' + i);
  const size = e.r2m.m.size;
  const r = await mu(e, 'PATCH', '/tracks/' + t, { album_id: null });
  assert.equal(r.status, 409);
  assert.equal((await r.json()).error.code, 'music.limit_reached');
  assert.equal(e.r2m.m.size, size);
  assert.equal(rowOf(e, 'music_tracks', t).album_id, a);
});

test('M1 R2 顺序（失败路径）：移出变单曲时封面副本先于 D1 复制，D1 写失败就删掉副本；不留单曲、不留新歌手（同一 batch 回滚）', async () => {
  const e = makeEnv();
  const a = await album(e);
  await upCover(e, a);
  const t = (await (await upTrack(e, a, 'no=1&title=x')).json()).data.id;
  const before = [...e.r2m.m.keys()].sort();
  const order = [];
  const put = e.r2m.put.bind(e.r2m);
  e.r2m.put = async (k, v, o) => { order.push('r2-put'); return put(k, v, o); };
  const batch = e.db.batch;
  e.db.batch = async (list) => { if (list.some((st) => /^UPDATE music_tracks/.test(st.sql || ''))) order.push('d1-batch'); return batch(list); };
  failNextBatch(e);
  const r = await mu(e, 'PATCH', '/tracks/' + t, { album_id: null, artist: 'Brand New Artist' });
  assert.equal(r.status, 500);
  assert.deepEqual(order, ['r2-put', 'd1-batch'], '先复制 R2，再写 D1');
  assert.deepEqual([...e.r2m.m.keys()].sort(), before, '副本删了，原封面还在');
  assert.equal(e.db.raw.prepare("SELECT COUNT(*) AS n FROM music_albums WHERE kind = 'single'").get().n, 0);
  assert.equal(rowOf(e, 'music_tracks', t).album_id, a);
  assert.deepEqual(artists(e), ['Joni Mitchell'], '新歌手跟着回滚');
  /* 复制本身失败 → 503 common.unavailable（reason storage），D1 不动 */
  e.r2m.put = async () => { throw new Error('r2 down'); };
  const r2 = await mu(e, 'PATCH', '/tracks/' + t, { album_id: null });
  assert.equal(r2.status, 503);
  assert.equal((await r2.json()).error.code, 'common.unavailable');
  assert.equal(rowOf(e, 'music_tracks', t).album_id, a);
  assert.equal(e.db.raw.prepare("SELECT COUNT(*) AS n FROM music_albums WHERE kind = 'single'").get().n, 0);
});

test('M1 上传：R2 写完、D1 写失败 → 当场删掉刚写的文件（音频、封面都一样；换封面时旧封面不动）', async () => {
  const e = makeEnv();
  const id = await album(e);
  await upCover(e, id);
  const oldCover = rowOf(e, 'music_albums', id).cover;
  const prep = e.db.prepare;
  e.db.prepare = (sql) => (/^(INSERT INTO music_tracks|UPDATE music_albums SET cover)/.test(sql) ? { bind: () => ({ run: async () => { throw new Error('d1 down'); } }) } : prep(sql));
  const r = await upTrack(e, id, 'no=1&title=x');
  assert.equal(r.status, 500);
  await new Promise((r2) => setTimeout(r2, 3));
  const c = await upCover(e, id);
  assert.equal(c.status, 500);
  e.db.prepare = prep;
  assert.deepEqual([...e.r2m.m.keys()], [oldCover], '没有孤儿：新音频、新封面都删了，旧封面还在');
  assert.equal(rowOf(e, 'music_albums', id).cover, oldCover);
  assert.equal(e.db.raw.prepare('SELECT COUNT(*) AS n FROM music_tracks').get().n, 0);
});

/* ================= M3（十二 M3 第 4 条）：单条删曲目 ================= */

test('M3 删单曲唯一一首（DELETE /tracks/<id>）：空单曲记录、令牌、封面 R2 文件一起删（D1 提交成功之后才删 R2）；站长（music-manage，不是 root）就能删', async () => {
  const e = makeEnv();
  const s = await album(e, { kind: 'single', title: 'River' });
  const t = (await (await upTrack(e, s, 'no=1&title=River')).json()).data.id;
  await upCover(e, s);
  const cover = rowOf(e, 'music_albums', s).cover;
  const audio = rowOf(e, 'music_tracks', t).r2_key;
  await call(e, `/music/api/albums/${s}/play`, { who: 'owner', method: 'POST' });
  const seen = [];
  const del = e.r2m.delete.bind(e.r2m);
  e.r2m.delete = async (k) => { seen.push([k, !!rowOf(e, 'music_albums', s)]); return del(k); };
  /* styrigx = 站长：默认组有 music-manage、没有 root（DELETE /albums/<id> 不够），DELETE /tracks/<id> 照样能删 */
  const r = await mu(e, 'DELETE', '/tracks/' + t, undefined, 'styrigx');
  assert.equal(r.status, 200);
  assert.deepEqual(seen, [[audio, false], [cover, false]], '音频、封面都在 D1 提交之后删');
  assert.equal(rowOf(e, 'music_albums', s), undefined, '空单曲记录删了');
  assert.equal(e.db.raw.prepare('SELECT COUNT(*) AS n FROM music_tokens WHERE album_id = ?').get(s).n, 0);
  assert.equal(e.r2m.m.size, 0);
  assert.deepEqual((await r.json()).data, { id: t });
  assert.deepEqual(await albumsOf(e), []);
  /* 对照：同一个站长删单曲记录本身（DELETE /albums/<id>）不够档 */
  const s2 = await album(e, { kind: 'single', title: 'Lake' });
  assert.equal((await mu(e, 'DELETE', '/albums/' + s2, undefined, 'styrigx')).status, 403);
});

test('M3 删专辑里的曲目（DELETE /tracks/<id>）：专辑保留，删到空也保留（十一 3）；封面不动', async () => {
  const e = makeEnv();
  const a = await album(e, { title: 'Blue' });
  const t1 = (await (await upTrack(e, a, 'no=1&title=A')).json()).data.id;
  const t2 = (await (await upTrack(e, a, 'no=2&title=B')).json()).data.id;
  await upCover(e, a);
  const cover = rowOf(e, 'music_albums', a).cover;
  assert.equal((await mu(e, 'DELETE', '/tracks/' + t1)).status, 200);
  assert.deepEqual((await (await mu(e, 'DELETE', '/tracks/' + t2)).json()).data, { id: t2 });
  const j = await albumsOf(e);
  assert.deepEqual(j.map((x) => [x.kind, x.title, x.cover, x.tracks.length]), [['album', 'Blue', true, 0]]);
  assert.deepEqual([...e.r2m.m.keys()], [cover]);
  assert.equal((await (await mu(e, 'DELETE', '/tracks/' + t2)).json()).error.code, 'common.not_found');
});

test('M3 R2 顺序（失败路径）：删单曲唯一一首时 D1 写失败 → 曲目、单曲记录、音频、封面都不动', async () => {
  const e = makeEnv();
  const s = await album(e, { kind: 'single', title: 'River' });
  const t = (await (await upTrack(e, s, 'no=1&title=River')).json()).data.id;
  await upCover(e, s);
  const keys = [...e.r2m.m.keys()].sort();
  const orig = e.db.batch;
  e.db.batch = async (list) => {
    if (!list.some((st) => /^DELETE FROM music_tracks WHERE id/.test(st.sql || ''))) return orig(list);
    e.db.batch = orig;
    return orig([...list, e.db.prepare('INSERT INTO no_such_table VALUES (1)')]);
  };
  const r = await mu(e, 'DELETE', '/tracks/' + t);
  assert.equal(r.status, 500);
  assert.ok(rowOf(e, 'music_tracks', t));
  assert.ok(rowOf(e, 'music_albums', s));
  assert.deepEqual([...e.r2m.m.keys()].sort(), keys);
});

/* ================= M3（Gray 审 1、3）：单曲改名 / 改年份一个 PATCH /tracks/<id>、一个 batch ================= */

test('M3 校验：PATCH /tracks/<id> 收 year（0 / 空 = 不填，1900–2100），别的值 400 common.bad_params（field year）', () => {
  assert.deepEqual(MU.parseTrack({ year: 1971 }).fields, { year: 1971 });
  assert.deepEqual(MU.parseTrack({ year: '2100' }).fields, { year: 2100 });
  for (const v of [0, '0', '']) assert.deepEqual(MU.parseTrack({ year: v }).fields, { year: 0 }, String(v));
  for (const v of [1899, 2101, 1971.5, 'x', true, {}]) assert.deepEqual(MU.parseTrack({ year: v }), { error: 'common.bad_params', detail: { field: 'year' } }, String(v));
});

test('M3 单曲改名 / 年份：PATCH /tracks/<id> 一个请求，曲目名、单曲记录名、单曲年份一起改；只改年份也行；专辑里的曲目改名不动专辑名', async () => {
  const e = makeEnv();
  const s = await album(e, { kind: 'single', title: 'River', year: 1970 });
  const t = (await (await upTrack(e, s, 'no=1&title=River')).json()).data.id;
  const r = await mu(e, 'PATCH', '/tracks/' + t, { title: 'River (Live)', year: 1971 });
  assert.equal(r.status, 200);
  assert.equal(rowOf(e, 'music_tracks', t).title, 'River (Live)');
  assert.deepEqual([rowOf(e, 'music_albums', s).title, rowOf(e, 'music_albums', s).year], ['River (Live)', 1971]);
  assert.deepEqual([(await r.json()).data.title, (await albumsOf(e)).map((a) => [a.kind, a.title, a.year, a.tracks[0].title])], ['River (Live)', [['single', 'River (Live)', 1971, 'River (Live)']]]);
  /* 只改年份（曲目本身没有要改的列）；0 = 清空 */
  assert.equal((await mu(e, 'PATCH', '/tracks/' + t, { year: 0 })).status, 200);
  assert.deepEqual([rowOf(e, 'music_albums', s).title, rowOf(e, 'music_albums', s).year], ['River (Live)', 0]);
  /* 专辑里的曲目改名：专辑名不动 */
  const a = await album(e, { title: 'Blue' });
  const t2 = (await (await upTrack(e, a, 'no=1&title=A')).json()).data.id;
  await mu(e, 'PATCH', '/tracks/' + t2, { title: 'A2' });
  assert.equal(rowOf(e, 'music_albums', a).title, 'Blue');
  assert.equal(rowOf(e, 'music_tracks', t2).title, 'A2');
});

test('M3 批量改单曲的请求形状：PATCH /tracks/<id> 只带 artist + year（没有 title）→ 曲目歌手、单曲记录歌手 / artist_id / 年份同一个请求改好；写只在一个 db.batch 里', async () => {
  const e = makeEnv();
  const s = await album(e, { kind: 'single', title: '晴天', year: 0, artist: '' });
  const t = (await (await upTrack(e, s, 'no=1&title=晴天')).json()).data.id;
  const orig = e.db.batch;
  let writes = 0;
  e.db.batch = async (list) => { if (list.some((st) => /^\s*(INSERT|UPDATE|DELETE)/i.test(st.sql || ''))) writes++; return orig(list); };
  const r = await mu(e, 'PATCH', '/tracks/' + t, { artist: '周杰伦', year: 2003 });
  e.db.batch = orig;
  assert.equal(r.status, 200);
  assert.equal(writes, 1, '写只有一个 db.batch');
  const jay = rowOf(e, 'music_tracks', t).artist_id;
  assert.ok(jay > 0);
  assert.deepEqual(artists(e), ['周杰伦']);
  const row = rowOf(e, 'music_albums', s);
  assert.deepEqual([row.title, row.artist, row.artist_id, row.year], ['晴天', '周杰伦', jay, 2003]);
  assert.equal(rowOf(e, 'music_tracks', t).title, '晴天');
  assert.equal((await r.json()).data.artist, '周杰伦');
  assert.deepEqual((await albumsOf(e)).map((a) => [a.kind, a.title, a.artist, a.year, a.tracks[0].artist]), [['single', '晴天', '周杰伦', 2003, '周杰伦']]);
});

test('M3 年份只对单曲：专辑里的曲目、或同时移专辑 / 移出 → 400 reason year_not_single，什么都不改', async () => {
  const e = makeEnv();
  const a = await album(e, { title: 'Blue', year: 1971 });
  const b = await album(e, { title: 'Court' });
  const t = (await (await upTrack(e, a, 'no=1&title=A')).json()).data.id;
  const s = await album(e, { kind: 'single', title: 'River', year: 1970 });
  const ts = (await (await upTrack(e, s, 'no=1&title=River')).json()).data.id;
  for (const { id, ...body } of [{ id: t, year: 1999 }, { id: t, year: 1999, album_id: null }, { id: t, year: 1999, album_id: b }, { id: ts, year: 1999, album_id: a }]) {
    const r = await mu(e, 'PATCH', '/tracks/' + id, { title: 'X', ...body });
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.deepEqual((await r.json()).error, { code: 'common.bad_params', detail: { reason: 'year_not_single' } });
  }
  assert.deepEqual([rowOf(e, 'music_tracks', t).title, rowOf(e, 'music_tracks', t).album_id, rowOf(e, 'music_albums', a).year], ['A', a, 1971]);
  assert.deepEqual([rowOf(e, 'music_tracks', ts).title, rowOf(e, 'music_tracks', ts).album_id, rowOf(e, 'music_albums', s).year], ['River', s, 1970]);
  assert.equal((await mu(e, 'PATCH', '/tracks/' + ts, { year: 1899 })).status, 400);
});

test('M3 原子性（失败路径）：单曲改名 + 年份 + 歌手时 D1 写失败 → 曲目名、单曲记录名 / 年份 / 歌手都不动、不留新歌手（同一 batch 回滚）', async () => {
  const e = makeEnv();
  const s = await album(e, { kind: 'single', title: 'River', year: 1970, artist: '' });
  const t = (await (await upTrack(e, s, 'no=1&title=River')).json()).data.id;
  const before = { ...rowOf(e, 'music_albums', s) };
  failNextBatch(e);
  const r = await mu(e, 'PATCH', '/tracks/' + t, { title: 'River (Live)', year: 1971, artist: 'Joni Mitchell' });
  assert.equal(r.status, 500);
  assert.equal(rowOf(e, 'music_tracks', t).title, 'River');
  assert.deepEqual({ ...rowOf(e, 'music_albums', s) }, before);
  assert.deepEqual(artists(e), []);
  /* 只改年份（batch 里没有 UPDATE music_tracks）也一样回滚 */
  const orig = e.db.batch;
  e.db.batch = async (list) => {
    if (!list.some((st) => /^UPDATE music_albums/.test(st.sql || ''))) return orig(list);
    e.db.batch = orig;
    return orig([...list, e.db.prepare('INSERT INTO no_such_table VALUES (1)')]);
  };
  assert.equal((await mu(e, 'PATCH', '/tracks/' + t, { year: 1971 })).status, 500);
  assert.equal(rowOf(e, 'music_albums', s).year, 1970);
});

/* ================= M4（音乐 v1.19 7.5 / 十二 M4）：歌手页的后端——改歌手、合并、删、头像 ================= */

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]);
const GIF = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0]);
/** 歌手 id（字符串，同接口；没有 → undefined） */
const artistId = (e, name) => { const r = e.db.raw.prepare('SELECT id FROM music_artists WHERE name = ?').get(name); return r ? String(r.id) : undefined; };
const upAvatar = (e, id, body = JPEG, who = 'owner') => call(e, `/music/api/artists/${id}/avatar`, { who, method: 'PUT', body, type: 'image/jpeg' });

test('M4 校验：PATCH /artists/<id> {name?, bio?, style?}；POST /artists/<id>/merge {into}', () => {
  const bad = (field) => ({ error: 'common.bad_params', detail: { field } });
  assert.deepEqual(MU.parseArtist({ name: '  周杰伦 ', bio: ' 台湾\r\n歌手\u0007 ', style: ' 流行 ' }), { fields: { name: '周杰伦', bio: '台湾\n歌手', style: '流行' } });
  assert.deepEqual(MU.parseArtist({ bio: '' }).fields, { bio: '' });
  assert.equal(MU.parseArtist({ bio: 'x'.repeat(3000) }).fields.bio.length, 2000);
  for (const [b, want] of [
    [{}, { error: 'common.bad_request' }], [{ name: '   ' }, bad('name')], [{ name: 7 }, bad('name')], [{ bio: 1 }, bad('bio')], [{ style: null }, bad('style')], [[], { error: 'common.bad_request' }],
  ]) assert.deepEqual(MU.parseArtist(b), want, JSON.stringify(b));
  assert.deepEqual(MU.parseMerge({ into: '4' }, 3), { into: 4 });
  assert.deepEqual(MU.parseMerge({ into: '3' }, 3), { error: 'common.bad_params', detail: { reason: 'same_artist' } });
  assert.deepEqual(MU.parseMerge({}, 3), bad('into'));
  assert.deepEqual(MU.parseMerge({ into: 'x' }, 3), bad('into'));
  assert.equal(MU.avatarKey(7, 123), 'music/artist/7/avatar-123.jpg', '十二 M4 第 2 条');
  assert.equal(MU.avatarKey(7, 123, 'png'), 'music/artist/7/avatar-123.png', '6.5b：扩展名跟类型走');
  assert.deepEqual(['music/artist/1/avatar-1.jpg', 'x/avatar-2.PNG', 'x/avatar-3.webp', 'x/avatar-4.jpeg', 'x/avatar-5.gif', ''].map(MU.avatarExtOf), ['jpg', 'png', 'webp', 'jpg', 'jpg', 'jpg']);
});

test('M4 歌单：专辑 / 曲目带 artist_id（对不上歌手表 → null）；歌手表 GET /artists（含名下没作品的）；访客也有', async () => {
  const e = makeEnv();
  const a = await album(e, { artist: 'Joni Mitchell' });
  const t = (await (await upTrack(e, a, 'no=1&title=A')).json()).data.id;
  await mu(e, 'PATCH', '/tracks/' + t, { artist: 'Joni Mitchell' });
  await album(e, { title: 'Lonely', artist: 'Nobody' });
  const joni = artistId(e, 'Joni Mitchell');
  e.db.raw.prepare('UPDATE music_albums SET artist_id = 999 WHERE title = ?').run('Lonely');
  const j = await albumsOf(e);
  assert.deepEqual(j.map((x) => [x.title, x.artist, x.artist_id]), [['Blue', 'Joni Mitchell', joni], ['Lonely', 'Nobody', null]]);
  assert.deepEqual(j[0].tracks.map((x) => [x.artist, x.artist_id]), [['Joni Mitchell', joni]]);
  assert.deepEqual((await artistsOf(e)).map((x) => x.name), ['Joni Mitchell', 'Nobody'], '按名字排；没作品的（脏数据断开的 Nobody）也列出来');
});

test('M4 PATCH /artists/<id>：改名同一个 batch 改名下专辑 / 单曲记录的显示名（曲目只认 artist_id）；简介 / 风格；重名 409 music.artist_exists；不在 404；站长（music-manage）能改，没 music-manage 403', async () => {
  const e = makeEnv();
  const a = await album(e, { artist: '周杰伦' });
  const t = (await (await upTrack(e, a, 'no=1&title=晴天')).json()).data.id;
  await mu(e, 'PATCH', '/tracks/' + t, { artist: '周杰伦' });
  const s = await album(e, { kind: 'single', title: '稻香', artist: '周杰伦' });
  await album(e, { title: 'Other', artist: 'Jay Chou' });
  const jay = artistId(e, '周杰伦');
  assert.equal((await mu(e, 'PATCH', '/artists/' + jay, { name: 'Jay' }, 'noscope')).status, 403);
  const orig = e.db.batch;
  let writes = 0;
  e.db.batch = async (list) => { if (list.some((st) => /^\s*(INSERT|UPDATE|DELETE)/i.test(st.sql || ''))) writes++; return orig(list); };
  const r = await mu(e, 'PATCH', '/artists/' + jay, { name: '周杰倫', bio: '华语歌手', style: '流行' }, 'styrigx');
  e.db.batch = orig;
  assert.equal(r.status, 200);
  assert.equal(writes, 1, '一个 db.batch');
  assert.deepEqual((await r.json()).data, { id: jay, name: '周杰倫', avatar: false, bio: '华语歌手', style: '流行' }, '回这一位');
  const j = await albumsOf(e);
  assert.deepEqual([rowOf(e, 'music_albums', a).artist, rowOf(e, 'music_albums', s).artist], ['周杰倫', '周杰倫']);
  assert.deepEqual(j.map((x) => [x.title, x.artist, x.artist_id]), [['Blue', '周杰倫', jay], ['稻香', '周杰倫', jay], ['Other', 'Jay Chou', artistId(e, 'Jay Chou')]]);
  assert.equal(j[0].tracks[0].artist, '周杰倫');
  assert.deepEqual((await artistsOf(e)).find((x) => x.id === jay), { id: jay, name: '周杰倫', avatar: false, bio: '华语歌手', style: '流行' });
  /* 重名：只能合并，这里不悄悄并掉 */
  const dup = await mu(e, 'PATCH', '/artists/' + jay, { name: 'Jay Chou' });
  assert.equal(dup.status, 409);
  assert.equal((await dup.json()).error.code, 'music.artist_exists');
  assert.equal(rowOf(e, 'music_artists', jay).name, '周杰倫');
  /* 和原来一样 = 没改；不在 404 */
  assert.equal((await mu(e, 'PATCH', '/artists/' + jay, { name: '周杰倫' })).status, 200);
  assert.equal((await mu(e, 'PATCH', '/artists/' + 999, { name: 'x' })).status, 404);
});

test('M4 PATCH /artists/<id> 原子性（失败路径）：改名时 D1 写失败 → 歌手名、专辑显示名都不动', async () => {
  const e = makeEnv();
  const a = await album(e, { artist: '周杰伦' });
  const jay = artistId(e, '周杰伦');
  const orig = e.db.batch;
  e.db.batch = async (list) => {
    if (!list.some((st) => /^UPDATE music_artists/.test(st.sql || ''))) return orig(list);
    e.db.batch = orig;
    return orig([...list, e.db.prepare('INSERT INTO no_such_table VALUES (1)')]);
  };
  assert.equal((await mu(e, 'PATCH', '/artists/' + jay, { name: 'Jay' })).status, 500);
  assert.equal(rowOf(e, 'music_artists', jay).name, '周杰伦');
  assert.equal(rowOf(e, 'music_albums', a).artist, '周杰伦');
});

test('M4 合并歌手（root）：名下专辑 / 单曲记录（artist_id + 显示名）、曲目都改到目标，原歌手删掉、它的头像等 D1 提交之后删；目标信息不动；站长 403；404 / 400', async () => {
  const e = makeEnv();
  const a = await album(e, { artist: 'Jay Chou' });
  const t = (await (await upTrack(e, a, 'no=1&title=晴天')).json()).data.id;
  await mu(e, 'PATCH', '/tracks/' + t, { artist: 'Jay Chou' });
  const s = await album(e, { kind: 'single', title: '稻香', artist: 'Jay Chou' });
  const ts = (await (await upTrack(e, s, 'no=1&title=稻香')).json()).data.id;
  await mu(e, 'PATCH', '/tracks/' + ts, { artist: 'Jay Chou' });
  await album(e, { title: '叶惠美', artist: '周杰伦' });
  const from = artistId(e, 'Jay Chou');
  const into = artistId(e, '周杰伦');
  await mu(e, 'PATCH', '/artists/' + into, { bio: '目标的简介' });
  assert.equal((await upAvatar(e, from)).status, 200);
  const av = rowOf(e, 'music_artists', from).avatar;
  /* 站长（music-manage）不够：root 档 */
  const no = await mu(e, 'POST', '/artists/' + from + '/merge', { into }, 'styrigx');
  assert.equal(no.status, 403);
  assert.ok(rowOf(e, 'music_artists', from));
  const seen = [];
  const del = e.r2m.delete.bind(e.r2m);
  e.r2m.delete = async (k) => { seen.push([k, !!rowOf(e, 'music_artists', from)]); return del(k); };
  const audits = [];
  const env = { JANUS: whoAuth('owner', { audits }) };
  const r = await worker.fetch(new Request(ORIGIN + '/music/api/artists/' + from + '/merge', { method: 'POST', headers: { Cookie: 'sgx-session=x', Origin: ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify({ into }) }),
    { ...env, D1_MUSIC: e.db, R2_MUSIC: e.r2m, R2_PHOTOS: e.r2p, KV_SEARCH_INDEX: e.kv, D1_FINDS: e.db }, { waitUntil() {} });
  assert.equal(r.status, 200);
  assert.deepEqual(seen, [[av, false]], '原歌手头像在 D1 提交之后删');
  assert.deepEqual(audits.map((x) => x.command), ['merge curio artist ' + from + ' ' + into]);
  assert.equal(rowOf(e, 'music_artists', from), undefined);
  assert.deepEqual([rowOf(e, 'music_albums', a).artist_id, rowOf(e, 'music_albums', a).artist, rowOf(e, 'music_albums', s).artist_id, rowOf(e, 'music_albums', s).artist], [into, '周杰伦', into, '周杰伦']);
  assert.deepEqual([rowOf(e, 'music_tracks', t).artist_id, rowOf(e, 'music_tracks', ts).artist_id], [into, into]);
  /* 目标没有头像 → 原歌手的头像搬过去（Gray 2026-11-20）：R2 复制成目标的 key、D1 同一个 batch 写上；名字 / 简介 / 风格不动 */
  const moved = rowOf(e, 'music_artists', into).avatar;
  assert.match(moved, new RegExp('^music/artist/' + into + '/avatar-\\d+\\.jpg$'));
  assert.deepEqual([...e.r2m.m.get(moved).bytes], [...JPEG], '副本就是原头像');
  assert.equal(e.r2m.m.has(av), false, '原头像删了');
  assert.deepEqual({ ...rowOf(e, 'music_artists', into), avatar: '', created_at: 0, updated_at: 0 }, { id: into, name: '周杰伦', avatar: '', bio: '目标的简介', style: '', created_at: 0, updated_at: 0 });
  assert.deepEqual((await r.json()).data, { id: into, name: '周杰伦', avatar: true, bio: '目标的简介', style: '' }, '回目标歌手');
  assert.deepEqual((await artistsOf(e)).map((x) => [x.name, x.avatar]), [['周杰伦', true]]);
  /* 错误 */
  assert.equal((await (await mu(e, 'POST', '/artists/' + from + '/merge', { into })).json()).error.code, 'common.not_found');
  const nf = await mu(e, 'POST', '/artists/' + into + '/merge', { into: 999 });
  assert.equal(nf.status, 404);
  assert.deepEqual((await nf.json()).error, { code: 'common.not_found', detail: { field: 'into' } });
  const same = await mu(e, 'POST', '/artists/' + into + '/merge', { into });
  assert.equal(same.status, 400);
  assert.deepEqual((await same.json()).error, { code: 'common.bad_params', detail: { reason: 'same_artist' } });
});

test('M4 合并歌手 原子性（失败路径）：D1 写失败 → 专辑、曲目、原歌手和它的头像都不动，搬给目标的头像副本删掉', async () => {
  const e = makeEnv();
  const a = await album(e, { artist: 'Jay Chou' });
  const t = (await (await upTrack(e, a, 'no=1&title=晴天')).json()).data.id;
  await mu(e, 'PATCH', '/tracks/' + t, { artist: 'Jay Chou' });
  await album(e, { title: '叶惠美', artist: '周杰伦' });
  const from = artistId(e, 'Jay Chou');
  const into = artistId(e, '周杰伦');
  await upAvatar(e, from);
  const keys = [...e.r2m.m.keys()];
  const orig = e.db.batch;
  e.db.batch = async (list) => {
    if (!list.some((st) => /^DELETE FROM music_artists/.test(st.sql || ''))) return orig(list);
    e.db.batch = orig;
    return orig([...list, e.db.prepare('INSERT INTO no_such_table VALUES (1)')]);
  };
  const puts = [];
  const put = e.r2m.put.bind(e.r2m);
  e.r2m.put = async (k, v, opt) => { puts.push(k); return put(k, v, opt); };
  assert.equal((await mu(e, 'POST', '/artists/' + from + '/merge', { into })).status, 500);
  assert.ok(rowOf(e, 'music_artists', from));
  assert.deepEqual([rowOf(e, 'music_albums', a).artist_id, rowOf(e, 'music_albums', a).artist, rowOf(e, 'music_tracks', t).artist_id], [from, 'Jay Chou', from]);
  /* 头像搬家：D1 之前复制过一份给目标，D1 失败后删掉（不留孤儿）；原头像还在，目标还是没有头像 */
  assert.equal(puts.length, 1);
  assert.match(puts[0], new RegExp('^music/artist/' + into + '/avatar-'));
  assert.deepEqual([...e.r2m.m.keys()], keys);
  assert.equal(rowOf(e, 'music_artists', into).avatar, '');
  assert.ok(e.r2m.m.has(rowOf(e, 'music_artists', from).avatar));
});

test('M4 合并歌手 头像：目标已有头像 → 原歌手的头像丢掉（D1 提交之后删），目标的不动、不复制', async () => {
  const e = makeEnv();
  await album(e, { artist: 'Jay Chou' });
  await album(e, { title: '叶惠美', artist: '周杰伦' });
  const from = artistId(e, 'Jay Chou');
  const into = artistId(e, '周杰伦');
  await upAvatar(e, from);
  await new Promise((r) => setTimeout(r, 2));
  await upAvatar(e, into);
  const avFrom = rowOf(e, 'music_artists', from).avatar;
  const avInto = rowOf(e, 'music_artists', into).avatar;
  const puts = [];
  const put = e.r2m.put.bind(e.r2m);
  e.r2m.put = async (k, v, opt) => { puts.push(k); return put(k, v, opt); };
  assert.equal((await mu(e, 'POST', '/artists/' + from + '/merge', { into })).status, 200);
  assert.deepEqual(puts, []);
  assert.equal(rowOf(e, 'music_artists', into).avatar, avInto);
  assert.deepEqual([e.r2m.m.has(avFrom), e.r2m.m.has(avInto)], [false, true]);
});

test('M4 合并歌手 头像（失败路径）：复制副本失败 → 503 common.unavailable（reason storage），D1 没动、原头像还在；原头像在 R2 里找不到 → 照常合并，目标不挂头像', async () => {
  const e = makeEnv();
  const a = await album(e, { artist: 'Jay Chou' });
  await album(e, { title: '叶惠美', artist: '周杰伦' });
  const from = artistId(e, 'Jay Chou');
  const into = artistId(e, '周杰伦');
  await upAvatar(e, from);
  const av = rowOf(e, 'music_artists', from).avatar;
  const put = e.r2m.put.bind(e.r2m);
  e.r2m.put = async () => { throw new Error('r2 down'); };
  const r = await mu(e, 'POST', '/artists/' + from + '/merge', { into });
  assert.equal(r.status, 503);
  assert.equal((await r.json()).error.code, 'common.unavailable');
  assert.ok(rowOf(e, 'music_artists', from));
  assert.equal(rowOf(e, 'music_albums', a).artist_id, from);
  assert.deepEqual([...e.r2m.m.keys()], [av]);
  /* 原头像丢了（R2 里没有）：不拦合并 */
  e.r2m.put = put;
  e.r2m.m.delete(av);
  assert.equal((await mu(e, 'POST', '/artists/' + from + '/merge', { into })).status, 200);
  assert.equal(rowOf(e, 'music_artists', from), undefined);
  assert.equal(rowOf(e, 'music_albums', a).artist_id, into);
  assert.equal(rowOf(e, 'music_artists', into).avatar, '');
  assert.deepEqual([...e.r2m.m.keys()], []);
});

test('M4 DELETE /artists/<id>（root）：名下还有作品（专辑 / 单曲 / 曲目）409 music.artist_has_works，只能合并；没有作品才删，头像等 D1 提交之后删；站长 403', async () => {
  const e = makeEnv();
  const a = await album(e, { title: 'X', artist: '' });
  const t = (await (await upTrack(e, a, 'no=1&title=A')).json()).data.id;
  await mu(e, 'PATCH', '/tracks/' + t, { artist: 'Only Track' });
  await album(e, { artist: 'Has Album' });
  await mu(e, 'POST', '/albums', { title: 'tmp', artist: 'Empty' });
  const tmp = e.db.raw.prepare("SELECT id FROM music_albums WHERE title = 'tmp'").get().id;
  await mu(e, 'PATCH', '/albums/' + tmp, { artist: '' });
  const empty = artistId(e, 'Empty');
  await upAvatar(e, empty);
  const av = rowOf(e, 'music_artists', empty).avatar;
  for (const name of ['Only Track', 'Has Album']) {
    const r = await mu(e, 'DELETE', '/artists/' + artistId(e, name));
    assert.equal(r.status, 409, name);
    assert.equal((await r.json()).error.code, 'music.artist_has_works');
    assert.ok(artistId(e, name));
  }
  assert.equal((await mu(e, 'DELETE', '/artists/' + empty, undefined, 'styrigx')).status, 403);
  const seen = [];
  const del = e.r2m.delete.bind(e.r2m);
  e.r2m.delete = async (k) => { seen.push([k, !!rowOf(e, 'music_artists', empty)]); return del(k); };
  const r = await mu(e, 'DELETE', '/artists/' + empty);
  assert.equal(r.status, 200);
  assert.deepEqual(seen, [[av, false]]);
  assert.equal(rowOf(e, 'music_artists', empty), undefined);
  assert.deepEqual((await r.json()).data, { id: empty });
  assert.ok(!(await artistsOf(e)).some((x) => x.name === 'Empty'));
  assert.equal((await mu(e, 'DELETE', '/artists/' + empty)).status, 404);
});

test('M4 DELETE /artists/<id> 并发：读完到写之间有人把作品挂上来 → 删除语句自己的 NOT EXISTS 拦住，409，头像不删', async () => {
  const e = makeEnv();
  await mu(e, 'POST', '/albums', { title: 'tmp', artist: 'Empty' });
  const tmp = e.db.raw.prepare("SELECT id FROM music_albums WHERE title = 'tmp'").get().id;
  await mu(e, 'PATCH', '/albums/' + tmp, { artist: '' });
  const empty = artistId(e, 'Empty');
  await upAvatar(e, empty);
  const orig = e.db.batch;
  e.db.batch = async (list) => {
    if (list.some((st) => /^DELETE FROM music_artists/.test(st.sql || ''))) e.db.raw.prepare('UPDATE music_albums SET artist_id = ? WHERE id = ?').run(empty, tmp);
    return orig(list);
  };
  const r = await mu(e, 'DELETE', '/artists/' + empty);
  e.db.batch = orig;
  assert.equal(r.status, 409);
  assert.ok(rowOf(e, 'music_artists', empty));
  assert.equal(e.r2m.m.size, 1);
});

test('M4 头像：PUT /artists/<id>/avatar（music-manage，收 jpeg / png / webp、3 MB）→ music/artist/<id>/avatar-<时间>.jpg；换头像删旧的；GET /artists/<id>/avatar 公开读；D1 写失败不留孤儿', async () => {
  const e = makeEnv();
  await album(e, { artist: '周杰伦' });
  const jay = artistId(e, '周杰伦');
  assert.equal((await call(e, `/music/api/artists/${jay}/avatar`)).status, 404, '没头像 404（前端用默认图标）');
  assert.equal((await upAvatar(e, jay, JPEG, 'noscope')).status, 403);
  const gif = await upAvatar(e, jay, GIF);
  assert.equal(gif.status, 415, '只收 jpeg / png / webp（看字节，gif 不收）');
  assert.equal(await codeOf(gif), 'common.unsupported_type');
  assert.equal((await upAvatar(e, jay, new Uint8Array(20))).status, 415, '不是图片');
  assert.equal((await upAvatar(e, 999)).status, 404);
  assert.deepEqual((await (await upAvatar(e, 'x')).json()).error, { code: 'common.bad_params', detail: { field: 'id' } });
  assert.equal((await upAvatar(e, jay, new Uint8Array(3 * 1024 * 1024 + 1).fill(0xff))).status, 413);
  assert.equal((await upAvatar(e, jay, JPEG, 'styrigx')).status, 200, '站长（music-manage）能传');
  const k1 = rowOf(e, 'music_artists', jay).avatar;
  assert.match(k1, new RegExp('^music/artist/' + jay + '/avatar-\\d+\\.jpg$'));
  assert.deepEqual(e.r2m.m.get(k1).bytes, JPEG);
  const pic = await call(e, `/music/api/artists/${jay}/avatar`);
  assert.equal(pic.status, 200);
  assert.equal(pic.headers.get('Content-Type'), 'image/jpeg');
  assert.equal((await artistsOf(e))[0].avatar, true);
  assert.doesNotMatch(await (await call(e, '/music/api/artists')).text(), /music\/artist/, '歌手表不带 R2 key');
  assert.equal((await call(e, '/music/api/artists/x/avatar')).status, 400);
  await new Promise((r) => setTimeout(r, 2));
  await upAvatar(e, jay);
  const k2 = rowOf(e, 'music_artists', jay).avatar;
  assert.notEqual(k2, k1);
  assert.deepEqual([...e.r2m.m.keys()], [k2], '换头像删旧的');
  /* D1 写失败：刚写的新头像当场删，旧头像不动 */
  const prep = e.db.prepare;
  e.db.prepare = (sql) => (/^UPDATE music_artists SET avatar/.test(sql) ? { bind: () => ({ run: async () => { throw new Error('d1 down'); } }) } : prep(sql));
  await new Promise((r) => setTimeout(r, 2));
  assert.equal((await upAvatar(e, jay)).status, 500);
  e.db.prepare = prep;
  assert.deepEqual([...e.r2m.m.keys()], [k2]);
  assert.equal(rowOf(e, 'music_artists', jay).avatar, k2);
});

test('6.5b 封面 / 头像收 png / webp / jpeg：看字节存对的 contentType 和扩展名，读回原样带回；老数据（.jpg 没元数据）照样能读', async () => {
  const e = makeEnv();
  const id = await album(e, { artist: '周杰伦' });
  const jay = artistId(e, '周杰伦');
  const upCv = (body, type = 'application/octet-stream') => call(e, `/music/api/albums/${id}/cover`, { who: 'owner', method: 'PUT', body, type });
  const upAv = (body) => call(e, `/music/api/artists/${jay}/avatar`, { who: 'owner', method: 'PUT', body, type: 'image/jpeg' });
  for (const [body, type, ext] of [[PNG, 'image/png', 'png'], [WEBP, 'image/webp', 'webp'], [JPEG, 'image/jpeg', 'jpg']]) {
    await new Promise((r) => setTimeout(r, 2));
    /* 请求头的 Content-Type 故意给错：只认字节 */
    assert.equal((await upCv(body)).status, 200, 'cover ' + type);
    const ck = rowOf(e, 'music_albums', id).cover;
    assert.match(ck, new RegExp(`^music/${id}/cover-\\d+\\.${ext}$`));
    assert.equal(e.r2m.m.get(ck).httpMetadata.contentType, type);
    const cv = await call(e, `/music/api/albums/${id}/cover`);
    assert.equal(cv.status, 200);
    assert.equal(cv.headers.get('Content-Type'), type);
    assert.equal(cv.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.deepEqual(new Uint8Array(await cv.arrayBuffer()), body);
    assert.equal((await upAv(body)).status, 200, 'avatar ' + type);
    const ak = rowOf(e, 'music_artists', jay).avatar;
    assert.match(ak, new RegExp(`^music/artist/${jay}/avatar-\\d+\\.${ext}$`));
    assert.equal(e.r2m.m.get(ak).httpMetadata.contentType, type);
    const av = await call(e, `/music/api/artists/${jay}/avatar`);
    assert.equal(av.headers.get('Content-Type'), type);
    assert.deepEqual(new Uint8Array(await av.arrayBuffer()), body);
  }
  assert.equal([...e.r2m.m.keys()].filter((k) => /cover-|avatar-/.test(k)).length, 2, '换图删旧的，各剩一张');
  assert.equal((await upCv(GIF)).status, 415, '封面也不收 gif');
  assert.equal((await upCv(new Uint8Array(3 * 1024 * 1024 + 1).fill(0x89))).status, 413, '封面上限照旧 3 MB');
  /* 老数据：R2 对象没有 contentType → 按 key 扩展名推（.jpg → jpeg、.png → png），推不出 → 专辑 webp / 头像 jpeg（同改之前） */
  for (const [key, col, table, q, want] of [
    ['music/1/cover-1.jpg', 'cover', 'music_albums', `albums/${id}/cover`, 'image/jpeg'],
    ['music/1/cover-2.png', 'cover', 'music_albums', `albums/${id}/cover`, 'image/png'],
    ['music/1/cover-3', 'cover', 'music_albums', `albums/${id}/cover`, 'image/webp'],
    ['music/artist/1/avatar-1.jpg', 'avatar', 'music_artists', `artists/${jay}/avatar`, 'image/jpeg'],
    ['music/artist/1/avatar-2.webp', 'avatar', 'music_artists', `artists/${jay}/avatar`, 'image/webp'],
    ['music/artist/1/avatar-3', 'avatar', 'music_artists', `artists/${jay}/avatar`, 'image/jpeg'],
  ]) {
    e.r2m.m.set(key, { bytes: JPEG, httpMetadata: {}, uploaded: new Date(0) });
    e.db.raw.prepare(`UPDATE ${table} SET ${col} = ? WHERE id = ?`).run(key, col === 'cover' ? id : jay);
    const r = await call(e, `/music/api/${q}`);
    assert.equal(r.status, 200, key);
    assert.equal(r.headers.get('Content-Type'), want, key);
  }
});

test('6.5b 合并歌手：png 头像搬过去还是 .png、contentType 不变', async () => {
  const e = makeEnv();
  await album(e, { artist: 'Jay Chou' });
  await album(e, { title: '叶惠美', artist: '周杰伦' });
  const from = artistId(e, 'Jay Chou');
  const into = artistId(e, '周杰伦');
  assert.equal((await upAvatar(e, from, PNG)).status, 200);
  assert.equal((await mu(e, 'POST', '/artists/' + from + '/merge', { into })).status, 200);
  const moved = rowOf(e, 'music_artists', into).avatar;
  assert.match(moved, new RegExp('^music/artist/' + into + '/avatar-\\d+\\.png$'));
  assert.equal(e.r2m.m.get(moved).httpMetadata.contentType, 'image/png');
  assert.equal((await call(e, `/music/api/artists/${into}/avatar`)).headers.get('Content-Type'), 'image/png');
});

test('M4 权限走真路由表（A4 music）：改歌手 = music-manage；合并 / 删歌手 = root（同删专辑，一次性票只绑方法 + 路径）', async () => {
  const RA = await import(REPO + '/space/workers/account/src/access/route-access.js');
  assert.equal(RA.levelOf('PATCH', '/music/api/artists/3'), 'music-manage');
  for (const [m, p] of [['POST', '/music/api/artists/3/merge'], ['DELETE', '/music/api/artists/3'], ['DELETE', '/music/api/albums/3']]) {
    assert.equal(RA.levelOf(m, p), 'root', m + ' ' + p);
    assert.equal(RA.ruleOf(m, p).sudoTicket, true, m + ' ' + p);
    assert.equal(RA.ruleOf(m, p).actions, undefined, '没有 body 里的 action');
  }
});

/* ================= music 搬家第 2 / 4 步：/music/api/*；旧 /curio/api/music* 删掉 ================= */

test('音乐路径 /music/api/*（A4 music 资源路径）：档照旧；播放地址在 /music 下；奇趣接口不能从 /music 前缀走；旧 /music/api/music* 删掉不留别名', async () => {
  const e = makeEnv();
  /* 档：访客写 401、alice（不在组）写 403、root 写 201 */
  assert.equal((await mu(e, 'POST', '/albums', { title: 'A' }, null)).status, 401);
  assert.equal((await mu(e, 'POST', '/albums', { title: 'A' }, 'noscope')).status, 403);
  const add = await mu(e, 'POST', '/albums', { title: 'Origin', artist: 'Muse', year: 2001 });
  assert.equal(add.status, 201);
  const id = (await add.json()).data.id;
  const up = await call(e, `/music/api/albums/${id}/tracks?no=1&title=New%20Born&duration=60`, { who: 'owner', method: 'POST', body: AUDIO, type: 'audio/mpeg' });
  assert.equal(up.status, 201);
  assert.equal((await call(e, `/music/api/albums/${id}/cover`, { who: 'owner', method: 'PUT', body: WEBP, type: 'image/webp' })).status, 200);
  assert.equal((await albumsOf(e)).length, 1);
  assert.equal((await (await call(e, '/music/api/me', { who: 'styrigx' })).json()).data.manage, true, 'manage 按 music-manage 问');
  assert.equal((await call(e, `/music/api/albums/${id}/cover`)).status, 200);
  /* 听（music.listen 默认关）：访客、没组都 404；music-manage 成员签到的地址在 /music 前缀下 */
  assert.equal((await call(e, `/music/api/albums/${id}/play`, { method: 'POST' })).status, 404);
  assert.equal((await call(e, `/music/api/albums/${id}/play`, { who: 'lock', method: 'POST' })).status, 404);
  const pn = (await (await call(e, `/music/api/albums/${id}/play`, { who: 'styrigx', method: 'POST' })).json()).data;
  assert.match(pn.tracks[0].src, /^\/music\/api\/tracks\/\d+\/audio\?t=/);
  const r = await call(e, pn.tracks[0].src, { who: 'styrigx', origin: null });
  assert.equal(r.status, 200);
  assert.equal((await call(e, pn.tracks[0].src, { origin: null })).status, 404, '没有身份不给音频（变量关 = 当不存在）');
  /* 奇趣接口、旧音乐路径都不能从 /music 前缀走：账号路由表里没有这些路径 → 谁来都 401 */
  for (const p of ['/music/api/items', '/music/api/links', '/music/api/export', '/music/api/nope', '/music/api/music', '/music/api/music-cover?album=' + id,
    '/music/api/music-stream?t=x&id=1', '/music/api/music-play', '/music/api/music-upload?album=' + id + '&kind=cover']) {
    assert.equal((await call(e, p)).status, 401, p);
    assert.equal((await call(e, p, { who: 'owner' })).status, 401, p);
    assert.equal((await call(e, p, { who: 'owner', method: 'POST', body: { op: 'album.add', title: 'X' } })).status, 401, 'POST ' + p);
  }
  assert.equal((await call(e, '/curio/api/links', { who: 'owner' })).status, 200, '奇趣接口在 /curio 前缀下不受影响');
  assert.equal((await call(e, '/music/api/albums/' + id + '/x')).status, 401, '精确匹配：多一段不是公开的');
  assert.equal((await call(e, '/music/api/albums', { method: 'PUT', body: {} })).status, 401);
  assert.equal(e.db.raw.prepare('SELECT COUNT(*) AS n FROM music_albums').get().n, 1, '旧路径没进 handler');
});

test('music 搬家第 4 步：旧 /curio/api/music* 删掉、不留别名——7 个旧「方法 + 路径」谁来都是表外路径（401，不进 handler、不碰库）', async () => {
  const e = makeEnv();
  const add = await mu(e, 'POST', '/albums', { title: 'Absolution', artist: 'Muse' });
  const id = (await add.json()).data.id;
  const OLD = [
    ['GET', '/curio/api/music'], ['POST', '/curio/api/music', { op: 'album.add', title: 'X' }], ['GET', `/curio/api/music-cover?album=${id}`],
    ['POST', '/curio/api/music-play', { album: id }], ['GET', '/curio/api/music-stream?t=' + 'A'.repeat(43) + '&id=1'], ['HEAD', '/curio/api/music-stream?t=x&id=1'],
    ['POST', `/curio/api/music-upload?album=${id}&kind=cover`],
  ];
  for (const [method, p, body] of OLD) {
    for (const who of [null, 'noscope', 'owner', 'root']) {
      const r = await call(e, p, { who, method, body });
      assert.equal(r.status, 401, method + ' ' + p + ' ' + who);
      assert.equal(r.headers.get('X-Curio-Runtime'), 'worker', '仍由本 Worker 回答（/curio/api/* 这条路由还在）');
    }
  }
  /* 没写进去：旧 POST 一条都没生效 */
  assert.equal((await albumsOf(e, 'owner')).length, 1);
  /* 奇趣路由表、账号路由表里都没有旧路径了 */
  const CR = await import(W + '/routes.js');
  const RA = await import(REPO + '/space/workers/account/src/access/route-access.js');
  for (const r of CR.ROUTE_ACCESS) assert.doesNotMatch(r.path, /^\/api\/music/, r.path);
  assert.equal(RA.ROUTE_ACCESS.filter((r) => r.path.startsWith('/curio/api/music')).length, 0);
});
