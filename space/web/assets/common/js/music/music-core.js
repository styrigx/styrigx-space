/* assets/common/js/music/music-core.js —— 音乐播放共用核（音乐分层方案 v1.13 第二步 2a；浏览器 IIFE → window.SgxMusicCore；node 测试时 module.exports）。
 *
 * music 搬家第 3 步（搬家设计稿 v1.1 3.3，2026-11-21）起只有播放器（唯一发声的页，/music/player/、music-player.js）createPlayer；
 * 音乐页（/music/，music/js/music-page.js）不再出声，只借这里的纯函数（isSingle / coverOf / fmtTime / artistHref / CHANNEL）。逻辑没改，只是少了一个调用方：
 *   - 签令牌：POST /music/api/albums/<id>/play 由调用方传 sign(albumId) 发（调用方自己的 req 管 401 / 只看模式，交回信封的 data {expires_at, ttl_ms, tracks}），
 *     这里只记 album / list / expires（按本地时钟 + ttl_ms 算，不拿服务端的 expires_at 比）；同一张专辑、离过期还有 30 秒以上不重签。
 *   - 切曲：start / playFrom / step（上一首 / 下一首）/ ended 接下一首、放完停。
 *   - 续签：放到一半令牌过期（<audio> 报错）续签一次，接着原来的位置放。
 *   - 倍速：换曲目也保持。
 *   - 防同时响：同源各页共用 BroadcastChannel「sgx-music」，一边开播就广播 playing，别的页收到就暂停（现在只有播放器出声；多开的播放器之间照旧防）。
 *   - 播放模式（2b，方案 v1.13 §7.1 / §7.2）：顺序 / 随机。随机 = 专辑内把曲序打乱成一个队列（不重复、当前这首排第一），
 *     放完一轮重新打乱、新一轮第一首避开刚放完的那首；切回顺序从正在播的这首按曲序往下。默认顺序；调用方按本地设置 setShuffle。
 *     列表循环（打磨 6.4 v2 稿，Gray 2026-11-22）：曲序同顺序，末首放完 / 末首点下一首绕回第一首，首首点上一首绕到最后一首（setMode('repeat')）。
 *     模式记在 localStorage「sgx-music-mode」（readMode / saveMode，'seq' / 'repeat' / 'shuffle'；nextMode 给模式键三档轮换），弹出播放器读写（搬家前奇趣音乐页也读写这一个）。
 *   - 单曲区当播放列表（音乐 v1.13 ②，Gray 2026-11-14 17:33）：playQueue(专辑 id 列表, i)——每首单曲是一条 kind=single 的记录，令牌仍按记录签；
 *     列表里每一首各记各的令牌和过期时间，切到哪首才按需签哪首（同一个 sign / POST /music/api/albums/<id>/play）。顺序 / 随机、到尾停、续签都和专辑同一套。
 *     state.album 始终是正在放的那条记录（单曲时 = 这首单曲的记录 id），state.queue 不为空 = 单曲列表模式。
 * 只管声音和状态，不画界面：画什么由调用方的 onTrack / onChange / onStop 决定。
 * 歌手页（M4，音乐 v1.19 7.5 / 十二 M4）的两个共用小件：
 *   - coverOf：单曲没有封面时封面空 → 歌手头像 → 默认图（十二 M4 第 4 条；内嵌封面归 M2 上传时存成封面）；专辑照旧只用专辑封面。
 *   - 弹出播放器里点歌手名 → 主窗口打开歌手页（播放器不跳走）：同一个频道「sgx-music」三步——播放器发 artist-ask，
 *     各主窗口（顶栏 mountMusic，播放器页自己不答）答 artist-here（带最近一次用过的时间 at），播放器等一小会儿按 pickMain 挑一个，
 *     发 artist-go 只给它；没人答由播放器自己退回（window.opener / 新标签页）。
 */
