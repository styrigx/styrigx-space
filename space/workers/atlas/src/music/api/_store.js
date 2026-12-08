// space/workers/atlas/src/music/api/_store.js
// 私人音乐（页面 /music/、接口 /music/api/*）的数据层：表结构、校验、读写、对外形状、播放令牌、Range。下划线开头：不是接口（路由表见 ../routes.js）。
// API 契约 A4 music（SGX-API-001；Gray 2026-12-08 定）：错误一律 {error: '<登记的码>', detail?}（码在 src/errors.js），由接口文件交给 common/http.js fail；
// ID 在 JSON 里是字符串（§6.3；artist_id 没有歌手 = null）；时间输出 ISO（§6.1）。
//
// 三层（v5 S3；档在 src/music/routes.js ROUTE_ACCESS，守卫在 curio/api/_auth.js，curio/app.js 套用）：
//   歌单 / 歌手 / 封面 / 头像 public（GET /api/albums、/api/artists 只回元数据，没有任何音频地址、R2 key、令牌）；
//   听 entry（music-use：POST /api/albums/<id>/play 签令牌、GET /api/tracks/<id>/audio 取音频）；
//   上传 / 管理 entry（music-manage；删专辑、合并 / 删歌手 = root，组权限 v1.1 §六）。写另要同源（403 common.origin_denied）。
// 表（D1 styrigx-atlas，绑定 D1_MUSIC；表只由迁移建，现状表见 space/workers/atlas/README.md）：
//   music_albums  专辑：名、艺术家、年份、封面（R2_MUSIC 的 key）、排序
//   music_tracks  曲目：专辑、曲序、名、时长（秒）、音频（R2_MUSIC 的 key、类型、字节数）、可选歌词 LRC
//   music_artists 歌手（M1 起写）：名字 UNIQUE；专辑 / 曲目的 artist_id 指向它（0 = 没有歌手）。按名字对上：去掉首尾空格后完全一致，不做繁简 / 大小写合并；
//                 没有就在同一个 batch 里建。专辑的 artist 文本留作显示名；曲目没有歌手文本，歌单里的曲目歌手名取这张表。
//                 M4（歌手页，音乐 v1.19 7.5 / 十二 M4）：改歌手（PATCH /api/artists/<id>）改名 / 简介 / 风格（改名同一个 batch 把名下专辑的 artist 文本跟着改）；
//                 合并（POST /api/artists/<id>/merge）并到另一个歌手（名下专辑 / 曲目的 artist_id 和专辑文本改过去，原歌手删掉）；删歌手只删名下没有作品的。
//                 头像 avatar = R2_MUSIC 的 key music/artist/<id>/avatar-<时间>.<jpg|png|webp>（PUT /api/artists/<id>/avatar；6.5b 前只有 .jpg）。旧数据回填是生产 SQL，单独报批，不在代码里。
//   music_tokens  播放令牌：随机 32 字节（crypto.getRandomValues，base64url），一张专辑一枚，10 分钟有效；
//                 有效期内可以多次 Range 请求（拖进度）。不用 HMAC、不要任何 secret。签新令牌时顺手删过期的。
// R2（绑定 R2_MUSIC，同一个桶 styrigx-atlas）：music/<专辑 id>/<曲序>-<时间>.<扩展名>、music/<专辑 id>/cover-<时间>.<扩展名>；
//   曲目移出专辑变单曲时复制的封面：music/t<曲目 id>/cover-<时间>.<扩展名>（复制在写 D1 之前，那时还没有单曲 id）。
//   歌手头像（M4）：music/artist/<歌手 id>/avatar-<时间>.<jpg|png|webp>；合并 / 删歌手时等 D1 提交成功之后删。
//   不在 photos/ 下，照片清扫（photo-sweep.js）不碰；删专辑 / 删曲目时当场删。
// 元数据进全站搜索索引（curio/search-index.js 直接读这些表；音频 / 封面 / 歌词不进）；不进站点地图（页面 noindex）。


/**
 * 上限（音乐分层方案 v1.13）：专辑 100 张、单曲 500 首，按 music_albums.kind 分开算；每张专辑 200 首；名字 / 艺术家 120 字；歌词 60000 字；
 * 单个音频文件 95 MB（Workers 请求体上限 100 MB，留余量；浏览器端直传，不分片）；封面 3 MB（浏览器先缩到 1600 webp）。
 * 歌手（M4）：名字、风格同 short 120 字；简介 bio 2000 字（方案没定，取保守值）；头像同封面 3 MB（浏览器裁方、≤ 1000、jpeg；后端收 jpeg / png / webp）。
 */
export const MUSIC_LIMITS = { albums: 100, singles: 500, tracks: 200, short: 120, lrc: 60000, bio: 2000, trackBytes: 95 * 1024 * 1024, coverBytes: 3 * 1024 * 1024 };
/** 播放令牌有效期：10 分钟 */
export const TOKEN_TTL_MS = 10 * 60 * 1000;
export const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/** 收的音频类型 → 扩展名（看 Content-Type；回放时原样带回 + nosniff） */
export const AUDIO_TYPES = Object.freeze({
  'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/flac': 'flac', 'audio/x-flac': 'flac',
  'audio/ogg': 'ogg', 'audio/opus': 'opus', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/webm': 'webm',
});


function line(v, max) {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}
export function posInt(v) {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n < 2 ** 31 ? n : 0;
}
/** 年份 0 或 1900–2100；不合格 null */
function year(v) {
  if (v === undefined || v === null || v === '' || v === 0 || v === '0') return 0;
  const n = Number(v);
  return Number.isInteger(n) && n >= 1900 && n <= 2100 ? n : null;
}
/** 歌词：只留换行和可见字符，截断 */
export function cleanLrc(v) {
  if (typeof v !== 'string') return null;
  return v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').slice(0, MUSIC_LIMITS.lrc);
}

