/**
 * @fileoverview 主页（/，中文 /zh/）六节和首屏里要运行时取数的部分（2026-11 对齐 PR-B，设计稿 tb4.html；2026-11-21 重排 博客 / 日刻 / 音乐 / 奇趣；奇趣重组 PR 2 加 [05] 游戏；[06] 书库接在最后）：
 * - [02] 日刻 今日一句（apps/daymark-today.js，/daymark/api/today 公开只读）
 * - [03] 音乐 最新 4 张专辑（/music/api/albums 跟着 cursor 拉完，信封，只有元数据；封面 /music/api/albums/<id>/cover 公开）
 * - [04] 奇趣 最新 4 条收藏（/curio/api/categories、/curio/api/links 跟着 cursor 拉完，信封；私密的服务端不给）
 * - [05] 游戏 最新 4 个游戏（/games/api/games 跟着 cursor 拉完，信封；私密的服务端不给；封面 /games/api/games/<id>/cover 公开）
 * - [06] 书库 最新 4 本书（/book/api/books?limit=4，信封、新的在前，私密的服务端不给；封面 /book/api/books/<id>/cover 公开）
 * - 首屏状态胶囊：接外壳 topbar/panel.js mountStatus 发的 sgx:status-cells（同一份 /api/status，不另取）
 * - hero：$ 行标语打字轮播（apps/home-typer.js）；# 行签名 motto 空值时整行隐藏（跟 sgx-profile-changed）
 * mountHome() 由 apps/entries/entry-space.js 在加载时调一次（先于 initCore，事件监听在外壳取数之前挂好）。
 */
import { mountDaymarkToday, mountDaymarkCounts } from './daymark-today.js';
import { i18nTable } from '../../i18n/i18n.js';
import { PROFILE_EVENT } from '../../prefs/profile.js';
import { mountTyper } from './home-typer.js';

/** 界面文案：页面字符串表 #sgx-i18n-space */
const tx = i18nTable('space');

/** 主页 [04] 奇趣放几条收藏 */
export const CURIO_LATEST_N = 4;
/**
 * 最新几条收藏（纯函数，单测看它）：分类、收藏两张列表（GET /curio/api/categories、/curio/api/links 的全部 data）→ 收藏按记录 id 从新到旧的前 n 条，
 * 每条带名字和所在分类名；对不上分类的收藏不要。
 * 名字 / 分类名取页面语言，缺了回退另一种（收藏名再缺就用网址的域名）。链接 = 奇趣首页这个分类（#c/<分类 id>，奇趣首页认这个 hash；本站没有单条收藏的深链）。
 * @param {any} categories [{id, name:{zh,en}}] 或 null
 * @param {any} links [{id, category_id, name:{zh,en}, url}] 或 null
 * @param {string} curioHref 当前语言的奇趣首页地址（/curio/、/curio/zh/）
 * @param {string} lang 页面语言（zh / en）
 * @param {number} [n]
 * @returns {Array<{id:string, name:string, cat:string, href:string}>|null} 拿不到（任一张不是数组）给 null
 */
export function curioLatest(categories, links, curioHref, lang, n) {
  if (!Array.isArray(categories) || !Array.isArray(links)) return null;
  const nm = function (/** @type {any} */ o) {
    return o && typeof o === 'object' ? String((lang === 'en' ? o.en || o.zh : o.zh || o.en) || '') : String(o || '');
  };
  const host = function (/** @type {string} */ url) { try { return new URL(url).host; } catch (e) { return ''; } };
  const base = String(curioHref || '/curio/');
  /** @type {Record<string, any>} */
  const byId = {};
  categories.forEach(function (/** @type {any} */ c) { if (c && c.id != null) byId[String(c.id)] = c; });
  /** @type {Array<{l:any, c:any}>} */
  const all = [];
  links.forEach(function (/** @type {any} */ l) {
    const c = l && byId[String(l.category_id)];
    if (c && Number(l.id) > 0) all.push({ l: l, c: c });
  });
  return all
    .sort(function (a, b) { return Number(b.l.id) - Number(a.l.id); })
    .slice(0, n || CURIO_LATEST_N)
    .map(function (x) {
      const cid = /^\d+$/.test(String(x.c.id)) ? String(x.c.id) : '';
      return {
        id: String(x.l.id),
        name: nm(x.l.name) || host(String(x.l.url || '')),
        cat: nm(x.c.name),
        href: cid ? base + '#c/' + cid : base,
      };
    });
}

