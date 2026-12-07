// 首页纯函数（space/web/assets/daymark/js/daymark.js）：页签路由、标签块、百味分组、自动补全、再抽一句、排序、署名、日期显示。
// 运行：node --test tests/daymark/daymark.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { strings } from '../fixtures/strings.mjs';

const src = readFileSync(new URL('../../space/web/assets/daymark/js/daymark.js', import.meta.url), 'utf8');
const box = { module: { exports: {} }, console };
vm.createContext(box);
vm.runInContext(src, box);
const D = box.module.exports;
const plain = (v) => JSON.parse(JSON.stringify(v));

const QS = [
  { id: 'a', text: 'Stay hungry', trans: '求知若饥', author: 'Steve Jobs', source: '', tags: ['人生', 'English'], created_at: '2026-10-05T00:00:00.000Z' },
  { id: 'b', text: '世上本没有路', trans: '', author: '鲁迅', source: '故乡', source_type: 'book', tags: ['人生'], created_at: '2026-10-04T00:00:00.000Z' },
  { id: 'c', text: '无题', trans: '', author: '', source: '', tags: [], created_at: '2026-10-03T00:00:00.000Z' },
  { id: 'd', text: '人生如逆旅', trans: '', author: '苏轼', source: '临江仙', source_type: 'poetry', tags: [], created_at: '2026-10-02T00:00:00.000Z' },
  { id: 'e', text: '也无风雨也无晴', trans: '', author: '苏轼', source: '定风波', source_type: 'poetry', tags: [], created_at: '2026-10-01T00:00:00.000Z' },
];

test('页签顺序固定：余响 · 拾录 · 百味', () => {
  assert.deepEqual(plain(D.TABS), ['echo', 'trove', 'flavors']);
});

test('parseHash / routeHash：默认余响，#trove，#flavors，百味分组', () => {
  assert.deepEqual(plain(D.parseHash('')), { tab: 'echo' });
  assert.deepEqual(plain(D.parseHash('#trove')), { tab: 'trove' });
  assert.deepEqual(plain(D.parseHash('#flavors')), { tab: 'flavors' });
  assert.deepEqual(plain(D.parseHash('#flavors/c/abcdef012345')), { tab: 'flavors', group: { kind: 'c', key: 'abcdef012345' } });
  assert.deepEqual(plain(D.parseHash('#flavors/a/' + encodeURIComponent('安迪·杜佛兰'))), { tab: 'flavors', group: { kind: 'a', key: '安迪·杜佛兰' } });
  assert.deepEqual(plain(D.parseHash('#flavors/x/1')), { tab: 'flavors' });
  assert.equal(D.parseHash('#nope'), null);
  assert.equal(D.parseHash('#search'), null);
  for (const r of [{ tab: 'echo' }, { tab: 'trove' }, { tab: 'flavors' }, { tab: 'flavors', group: { kind: 'a', key: 'A/B 作者' } }]) {
    assert.deepEqual(plain(D.parseHash(D.routeHash(r))), r);
  }
  assert.equal(D.routeHash({ tab: 'echo' }), '');
});

test('标签块：回车 / 逗号成块，去 #、去重、最多 8 个', () => {
  assert.deepEqual(plain(D.parseTagInput('#人生, 勇气、人生  诗')), ['人生', '勇气', '诗']);
  assert.equal(D.parseTagInput('1 2 3 4 5 6 7 8 9 10').length, 8);
  assert.deepEqual(plain(D.addTags(['人生'], '人生，旅行')), ['人生', '旅行']);
  assert.equal(D.addTags(['1', '2', '3', '4', '5', '6', '7'], 'x y z').length, 8);
  assert.deepEqual(plain(D.allTags(QS)), ['人生', 'English']);
});

test('百味 · 人物：每位作者一组，多的在前，没写作者的不分组', () => {
  assert.deepEqual(plain(D.authorGroups(QS)), [{ name: '苏轼', count: 2 }, { name: 'Steve Jobs', count: 1 }, { name: '鲁迅', count: 1 }]);
});

test('groupQuotes：自建专题按专题顺序、丢掉看不到的句子；人物按原顺序', () => {
  const cols = [{ id: 'c1', quote_ids: ['e', 'zz', 'a'] }];
  assert.deepEqual(D.groupQuotes(QS, cols, { kind: 'c', key: 'c1' }).map((q) => q.id), ['e', 'a']);
  assert.deepEqual(D.groupQuotes(QS, cols, { kind: 'a', key: '苏轼' }).map((q) => q.id), ['d', 'e']);
  assert.deepEqual(plain(D.groupQuotes(QS, cols, { kind: 'c', key: 'gone' })), []);
});