const L = MUSIC_LIMITS;
const ALBUM_FIELDS = {
  title: (v) => line(v, L.short) || null,
  artist: (v) => line(v, L.short),
  year,
};
/** 记录类型（迁移 0005 music_albums.kind）：album 专辑 / single 单曲（只含 1 首）；音乐 v1.13 ② 单曲 / 专辑分类 */
export const KINDS = Object.freeze(['album', 'single']);
function kindOf(v) { return KINDS.includes(v) ? v : null; }
/** 某种记录的上限：专辑 100、单曲 500 @param {string} kind */
export function kindLimit(kind) { return kind === 'single' ? L.singles : L.albums; }
const TRACK_FIELDS = {
  title: (v) => line(v, L.short) || null,
  no: (v) => { const n = Number(v); return Number.isInteger(n) && n >= 0 && n <= 999 ? n : null; },
  lrc: cleanLrc,
};

const bad = (field) => ({ error: 'common.bad_params', detail: { field } });
/** 写法对、但这一步不合规矩（移到本来那张、移进单曲、已经是单曲…）：400 common.bad_params，detail.reason @param {string} reason */
const illegal = (reason) => ({ error: 'common.bad_params', detail: { reason } });
const isObj = (b) => !!b && typeof b === 'object' && !Array.isArray(b);

function take(fields, b, all, required) {
  /** @type {Record<string, any>} */
  const out = {};
  for (const [col, fn] of Object.entries(fields)) {
    if (b[col] === undefined) { if (all && col !== required && col !== 'lrc') out[col] = col === 'artist' ? '' : 0; continue; }
    const v = fn(b[col]);
    if (v === null) return bad(col);
    out[col] = v;
  }
  return { fields: out };
}

/** 歌手名（音乐 v1.18 十一 第 4 条）：去掉首尾空格（同其他单行字段，控制字符换空格、连续空白并成一个）后按原样比对，不做繁简、大小写合并；空 = 没有歌手 */
export function artistName(v) { return line(v, L.short); }

/** 歌手简介（M4）：多行，只留换行和可见字符，截断到 2000 字 */
function cleanBio(v) {
  if (typeof v !== 'string') return null;
  return v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').trim().slice(0, L.bio);
}

/**
 * 专辑 / 单曲记录 body：建 {title, artist?, year?, kind?}；改（partial）同名字段只改给了的，至少一项（一项都没有 400 common.bad_request）。
 * kind：album（缺省）/ single；不合格 400 common.bad_params（detail.field）。
 * @param {any} b @param {boolean} partial
 */
export function parseAlbum(b, partial) {
  if (!isObj(b)) return { error: 'common.bad_request' };
  if (!partial && b.title === undefined) return bad('title');
  if (b.artist !== undefined && typeof b.artist !== 'string') return bad('artist');
  const r = take(ALBUM_FIELDS, b, !partial, 'title');
  if ('error' in r) return r;
  if (b.kind !== undefined || !partial) {
    const kind = b.kind === undefined ? 'album' : kindOf(b.kind);
    if (!kind) return bad('kind');
    r.fields.kind = kind;
  }
  if (partial && !Object.keys(r.fields).length) return { error: 'common.bad_request' };
  return { fields: r.fields };
}

/**
 * 曲目 body（PATCH /api/tracks/<id>）：{title?, no?, lrc?, artist?, album_id?, year?}，至少一项。
 * artist（M1）：曲目改歌手，写 artist_id（按名字对上 music_artists，没有就建；空 → 没有歌手）；不是字符串 400 field artist。
 * album_id（M1，音乐 v1.18 7.3 / 7.6 / 十一）：专辑 id（字符串，§6.3）= 移到这张专辑；null = 移出变单曲；别的值 400 field album_id。
 * year（M3）：只给单曲里的曲目（写进单曲记录）；0 或 1900–2100，别的值 400 field year。
 * @param {any} b
 */
export function parseTrack(b) {
  if (!isObj(b)) return { error: 'common.bad_request' };
  if (b.artist !== undefined && typeof b.artist !== 'string') return bad('artist');
  const r = take(TRACK_FIELDS, b, false, 'title');
  if ('error' in r) return r;
  if (b.artist !== undefined) r.fields.artist = artistName(b.artist);
  if (b.year !== undefined) {
    const y = year(b.year);
    if (y === null) return bad('year');
    r.fields.year = y;
  }
  if (b.album_id !== undefined) {
    const v = b.album_id;
    if (v === null) r.fields.album_id = 0;
    else {
      const to = (typeof v === 'string' && /^\d+$/.test(v)) || typeof v === 'number' ? posInt(v) : 0;
      if (!to) return bad('album_id');
      r.fields.album_id = to;
    }
  }
  if (!Object.keys(r.fields).length) return { error: 'common.bad_request' };
  return { fields: r.fields };
}

/**
 * 歌手 body（PATCH /api/artists/<id>，M4，music-manage）：{name?, bio?, style?}，至少一项。
 * name 同 artistName 清理，空 400 field name；bio / style 不是字符串 400 field bio / style。
 * @param {any} b
 */
export function parseArtist(b) {
  if (!isObj(b)) return { error: 'common.bad_request' };
  /** @type {Record<string, any>} */
  const fields = {};
  if (b.name !== undefined) {
    const n = typeof b.name === 'string' ? artistName(b.name) : '';
    if (!n) return bad('name');
    fields.name = n;
  }
  if (b.bio !== undefined) {
    const v = cleanBio(b.bio);
    if (v === null) return bad('bio');
    fields.bio = v;
  }
  if (b.style !== undefined) {
    if (typeof b.style !== 'string') return bad('style');
    fields.style = line(b.style, L.short);
  }
  if (!Object.keys(fields).length) return { error: 'common.bad_request' };
  return { fields };
}

/**
 * 合并 body（POST /api/artists/<id>/merge，M4，root）：{into}（目标歌手 id，字符串）。不合格 400 field into；和 id 相同 400 reason same_artist。
 * @param {any} b @param {number} id
 */
