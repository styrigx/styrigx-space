// 音乐 v1.13 ②：单曲 / 专辑分类（Gray 2026-11-14 17:33 定）。接口用 page.route 假数据，不碰线上。
// - 上传窗（M2 起）：顶部分段「单首 | 批量」（默认单首）；单首不划入专辑 = album.add kind=single，曲名 = 歌名；仍是悬浮 <dialog class="sgx-qp sgx-up">（预填 / 专辑选择细节见 curio-music-upload.spec.js）
// - 音乐页（方案 A；music 搬家第 3 步起 /music/，中文 /music/zh/，本页不出声）：两边都有才显示分段「专辑 · 单曲」；单曲 = 列表（小封面 · 歌名 · 歌手 · 时长），
//   点一行 = 交给弹出播放器（没开就开 /music/zh/player/?album=<单曲 id>&t=0），播放器把单曲区当播放列表，放完接下一首（按需签下一首的令牌），到尾停
// - 副标题：单曲只显示歌手（弹出播放器）；哪边为空只显示有的那边
// - 弹出播放器：专辑列表末尾多一项「单曲」；?album=<单曲 id> 落在单曲组
// - 删除单曲（Gray 2026-11-14 18:40）：能写才有每行删除键；先弹确认（悬浮 <dialog class="sgx-qp sgx-up mu-del">，不从底部升起），确认后 album.del、列表刷新，单曲删光分段隐藏
// - 播放器总时长：音频元数据到之前用曲目已知时长（列表里那个），到了换成真实 duration（夹具音频只有 1 秒，所以到了以后是 0:01）
const { test, expect } = require('@playwright/test');

test.use({ locale: 'zh-CN' });

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
function wav(sec) {
  const rate = 8000, n = rate * sec, b = Buffer.alloc(44 + n);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34);
  b.write('data', 36); b.writeUInt32LE(n, 40); b.fill(128, 44);
  return b;
}
const WAV = wav(1);
const t = (id, no, title, extra = {}) => ({ id, no, title, duration: 1, size: WAV.length, type: 'audio/wav', lrc: false, ...extra });

const ALBUM = { id: 1, kind: 'album', title: 'Blue', artist: 'Joni Mitchell', year: 1971, cover: true, tracks: [t(11, 1, 'All I Want'), t(12, 2, 'My Old Man')] };
const SINGLES = [
  { id: 31, kind: 'single', title: 'River', artist: 'Joni Mitchell', year: 1971, cover: true, tracks: [t(41, 1, 'River', { duration: 240 })] },
  { id: 32, kind: 'single', title: '晴天', artist: '周杰伦', year: 2003, cover: false, tracks: [t(42, 1, '晴天', { duration: 269 })] },
  { id: 33, kind: 'single', title: 'Both Sides Now', artist: 'Joni Mitchell', year: 1969, cover: false, tracks: [t(43, 1, 'Both Sides Now', { duration: 271 })] },
];

