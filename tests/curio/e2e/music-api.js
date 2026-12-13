// 音乐接口的 e2e 假后端（API 契约 A4 music，SGX-API-001 §3 / §4 / §6；路由表 space/workers/atlas/src/music/routes.js）。
// 一个 route 接住 /music/api/*，按「方法 + 路由表路径」分发：
//   GET /me {manage, music.playlist, music.artists, music.listen}（v6.5.5 第 37 条；o.use = false → music.listen 关，o.vars 逐项覆盖）；GET /albums、/artists 分页信封（字符串 id，没有歌手 artist_id = null；能管的曲目另带 size / type / has_lyrics）；
//   GET /albums/:id/cover、/artists/:id/avatar 回图（不套信封）；POST /albums/:id/play → {expires_at, ttl_ms, tracks}；GET / HEAD /tracks/:id/audio 回音频；
//   其余写接口交给 o.write(rec, req)：rec = { op: '方法 路由表路径', id: 路径里的 :id（数字）, ...body 或 query }。
// 假数据照旧用数字 id（spec 里好写），出接口时才转字符串；曲目的 lrc（布尔）出接口是 has_lyrics。
// 只在 e2e 里用（tests/curio/config/playwright.e2e.config.js 只认 *.spec.js，本文件不当测试跑）。

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

/** 路由表（同 routes.js API_ROUTES），按长的先比 */
const PATTERNS = [
  '/albums/:id/cover', '/albums/:id/tracks', '/albums/:id/play', '/albums/:id',
  '/artists/:id/avatar', '/artists/:id/merge', '/artists/:id',
  '/tracks/:id/audio', '/tracks/:id', '/albums', '/artists', '/me',
];
/** /music/api 后面的路径 → {pattern, id}；对不上 null @param {string} p */
function match(p) {
  for (const pat of PATTERNS) {
    const re = new RegExp('^' + pat.replace(':id', '(\\d+)') + '/?$');
    const m = re.exec(p);
    if (m) return { pattern: pat, id: m[1] ? Number(m[1]) : 0 };
  }
  return null;
}
const sid = (v) => (Number(v) > 0 ? String(v) : null);
/** 假数据的一条曲目 → 接口的形状 */
function trackOut(x, manage) {
  const o = { id: String(x.id), no: x.no, title: x.title, duration: x.duration, artist: x.artist || '', artist_id: sid(x.artist_id) };
  if (manage) Object.assign(o, { size: x.size || 0, type: x.type || '', has_lyrics: !!(x.has_lyrics || x.lrc) });
  return o;
}
/** 假数据的一条专辑 / 单曲 → 接口的形状 */
function albumOut(a, manage) {
  return { id: String(a.id), kind: a.kind || 'album', title: a.title, artist: a.artist || '', artist_id: sid(a.artist_id), year: a.year || 0, cover: !!a.cover,
    tracks: (a.tracks || []).map((x) => trackOut(x, manage)) };
}
const artistOut = (r) => ({ id: String(r.id), name: r.name, avatar: !!r.avatar, bio: r.bio || '', style: r.style || '' });
/** 失败信封 */
const fail = (status, code, detail) => ({ status, json: { ok: false, error: { code, message: code, ...(detail ? { detail } : {}) } } });

/**
 * @param {import('@playwright/test').Page|import('@playwright/test').BrowserContext} target
 * @param {{
 *   db: () => {albums: any[], artists?: any[]},
 *   manage?: boolean | (() => boolean), use?: boolean, vars?: Record<string, boolean>,
 *   write?: (rec: any, req: import('@playwright/test').Request) => any,
 *   play?: (id: number, rec: any) => any,
 *   lrc?: (trackId: number) => string,
 *   audio?: (route: import('@playwright/test').Route, id: number) => any,
 *   image?: (rec: {kind: 'cover'|'avatar', id: number, search: string}) => any,   // 回 route.fulfill 的参数；不回 = 1×1 PNG
 *   list?: (what: 'albums'|'artists') => any,
 *   pageSize?: number,
 * }} o
 * write 的回答：undefined = 200 {ok:true, data:{}}；{status?, data} = 成功（POST 建东西给 201）；{status, code, detail?} = 失败信封；{raw: {status, json}} 原样回。
 */