export function parseMerge(b, id) {
  if (!isObj(b)) return { error: 'common.bad_request' };
  const into = (typeof b.into === 'string' && /^\d+$/.test(b.into)) || typeof b.into === 'number' ? posInt(b.into) : 0;
  if (!into) return bad('into');
  if (into === id) return illegal('same_artist');
  return { into };
}

/* ---------- 对外形状（SGX-API-001 §6.3：ID 一律字符串；没有歌手的 artist_id = null） ---------- */

/** @param {any} v */
const idOut = (v) => (Number(v) > 0 ? String(v) : null);

/**
 * 曲目行 → {id, no, title, duration, artist, artist_id}；full（music-manage）多 size、type、has_lyrics；withAlbum 多 album_id（写接口回的那一条）。
 * @param {any} t @param {boolean} full @param {boolean} [withAlbum]
 */
export function trackOut(t, full, withAlbum = false) {
  /** @type {Record<string, any>} */
  const row = { id: String(t.id), no: t.no, title: t.title, duration: t.duration, artist: t.artist || '', artist_id: idOut(t.artist_id) };
  if (withAlbum) row.album_id = String(t.album_id);
  return full ? { ...row, size: t.size, type: t.type, has_lyrics: (t.lrc_len || 0) > 0 } : row;
}

/** 专辑行 + 它的曲目 → {id, kind, title, artist, artist_id, year, cover: 有没有封面, tracks} @param {any} a @param {any[]} tracks */
export function albumOut(a, tracks) {
  return { id: String(a.id), kind: a.kind === 'single' ? 'single' : 'album', title: a.title, artist: a.artist, artist_id: idOut(a.artist_id), year: a.year, cover: !!a.cover, tracks };
}

/** 歌手行 → {id, name, avatar: 有没有头像, bio, style} @param {any} r */
export function artistOut(r) {
  return { id: String(r.id), name: r.name, avatar: !!r.avatar, bio: r.bio || '', style: r.style || '' };
}

const ALBUM_SQL = 'SELECT a.id, a.title, a.artist, a.year, a.cover, a.kind, a.pos, COALESCE(r.id, 0) AS artist_id FROM music_albums a LEFT JOIN music_artists r ON r.id = a.artist_id AND a.artist_id > 0';
const TRACK_SQL = "SELECT t.id, t.album_id, t.no, t.title, t.duration, t.size, t.type, length(t.lrc) AS lrc_len, COALESCE(r.name, '') AS artist, COALESCE(r.id, 0) AS artist_id FROM music_tracks t LEFT JOIN music_artists r ON r.id = t.artist_id AND t.artist_id > 0";
const ARTIST_SQL = 'SELECT id, name, avatar, bio, style FROM music_artists';

/**
 * 专辑和单曲（各带 kind）一页（SGX-API-001 §5）：按 pos、id 升序（添加顺序，新的在后；封面横滑从第一张开始），每张带自己的曲目（按曲序）。
 * 只有元数据，从不带音频地址 / R2 key。曲目的 artist = music_artists.name（按 artist_id；没有 → ''）。
 * after = 上一页最后一张的 [pos, id]；回 {items, next: 下一页的 [pos, id] 或 null}。full（music-manage）曲目多 size / type / has_lyrics。
 * 曲目按这一页的首尾 [pos, id] 取（不按 id 列表绑参数，D1 一条语句最多 100 个参数）。
 * @param {any} db @param {{limit: number, after?: Array<number>}} page @param {boolean} [full]
 */
export async function listAlbums(db, page, full = false) {
  const after = page.after || [Number.MIN_SAFE_INTEGER, 0];
  const rows = (await db.prepare(`${ALBUM_SQL} WHERE (a.pos > ?1 OR (a.pos = ?1 AND a.id > ?2)) ORDER BY a.pos, a.id LIMIT ?3`).bind(after[0], after[1], page.limit + 1).all()).results || [];
  const more = rows.length > page.limit;
  const as = more ? rows.slice(0, page.limit) : rows;
  if (!as.length) return { items: [], next: null };
  const last = as[as.length - 1];
  const ts = (await db.prepare(`${TRACK_SQL} JOIN music_albums a ON a.id = t.album_id WHERE (a.pos > ?1 OR (a.pos = ?1 AND a.id > ?2)) AND (a.pos < ?3 OR (a.pos = ?3 AND a.id <= ?4)) ORDER BY t.album_id, t.no, t.id`)
    .bind(after[0], after[1], last.pos, last.id).all()).results || [];
  /** @type {Map<number, any[]>} */
  const by = new Map();
  for (const t of ts) {
    if (!by.has(t.album_id)) by.set(t.album_id, []);
    by.get(t.album_id).push(trackOut(t, full));
  }
  return { items: as.map((a) => albumOut(a, by.get(a.id) || [])), next: more ? [last.pos, last.id] : null };
}

/**
 * 歌手表一页（M4）：按 name、id 升序；全量（含名下没有作品的：歌手页要能看到、合并 / 删掉它们）。after = 上一页最后一位的 [name, id]。
 * @param {any} db @param {{limit: number, after?: Array<string|number>}} page
 */
export async function listArtists(db, page) {
  const after = page.after;
  const stmt = after
    ? db.prepare(`${ARTIST_SQL} WHERE (name > ?1 OR (name = ?1 AND id > ?2)) ORDER BY name, id LIMIT ?3`).bind(after[0], after[1], page.limit + 1)
    : db.prepare(`${ARTIST_SQL} ORDER BY name, id LIMIT ?1`).bind(page.limit + 1);
  const rows = (await stmt.all()).results || [];
  const more = rows.length > page.limit;
  const rs = more ? rows.slice(0, page.limit) : rows;
  const last = rs[rs.length - 1];
  return { items: rs.map(artistOut), next: more && last ? [last.name, last.id] : null };
}

/** 一张专辑（写接口回的那一条，带全部曲目，曲目按 manage 形状）；不在 → null @param {any} db @param {number} id */
export async function albumById(db, id) {
  const a = await db.prepare(`${ALBUM_SQL} WHERE a.id = ?1`).bind(id).first();
  if (!a) return null;
  const ts = (await db.prepare(`${TRACK_SQL} WHERE t.album_id = ?1 ORDER BY t.no, t.id`).bind(id).all()).results || [];
  return albumOut(a, ts.map((t) => trackOut(t, true)));
}

