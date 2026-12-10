/**
 * @fileoverview styrigx-atlas 的错误码登记表（SGX-API-001 §4.6、§4.8；ADR-0009）：`ERRORS = { '<码>': <HTTP 状态> }`。
 * atlas 是五个产品域（book、curio、daymark、games、music）的宿主，一张表登记全部；业务码挂在各自的产品域下（`book.*`…），
 * 请求层公共的挂 `common.*`。src/common/http.js 的 fail() 按它查状态码，调用方不传状态码。
 * common.* 与其他模块的登记表逐条一致（space/scripts/check/check-error-codes.mjs 核对），这一组不许单独改。
 * API 契约 A4 按产品分批：book、curio、daymark、music、games 都已登记。
 * 新码先登记再用，GUI 文案表（space/web/data/common/frame/i18n/<语言>.yaml 的 errors 节）同 PR 补中英两份。
 * 叶子模块：不 import 任何东西。
 */
export const ERRORS = Object.freeze({
  /* 请求本身 */
  'common.bad_request': 400,
  'common.bad_params': 400,
  'common.bad_json': 400,
  'common.origin_denied': 403,
  'common.not_found': 404,
  'common.method_not_allowed': 405,
  'common.too_large': 413,
  'common.unsupported_type': 415,
  /* 鉴权 */
  'common.unauthorized': 401,
  'common.forbidden': 403,
  /* 限流与服务端 */
  'common.rate_limited': 429,
  'common.busy': 429,
  'common.internal': 500,
  'common.upstream': 502,
  'common.unavailable': 503,

  /* book（书库，A4 book） */
  'book.exists': 409,               // 同一个 sha256 的书已在库里（detail.id、detail.title）
  'book.range_not_satisfiable': 416, // 书文件 / 封面的 Range 越界（detail.size）
  'book.storage_unavailable': 503,  // 没绑 R2_BOOKS：上传 / 写入类接口用不了
  'book.storage_error': 500,        // R2 写分片出错（上传已中止）
  'book.bad_file_magic': 400,       // 第 1 片的文件头不是声明的格式（detail.bytes；上传已中止）
  'book.empty_part': 400,           // 分片 body 为空（会话保留，可重传这一片）
  'book.complete_failed': 400,      // R2 合并分片失败（分片清单对不上；上传已中止）
  'book.upload_not_found': 404,     // 上传会话不存在（不是本站开的、已完成 / 已取消）
  'book.upload_expired': 410,       // 上传会话超过 2 小时

  /* curio（奇趣，A4 curio） */
  'curio.category_not_empty': 409,  // 分类里还有收藏，不能删
  'curio.order_mismatch': 409,      // reorder 的 ids 和现有的对不上（多了、少了、不在这个分类）
  'curio.limit_reached': 409,       // 超出上限（分类 200、收藏 5000；导入超出时一条都不写）
  'curio.duplicate_url': 409,       // 这个网址已经收藏过（detail.id）
  'curio.not_bookmarks': 400,       // 导入的不是浏览器书签文件
  'curio.import_empty': 400,        // 书签文件里一条网址都没有
  'curio.backup_failed': 503,       // 导入原文存不进 R2（整个不导入）
  'curio.preview_failed': 502,      // 抓不到网页信息（detail.reason：blocked、timeout、fetch、too_many_redirects、http_<状态>）

  /* daymark（日刻，A4 daymark） */
  'daymark.quote_hidden': 409,      // 对外不可见的句子不能设为今日
  'daymark.limit_reached': 409,     // 超出上限（句子 20000、专题 200）
  'daymark.order_mismatch': 409,    // reorder 的 ids 和现有专题对不上（多了、少了）

  /* music（音乐，A4 music） */
  'music.limit_reached': 409,       // 超出上限（detail.limit：albums 专辑 100、singles 单曲 500、tracks 一张专辑 200 首、single 单曲已有 1 首）
  'music.single_has_tracks': 409,   // 专辑改成单曲时曲目多于 1 首
  'music.artist_exists': 409,       // 改名撞上已有的歌手（同名只能合并）
  'music.artist_has_works': 409,    // 歌手名下还有专辑或曲目，不能删（只能合并）
  'music.token_invalid': 403,       // 播放令牌不对、过期，或曲目不属于令牌那张专辑（不分原因）
  'music.length_required': 411,     // 上传音频没带 Content-Length

  /* games（游戏，A4 games） */
  'games.limit_reached': 409,       // 超出上限（游戏 2000 个；detail.limit）
  'games.order_mismatch': 409,      // reorder 的 ids 和现有游戏对不上（多了、少了）
});