test('自动补全：开头匹配在前，不分大小写，和输入一样的不出；最近作者去重', () => {
  assert.deepEqual(plain(D.suggest(['苏轼', '苏东坡', '老苏', 'Steve Jobs'], '苏')), ['苏轼', '苏东坡', '老苏']);
  assert.deepEqual(plain(D.suggest(['Steve Jobs'], 'jobs')), ['Steve Jobs']);
  assert.deepEqual(plain(D.suggest(['苏轼'], '苏轼')), []);
  assert.deepEqual(plain(D.suggest(['苏轼'], '')), []);
  assert.deepEqual(plain(D.recentAuthors(QS, 2)), ['Steve Jobs', '鲁迅']);
  assert.deepEqual(plain(D.knownSources(QS, 'poetry')), ['临江仙', '定风波']);
  assert.deepEqual(plain(D.knownSources(QS, '')), ['临江仙', '定风波', '故乡']);
});

test('再抽一句：不和现在这句重复；只有一句就还是它；空列表 null', () => {
  for (let i = 0; i < 20; i++) assert.notEqual(D.pickRandom(QS, 'a', () => i / 20).id, 'a');
  assert.equal(D.pickRandom([QS[0]], 'a').id, 'a');
  assert.equal(D.pickRandom([], 'a'), null);
  assert.equal(D.pickRandom(QS, null, () => 0.9999).id, 'e');
});

test('设为今日：能编辑（canManage）、抽过、公开、不是今天这句才显示', () => {
  const pub = { id: 'x1', visibility: 'public' };
  const pri = { id: 'x2', visibility: 'private' };
  const today = { id: 't0' };
  assert.equal(D.canSetToday(true, true, pub, today), true);
  assert.equal(D.canSetToday(true, true, { id: 'x3' }, null), true, '今天还没有句子也能设');
  assert.equal(D.canSetToday(false, true, pub, today), false, '没登录账号（canManage=false）没有');
  assert.equal(D.canSetToday(true, false, pub, today), false, '没抽过（今日状态）没有');
  assert.equal(D.canSetToday(true, true, pri, today), false, '私密句子不能设');
  assert.equal(D.canSetToday(true, true, { id: 't0', visibility: 'public' }, today), false, '抽到的就是今天这句');
  assert.equal(D.canSetToday(true, true, null, today), false);
});

test('isLockedReply：写请求 401 当锁定；其余不是', () => {
  assert.equal(D.isLockedReply(401), true);
  assert.equal(D.isLockedReply(403), false);
});

test('moveItem：上移 / 下移，越界不动', () => {
  assert.deepEqual(plain(D.moveItem(['a', 'b', 'c'], 2, -1)), ['a', 'c', 'b']);
  assert.deepEqual(plain(D.moveItem(['a', 'b', 'c'], 0, 1)), ['b', 'a', 'c']);
  assert.deepEqual(plain(D.moveItem(['a', 'b', 'c'], 0, -1)), ['a', 'b', 'c']);
  assert.deepEqual(plain(D.moveItem(['a', 'b', 'c'], 2, 1)), ['a', 'b', 'c']);
});

const ZH = strings('daymark', 'zh').js.daymark, EN = strings('daymark', 'en').js.daymark;
test('署名「作者 · 出处」：书名格式来自字符串表 sourceTitle——中文诗词书影歌加书名号且不重复，访谈不加，英文原样', () => {
  assert.equal(D.attribution(QS[1], ZH.sourceTitle), '鲁迅 · 《故乡》');
  assert.equal(D.attribution({ author: '鲁迅', source: '《呐喊》' }, ZH.sourceTitle), '鲁迅 · 《呐喊》');
  assert.equal(D.attribution({ author: '乔布斯', source: '斯坦福演讲', source_type: 'interview' }, ZH.sourceTitle), '乔布斯 · 斯坦福演讲');
  assert.equal(D.attribution({ author: 'A', source: 'B', source_type: 'book' }, EN.sourceTitle), 'A · B');
  assert.equal(D.attribution({ author: '', source: '定风波', source_type: 'poetry' }, ZH.sourceTitle), '《定风波》');
  assert.equal(D.attribution(QS[2], ZH.sourceTitle), '');
  assert.equal(D.attribution({ author: '尼采', source: '《查拉图斯特拉如是说》·序言 3', source_type: 'book' }, ZH.sourceTitle), '尼采 · 《查拉图斯特拉如是说》·序言 3');
});