/** 主页 [05] 游戏放几个 */
export const GAMES_LATEST_N = 4;
/** 游戏状态（同 /games/ 的 chips；文案在 js.space.gameWant / gamePlaying / gameDone / gameShelved） */
export const GAME_STATUS = Object.freeze(['want', 'playing', 'done', 'shelved']);
/**
 * 最新几个游戏（纯函数，单测看它）：GET /games/api/games 全部页的 data → 按记录 id 从新到旧的前 n 个（不分状态）。
 * 链接 = 游戏页直达这一款（?game=<id>，游戏子站的条目页）；封面有才给 /games/api/games/<id>/cover。状态只认四种，别的给空串。
 * @param {any[]|null} games 全部游戏（[{id: 字符串, title, status, cover}]）；拿不到 null
 * @param {string} gamesHref 当前语言的游戏页地址（/games/、/games/zh/）
 * @param {number} [n]
 * @returns {Array<{id:string, title:string, status:string, cover:string, href:string}>|null} 拿不到给 null
 */
export function gamesLatest(games, gamesHref, n) {
  if (!Array.isArray(games)) return null;
  const base = String(gamesHref || '/games/');
  return games
    .filter(function (/** @type {any} */ g) { return g && Number(g.id) > 0; })
    .sort(function (/** @type {any} */ a, /** @type {any} */ b) { return Number(b.id) - Number(a.id); })
    .slice(0, n || GAMES_LATEST_N)
    .map(function (/** @type {any} */ g) {
      return {
        id: String(Number(g.id)),
        title: String(g.title || ''),
        status: GAME_STATUS.indexOf(g.status) >= 0 ? String(g.status) : '',
        cover: g.cover ? '/games/api/games/' + Number(g.id) + '/cover' : '',
        href: base + '?game=' + Number(g.id),
      };
    });
}

/** 主页 [06] 书库放几本 */
export const BOOK_LATEST_N = 4;
/**
 * 最新几本书（纯函数，单测看它）：GET /book/api/books 的信封 → 按添加时间（created_at，ISO）从新到旧的前 n 本
 * （接口本身新的在前，这里再排一次不依赖顺序）。
 * 链接 = 阅读器直接打开这本（?id=<id>，同书架「less」）；封面有才给 /book/api/books/<id>/cover（带 ?v=updated_at，换封面后取新图，同书架 coverUrl）。
 * @param {any} j GET /book/api/books 的回答（{ok:true, data:[{id, title, author, cover_key, created_at, updated_at}], page}）或 null
 * @param {string} readHref 当前语言的阅读器地址（/book/read/、/book/zh/read/）
 * @param {number} [n]
 * @returns {Array<{id:string, title:string, author:string, cover:string, href:string}>|null} 拿不到（不是成功信封 / 没列表）给 null
 */
export function bookLatest(j, readHref, n) {
  if (!j || j.ok !== true || !Array.isArray(j.data)) return null;
  const base = String(readHref || '/book/read/');
  const ms = function (/** @type {any} */ v) { const t = Date.parse(String(v || '')); return isNaN(t) ? 0 : t; };
  return j.data
    .filter(function (/** @type {any} */ b) { return b && typeof b.id === 'string' && b.id; })
    .sort(function (/** @type {any} */ a, /** @type {any} */ b) { return ms(b.created_at) - ms(a.created_at); })
    .slice(0, n || BOOK_LATEST_N)
    .map(function (/** @type {any} */ b) {
      return {
        id: String(b.id),
        title: String(b.title || ''),
        author: String(b.author || ''),
        cover: b.cover_key ? '/book/api/books/' + encodeURIComponent(String(b.id)) + '/cover' + (b.updated_at ? '?v=' + encodeURIComponent(String(b.updated_at)) : '') : '',
        href: base + '?id=' + encodeURIComponent(String(b.id)),
      };
    });
}

/** 主页 [03] 音乐放几张 */
export const MUSIC_LATEST_N = 4;
/**
 * 最新几张专辑（纯函数，单测看它）：GET /music/api/albums 全部页的 data → 按记录 id 从新到旧的前 n 张专辑（kind 不是 single；单曲不进这一行）。
 * 链接 = 音乐页直达这张专辑（?album=<专辑记录 id>）；封面有才给 /music/api/albums/<id>/cover。
 * @param {any[]|null} albums 全部专辑（[{id: 字符串, kind, title, artist, artist_id, cover}]）；拿不到 null
 * @param {string} musicHref 当前语言的音乐页地址（/music/、/music/zh/）
 * @param {number} [n]
 * @returns {Array<{id:string, title:string, artist:string, cover:string, href:string}>|null} 拿不到给 null
 */
