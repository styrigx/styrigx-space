/**
 * Lighthouse CI 用的接口假数据（只给 tests/config/lhci-server.mjs，不进生产构建）。
 * 静态测试构建里没有 Worker，音乐 / 游戏页取接口会 404 进控制台（errors-in-console）；这里按线上接口的字段形状给几条数据。
 * 形状对齐：
 *   musicAlbums() / musicArtists() / musicMe() = GET /music/api/albums、/music/api/artists、/music/api/me（space/workers/atlas/src/music，API 契约 A4 music：信封 {ok, data, page}、字符串 id）
 *   games() / gamesMe() = GET /games/api/games、/games/api/me（space/workers/atlas/src/games，API 契约 A4 games：信封 {ok, data, page}、字符串 id）
 *   状态    = tests/fixtures/status-summary.cjs normal()（/api/status，lhci-server 直接引用）
 * 接口本身对不对靠单测和 e2e 验，不靠 lhci。
 */

function track(id, no, title, duration) {
  return { id: String(id), no, title, duration, artist: '测试歌手', artist_id: '1' };
}

function musicAlbums() {
  return {
    ok: true,
    data: [
      { id: '1', kind: 'album', title: '测试专辑一', artist: '测试歌手', artist_id: '1', year: 2024, cover: true,
        tracks: [track(1, 1, '第一首', 214), track(2, 2, '第二首', 248), track(3, 3, '第三首', 196)] },
      { id: '2', kind: 'album', title: '测试专辑二', artist: '测试歌手', artist_id: '1', year: 2025, cover: true,
        tracks: [track(4, 1, '第四首', 231), track(5, 2, '第五首', 263)] },
      { id: '3', kind: 'single', title: '测试单曲', artist: '另一位歌手', artist_id: '2', year: 0, cover: false,
        tracks: [{ id: '6', no: 1, title: '测试单曲', duration: 187, artist: '另一位歌手', artist_id: '2' }] },
    ],
    page: { next_cursor: null },
  };
}

function musicArtists() {
  return {
    ok: true,
    data: [
      { id: '1', name: '测试歌手', avatar: true, bio: '', style: '' },
      { id: '2', name: '另一位歌手', avatar: false, bio: '', style: '' },
    ],
    page: { next_cursor: null },
  };
}

function musicMe() {
  return { ok: true, data: { use: false, manage: false } };
}

function games() {
  return {
    ok: true,
    data: [
      { id: '1', title: '测试游戏一', platform: 'Switch', edition: '', status: 'done', rating: 5, review: '', cover: true, private: false },
      { id: '2', title: '测试游戏二', platform: 'PC', edition: '', status: 'playing', rating: 4, review: '', cover: true, private: false },
      { id: '3', title: '测试游戏三', platform: 'PS5', edition: '', status: 'want', rating: 0, review: '', cover: false, private: false },
    ],
    page: { next_cursor: null },
  };
}

function gamesMe() {
  return { ok: true, data: { use: false, manage: false } };
}

module.exports = { musicAlbums, musicArtists, musicMe, games, gamesMe };
