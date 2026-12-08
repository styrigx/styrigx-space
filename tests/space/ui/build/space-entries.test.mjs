/**
 * P4-3 PR-4b §9–11（Gray 2026-11-07）：显示页删除 + 平铺入口组件；2026-11 对齐 PR-B：主页不再有分类入口；2026-11-12 旷野删除，状态单独成页 /status/。
 * - 数据（data/common/space-cats.yaml）：3 个门内子页，顺序、字段齐全、图标存在、配色在白名单里
 * - 模板：平铺入口组件 partials/sgx-entries.html 在对齐 PR-C2 退役（主页、博客、奇趣、日刻都不用，文件和 @frame entries 样式段都删了）；旷野独立布局；旧页删除
 * - 构建产物（有才跑）：中英主页三节、状态页一个窗；
 *   /display/ 页面不存在；任何产物（HTML / XML / JSON）里没有 /display/ 链接；搜索索引里没有 /display/
 * 运行：node --test tests/space/ui/build/space-entries.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { strings } from '../../../fixtures/strings.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const rd = (/** @type {string} */ p) => readFileSync(path.join(REPO, p), 'utf8');
const data = /** @type {any} */ (yaml.load(rd('space/web/data/common/space-cats.yaml')));
const cats = /** @type {any[]} */ (data.cats);
const TR = { en: strings('space', 'en'), zh: strings('space', 'zh') };
const TONES = ['primary', 'secondary', 'tertiary', 'info'];

test('数据：主站门内子页 1 个（状态页，2026-11-12 起；原旷野；进站 v3 L1 安全页删了），字段齐全（对齐 PR-B：数字健康 / 服务状态 / 关于本站并进旷野；对齐 PR-C：风格页退役）', () => {
  assert.deepEqual(cats.map((c) => c.id), ['status']);
  /* 语言包化（2026-11-07）：名字 / 副标题在字符串表 spaceCats（数据文件只留 id / icon / tone） */
  assert.deepEqual(cats.map((c) => TR.zh.spaceCats[c.id].title), ['状态']);
  assert.deepEqual(cats.map((c) => TR.en.spaceCats[c.id].title), ['Status']);
  const icons = rd('space/web/layouts/partials/common/icon.html');
  for (const c of cats) {
    for (const k of ['icon', 'tone']) assert.ok(typeof c[k] === 'string' && c[k].trim(), `${c.id}.${k}`);
    for (const k of ['zh', 'en', 'sub_zh', 'sub_en']) assert.equal(c[k], undefined, `${c.id}.${k} 不该在数据文件里`);
    for (const l of ['en', 'zh']) for (const k of ['title', 'sub']) assert.ok(TR[l].spaceCats[c.id][k], `${l} spaceCats.${c.id}.${k}`);
    assert.ok(TONES.includes(c.tone), `${c.id}.tone=${c.tone}`);
    assert.ok(icons.includes(`eq $name "${c.icon}"`), `${c.id}：icon.html 里有图标 ${c.icon}`);
    assert.ok(!c.id.includes('/') && c.id !== 'display', c.id);
  }
  /* 旧入口和主页标题带的文字都删了 */
  for (const l of ['en', 'zh']) for (const k of ['wellbeing', 'wild', 'about', 'band', 'theme', 'security']) assert.equal(TR[l].spaceCats[k], undefined, `${l} spaceCats.${k} 应已删除`);
  assert.equal(data.band, undefined, 'space-cats.yaml 不再有 band');
});