(function(){
"use strict";
var G = typeof globalThis !== 'undefined' ? globalThis : this;

var SPEEDS = [0.75, 1, 1.25, 1.5, 2];
/** 弹出播放器的倍速档（方案 v1.13 §7.1：1×、1.25×、1.5×、2× 循环）。上面的 SPEEDS（0.75–2）原是奇趣音乐页的档，第 3 步音乐页去掉倍速后没有调用方了，
 * 留作 nextSpeed 不传 list 时的默认（逻辑不改，搬家设计稿 v1.1 3.3「共用核只是少了一个调用方」） */
var PLAYER_SPEEDS = [1, 1.25, 1.5, 2];
/** 播放模式存在本地的键（'seq' 顺序 / 'repeat' 列表循环 / 'shuffle' 随机） */
var MODE_KEY = 'sgx-music-mode';
/** 模式键依次切的三档（打磨 6.4 v2 稿：顺序播放 → 列表循环 → 随机播放 → 顺序播放） */
var MODES = ['seq', 'repeat', 'shuffle'];
/** 同源各页之间的广播频道名（防同时响；以后遥控也走这个） */
var CHANNEL = 'sgx-music';
/** 令牌离过期不到这么久就先续签再换曲目 */
var RENEW_MS = 30000;

/** 下一档倍速（list 不给 = SPEEDS） */
function nextSpeed(cur, list){
  var L = Array.isArray(list) ? list : SPEEDS, i = L.indexOf(cur);
  return L[(i < 0 ? 0 : i + 1) % L.length];
}
/** 认得的模式原样，不认识 = 顺序 */
function normMode(m){ return MODES.indexOf(m) >= 0 ? m : 'seq'; }
/** 本地记的播放模式：'seq' / 'repeat' / 'shuffle'（读不到 / 不认识 = 顺序） */
function readMode(store){ try { return normMode(store && store.getItem(MODE_KEY)); } catch (e) { return 'seq'; } }
function saveMode(store, m){ try { if (store) store.setItem(MODE_KEY, normMode(m)); } catch (e) { /* 隐私模式写不进 */ } }
/** 模式键的下一档：顺序 → 列表循环 → 随机 → 顺序（不认识的当顺序） */
function nextMode(m){ return MODES[(MODES.indexOf(normMode(m)) + 1) % MODES.length]; }
/**
 * 随机队列：0..n-1 打乱（Fisher–Yates），first ≥ 0 时把它排第一；avoid ≥ 0 且 n > 1 时第一首不能是它（新一轮避开刚放完的）。
 * @param {number} n @param {number} first @param {number} avoid @param {function(): number} [rand]
 */
function shuffleOrder(n, first, avoid, rand){
  var r = rand || Math.random, a = [], i;
  for (i = 0; i < n; i++) a.push(i);
  for (i = n - 1; i > 0; i--) { var j = Math.floor(r() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; }
  if (first >= 0 && first < n) { a.splice(a.indexOf(first), 1); a.unshift(first); }
  else if (avoid >= 0 && n > 1 && a[0] === avoid) { var k = 1 + Math.floor(r() * (n - 1)); a[0] = a[k]; a[k] = avoid; }
  return a;
}
/** 记录是不是单曲（GET /music/api/albums 每条带 kind，v1.13 ②） */
function isSingle(a){ return !!a && a.kind === 'single'; }
/**
 * 正在播的副标题（弹出播放器、顶栏遥控一个规矩；Gray 2026-11-14 17:33）：
 * 专辑「专辑名 · 歌手」；单曲只显示歌手，不显示专辑名（单曲的记录标题就是歌名，已经在标题里）。
 */
function nowSub(a){ if (!a) return ''; return isSingle(a) ? String(a.artist || '') : [a.title, a.artist].filter(Boolean).join(' · '); }
/**
 * 封面地址（M4，十二 M4 第 4 条）：有封面 → 专辑 / 单曲自己的封面；单曲没封面、它的歌手有头像 → 歌手头像；都没有 ''（调用方画默认图）。
 * 地址是 albums/<id>/cover、artists/<id>/avatar（A4 music）。arts = 歌手表（GET /music/api/artists，[{id, avatar}]；ID 是字符串，没有歌手的 artist_id 是 null）；v 给了就加 ?v= 防缓存。
 * @param {any} a @param {any[]} arts @param {number} [v]
 */
function coverOf(a, arts, v){
  if (!a) return '';
  var q = v ? '?v=' + v : '';
  if (a.cover) return '/music/api/albums/' + encodeURIComponent(a.id) + '/cover' + q;
  if (!isSingle(a) || !a.artist_id) return '';
  for (var k = 0; arts && k < arts.length; k++) if (arts[k].id === a.artist_id) return arts[k].avatar ? '/music/api/artists/' + encodeURIComponent(a.artist_id) + '/avatar' + q : '';
  return '';
}
/** 主窗口打开歌手页的三步消息名（同一个频道 sgx-music）；打磨 6.4 起播放器 ⋯ 的专辑 / 曲库也走这三步（artist-go 带 kind：artist / album / library） */
var ARTIST_MSG = Object.freeze({ ask: 'artist-ask', here: 'artist-here', go: 'artist-go' });
/** 播放器等主窗口回答的时间（毫秒） */
var ARTIST_WAIT_MS = 350;
/**
 * 几个主窗口都答了 artist-here：挑最近用过的那个（at 最大；一样大取先答的）；没人答 null。
 * 打磨 6.4：开着音乐页（/music/、/music/zh/，答的时候带 music: true）的优先——播放器 ⋯ 里的专辑 / 歌手 / 曲库要回到「主音乐窗口」，
 * 音乐页之间照旧按 at 挑；一个音乐页都没有才轮到别的页（博客、奇趣…，同 M4 原来的规矩）。
 * @param {Array<{from: string, at: number, music?: boolean}>} replies
 */
function pickMain(replies){
  var best = null;
  (replies || []).forEach(function(r){
    if (!r || !r.from) return;
    if (!best) { best = r; return; }
    var a = !!r.music, b = !!best.music;
    if (a !== b) { if (a) best = r; return; }
    if ((Number(r.at) || 0) > (Number(best.at) || 0)) best = r;
  });
  return best;
}
/** 歌手页地址：音乐页路径（英文 /music/、中文 /music/zh/）+ ?artist=<id> @param {string} musicPath @param {number} id */
function artistHref(musicPath, id){ return String(musicPath || '/music/') + '?artist=' + id; }

/** 秒 → m:ss（≥ 1 小时 h:mm:ss） */
function fmtTime(s){
  s = Math.max(0, Math.floor(Number(s) || 0));
  var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  var p = function(n){ return (n < 10 ? '0' : '') + n; };
  return h ? h + ':' + p(m) + ':' + p(x) : m + ':' + p(x);
}
/**
 * 播放条总时长：音频元数据到了（有限且 > 0）用真实 duration；没到（换曲后、加载中、流式 Infinity）用曲目已知时长（库里上传时量的）；都没有 --:--。
 * 换曲时先画已知时长，免得停在上一首的时长或 0:00。 @param {number} media audio.duration @param {number} known 曲目 duration（秒）
 */
function durText(media, known){
  if (isFinite(media) && media > 0) return fmtTime(media);
  return Number(known) > 0 ? fmtTime(known) : '--:--';
}
/** LRC → [{t 秒, text}]，按时间排；一行多个时间戳各算一条；[ar:] 这类标签、空行丢掉 */
function parseLrc(src){
  var out = [];
  String(src || '').split(/\r?\n/).forEach(function(line){
    var re = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g, m, ts = [], last = 0;
    while ((m = re.exec(line))) { ts.push(Number(m[1]) * 60 + Number(m[2]) + (m[3] ? Number('0.' + m[3]) : 0)); last = re.lastIndex; }
    if (!ts.length) return;
    var text = line.slice(last).trim();
    ts.forEach(function(t){ out.push({ t: t, text: text }); });
  });
  return out.sort(function(a, b){ return a.t - b.t; });
}
/** 当前时间该亮哪一行（还没到第一行 → -1） */
function lrcIndex(lines, time){
  var lo = 0, hi = (lines || []).length - 1, ans = -1;
  while (lo <= hi) { var mid = (lo + hi) >> 1; if (lines[mid].t <= time + 0.05) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
  return ans;
}

/**
 * 播放核。
 * @param {{
 *   audio: HTMLAudioElement,
 *   sign: function(string): Promise<{tracks: Array<any>, ttl_ms?: number}>,
 *   onTrack?: function(any, any): void,   // 开始放某一首（曲目对象，状态）
 *   onChange?: function(any): void,       // 播 / 停 / 换曲后（画高亮、播放键）
 *   onStop?: function(any): void,         // 放完 / 停下 / 重置
 *   onError?: function(any, string): void,// 签令牌失败：'play'（点播）/ 'step'（切曲）/ 'retry'（续签）
 *   channel?: any,                        // 测试用：替代 BroadcastChannel
 *   now?: function(): number
 * }} o
 */
function createPlayer(o){
  var audio = o.audio;
  var now = o.now || function(){ return Date.now(); };
  var id = Math.random().toString(36).slice(2) + now().toString(36);
  var st = { album: 0, list: [], i: -1, expires: 0, retried: false, speed: 1, shuffle: false, repeat: false, order: [], queue: null, exp: [] };
  var rand = o.random || Math.random;
  /** 放的顺序（曲目下标）：顺序 = 0..n-1；随机 = 打乱、first 排第一 */
  function makeOrder(first, avoid){
    var n = st.list.length, a = [];
    if (st.shuffle) return shuffleOrder(n, first, avoid, rand);
    for (var k = 0; k < n; k++) a.push(k);
    return a;
  }
  function pos(){ return st.order.indexOf(st.i); }
  var ch = o.channel || null;
  if (!ch && typeof G.BroadcastChannel === 'function') { try { ch = new G.BroadcastChannel(CHANNEL); } catch (e) { ch = null; } }
  function fire(name, a, b){ var f = o[name]; if (typeof f === 'function') f(a, b); }
  function playing(){ return !audio.paused && !audio.ended; }

  function session(albumId){
    if (!st.queue && st.album === albumId && st.list.length && now() < st.expires - RENEW_MS) return Promise.resolve();
    return o.sign(albumId).then(function(j){
      st.queue = null; st.exp = [];
      st.album = albumId; st.list = (j && j.tracks) || []; st.expires = now() + ((j && j.ttl_ms) || 600000);
    });
  }
  /** 单曲列表模式：第 i 首的令牌还够用就不签，否则签它那条记录（单曲只有 1 首，取 tracks[0]） */
  function ensureItem(i){
    var t = st.list[i];
    if (t && t.src && now() < (st.exp[i] || 0) - RENEW_MS) return Promise.resolve();
    var q = st.queue;
    return o.sign(q[i]).then(function(j){
      var x = j && j.tracks && j.tracks[0];
      if (!x) throw Object.assign(new Error('empty'), { code: 'empty' });
      if (st.queue !== q) return;
      st.list[i] = x; st.exp[i] = now() + ((j && j.ttl_ms) || 600000);
    });
  }
  /** 放第 i 首前确保令牌：专辑模式 = 整张专辑一枚；单曲列表 = 这一首自己的 */
  function ready(i){ return st.queue ? ensureItem(i) : session(st.album); }
  function start(i, at){
    var t = st.list[i];
    if (!t || !t.src) { stop(); return; }
    st.i = i; st.retried = false;
    if (st.queue) st.album = st.queue[i];
    audio.src = t.src;
    audio.defaultPlaybackRate = st.speed; audio.playbackRate = st.speed;
    if (at) audio.currentTime = at;
    fire('onTrack', t, st);
    var p = audio.play();
    if (p && p.catch) p.catch(function(){});
    fire('onChange', st);
  }
  function playFrom(albumId, i){
    return session(albumId).then(function(){ st.order = makeOrder(i, -1); start(i, 0); }).catch(function(e){ fire('onError', e, 'play'); });
  }
  /**
   * 单曲列表：ids = 单曲记录 id（按列表顺序），从第 i 首开始放。列表和上次一样就留着已签的令牌。
   * @param {number[]} ids @param {number} i
   */
  function playQueue(ids, i){
    ids = (ids || []).slice();
    var same = st.queue && st.queue.length === ids.length && st.queue.every(function(x, k){ return x === ids[k]; });
    if (!same) { st.queue = ids; st.list = ids.map(function(){ return null; }); st.exp = []; st.expires = 0; }
    if (!(i >= 0 && i < ids.length)) return Promise.resolve();
    return ensureItem(i).then(function(){ st.order = makeOrder(i, -1); start(i, 0); }).catch(function(e){ fire('onError', e, 'play'); });
  }
  /** 按放的顺序走 d 步（上一首 -1 / 下一首 +1）；到头：顺序不动，列表循环绕回（末首的下一首 = 第一首，首首的上一首 = 最后一首），
   *  随机的「下一首」重新打乱接着放（ended 也走这里） */
  function step(d){
    if (st.i < 0) return Promise.resolve();
    if (st.order.length !== st.list.length) st.order = makeOrder(st.shuffle ? st.i : -1, -1);
    var p = pos() + d, j;
    if (p >= 0 && p < st.order.length) j = st.order[p];
    else if (d > 0 && st.shuffle && st.list.length) { st.order = makeOrder(-1, st.i); j = st.order[0]; }
    else if (st.repeat && !st.shuffle && st.order.length) j = st.order[d > 0 ? 0 : st.order.length - 1];
    else return Promise.resolve();
    return ready(j).then(function(){ start(j, 0); }).catch(function(e){ fire('onError', e, 'step'); });
  }
  /** 切播放模式：随机 = 以正在播的这首为第一首重新打乱；顺序 = 从正在播的这首按曲序往下 */
  function setShuffle(on){
    st.shuffle = !!on;
    if (st.shuffle) st.repeat = false;
    st.order = makeOrder(st.shuffle && st.i >= 0 ? st.i : -1, -1);
    fire('onChange', st);
  }
  /** 三档一起切（'seq' / 'repeat' / 'shuffle'，不认识 = 顺序）：列表循环 = 顺序的曲序、到头绕回 */
  function setMode(m){
    m = normMode(m);
    st.repeat = m === 'repeat';
    setShuffle(m === 'shuffle');
  }
  function mode(){ return st.shuffle ? 'shuffle' : st.repeat ? 'repeat' : 'seq'; }
  /** 上一首：放了 3 秒以上先回到这首开头 */
  function prev(){ if (audio.currentTime > 3) { audio.currentTime = 0; return Promise.resolve(); } return step(-1); }
  function next(){ return step(1); }
  function toggle(){
    if (st.i < 0) return false;
    if (audio.paused) { var p = audio.play(); if (p && p.catch) p.catch(function(){}); } else audio.pause();
    return true;
  }
  function stop(){ audio.pause(); st.i = -1; fire('onChange', st); fire('onStop', st); }
  /** 清空（专辑被删 / 切到只看模式）：停声、去掉地址、忘掉令牌 */
  function reset(){
    audio.pause(); audio.removeAttribute('src');
    st.album = 0; st.list = []; st.i = -1; st.expires = 0; st.retried = false; st.order = []; st.queue = null; st.exp = [];
    fire('onStop', st);
  }
  function setSpeed(s){ st.speed = s; audio.defaultPlaybackRate = s; audio.playbackRate = s; }

  audio.addEventListener('play', function(){
    if (ch) { try { ch.postMessage({ type: 'playing', from: id }); } catch (e) { /* 频道关了 */ } }
    fire('onChange', st);
  });
  audio.addEventListener('pause', function(){ fire('onChange', st); });
  /* 放完：还有下一首就接着放；顺序到尾停，列表循环从第一首接着放，随机放完一轮重新打乱接着放 */
  audio.addEventListener('ended', function(){ if (pos() + 1 < st.order.length || st.shuffle || st.repeat) step(1); else stop(); });
  /* 令牌过期（放到一半 / 暂停很久以后拖进度）：续签一次，接着原来的位置放 */
  audio.addEventListener('error', function(){
    if (st.i < 0 || st.retried) return;
    var at = audio.currentTime || 0, i = st.i;
    if (st.queue) st.exp[i] = 0; else st.expires = 0;
    ready(i).then(function(){ start(i, at); st.retried = true; }).catch(function(e){ fire('onError', e, 'retry'); });
  });
  /* 防同时响：别的页开播了，这边暂停 */
  if (ch) ch.onmessage = function(ev){
    var m = ev && ev.data;
    if (m && m.type === 'playing' && m.from !== id && playing()) audio.pause();
  };

  return {
    state: st, id: id,
    session: session, start: start, playFrom: playFrom, playQueue: playQueue, step: step, prev: prev, next: next,
    toggle: toggle, stop: stop, reset: reset, setSpeed: setSpeed, setShuffle: setShuffle, setMode: setMode, mode: mode, playing: playing,
  };
}

var api = { isSingle: isSingle, nowSub: nowSub, coverOf: coverOf, ARTIST_MSG: ARTIST_MSG, ARTIST_WAIT_MS: ARTIST_WAIT_MS, pickMain: pickMain, artistHref: artistHref, SPEEDS: SPEEDS, PLAYER_SPEEDS: PLAYER_SPEEDS, MODE_KEY: MODE_KEY, MODES: MODES, readMode: readMode, saveMode: saveMode, nextMode: nextMode, shuffleOrder: shuffleOrder, CHANNEL: CHANNEL, RENEW_MS: RENEW_MS, nextSpeed: nextSpeed, fmtTime: fmtTime, durText: durText, parseLrc: parseLrc, lrcIndex: lrcIndex, createPlayer: createPlayer };
if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
G.SgxMusicCore = api;
})();