/** 一首曲目（写接口回的那一条，manage 形状 + album_id）；不在 → null @param {any} db @param {number} id */
export async function trackById(db, id) {
  const t = await db.prepare(`${TRACK_SQL} WHERE t.id = ?1`).bind(id).first();
  return t ? trackOut(t, true, true) : null;
}

/** 一位歌手；不在 → null @param {any} db @param {number} id */
export async function artistById(db, id) {
  const r = await db.prepare(`${ARTIST_SQL} WHERE id = ?1`).bind(id).first();
  return r ? artistOut(r) : null;
}

/* ---------- 歌手 artist_id（M1，十一 第 4 条） ----------
 * 同一个 batch 里先 INSERT OR IGNORE 歌手（name UNIQUE），再用子查询取 id 写进专辑 / 曲目：歌手和引用它的那条一起提交，写失败不留空歌手。 */
const ARTIST_ID_SQL = (n) => `COALESCE((SELECT id FROM music_artists WHERE name = ?${n}), 0)`;
/** @param {any} db @param {string} name @param {number} now */
function artistUpsert(db, name, now) {
  return name ? [db.prepare('INSERT OR IGNORE INTO music_artists (name, created_at, updated_at) VALUES (?1, ?2, ?2)').bind(name, now)] : [];
}

/** 曲目移出专辑变单曲时，复制的封面放哪（复制在写 D1 之前，那时还没有单曲 id，按曲目 id 起名）@param {number} trackId @param {string} src @param {number} now */
export function copiedCoverKey(trackId, src, now) {
  const m = /\.([a-z0-9]+)$/i.exec(src || '');
  return `music/t${trackId}/cover-${now}.${m ? m[1].toLowerCase() : 'webp'}`;
}

/** 超出上限：409 music.limit_reached，detail.limit = albums（专辑 100）、singles（单曲 500）、tracks（一张专辑 200 首）、single（单曲已有 1 首） @param {string} which */
export function limitOf(which) { return { error: 'music.limit_reached', detail: { limit: which } }; }
/** R2 写 / 复制失败：503 common.unavailable，detail.reason storage */
export const STORAGE = Object.freeze({ error: 'common.unavailable', detail: { reason: 'storage' } });

/**
 * 改曲目（PATCH /api/tracks/<id>，M1）：改名 / 曲序 / 歌词 / 歌手 / 所属专辑，一个 batch 提交。不在 404 common.not_found。
 *   移到专辑 album_id=N：目标要是 kind='album'（单曲 400 reason target_single）；就是本来那张 400 reason same_album；目标不在 404 common.not_found（field album_id）；满 200 首 409 music.limit_reached（limit tracks）。
 *     曲序缺省接在目标专辑最后（max(no)+1，≤999）。原来是单曲（移走就空了）→ 同一个 batch 删掉这条单曲记录和它的令牌，
 *     单曲旧封面放进 removed（调用方在 D1 提交成功之后才删 R2）。原来是专辑、移空了照样保留（十一 第 3 条）。
 *   移出变单曲 album_id=null：本来就是单曲 400 reason already_single；单曲满 500 409 music.limit_reached（limit singles）。新单曲：名 = 曲名、歌手 = 曲目的歌手（同一个 artist_id，显示名取歌手表）、
 *     年份 = 原专辑年份、排在最后、曲序 1；封面：原专辑有封面就先在 R2 复制一份新 key（复制失败 503 common.unavailable reason storage，D1 不动），D1 写失败删掉副本。
 *   改歌手 artist：写 artist_id；曲目在单曲里时，单曲记录的歌手（文本 + artist_id）跟着改。
 *   改名 title（M3）：曲目在单曲里、没移走时，单曲记录的名跟着改（同一个 batch，列表显示的是记录名）。
 *   年份 year（M3）：只收单曲里、没移走的曲目，写进单曲记录（同一个 batch）；专辑里的曲目 / 同时移专辑 400 reason year_not_single
 *     （曲目表没有年份列，专辑曲目的年份跟专辑走，改专辑年份走 PATCH /api/albums/<id>）。
 * @param {any} db @param {any} o @param {number} now @param {any} r2
 */