export function musicLatest(albums, musicHref, n) {
  if (!Array.isArray(albums)) return null;
  const base = String(musicHref || '/music/');
  return albums
    .filter(function (/** @type {any} */ a) { return a && a.kind !== 'single' && Number(a.id) > 0; })
    .sort(function (/** @type {any} */ a, /** @type {any} */ b) { return Number(b.id) - Number(a.id); })
    .slice(0, n || MUSIC_LATEST_N)
    .map(function (/** @type {any} */ a) {
      return {
        id: String(Number(a.id)),
        title: String(a.title || ''),
        artist: String(a.artist || ''),
        cover: a.cover ? '/music/api/albums/' + Number(a.id) + '/cover' : '',
        href: base + '?album=' + Number(a.id),
      };
    });
}

/**
 * 外壳的六格状态 → 摘要（纯函数；首屏胶囊用 up / n）：up / n、平均延迟（有数的格子取平均，四舍五入）、检查时间（北京时间 HH:MM）。
 * @param {{t:number, cells: Record<string, {up:boolean, ms:number|null}>}} v
 */
export function statusSummary(v) {
  const ids = Object.keys((v && v.cells) || {});
  let up = 0;
  /** @type {number[]} */
  const ms = [];
  ids.forEach(function (id) {
    const c = v.cells[id];
    if (c && c.up) up++;
    if (c && typeof c.ms === 'number') ms.push(c.ms);
  });
  const avg = ms.length ? Math.round(ms.reduce(function (a, b) { return a + b; }, 0) / ms.length) : null;
  let at = '';
  if (v && v.t) {
    const d = new Date(Number(v.t) + 8 * 3600 * 1000);
    at = ('0' + d.getUTCHours()).slice(-2) + ':' + ('0' + d.getUTCMinutes()).slice(-2);
  }
  return { up: up, n: ids.length, avg: avg, at: at };
}

/** @param {string} url */
function getJSON(url) {
  return fetch(url, { credentials: 'same-origin', cache: 'no-store' })
    .then(function (r) { return r.ok ? r.json() : null; })
    .catch(function () { return null; });
}

/**
 * 信封的 list 接口跟着 cursor 拉完 → 全部 data；任一页拿不到 → null。
 * @param {string} url @returns {Promise<any[]|null>}
 */
function getAllData(url) {
  /** @type {any[]} */
  let out = [];
  /** @param {string} cursor @returns {Promise<any[]|null>} */
  const next = function (cursor) {
    return getJSON(url + '?limit=200' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : '')).then(function (j) {
      if (!j || !j.ok || !Array.isArray(j.data)) return null;
      out = out.concat(j.data);
      return j.page && j.page.next_cursor ? next(j.page.next_cursor) : out;
    });
  };
  return next('');
}

/**
 * 挂主页（每块主页 DOM 只调一次）。不在主页（没有 #home-hero）返回 null。
 * @param {{direct?: boolean}} [o] direct：直接打开 / 刷新的那页（回到顶部）
 * @returns {{activate: () => void, deactivate: () => void}|null}
 */