/** list：初始歌单；opts.canManage 默认 true（站长）。装在 context 上：弹出的播放器窗口也吃得到同一套假接口 */
async function mockMusic(page, list, opts = {}) {
  if (typeof page.context === 'function') page = page.context();
  const canManage = opts.canManage !== false;
  await page.route('**/avatar/**', (r) => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>' }));
  await page.route('**/api/lock-session-check', (r) => r.fulfill({ json: { ok: true } }));
  /* D-3 a′：可写会话按 root 模拟（whoami 回 root），root 档操作不走领票；非 whoami 的身份请求放行给别的路由。 */
  await page.route('**/api/identity', (r) => { const b = r.request().postData() || ''; return (canManage) && b.includes('"whoami"') ? r.fulfill({ json: { ok: true, data: { user: { root: true } } } }) : r.fallback(); });
  const calls = [];
  let albums = JSON.parse(JSON.stringify(list));
  await page.route('**/api/music-cover**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
  await page.route('**/api/music', async (r) => {
    const req = r.request();
    if (req.method() === 'GET') return r.fulfill({ json: { ok: true, canManage, albums } });
    const b = req.postDataJSON();
    calls.push(b);
    let id;
    if (b.op === 'album.add') { id = 90; albums.push({ id, kind: b.kind || 'album', title: b.title, artist: b.artist, year: b.year, cover: false, tracks: [] }); }
    if (b.op === 'album.del') albums = albums.filter((x) => x.id !== b.id);
    /* track.del（M3）：删的是单曲唯一一首 → 后端连单曲记录一起删 */
    if (b.op === 'track.del') {
      for (const a of albums) a.tracks = a.tracks.filter((x) => x.id !== b.id);
      albums = albums.filter((x) => !(x.kind === 'single' && !x.tracks.length));
    }
    return r.fulfill({ json: { ok: true, canManage: true, id, albums } });
  });
  await page.route('**/api/music-upload**', async (r) => {
    const req = r.request();
    const u = new URL(req.url());
    calls.push({ upload: u.searchParams.get('kind'), album: Number(u.searchParams.get('album')), no: Number(u.searchParams.get('no')), title: u.searchParams.get('title') });
    if (u.searchParams.get('kind') === 'track') {
      const a = albums.find((x) => x.id === Number(u.searchParams.get('album')));
      const tid = 900 + a.tracks.length;
      a.tracks.push(t(tid, Number(u.searchParams.get('no')), u.searchParams.get('title')));
      return r.fulfill({ json: { ok: true, id: tid } });
    }
    return r.fulfill({ json: { ok: true } });
  });
  await page.route('**/api/music-play', async (r) => {
    const b = r.request().postDataJSON();
    calls.push({ play: b.album });
    const a = albums.find((x) => x.id === b.album);
    return r.fulfill({ json: { ok: true, ttl: 600000, tracks: a.tracks.map((x) => ({ ...x, src: '/music/api/music-stream?t=' + 'A'.repeat(43) + '&id=' + x.id, lrc: '' })) } });
  });
  await page.route('**/api/music-stream**', (r) => r.fulfill({ status: 200, headers: { 'Content-Type': 'audio/wav', 'Accept-Ranges': 'bytes', 'Content-Length': String(WAV.length) }, body: WAV }));
  return calls;
}
const plays = (calls) => calls.filter((c) => c.play).map((c) => c.play);

test('上传窗分段（M2）：「单首 | 批量」，默认单首；单首 = 歌名栏、音频 / 歌词单选、「所属专辑」；批量 = 多选、没有歌名栏、「这批划入哪个专辑」；重新打开回到单首；仍是悬浮 dialog（sgx-qp sgx-up）', async ({ page }) => {
  await mockMusic(page, [ALBUM]);
  await page.goto('/music/zh/');
  await page.locator('#mu-upload').click();
  const dlg = page.locator('#mu-up-wrap');
  await expect(dlg).toHaveJSProperty('open', true);
  await expect(dlg).toHaveClass(/sgx-qp/);
  await expect(dlg).toHaveClass(/sgx-up/);
  await expect(page.locator('#mu-up-kind [data-kind]')).toHaveText(['单首', '批量']);
  await expect(page.locator('#mu-up-kind [data-kind="one"]')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#mu-up-title')).toHaveText('上传一首');
  await expect(page.locator('#mu-up-name')).toBeVisible();
  await expect(page.locator('#mu-up-album-l')).toHaveText('所属专辑');
  await expect(page.locator('#mu-up-album option')).toHaveText(['单曲（不划入专辑）', '新建专辑…', 'Blue']);
  await expect(page.locator('#mu-up-album')).toHaveValue('0');
  await expect(page.locator('#mu-up-audio-name')).toHaveText('选音频');
  await expect(page.locator('#mu-up-lrc-name')).toHaveText('歌词 .lrc（可选）');
  expect(await page.locator('#mu-up-audio').evaluate((i) => i.multiple)).toBe(false);
  expect(await page.locator('#mu-up-lrc').evaluate((i) => i.multiple)).toBe(false);
  await page.locator('#mu-up-go').click();
  await expect(page.locator('#mu-up-msg')).toHaveText('填一下歌名。');
  await page.locator('#mu-up-kind [data-kind="batch"]').click();
  await expect(page.locator('#mu-up-title')).toHaveText('批量上传');
  await expect(page.locator('#mu-up-name')).toBeHidden();
  await expect(page.locator('#mu-up-artist')).toBeHidden();
  await expect(page.locator('#mu-up-album-l')).toHaveText('这批划入哪个专辑（可选）');
  await expect(page.locator('#mu-up-album option')).toHaveText(['不划（每首各成一首单曲）', '新建专辑…', 'Blue']);
  await expect(page.locator('#mu-up-msg')).toBeHidden();
  expect(await page.locator('#mu-up-audio').evaluate((i) => i.multiple)).toBe(true);
  expect(await page.locator('#mu-up-cover').evaluate((i) => i.multiple)).toBe(true);
  await page.locator('#mu-up-go').click();
  await expect(page.locator('#mu-up-msg')).toHaveText('至少选一个音频文件。');
  /* 新建专辑：专辑名、专辑歌手 · 年份出来；封面单选 */
  await page.locator('#mu-up-album').selectOption('new');
  await expect(page.locator('#mu-up-aname')).toBeVisible();
  await expect(page.locator('#mu-up-artist-l')).toHaveText('专辑歌手');
  expect(await page.locator('#mu-up-cover').evaluate((i) => i.multiple)).toBe(false);
  await page.locator('#mu-up-go').click();
  await expect(page.locator('#mu-up-msg')).toHaveText('填一下新专辑名。');
  /* 已有专辑：封面跟专辑走（变灰） */
  await page.locator('#mu-up-album').selectOption('1');
  await expect(page.locator('#mu-up-cover')).toBeDisabled();
  await expect(page.locator('#mu-up-cover-name')).toHaveText('划进专辑后用专辑封面');
  /* 重新打开回到单首 */
  await page.locator('#mu-up-x').click();
  await page.locator('#mu-upload').click();
  await expect(page.locator('#mu-up-kind [data-kind="one"]')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#mu-up-album')).toHaveValue('0');
});

test('上传一首（不划入专辑）：album.add kind=single、曲序 1、曲名 = 填的歌名（先填了就不被文件名覆盖）；歌手 + 歌词一个 track.edit；传完落在单曲分段', async ({ page }) => {
  const calls = await mockMusic(page, [ALBUM]);
  await page.goto('/music/zh/');
  await expect(page.locator('#mu-seg')).toBeHidden();
  await page.locator('#mu-upload').click();
  await page.locator('#mu-up-name').fill('A Case of You');
  await page.locator('#mu-up-artist').fill('Joni Mitchell');
  await page.locator('#mu-up-audio').setInputFiles([{ name: '07 - case.wav', mimeType: 'audio/wav', buffer: WAV }]);
  await expect(page.locator('#mu-up-audio-name')).toHaveText('07 - case.wav');
  await page.locator('#mu-up-lrc').setInputFiles([{ name: 'whatever.lrc', mimeType: 'text/plain', buffer: Buffer.from('[00:01.00]Just before our love got lost') }]);
  await page.locator('#mu-up-go').click();
  await expect(page.locator('#mu-up-wrap')).toHaveJSProperty('open', false, { timeout: 30000 });
  expect(calls.find((c) => c.op === 'album.add')).toMatchObject({ kind: 'single', title: 'A Case of You', artist: 'Joni Mitchell' });
  expect(calls.filter((c) => c.upload === 'track').map((u) => [u.album, u.no, u.title])).toEqual([[90, 1, 'A Case of You']]);
  expect(calls.filter((c) => c.op === 'track.edit')).toEqual([{ op: 'track.edit', id: 900, artist: 'Joni Mitchell', lrc: '[00:01.00]Just before our love got lost' }]);
  await expect(page.locator('#mu-seg')).toBeVisible();
  await expect(page.locator('#mu-seg [data-sec="single"]')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#mu-singles .mu-single-tx b')).toHaveText(['A Case of You']);
});

test('音乐页分段：两边都有才显示；单曲列表（小封面 · 歌名 · 歌手 · 时长）；点一行 = 交给播放器（?album=<单曲>&t=0），播放器副标题只显示歌手、单曲区当播放列表放完接下一首（按需签），到尾停；本页不签令牌', async ({ page }) => {
  const calls = await mockMusic(page, [ALBUM, ...SINGLES]);
  /* 加载时的握手到点是页面按 Date.now() 算的（HANDOFF_WAIT_MS = 300）：装假时钟（照常走），点之前直接拨过去 */
  await page.clock.install();
  await page.goto('/music/zh/');
  await expect(page.locator('#mu-seg')).toBeVisible();
  await expect(page.locator('#mu-seg [data-sec]')).toHaveText(['专辑', '单曲']);
  await expect(page.locator('#mu-seg [data-sec="album"]')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.mu-cover')).toHaveCount(1);
  await expect(page.locator('#mu-singles')).toBeHidden();
  await page.locator('#mu-seg [data-sec="single"]').click();
  await expect(page.locator('#mu-covers')).toBeHidden();
  await expect(page.locator('.mu-head')).toBeHidden();
  await expect(page.locator('#mu-singles')).toBeVisible();
  await expect(page.locator('#mu-singles .mu-single-tx b')).toHaveText(['River', '晴天', 'Both Sides Now']);
  await expect(page.locator('#mu-singles .mu-single-tx i')).toHaveText(['Joni Mitchell', '周杰伦', 'Joni Mitchell']);
  await expect(page.locator('#mu-singles .mu-track-dur')).toHaveText(['4:00', '4:29', '4:31']);
  await expect(page.locator('#mu-singles .mu-single-im img')).toHaveCount(1);
  expect(plays(calls)).toEqual([]);
  /* 点第二行：开播放器 ?album=32&t=0，播放器只签它。
     打磨 6.3：先等加载时的握手到点（HANDOFF_WAIT_MS = 300）——再快的点击要等回答、晚开窗，Chromium 不让新窗口自动播放，这一条要它自己接下一首。
     时钟拨过 300ms：点的时候 Date.now() - helloAt 已到点，同步开窗 */
  await page.clock.fastForward(300);
  const [pl] = await Promise.all([page.context().waitForEvent('page'), page.locator('#mu-singles [data-s="1"]').click()]);
  await pl.waitForURL(/\/music\/zh\/player\/\?album=32&t=0$/);
  await expect.poll(() => plays(calls)).toEqual([32]);
  await expect(pl.locator('#mp-title')).toHaveText('晴天');
  await expect(pl.locator('#mp-artist')).toHaveText('周杰伦');
  await expect(pl.locator('#mp-album')).toHaveText('');
  /* 1 秒的音频放完接下一首（这时才签第三首）；第三首放完停（不回头） */
  await expect.poll(() => plays(calls), { timeout: 10000 }).toEqual([32, 33]);
  await expect(pl.locator('#mp-title')).toHaveText('Both Sides Now');
  await expect(pl.locator('#mp-toggle')).not.toHaveClass(/is-playing/, { timeout: 10000 });
  expect(plays(calls)).toEqual([32, 33]);
  /* 回到专辑分段点第 1 首：播放器开着 → 收 remote-cmd play 换到专辑，副标题「专辑名 · 歌手」；不再开第二个窗口 */
  await page.locator('#mu-seg [data-sec="album"]').click();
  await expect(page.locator('#mu-singles')).toBeHidden();
  let more = 0;
  page.context().on('page', () => { more++; });
  await page.locator('#mu-tracks [data-t="0"]').click();
  await expect.poll(() => plays(calls)).toEqual([32, 33, 1]);
  await expect(pl.locator('#mp-title')).toHaveText('All I Want');
  await expect(pl.locator('#mp-album')).toHaveText('Blue');
  expect(more).toBe(0);
  await expect(page.locator('#mu-player, #mu-audio, audio')).toHaveCount(0);
});

test('音乐页：只有单曲 → 不显示分段，直接是单曲列表；点一行开播放器、从这首放、副标题只显示歌手', async ({ page }) => {
  const calls = await mockMusic(page, SINGLES);
  await page.goto('/music/zh/');
  await expect(page.locator('#mu-singles')).toBeVisible();
  await expect(page.locator('#mu-seg')).toBeHidden();
  await expect(page.locator('#mu-covers')).toBeHidden();
  await expect(page.locator('#mu-empty')).toBeHidden();
  const [pl] = await Promise.all([page.context().waitForEvent('page'), page.locator('#mu-singles [data-s="0"]').click()]);
  await pl.waitForURL(/\/music\/zh\/player\/\?album=31&t=0$/);
  await expect.poll(() => plays(calls)).toEqual([31]);
  await expect(pl.locator('#mp-artist')).toHaveText('Joni Mitchell');
  await expect(pl.locator('#mp-album')).toHaveText('');
});

test('弹出播放器（打磨 6.4）：没有专辑列表 / 曲目表；?album=<单曲> 停在单曲组里它那一首，队列 = 全部单曲、正在放的高亮；单曲在播时副标题只显示歌手（#mp-album 空）；下一首接下一条单曲', async ({ page }) => {
  const calls = await mockMusic(page, [ALBUM, ...SINGLES]);
  await page.goto('/music/zh/player/?album=31');
  await expect(page.locator('#mp-app')).toBeVisible();
  await expect(page.locator('#mp-albums, #mp-albums-btn, #mp-tracks')).toHaveCount(0);
  await expect(page.locator('#mp-title')).toHaveText('River');
  await page.locator('#mp-toggle').click();
  await expect.poll(() => plays(calls)).toEqual([31]);
  await expect(page.locator('#mp-title')).toHaveText('River');
  await expect(page.locator('#mp-artist')).toHaveText('Joni Mitchell');
  await expect(page.locator('#mp-album')).toHaveText('');
  await page.locator('#mp-queue-btn').click();
  await expect(page.locator('#mp-q-list .mp-qtx b')).toHaveText(['River', '晴天', 'Both Sides Now']);
  await expect(page.locator('#mp-q-list .mp-q.on b')).toHaveText('River');
  await page.locator('#mp-q-x').click();
  await expect(page.locator('#mp-queue')).toHaveAttribute('data-state', 'closed');
  await page.locator('#mp-next').click();
  await expect.poll(() => plays(calls)).toEqual([31, 32]);
  await expect(page.locator('#mp-artist')).toHaveText('周杰伦');
  await expect(page.locator('#mp-album')).toHaveText('');
  /* 专辑：副标题照旧带专辑名 */
  await page.goto('/music/zh/player/?album=1&t=0');
  await expect(page.locator('#mp-album')).toHaveText('Blue');
  await page.goto('/music/zh/player/?album=32');
  await expect(page.locator('#mp-title')).toHaveText('晴天');
});

test('删除单曲：每行删除键（仅能写）；先弹悬浮确认卡片（不从底部升起），取消不删；确认 → track.del（删曲目那一档，M3 Gray 审 2；后端连单曲记录和封面一起删）、列表刷新、提示「已删除」；删除键不交给播放器；删光后分段隐藏回到专辑', async ({ page }) => {
  const calls = await mockMusic(page, [ALBUM, ...SINGLES]);
  await page.goto('/music/zh/');
  await page.locator('#mu-seg [data-sec="single"]').click();
  await expect(page.locator('#mu-singles .mu-single-del')).toHaveCount(3);
  await expect(page.locator('#mu-singles .mu-single-del').nth(1)).toHaveAttribute('aria-label', '删除单曲「晴天」');
  let popups = 0;
  page.context().on('page', () => { popups++; });
  /* 删除键不触发播放（不开播放器、不跳走） */
  await page.locator('#mu-singles [data-del="32"]').click();
  const dlg = page.locator('#mu-del-wrap');
  await expect(dlg).toHaveJSProperty('open', true);
  await expect(dlg).toHaveClass(/sgx-qp/);
  await expect(dlg).toHaveClass(/sgx-up/);
  await expect(page.locator('#mu-del-msg')).toHaveText('确定删除单曲「晴天」（连同音频文件）吗？单曲记录和它的封面也会一起删除。');
  expect(popups).toBe(0);
  expect(new URL(page.url()).pathname).toBe('/music/zh/');
  /* 悬浮卡片：贴近顶部、四周留白，不是贴底的底部弹层 */
  const vp = page.viewportSize();
  await expect(dlg.locator('.sgx-qp-sheet')).toHaveCSS('opacity', '1');
  const box = await dlg.locator('.sgx-qp-sheet').boundingBox();
  expect(box.y).toBeLessThan(vp.height / 2);
  expect(box.y + box.height).toBeLessThan(vp.height - 40);
  expect(box.x).toBeGreaterThan(0);
  /* 取消：不删 */
  await page.locator('#mu-del-cancel').click();
  await expect(dlg).toHaveJSProperty('open', false);
  expect(calls.filter((c) => c.op === 'album.del' || c.op === 'track.del')).toEqual([]);
  await expect(page.locator('#mu-singles .mu-single-tx b')).toHaveText(['River', '晴天', 'Both Sides Now']);
  /* 确认：删晴天 */
  await page.locator('#mu-singles [data-del="32"]').click();
  await page.locator('#mu-del-ok').click();
  await expect(dlg).toHaveJSProperty('open', false);
  expect(calls.filter((c) => c.op === 'album.del' || c.op === 'track.del')).toEqual([{ op: 'track.del', id: 42 }]);
  await expect(page.locator('#mu-singles .mu-single-tx b')).toHaveText(['River', 'Both Sides Now']);
  await expect(page.locator('#bk-toast')).toHaveText('已删除');
  await page.locator('#mu-singles [data-del="31"]').click();
  await page.locator('#mu-del-ok').click();
  await expect(page.locator('#mu-singles .mu-single-tx b')).toHaveText(['Both Sides Now']);
  /* 删光：单曲区空了 → 分段隐藏，回到专辑 */
  await page.locator('#mu-singles [data-del="33"]').click();
  await page.locator('#mu-del-ok').click();
  await expect(page.locator('#mu-seg')).toBeHidden();
  await expect(page.locator('#mu-singles')).toBeHidden();
  await expect(page.locator('.mu-cover')).toHaveCount(1);
  await expect(page.locator('#mu-album-title')).toHaveText('Blue');
  expect(calls.filter((c) => c.op === 'track.del').map((c) => c.id)).toEqual([42, 41, 43]);
  expect(calls.filter((c) => c.op === 'album.del')).toEqual([], '不走 album.del（root + 票）');
  expect(plays(calls)).toEqual([]);
  expect(popups).toBe(0);
});

test('删除单曲：没有写权限（canManage=false）不画删除键', async ({ page }) => {
  await mockMusic(page, SINGLES, { canManage: false });
  await page.goto('/music/zh/');
  await expect(page.locator('#mu-singles .mu-single')).toHaveCount(3);
  await expect(page.locator('#mu-singles .mu-single-del')).toHaveCount(0);
});

test('播放器总时长：音频元数据到之前显示曲目已知时长（4:29），到了换真实 duration（夹具 1 秒 → 0:01）；音乐页本身没有播放条', async ({ page }) => {
  await mockMusic(page, [ALBUM, ...SINGLES]);
  await page.goto('/music/zh/');
  await expect(page.locator('#mu-dur, #mu-time, #mu-player')).toHaveCount(0);
  /* 先扣住音频流：元数据到不了 */
  let release;
  const gate = new Promise((r) => { release = r; });
  await page.context().unroute('**/api/music-stream**');
  await page.context().route('**/api/music-stream**', async (r) => { await gate; await r.fulfill({ status: 200, headers: { 'Content-Type': 'audio/wav', 'Accept-Ranges': 'bytes', 'Content-Length': String(WAV.length) }, body: WAV }); });
  await page.goto('/music/zh/player/?album=32');
  await expect(page.locator('#mp-title')).toHaveText('晴天');
  await page.locator('#mp-toggle').click();
  await expect(page.locator('#mp-dur')).toHaveText('4:29');
  release();
  await expect(page.locator('#mp-dur')).toHaveText('0:01');
});