export async function updateTrack(db, o, now, r2) {
  const f = { ...o.fields };
  const cur = await db.prepare("SELECT t.id, t.album_id, t.title, t.artist_id, a.id AS aid, a.kind, a.year, a.cover, (SELECT COUNT(*) FROM music_tracks WHERE album_id = t.album_id) AS n_src, COALESCE(r.name, '') AS artist_name FROM music_tracks t LEFT JOIN music_albums a ON a.id = t.album_id LEFT JOIN music_artists r ON r.id = t.artist_id AND t.artist_id > 0 WHERE t.id = ?1").bind(o.id).first();
  if (!cur) return { error: 'common.not_found' };
  const srcSingle = cur.aid && cur.kind === 'single';
  const hasArtist = f.artist !== undefined;
  const move = f.album_id;
  const hasYear = f.year !== undefined;
  const newYear = f.year;
  delete f.artist;
  delete f.album_id;
  delete f.year;
  if (hasYear && !(srcSingle && move === undefined)) return illegal('year_not_single');
  /** @type {string[]} */
  const removed = [];
  let copied = '';
  let moveOut = false;

  if (move !== undefined) {
    if (move > 0) {
      if (move === cur.album_id) return illegal('same_album');
      const to = await db.prepare('SELECT a.id, a.kind, (SELECT COUNT(*) FROM music_tracks WHERE album_id = a.id) AS n, (SELECT COALESCE(MAX(no), 0) FROM music_tracks WHERE album_id = a.id) AS maxno FROM music_albums a WHERE a.id = ?1').bind(move).first();
      if (!to) return { error: 'common.not_found', detail: { field: 'album_id' } };
      if (to.kind === 'single') return illegal('target_single');
      if (to.n >= L.tracks) return limitOf('tracks');
      f.album_id = move;
      if (f.no === undefined) f.no = Math.min(999, (to.maxno || 0) + 1);
    } else {
      if (srcSingle) return illegal('already_single');
      const n = await db.prepare("SELECT COUNT(*) AS n FROM music_albums WHERE kind = 'single'").first();
      if (n && n.n >= L.singles) return limitOf('singles');
      moveOut = true;
      if (f.no === undefined) f.no = 1;
    }
  }

  /* 移出：封面副本在写 D1 之前复制（7.6、十一「做的时候要守住的」） */
  if (moveOut && cur.cover) {
    if (!r2) return STORAGE;
    try {
      const obj = await r2.get(cur.cover);
      if (obj) {
        const key = copiedCoverKey(cur.id, cur.cover, now);
        const bytes = obj.arrayBuffer ? await obj.arrayBuffer() : obj.body;
        await r2.put(key, bytes, { httpMetadata: obj.httpMetadata || {} });
        copied = key;
      } else console.error('[curio-music] album cover missing in r2, single gets no cover');
    } catch (e) {
      if (copied) { try { await r2.delete(copied); } catch (x) { /* 只记日志 */ } }
      console.error('[curio-music] cover copy failed');
      return STORAGE;
    }
  }

  const stmts = [];
  if (hasArtist) stmts.push(...artistUpsert(db, o.fields.artist, now));
  const newArtist = hasArtist ? o.fields.artist : cur.artist_name;
  if (moveOut) {
    const title = f.title !== undefined ? f.title : cur.title;
    const aidSql = hasArtist ? (newArtist ? ARTIST_ID_SQL(7) : '0') : '?7';
    const args = [title, newArtist, cur.year || 0, copied, now, 'single', hasArtist ? newArtist : (cur.artist_id || 0)];
    if (hasArtist && !newArtist) args.pop();
    stmts.push(db.prepare(`INSERT INTO music_albums (title, artist, year, cover, pos, created_at, updated_at, kind, artist_id) VALUES (?1, ?2, ?3, ?4, (SELECT COALESCE(MAX(pos), -1) + 1 FROM music_albums), ?5, ?5, ?6, ${aidSql})`).bind(...args));
  }
  /* 曲目本身 */
  const sets = [];
  const args = [];
  for (const c of Object.keys(f)) { args.push(f[c]); sets.push(`${c} = ?${args.length}`); }
  if (moveOut) sets.push('album_id = (SELECT MAX(id) FROM music_albums)');
  if (hasArtist) {
    if (newArtist) { args.push(newArtist); sets.push(`artist_id = ${ARTIST_ID_SQL(args.length)}`); } else sets.push('artist_id = 0');
  }
  args.push(o.id);
  /* 只改年份（单曲记录）时曲目本身没有要改的列 */
  if (sets.length) stmts.push(db.prepare(`UPDATE music_tracks SET ${sets.join(', ')} WHERE id = ?${args.length}`).bind(...args));
  /* 单曲里的曲目改歌手（没移走）：单曲记录的歌手跟着改 */
  if (hasArtist && srcSingle && move === undefined) {
    stmts.push(newArtist
      ? db.prepare(`UPDATE music_albums SET artist = ?1, artist_id = ${ARTIST_ID_SQL(1)}, updated_at = ?2 WHERE id = ?3`).bind(newArtist, now, cur.aid)
      : db.prepare('UPDATE music_albums SET artist = ?1, artist_id = 0, updated_at = ?2 WHERE id = ?3').bind('', now, cur.aid));
  }
  /* 单曲里的曲目改名 / 改年份（没移走）：单曲记录的名、年份跟着改（M3，同一个 batch，失败一起回滚） */
  if (srcSingle && move === undefined && (f.title !== undefined || hasYear)) {
    const as = [];
    const aa = [];
    if (f.title !== undefined) { aa.push(f.title); as.push(`title = ?${aa.length}`); }
    if (hasYear) { aa.push(newYear); as.push(`year = ?${aa.length}`); }
    aa.push(now); as.push(`updated_at = ?${aa.length}`);
    aa.push(cur.aid);
    stmts.push(db.prepare(`UPDATE music_albums SET ${as.join(', ')} WHERE id = ?${aa.length}`).bind(...aa));
  }
  /* 单曲划进专辑：空单曲记录（和令牌）同一个 batch 删；旧封面等提交成功后由调用方删 */
  if (move > 0 && srcSingle && cur.n_src <= 1) {
    stmts.push(db.prepare('DELETE FROM music_tokens WHERE album_id = ?1').bind(cur.aid));
    stmts.push(db.prepare("DELETE FROM music_albums WHERE id = ?1 AND kind = 'single' AND NOT EXISTS (SELECT 1 FROM music_tracks WHERE album_id = ?1)").bind(cur.aid));
    if (cur.cover) removed.push(cur.cover);
  }

  let out;
  try {
    out = await db.batch(stmts);
  } catch (e) {
    /* D1 写失败：删掉刚复制的封面副本（不留孤儿）；单曲旧封面没动 */
    if (copied) { try { await r2.delete(copied); } catch (x) { console.error('[curio-music] cover copy cleanup failed'); } }
    throw e;
  }
  if (moveOut) {
    const ins = out[stmts.length - 2];
    return { removed, id: ins && ins.meta && ins.meta.last_row_id };
  }
  return { removed };
}

/* ---------- 写（每个返回 {error, detail?} 或 {removed: [R2_MUSIC key…], id?}：removed 交给调用方在 D1 提交成功之后从 R2 删） ---------- */