test('日期行：今日 / 抽到的那句记于哪天（北京时间）', () => {
  /* 日期交给 Intl（语言包化第二部分）：中文「10月20日星期二」（Intl 不加空格） */
  assert.equal(D.fmtDay('2026-10-20', 'zh'), '10月20日星期二');
  assert.equal(D.fmtDay('2026-10-20', 'en'), 'Tuesday, Oct 20');
  assert.equal(D.fmtDay('bad', 'zh'), '');
  /* 2026-10-20 16:30 UTC = 10-21 00:30 北京；created_at 是 ISO 字符串（API 契约 A4 daymark） */
  const zhTr = D.makeTr(ZH, 'zh'), enTr = D.makeTr(EN, 'en');
  assert.equal(D.fmtKept(new Date(Date.UTC(2026, 9, 20, 16, 30)).toISOString(), 'zh', zhTr), '拾于 2026年10月21日');
  assert.equal(D.fmtKept(new Date(Date.UTC(2026, 9, 20, 12)).toISOString(), 'en', enTr), 'Kept Oct 20, 2026');
  assert.equal(D.fmtKept('', 'en', enTr), 'From the trove');
  assert.equal(D.fmtKept('bad', 'en', enTr), 'From the trove');
  assert.equal(D.fmtKept(0, 'zh', zhTr), '拾录里的一句');
});

test('makeTr：页面把带数字的键改挂成函数（T.count = function(n){ return tr(\'count\', …) }）后，tr 仍读原始文案', () => {
  const T = { count: '{n} 句' };
  const tr = D.makeTr(T, 'zh');
  T.count = function (n) { return tr('count', { n: n }); };
  assert.equal(T.count(4), '4 句');
});

test('分享文本：正文、译文、署名各一行', () => {
  assert.equal(D.shareText(QS[0], ZH.sourceTitle), 'Stay hungry\n求知若饥\n—— Steve Jobs');
  assert.equal(D.shareText(QS[1], ZH.sourceTitle), '世上本没有路\n—— 鲁迅 · 《故乡》');
  assert.equal(D.shareText(QS[1], EN.sourceTitle), '世上本没有路\n—— 鲁迅 · 故乡');
  assert.equal(D.shareText(QS[2], ZH.sourceTitle), '无题');
});

/* ---------- 2026-11 对齐 PR-C2：余响看某一天（#d/<日期>）、日期行、13 格日期条、前后日卡的开头 ---------- */
test('路由：#d/<YYYY-MM-DD> 是余响看那天；routeHash 反过来；格式不对当首页', () => {
  assert.deepEqual(plain(D.parseHash('#d/2026-11-06')), { tab: 'echo', day: '2026-11-06' });
  assert.equal(D.routeHash({ tab: 'echo', day: '2026-11-06' }), '#d/2026-11-06');
  assert.equal(D.routeHash({ tab: 'echo' }), '');
  for (const h of ['#d/2026-1-6', '#d/', '#d/today']) assert.equal((D.parseHash(h) || {}).day, undefined, h);
});

test('日期：addDay 跨月 / 闰年；日期行「2026 · 11 · 08 · 星期日」（星期按语言）；坏日期空串', () => {
  assert.equal(D.addDay('2026-03-01', -1), '2026-02-28');
  assert.equal(D.addDay('2024-02-28', 1), '2024-02-29');
  assert.equal(D.addDay('2026-12-31', 1), '2027-01-01');
  assert.equal(D.addDay('x', 1), '');
  assert.equal(D.dayDots('2026-11-08', 'zh'), '2026 · 11 · 08 · 星期日');
  assert.equal(D.dayDots('2026-11-08', 'en'), '2026 · 11 · 08 · Sunday');
  assert.equal(D.dayDots('', 'zh'), '');
});

test('日期条：以正在看的那天为中心 13 格，标出今天、还没到的日子', () => {
  const s = D.stripDays('2026-11-08', '2026-11-08');
  assert.equal(s.length, 13);
  assert.deepEqual([s[0].day, s[6].day, s[12].day], ['2026-11-02', '2026-11-08', '2026-11-14']);
  assert.equal(s[6].today, true);
  assert.deepEqual(plain(s.filter((c) => c.future).map((c) => c.dd)), ['09', '10', '11', '12', '13', '14']);
  const back = D.stripDays('2026-10-30', '2026-11-08');
  assert.equal(back[6].day, '2026-10-30');
  assert.equal(back.some((c) => c.future || c.today), false);
});

test('前后日卡：那句开头最多 14 个字，长了加「……」', () => {
  assert.equal(D.snippet('世上本没有路，走的人多了，也便成了路。'), '世上本没有路，走的人多了，也……');
  assert.equal(D.snippet('短句'), '短句');
  assert.equal(D.snippet('a  b\nc', 10), 'a b c');
});