test('模板：平铺入口组件退役（主页 / 四站都不用，组件和样式段删除）；旷野是独立页；显示页的模板和内容都删了', () => {
  const idx = rd('space/web/layouts/index.html');
  assert.doesNotMatch(idx, /partial "sgx-entries\.html"/, '主页不调用入口组件');
  assert.doesNotMatch(idx, /space-cats/, '主页不读 space-cats');
  for (const c of cats) assert.ok(!idx.includes(TR.zh.spaceCats[c.id].sub), `index.html 不写死 ${c.id} 副标题`);
  /* 对齐 PR-C：博客首页是单一文章列表（pg=blog）；对齐 PR-C2：奇趣首页是 tab + 卡片（pg=curio），日刻首页是居中引句 + 三窗（pg=day） */
  for (const f of ['blog/section.html', 'curio/section.html', 'daymark/section.html', 'partials/curio/page-head.html']) {
    assert.doesNotMatch(rd('space/web/layouts/' + f), /partial "sgx-entries\.html"/, f + ' 不用入口组件');
  }
  assert.ok(!existsSync(path.join(REPO, 'space/web/layouts/partials/sgx-entries.html')), 'sgx-entries.html 已删除');
  assert.doesNotMatch(rd('space/web/assets/common/css/input.css'), /@frame:begin entries|\.sgx-ent-li \{/, '@frame entries 样式段已删除');
  /* 状态页（2026-11-12 起，旷野删除）：独立布局 + 中英内容；旷野页的模板和内容删除 */
  assert.ok(existsSync(path.join(REPO, 'space/web/layouts/_default/status.html')), 'status.html');
  assert.ok(!existsSync(path.join(REPO, 'space/web/layouts/_default/wild.html')), 'wild.html 已删');
  for (const f of ['space/web/content/status.md', 'space/web/content/zh/status.md']) assert.match(rd(f), /layout:\s*"?status"?/, f + ' 用 status 布局');
  for (const f of ['space/web/content/wild.md', 'space/web/content/zh/wild.md']) assert.ok(!existsSync(path.join(REPO, f)), f + ' 已删');
  /* 旧的三页（并进旷野）内容和模板删除 */
  for (const f of ['space/web/content/display.md', 'space/web/content/zh/display.md', 'space/web/layouts/partials/setcat-display.html',
    'space/web/content/wellbeing.md', 'space/web/content/zh/wellbeing.md',
    'space/web/content/about.md', 'space/web/content/zh/about.md',
    'space/web/layouts/partials/setcat-about.html', 'space/web/layouts/partials/setcat-wellbeing.html',
    'space/web/content/theme.md', 'space/web/content/zh/theme.md', 'space/web/layouts/_default/sub.html', 'space/web/layouts/partials/setcat-theme.html']) {
    assert.ok(!existsSync(path.join(REPO, f)), f + ' 应已删除');
  }
  /* 不做 301：_redirects 里没有 /display/ */
  assert.ok(!/\/display\//.test(rd('space/web/static/_redirects')), '_redirects 不跳 /display/');
  /* 功能开关不再指向显示页 */
  const feats = /** @type {any} */ (yaml.load(rd('space/web/data/common/features.yaml'))).features;
  assert.ok(!feats.some((/** @type {any} */ f) => f.section === 'display'), 'features.yaml 没有 section: display');
});

/* ---- 构建产物（npm run build / hugo 之后才有） ---- */
const BUILT = existsSync(path.join(REPO, 'space/web/public/index.html'));
const PUBS = ['space/web/public', 'space/web/public'].filter((p) => existsSync(path.join(REPO, p)));

/** @param {string} dir @returns {string[]} */
function files(dir) {
  /** @type {string[]} */
  const out = [];
  for (const n of readdirSync(dir)) {
    const p = path.join(dir, n);
    if (statSync(p).isDirectory()) out.push(...files(p));
    else if (/\.(html|xml|json)$/.test(n)) out.push(p);
  }
  return out;
}

test('构建产物：中英主页六节 [01] 博客 [02] 日刻 [03] 音乐 [04] 奇趣 [05] 游戏 [06] 书库（Gray 2026-11-21 重排；奇趣重组 PR 2 加 [05] 游戏、[04] 奇趣改成最新收藏；[06] 书库接在最后）、没有分类入口；旧 [04] 旷野一节 2026-11-12 删除（about 只在首屏 #about）；状态页 /status/ 一个窗', { skip: !BUILT && '没构建 space/web/public' }, () => {
  for (const [lang, file, pre] of [['en', 'index.html', '/'], ['zh', 'zh/index.html', '/zh/']]) {
    const html = readFileSync(path.join(REPO, 'space/web/public', file), 'utf8');
    assert.doesNotMatch(html, /class="?sgx-ents/, lang + '：主页没有入口区块');
    const ks = [...html.matchAll(/home-sec-k"? aria-hidden="?true"? translate="?no"?>([^<]+)</g)].map((m) => m[1]);
    assert.deepEqual(ks, ['[01] // BLOG', '[02] // DAYMARK', '[03] // MUSIC', '[04] // CURIO', '[05] // GAMES', '[06] // BOOK'], lang + '：六节顺序');
    assert.deepEqual([...html.matchAll(/<section class="?home-sec"? id="?(\w+)"?/g)].map((m) => m[1]), ['blog', 'daymark', 'music', 'curio', 'games', 'book'], lang + '：分节 id 同序');
    /* [03] 音乐：cd music/ → 当前语言的音乐页；4 个「—」占位（运行时由 /music/api/albums 填）；等待提示 › fetching music… */
    const mu = lang === 'zh' ? '/music/zh/' : '/music/';
    assert.match(html, new RegExp(`class="?home-sec-more"? href="?${mu}"? translate="?no"?>cd music/ →`), `${lang}：cd music/ →`);
    assert.match(html, /\$<\/span> ls music\//, `${lang}：$ ls music/`);
    assert.match(html, new RegExp(`data-home-music data-music-href="?${mu}"?`), `${lang}：音乐行带音乐页地址`);
    assert.equal([...html.matchAll(/data-mu-slot/g)].length, 4, `${lang}：4 个占位`);
    assert.match(html, /data-mu-wait[^>]*>.*music…/, `${lang}：等待提示`);
    assert.match(html, /data-term-dir="?music"?/, `${lang}：终端 cd music 落点`);
    /* 2026-11-12：[04] 旷野一节（status 小卡）删除，主页没有 #wild、没有指向旷野的链接 */
    assert.doesNotMatch(html, /id="?wild"?|home-mini|\/wild\//, `${lang}：主页没有旷野一节`);
    assert.doesNotMatch(html, /href="?#about"?/, `${lang}：没有指回 #about 的小卡`);
    assert.doesNotMatch(html, /screen-time|data-wb/, `${lang}：主页没有 screen-time 小卡`);
    assert.match(html, /<div id="?about"? class="?sgx-term sgx-term--static trm-win home-about/, `${lang}：主页有 about 卡`);
    const cu = lang === 'zh' ? '/curio/zh/' : '/curio/';
    /* [04] 奇趣（奇趣重组 PR 2 起 = 发现）：cd curio/ →；4 个「—」占位（运行时由 /curio/api/links 填最新收藏）；没有 finds / devices / games 目录卡 */
    assert.match(html, new RegExp(`class="?home-sec-more"? href="?${cu}"? translate="?no"?>cd curio/ →`), `${lang}：cd curio/ →`);
    assert.match(html, new RegExp(`data-home-curio data-curio-href="?${cu}"?`), `${lang}：收藏行带奇趣首页地址`);
    assert.equal([...html.matchAll(/data-cu-slot/g)].length, 4, `${lang}：奇趣 4 个占位`);
    assert.doesNotMatch(html, /data-curio="?(finds|devices|games)|home-dir\b|\/curio\/(zh\/)?(finds|devices|games)\//, `${lang}：没有奇趣目录卡`);
    /* [05] 游戏：cd games/ → 当前语言的游戏页；4 个「—」占位（运行时由 /games/api/games 填）；等待提示 › fetching games… */
    const gm = lang === 'zh' ? '/games/zh/' : '/games/';
    assert.match(html, new RegExp(`class="?home-sec-more"? href="?${gm}"? translate="?no"?>cd games/ →`), `${lang}：cd games/ →`);
    assert.match(html, /\$<\/span> ls games\//, `${lang}：$ ls games/`);
    assert.match(html, new RegExp(`data-home-games data-games-href="?${gm}"?`), `${lang}：游戏行带游戏页地址`);
    assert.equal([...html.matchAll(/data-gm-slot/g)].length, 4, `${lang}：游戏 4 个占位`);
    assert.match(html, /data-gm-wait[^>]*>.*games…/, `${lang}：游戏等待提示`);
    assert.match(html, /data-term-dir="?games"?/, `${lang}：终端 cd games 落点`);
    /* [06] 书库：cd book/ → 当前语言的书架；4 个「—」占位（运行时由 /book/api/books 填），点一本去当前语言的阅读器；等待提示 › fetching book… */
    const bk = lang === 'zh' ? '/book/zh/' : '/book/';
    assert.match(html, new RegExp(`class="?home-sec-more"? href="?${bk}"? translate="?no"?>cd book/ →`), `${lang}：cd book/ →`);
    assert.match(html, /\$<\/span> ls book\//, `${lang}：$ ls book/`);
    assert.match(html, new RegExp(`data-home-book data-book-read="?${bk}read/"?`), `${lang}：书库行带阅读器地址`);
    assert.equal([...html.matchAll(/data-bk-slot/g)].length, 4, `${lang}：书库 4 个占位`);
    assert.match(html, /data-bk-wait[^>]*>.*book…/, `${lang}：书库等待提示`);
    assert.match(html, /data-term-dir="?book"?/, `${lang}：终端 cd book 落点`);
    /* 名字保留；屏幕时间小卡 v6 P4 删除 */
    assert.match(html, /id="?w-profile"?/);
    assert.doesNotMatch(html, /id="?w-screen"?/);
    assert.ok(!existsSync(path.join(REPO, 'space/web/public', pre.slice(1) + 'wild/index.html')), `${lang}：没有旷野页产物`);
    const st = readFileSync(path.join(REPO, 'space/web/public', pre.slice(1) + 'status/index.html'), 'utf8');
    for (const id of ['status']) assert.match(st, new RegExp(`<section class="?status-sec"? id="?${id}"?`), `${lang} 状态页 #${id}`);
    for (const id of ['st-root']) assert.match(st, new RegExp(`id="?${id}"?`), `${lang} 状态页 #${id}`);
    assert.doesNotMatch(st, /id="?(screen-time|wb-card)"?/, `${lang} 状态页没有 screen-time 窗（v6 P4）`);
    assert.doesNotMatch(st, /id="?(about|sg-about)"?/, `${lang} 状态页没有 about 卡`);
  }
});

test('构建产物：/display/ 不存在，任何产物里都没有 /display/ 链接', { skip: !BUILT && '没构建 space/web/public' }, () => {
  for (const pub of PUBS) {
    for (const pre of ['', 'zh/', 'en/']) assert.ok(!existsSync(path.join(REPO, pub, pre + 'display')), `${pub}/${pre}display/ 不该存在`);
  }
  /** @type {string[]} */
  const bad = [];
  let n = 0;
  for (const pub of PUBS) {
    for (const f of files(path.join(REPO, pub))) {
      n++;
      if (/(?:https:\/\/styrigx\.com)?\/(?:en\/)?display\//.test(readFileSync(f, 'utf8'))) bad.push(path.relative(REPO, f));
    }
  }
  assert.ok(n > 20, '应扫到一批产物');
  assert.deepEqual(bad, [], '这些产物还有 /display/');
});