/** 建专辑 / 单曲记录（POST /api/albums）：上限按 kind 分开算（专辑 100、单曲 500，409 music.limit_reached）→ {removed: [], id} @param {any} db @param {{fields: any}} o @param {number} now */
export async function createAlbum(db, o, now) {
  const f = o.fields;
  const kind = f.kind === 'single' ? 'single' : 'album';
  /* 上限按 kind 分开算：专辑 100、单曲 500 */
  const n = await db.prepare('SELECT SUM(kind = ?1) AS n, COALESCE(MAX(pos), -1) AS p FROM music_albums').bind(kind).first();
  if (n && n.n >= kindLimit(kind)) return limitOf(kind === 'single' ? 'singles' : 'albums');
  const artist = f.artist || '';
  const res = await db.batch([
    ...artistUpsert(db, artist, now),
    db.prepare(`INSERT INTO music_albums (title, artist, year, pos, created_at, updated_at, kind, artist_id) VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?6, ${artist ? ARTIST_ID_SQL(2) : '0'})`)
      .bind(f.title, artist, f.year || 0, (n ? n.p : -1) + 1, now, kind),
  ]);
  const r = res[res.length - 1];
  return { removed: [], id: r && r.meta && r.meta.last_row_id };
}

/**
 * 改专辑 / 单曲记录（PATCH /api/albums/<id>）：名、歌手、年份、kind。不在 404 common.not_found。
 * @param {any} db @param {{id: number, fields: any}} o @param {number} now
 */
export async function updateAlbum(db, o, now) {
  const cur = await db.prepare('SELECT id, kind FROM music_albums WHERE id = ?1').bind(o.id).first();
  if (!cur) return { error: 'common.not_found' };
  /* 改 kind（Gray 2026-11-14 17:33）：专辑 → 单曲只在 ≤1 首时可以（否则 409 music.single_has_tracks）；单曲 → 专辑直接转；
     两个方向都按目标那边的上限算（专辑 100、单曲 500），超限 409 music.limit_reached。和原来一样就当没改 */
  if (o.fields.kind !== undefined) {
    const to = o.fields.kind;
    if (to === (cur.kind === 'single' ? 'single' : 'album')) delete o.fields.kind;
    else {
      if (to === 'single') {
        const t = await db.prepare('SELECT COUNT(*) AS n FROM music_tracks WHERE album_id = ?1').bind(o.id).first();
        if (t && t.n > 1) return { error: 'music.single_has_tracks' };
      }
      const n = await db.prepare('SELECT SUM(kind = ?1) AS n FROM music_albums').bind(to).first();
      if (n && n.n >= kindLimit(to)) return limitOf(to === 'single' ? 'singles' : 'albums');
    }
    if (!Object.keys(o.fields).length) return { removed: [] };
  }
  const cols = Object.keys(o.fields);
  const args = cols.map((c) => o.fields[c]);
  const sets = cols.map((c, i) => c + ' = ?' + (i + 1));
  const hasArtist = o.fields.artist !== undefined;
  const artist = hasArtist ? o.fields.artist : '';
  /* 改歌手：artist 文本留作显示名，artist_id 按名字对上 music_artists（没有就建；空 → 0）（M1） */
  if (hasArtist) sets.push('artist_id = ' + (artist ? ARTIST_ID_SQL(cols.indexOf('artist') + 1) : '0'));
  args.push(now); sets.push('updated_at = ?' + args.length);
  args.push(o.id);
  const stmts = [...(hasArtist ? artistUpsert(db, artist, now) : []), db.prepare(`UPDATE music_albums SET ${sets.join(', ')} WHERE id = ?${args.length}`).bind(...args)];
  /* 单曲记录改歌手：它那一首曲目的 artist_id 跟着改（单曲的歌手就是曲目的歌手） */
  const single = o.fields.kind !== undefined ? o.fields.kind === 'single' : cur.kind === 'single';
  if (hasArtist && single) {
    stmts.push(artist
      ? db.prepare(`UPDATE music_tracks SET artist_id = ${ARTIST_ID_SQL(1)} WHERE album_id = ?2`).bind(artist, o.id)
      : db.prepare('UPDATE music_tracks SET artist_id = 0 WHERE album_id = ?1').bind(o.id));
  }
  await db.batch(stmts);
  return { removed: [] };
}

/** 删专辑连曲目（DELETE /api/albums/<id>，root = 结构删除）：音频、封面交给调用方删 @param {any} db @param {{id: number}} o */
export async function deleteAlbum(db, o) {
  const a = await db.prepare('SELECT id, cover FROM music_albums WHERE id = ?1').bind(o.id).first();
  if (!a) return { error: 'common.not_found' };
  const ts = await db.prepare('SELECT r2_key FROM music_tracks WHERE album_id = ?1').bind(o.id).all();
  await db.batch([
    db.prepare('DELETE FROM music_tracks WHERE album_id = ?1').bind(o.id),
    db.prepare('DELETE FROM music_tokens WHERE album_id = ?1').bind(o.id),
    db.prepare('DELETE FROM music_albums WHERE id = ?1').bind(o.id),
  ]);
  const removed = (ts.results || []).map((t) => t.r2_key).filter(Boolean);
  if (a.cover) removed.push(a.cover);
  return { removed };
}

/** 删一首（DELETE /api/tracks/<id>，music-manage） @param {any} db @param {{id: number}} o */
export async function deleteTrack(db, o) {
  /* M3（十二 M3 第 4 条）：删的是单曲唯一一首 → 空单曲记录（和令牌）同一个 batch 删，它的封面 R2 文件也交给调用方删
     （与 M1 单曲划进专辑同一口径；D1 提交成功之后才删 R2）。权限仍是删曲目那一档（music-manage），不走删专辑的 root。
     专辑里删到空照样保留专辑（十一 第 3 条）。 */
  const t = await db.prepare("SELECT t.id, t.r2_key, t.album_id, a.kind, a.cover, (SELECT COUNT(*) FROM music_tracks WHERE album_id = t.album_id) AS n FROM music_tracks t LEFT JOIN music_albums a ON a.id = t.album_id WHERE t.id = ?1").bind(o.id).first();
  if (!t) return { error: 'common.not_found' };
  const stmts = [db.prepare('DELETE FROM music_tracks WHERE id = ?1').bind(o.id)];
  const lastOfSingle = t.kind === 'single' && t.n <= 1;
  if (lastOfSingle) {
    stmts.push(db.prepare('DELETE FROM music_tokens WHERE album_id = ?1').bind(t.album_id));
    stmts.push(db.prepare("DELETE FROM music_albums WHERE id = ?1 AND kind = 'single' AND NOT EXISTS (SELECT 1 FROM music_tracks WHERE album_id = ?1)").bind(t.album_id));
  }
  await db.batch(stmts);
  const removed = t.r2_key ? [t.r2_key] : [];
  if (lastOfSingle && t.cover) removed.push(t.cover);
  return { removed };
}

