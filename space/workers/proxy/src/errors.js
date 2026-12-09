/**
 * @fileoverview styrigx-proxy 的错误码登记表（SGX-API-001 §4.6–§4.8；ADR-0009）：`ERRORS = { '<码>': <HTTP 状态> }`。
 * 本 Worker 返回的错误码都在这里：公网 /s/ 的信封（lib/http.js fail() 按它查状态码），和 RPC ProxyAdmin 回答里的 error
 * （account 门卫原样转成信封，account 的 src/errors.js 登记同一组 proxy.*）。
 * common.* 与其他模块的登记表逐条一致（space/scripts/check/check-error-codes.mjs 核对），这一组不许单独改。
 * 规则集路径（http/rules.js）的出错是上游原样透传的纯文本，不走这里。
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

  /* 代理订阅管理（ProxyAdmin） */
  'proxy.conflict': 409,          // 改名的新名已存在；源词已是丢弃词或映射词（as、flag）
  'proxy.limit_reached': 409,     // 来源 20、映射词 100、丢弃词 50 满了（limit）
  'proxy.key_invalid': 400,       // 不是 age X25519 公钥
  'proxy.key_unsupported': 400,   // 后量子公钥（age1pq1…）暂不支持
  'proxy.token_missing': 409,     // 还没有下载令牌（sub token reset）
  'proxy.token_unsealed': 409,    // 令牌只存了哈希，不能重印（sub token reset 换一个）
  'proxy.source_disabled': 409,   // 来源关着（sub update 前先 sub on）
  'proxy.fetch_failed': 502,      // 改机场链接时试拉失败，原链接保留（reason：fetch status size format empty too-many；kept、oldHost、host）
  'proxy.file_invalid': 400,      // 上传的文件抽不出节点（reason：format empty too-many）
});