async function routeMusic(target, o) {
  const manage = () => (typeof o.manage === 'function' ? o.manage() : o.manage !== false);
  await target.route((u) => u.pathname.startsWith('/music/api/'), async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const m = match(url.pathname.slice('/music/api'.length));
    const method = req.method();
    if (!m) return route.fulfill(fail(401, 'common.unauthorized'));
    const { pattern, id } = m;
    if (method === 'GET' && pattern === '/me') return route.fulfill({ json: { ok: true, data: { manage: manage(), 'music.playlist': true, 'music.artists': true, 'music.listen': o.use !== false, ...(o.vars || {}) } } });
    if (method === 'GET' && (pattern === '/albums' || pattern === '/artists')) {
      const what = pattern.slice(1);
      if (o.list) { const r = await o.list(what); if (r) return route.fulfill(r.raw || fail(r.status, r.code, r.detail)); }
      const d = o.db();
      const all = what === 'albums' ? d.albums.map((a) => albumOut(a, manage())) : (d.artists || []).map(artistOut);
      const size = Math.min(Number(url.searchParams.get('limit')) || 50, o.pageSize || 200);
      const from = Number(url.searchParams.get('cursor') || 0) || 0;
      const next = from + size < all.length ? String(from + size) : null;
      return route.fulfill({ json: { ok: true, data: all.slice(from, from + size), page: { next_cursor: next } } });
    }
    if (method === 'GET' && (pattern === '/albums/:id/cover' || pattern === '/artists/:id/avatar')) {
      const rec = { kind: pattern.endsWith('cover') ? 'cover' : 'avatar', id, search: url.search };
      const r = o.image ? await o.image(rec) : undefined;
      return route.fulfill(r || { status: 200, contentType: 'image/png', body: PNG });
    }
    if ((method === 'GET' || method === 'HEAD') && pattern === '/tracks/:id/audio') {
      if (o.audio) return o.audio(route, id);
      return route.fulfill({ status: 200, headers: { 'Content-Type': 'audio/wav', 'Accept-Ranges': 'bytes' }, body: Buffer.alloc(0) });
    }
    if (method === 'POST' && pattern === '/albums/:id/play') {
      const rec = { op: 'POST /albums/:id/play', id };
      if (o.play) { const r = await o.play(id, rec); if (r && r.code) return route.fulfill(fail(r.status, r.code, r.detail)); if (r && r.raw) return route.fulfill(r.raw); if (Array.isArray(r)) return route.fulfill({ json: playOk(r, o) }); }
      const a = o.db().albums.find((x) => x.id === id);
      if (!a) return route.fulfill(fail(404, 'common.not_found', { field: 'id' }));
      return route.fulfill({ json: playOk(a.tracks, o) });
    }
    /* 写接口：body（JSON）或 query（上传音轨）进 rec */
    const rec = { op: method + ' ' + pattern, ...(id ? { id } : {}) };
    const ct = String(req.headers()['content-type'] || '');
    if (ct.startsWith('application/json')) { try { Object.assign(rec, req.postDataJSON() || {}); } catch (e) { /* 空 body */ } }
    if (pattern === '/albums/:id/tracks') for (const [k, v] of url.searchParams) rec[k] = k === 'title' ? v : Number(v);
    const r = o.write ? await o.write(rec, req) : undefined;
    if (r && r.raw) return route.fulfill(r.raw);
    if (r && r.code) return route.fulfill(fail(r.status || 400, r.code, r.detail));
    return route.fulfill({ status: (r && r.status) || 200, json: { ok: true, data: (r && r.data) || {} } });
  });
}
/** 签令牌的回答：每首带 src（/music/api/tracks/<id>/audio?t=）和歌词正文 */
function playOk(tracks, o) {
  return { ok: true, data: { expires_at: new Date(Date.now() + 600000).toISOString(), ttl_ms: 600000,
    tracks: tracks.map((x) => ({ id: String(x.id), no: x.no, title: x.title, duration: x.duration, lrc: (o.lrc && o.lrc(x.id)) || (typeof x.lrc === 'string' ? x.lrc : ''),
      src: '/music/api/tracks/' + x.id + '/audio?t=' + 'A'.repeat(43) })) } };
}

module.exports = { routeMusic, albumOut, artistOut, trackOut, PNG };