/** 删歌手（DELETE /api/artists/<id>，root） @param {any} db @param {{id: number}} o */
export async function deleteArtist(db, o) {
  /* M4（7.5）：名下还有作品（专辑 / 单曲记录 / 曲目的 artist_id 指着它）就不让删（409 music.artist_has_works，只能合并）；root 档、结构删除。
     删的那条语句自己再带 NOT EXISTS（读完到写之间有人改了也不会删掉有作品的）；头像等 D1 提交成功之后由调用方删 */
  const a = await db.prepare('SELECT r.id, r.avatar, (SELECT COUNT(*) FROM music_albums WHERE artist_id = r.id) AS n_al, (SELECT COUNT(*) FROM music_tracks WHERE artist_id = r.id) AS n_tr FROM music_artists r WHERE r.id = ?1').bind(o.id).first();
  if (!a) return { error: 'common.not_found' };
  if (a.n_al > 0 || a.n_tr > 0) return { error: 'music.artist_has_works' };
  const [r] = await db.batch([
    db.prepare('DELETE FROM music_artists WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM music_albums WHERE artist_id = ?1) AND NOT EXISTS (SELECT 1 FROM music_tracks WHERE artist_id = ?1)').bind(o.id),
  ]);
  if (!(r && r.meta && r.meta.changes > 0)) return { error: 'music.artist_has_works' };
  return { removed: a.avatar ? [a.avatar] : [] };
}

/**
 * 改歌手（M4，7.5「名字改了，名下的单曲和专辑跟着改」）：改名 / 简介 / 风格，一个 batch。
 *   改名：新名字已是别的歌手 → 409 music.artist_exists（同名只能合并，不在这里悄悄并掉）；和原来一样当没改。
 *     名下专辑 / 单曲记录的 artist 文本（显示名）同一个 batch 跟着改；曲目只有 artist_id，不用动。
 * @param {any} db @param {any} o @param {number} now
 */
export async function updateArtist(db, o, now) {
  const cur = await db.prepare('SELECT id, name FROM music_artists WHERE id = ?1').bind(o.id).first();
  if (!cur) return { error: 'common.not_found' };
  const f = { ...o.fields };
  if (f.name !== undefined && f.name === cur.name) delete f.name;
  if (f.name !== undefined) {
    const dup = await db.prepare('SELECT id FROM music_artists WHERE name = ?1 AND id <> ?2').bind(f.name, o.id).first();
    if (dup) return { error: 'music.artist_exists' };
  }
  const cols = Object.keys(f);
  if (!cols.length) return { removed: [] };
  const args = cols.map((c) => f[c]);
  const sets = cols.map((c, i) => c + ' = ?' + (i + 1));
  args.push(now); sets.push('updated_at = ?' + args.length);
  args.push(o.id);
  const stmts = [db.prepare(`UPDATE music_artists SET ${sets.join(', ')} WHERE id = ?${args.length}`).bind(...args)];
  if (f.name !== undefined) stmts.push(db.prepare('UPDATE music_albums SET artist = ?1, updated_at = ?2 WHERE artist_id = ?3').bind(f.name, now, o.id));
  await db.batch(stmts);
  return { removed: [] };
}

/**
 * 合并歌手（M4，7.5「名下还有作品只能合并到另一个歌手」）：把 id 名下的专辑 / 单曲记录（artist_id + artist 文本 = 目标名字）、
 * 曲目（artist_id）都改到 into，再删掉 id 这条歌手；一个 batch，失败整体回滚。目标的名字、简介、风格不动。
 * 头像（Gray 2026-11-20 定）：
 *   - 目标没有头像、原歌手有 → 搬过去：D1 写之前先在 R2 复制成目标的 key（music/artist/<目标>/avatar-<时间>.<原头像的扩展名>），
 *     目标的 avatar 在同一个 batch 里写上；D1 失败 → 删掉这份副本（不留孤儿），原头像不动；
 *     复制失败 → 503 common.unavailable（reason storage），D1 没动；原头像在 R2 里找不到 → 照常合并，目标不挂头像（只记日志）。
 *   - 目标已有头像 → 原歌手的头像丢掉（目标的不动）。
 *   原歌手的头像一律等 D1 提交成功之后由调用方删。
 * 404 common.not_found（原歌手不在；目标不在 detail.field into）。
 * @param {any} db @param {any} o @param {number} now @param {any} [r2]
 */