export function mountHome(o) {
  if (!document.getElementById('home-hero')) return null;
  if (o && o.direct) {
    if ('scrollRestoration' in history) {
      history.scrollRestoration = 'manual';
    }
    window.scrollTo(0, 0);
  }
  const lang = (document.documentElement.lang || 'en').toLowerCase().startsWith('zh') ? 'zh' : 'en';

  /* hero：$ 行标语打字轮播；# 行签名（个人资料 motto，prefs/profile.js 用 textContent 覆盖）空了就藏整行，账号页改了跟着变 */
  mountTyper(document.querySelector('[data-home-typer]'));
  const motto = /** @type {HTMLElement|null} */ (document.querySelector('[data-home-motto-line]'));
  if (motto) {
    const syncMotto = function () {
      const v = motto.querySelector('[data-sgx-profile="motto"]');
      motto.hidden = !(v && (v.textContent || '').trim());
    };
    syncMotto();
    window.addEventListener(PROFILE_EVENT, syncMotto);
  }

  /* [02] 日刻 · 今日一句：先画本地缓存（同一天才用），再静默拉新；拉失败且没缓存 → 保持隐藏 */
  const dm = document.getElementById('w-daymark');
  /* 等的时候那行「› fetching daymark…」：有结论（缓存画上 / 拉到 / 拉失败）就收起 */
  const dmWait = /** @type {HTMLElement|null} */ (document.querySelector('[data-dm-wait]'));
  /* 等日刻时顶栏头像外圈的弧转快一档，有结论就恢复（只发一次 false；topbar/panel.js mountAvBusy） */
  let dmBusy = false;
  if (dm && dmWait && !dmWait.hidden) { dmBusy = true; document.dispatchEvent(new CustomEvent('sgx-busy', { detail: true })); }
  if (dm) mountDaymarkToday(dm, { en: lang === 'en', onSettled: function () {
    if (dmWait) dmWait.hidden = true;
    if (dmBusy) { dmBusy = false; document.dispatchEvent(new CustomEvent('sgx-busy', { detail: false })); }
  } });
  else if (dmWait) dmWait.hidden = true;
  /* 日刻小字「 · 拾录 N · 百味 N」（R-05）：和今日一句各拉各的，失败只是不显示计数 */
  if (dm) mountDaymarkCounts(dm);

  /* 首屏胶囊：外壳每次画 NAVIGATE STATUS 时发 sgx:status-cells（旧 [04] 旷野 status 小卡 2026-11-12 随旷野删除） */
  const pill = document.querySelector('[data-home-status]');
  const pillDot = document.querySelector('[data-home-status-dot]');
  document.addEventListener('sgx:status-cells', function (/** @type {any} */ e) {
    const s = statusSummary(e && e.detail);
    if (!s.n) return;
    const ok = s.up === s.n;
    if (pill) pill.textContent = tx(ok ? 'homeStatusUp' : 'homeStatusDown', { up: s.up, n: s.n });
    if (pillDot) pillDot.setAttribute('data-up', ok ? '1' : '0');
  });

  /* [03] 音乐：最新几张专辑。测试构建（SGX_TEST_NO_WB）同奇趣不问接口（e2e 要测时先设 window.__sgxMusicApi = true）；
     等的时候「› fetching music…」，有结论就收起；拿不到 / 没专辑保持「—」占位 */
  const mu = /** @type {HTMLElement|null} */ (document.querySelector('[data-home-music]'));
  const muWait = /** @type {HTMLElement|null} */ (document.querySelector('[data-mu-wait]'));
  const noMuApi = typeof SGX_TEST_NO_WB !== 'undefined' && SGX_TEST_NO_WB && !(/** @type {any} */ (window).__sgxMusicApi);
  if (mu && !noMuApi && typeof fetch === 'function') {
    getAllData('/music/api/albums').then(function (albums) {
      if (muWait) muWait.hidden = true;
      const list = musicLatest(albums, mu.getAttribute('data-music-href') || '/music/');
      if (!list || !list.length) return;
      const slots = Array.from(mu.querySelectorAll('[data-mu-slot]'));
      slots.forEach(function (el, i) {
        const a = /** @type {HTMLAnchorElement} */ (el);
        const it = list[i];
        if (!it) { const li = a.closest('li'); if (li) li.remove(); return; }
        a.href = it.href;
        const t = a.querySelector('[data-mu-title]');
        const ar = a.querySelector('[data-mu-artist]');
        if (t) t.textContent = it.title || '—';
        if (ar) ar.textContent = it.artist;
        if (it.cover) {
          const c = a.querySelector('.home-alb-c');
          const img = document.createElement('img');
          img.alt = '';
          img.decoding = 'async';
          img.loading = 'lazy';
          img.addEventListener('error', function () { img.remove(); });
          img.src = it.cover;
          if (c) c.appendChild(img);
        }
      });
    });
  } else if (muWait) muWait.hidden = true;

  /* [04] 奇趣：最新几条收藏。CI 静态测试构建（SGX_TEST_NO_WB）没有接口，加载时不问（404 会进控制台，Lighthouse errors-in-console）；
     e2e 要测时先设 window.__sgxCurioApi = true（只在测试构建里有这个分支，生产构建整段按常量摇掉）。拿不到 / 没收藏保持「—」占位 */
  const cu = /** @type {HTMLElement|null} */ (document.querySelector('[data-home-curio]'));
  const noApi = typeof SGX_TEST_NO_WB !== 'undefined' && SGX_TEST_NO_WB && !(/** @type {any} */ (window).__sgxCurioApi);
  if (cu && !noApi && typeof fetch === 'function') {
    Promise.all([getAllData('/curio/api/categories'), getAllData('/curio/api/links')]).then(function (r) {
      const list = curioLatest(r[0], r[1], cu.getAttribute('data-curio-href') || '/curio/', lang);
      if (!list || !list.length) return;
      Array.from(cu.querySelectorAll('[data-cu-slot]')).forEach(function (el, i) {
        const a = /** @type {HTMLAnchorElement} */ (el);
        const it = list[i];
        if (!it) { const li = a.closest('li'); if (li) li.remove(); return; }
        a.href = it.href;
        const t = a.querySelector('[data-cu-name]');
        const c = a.querySelector('[data-cu-cat]');
        if (t) t.textContent = it.name || '—';
        if (c) c.textContent = it.cat;
      });
    });
  }

  /* [05] 游戏：最新几个游戏（仿 [03] 音乐）。测试构建同样不问接口（e2e 要测时先设 window.__sgxGamesApi = true）；
     等的时候「› fetching games…」，有结论就收起；拿不到 / 没游戏保持「—」占位 */
  const gm = /** @type {HTMLElement|null} */ (document.querySelector('[data-home-games]'));
  const gmWait = /** @type {HTMLElement|null} */ (document.querySelector('[data-gm-wait]'));
  const noGmApi = typeof SGX_TEST_NO_WB !== 'undefined' && SGX_TEST_NO_WB && !(/** @type {any} */ (window).__sgxGamesApi);
  if (gm && !noGmApi && typeof fetch === 'function') {
    getAllData('/games/api/games').then(function (games) {
      if (gmWait) gmWait.hidden = true;
      const list = gamesLatest(games, gm.getAttribute('data-games-href') || '/games/');
      if (!list || !list.length) return;
      Array.from(gm.querySelectorAll('[data-gm-slot]')).forEach(function (el, i) {
        const a = /** @type {HTMLAnchorElement} */ (el);
        const it = list[i];
        if (!it) { const li = a.closest('li'); if (li) li.remove(); return; }
        a.href = it.href;
        const t = a.querySelector('[data-gm-title]');
        const st = a.querySelector('[data-gm-status]');
        if (t) t.textContent = it.title || '—';
        if (st) st.textContent = it.status ? tx('game' + it.status.charAt(0).toUpperCase() + it.status.slice(1)) : '';
        /* 状态分颜色（Gray 2026-11-23）：data-st = want / playing / done / shelved，颜色在 common/css/input.css 的 .home-alb-a[data-st] */
        if (st) { if (it.status) st.setAttribute('data-st', it.status); else st.removeAttribute('data-st'); }
        if (it.cover) {
          const c = a.querySelector('.home-alb-c');
          const img = document.createElement('img');
          img.alt = '';
          img.decoding = 'async';
          img.loading = 'lazy';
          img.addEventListener('error', function () { img.remove(); });
          img.src = it.cover;
          if (c) c.appendChild(img);
        }
      });
    });
  } else if (gmWait) gmWait.hidden = true;

  /* [06] 书库：最新几本书（仿 [05] 游戏）。测试构建同样不问接口（e2e 要测时先设 window.__sgxBookApi = true）；
     等的时候「› fetching book…」，有结论就收起；拿不到 / 没书保持「—」占位 */
  const bk = /** @type {HTMLElement|null} */ (document.querySelector('[data-home-book]'));
  const bkWait = /** @type {HTMLElement|null} */ (document.querySelector('[data-bk-wait]'));
  const noBkApi = typeof SGX_TEST_NO_WB !== 'undefined' && SGX_TEST_NO_WB && !(/** @type {any} */ (window).__sgxBookApi);
  if (bk && !noBkApi && typeof fetch === 'function') {
    getJSON('/book/api/books?limit=' + BOOK_LATEST_N).then(function (j) {
      if (bkWait) bkWait.hidden = true;
      const list = bookLatest(j, bk.getAttribute('data-book-read') || '/book/read/');
      if (!list || !list.length) return;
      Array.from(bk.querySelectorAll('[data-bk-slot]')).forEach(function (el, i) {
        const a = /** @type {HTMLAnchorElement} */ (el);
        const it = list[i];
        if (!it) { const li = a.closest('li'); if (li) li.remove(); return; }
        a.href = it.href;
        const t = a.querySelector('[data-bk-title]');
        const au = a.querySelector('[data-bk-author]');
        if (t) t.textContent = it.title || '—';
        if (au) au.textContent = it.author;
        if (it.cover) {
          const c = a.querySelector('.home-alb-c');
          const img = document.createElement('img');
          img.alt = '';
          img.decoding = 'async';
          img.loading = 'lazy';
          img.addEventListener('error', function () { img.remove(); });
          img.src = it.cover;
          if (c) c.appendChild(img);
        }
      });
    });
  } else if (bkWait) bkWait.hidden = true;
  return {
    activate() {},
    deactivate() {},
  };
}