export async function mergeArtist(db, o, now, r2) {
  const from = await db.prepare('SELECT id, avatar FROM music_artists WHERE id = ?1').bind(o.id).first();
  if (!from) return { error: 'common.not_found' };
  const to = await db.prepare('SELECT id, name, avatar FROM music_artists WHERE id = ?1').bind(o.into).first();
  if (!to) return { error: 'common.not_found', detail: { field: 'into' } };
  let copied = '';
  if (from.avatar && !to.avatar) {
    if (!r2) return STORAGE;
    const key = avatarKey(to.id, now, avatarExtOf(from.avatar));
    try {
      const obj = await r2.get(from.avatar);
      if (obj) {
        const bytes = obj.arrayBuffer ? await obj.arrayBuffer() : obj.body;
        await r2.put(key, bytes, { httpMetadata: obj.httpMetadata && obj.httpMetadata.contentType ? obj.httpMetadata : { contentType: coverTypeOf(null, from.avatar, 'image/jpeg') } });
        copied = key;
      } else console.error('[curio-music] artist avatar missing in r2, merge target gets none');
    } catch (e) {
      try { await r2.delete(key); } catch (x) { /* 只记日志 */ }
      console.error('[curio-music] avatar copy failed');
      return STORAGE;
    }
  }
  const stmts = [
    db.prepare('UPDATE music_albums SET artist_id = ?1, artist = ?2, updated_at = ?3 WHERE artist_id = ?4').bind(to.id, to.name, now, from.id),
    db.prepare('UPDATE music_tracks SET artist_id = ?1 WHERE artist_id = ?2').bind(to.id, from.id),
    db.prepare('DELETE FROM music_artists WHERE id = ?1').bind(from.id),
  ];
  /* 目标的头像只在它还空着时写（读完到写之间有人给目标传了头像 → 不覆盖，副本交给调用方删） */
  if (copied) stmts.push(db.prepare("UPDATE music_artists SET avatar = ?1, updated_at = ?2 WHERE id = ?3 AND avatar = ''").bind(copied, now, to.id));
  let out;
  try {
    out = await db.batch(stmts);
  } catch (e) {
    if (copied) { try { await r2.delete(copied); } catch (x) { console.error('[curio-music] avatar copy cleanup failed'); } }
    throw e;
  }
  const removed = from.avatar ? [from.avatar] : [];
  if (copied) {
    const w = out && out[stmts.length - 1];
    if (!(w && w.meta && w.meta.changes > 0)) removed.push(copied);
  }
  return { removed, id: to.id };
}

/** 封面 / 头像收的三种图（看头几个字节，_image.js sniffImage）→ R2 key 的扩展名（polish 6.5b：头像也收 png / webp） */
export const COVER_EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const EXT_TYPE = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

/**
 * 封面 / 头像回放的 Content-Type：R2 对象自带的 httpMetadata.contentType 优先（上传时按字节嗅出来的写进去）；
 * 没有（老数据 / 复制丢了元数据）→ 按 key 的扩展名推；推不出 → fallback（专辑 webp、头像 jpeg，同改之前）。
 * D1 只存 R2 key，不存类型，所以不用迁移。 @param {any} obj @param {string} key @param {string} fallback
 */
export function coverTypeOf(obj, key, fallback) {
  const t = obj && obj.httpMetadata && obj.httpMetadata.contentType;
  if (t) return t;
  const m = /\.([a-z0-9]+)$/i.exec(key || '');
  return (m && EXT_TYPE[m[1].toLowerCase()]) || fallback;
}

/**
 * 歌手头像的 R2 key（十二 M4 第 2 条）：music/artist/<id>/avatar-<时间>.<扩展名>；扩展名跟图片类型走（polish 6.5b），默认 jpg（老 key 都是 .jpg）。
 * @param {number} artistId @param {number} now @param {string} [ext]
 */
export function avatarKey(artistId, now, ext = 'jpg') {
  return `music/artist/${artistId}/avatar-${now}.${ext}`;
}

/** 合并歌手时复制头像：新 key 的扩展名跟原头像的 key 走（原来是 png 就还是 .png；认不出 → jpg） @param {string} src */
export function avatarExtOf(src) {
  const m = /\.([a-z0-9]+)$/i.exec(src || '');
  const ext = m ? m[1].toLowerCase() : '';
  return EXT_TYPE[ext] ? (ext === 'jpeg' ? 'jpg' : ext) : 'jpg';
}

/** 随机令牌：32 字节 crypto.getRandomValues → base64url（43 字符，无填充） */
export function newToken() {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * 给一张专辑签播放令牌（顺手清掉过期的）。专辑不在 → null。
 * @param {any} db @param {number} albumId @param {number} [now]
 * @returns {Promise<{token: string, expires: number} | null>}
 */
export async function issueToken(db, albumId, now = Date.now()) {
  const a = await db.prepare('SELECT id FROM music_albums WHERE id = ?1').bind(albumId).first();
  if (!a) return null;
  const token = newToken();
  const expires = now + TOKEN_TTL_MS;
  await db.batch([
    db.prepare('DELETE FROM music_tokens WHERE expires_at <= ?1').bind(now),
    db.prepare('INSERT INTO music_tokens (token, album_id, expires_at) VALUES (?1, ?2, ?3)').bind(token, albumId, expires),
  ]);
  return { token, expires };
}

/**
 * 令牌 + 曲目 → 音频位置。令牌格式不对、不存在、过期、或曲目不属于令牌的专辑 → null。
 * @param {any} db @param {string} token @param {number} trackId @param {number} [now]
 */
export async function trackForToken(db, token, trackId, now = Date.now()) {
  if (!TOKEN_RE.test(String(token || '')) || !trackId) return null;
  return db.prepare('SELECT t.r2_key AS key, t.type AS type, t.size AS size FROM music_tokens k JOIN music_tracks t ON t.album_id = k.album_id WHERE k.token = ?1 AND t.id = ?2 AND k.expires_at > ?3')
    .bind(token, trackId, now).first();
}

/**
 * Range 头 → 读哪一段。只认单段 bytes=。
 *   没有 Range → null（整个文件 200）
 *   bytes=a-b / bytes=a- / bytes=-n → {offset, length}（b 超出就截到文件尾）
 *   格式不对、起点超出、多段 → 'invalid'（416）
 * @param {string|null} h @param {number} size
 */
export function parseRange(h, size) {
  if (!h) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(h).trim());
  if (!m || (m[1] === '' && m[2] === '') || !(size > 0)) return 'invalid';
  if (m[1] === '') {
    const n = Math.min(Number(m[2]), size);
    if (!(n > 0)) return 'invalid';
    return { offset: size - n, length: n };
  }
  const a = Number(m[1]);
  const b = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  if (a >= size || b < a) return 'invalid';
  return { offset: a, length: b - a + 1 };
}

/** 曲目编号 / 文件名 → R2 key @param {number} albumId @param {number} no @param {string} ext @param {number} now */
export function trackKey(albumId, no, ext, now) {
  return `music/${albumId}/${String(no).padStart(3, '0')}-${now}.${ext}`;
}

