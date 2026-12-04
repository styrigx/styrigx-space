/**
 * @fileoverview account 的错误码登记表（SGX-API-001 §4.6–§4.8；ADR-0009）：`ERRORS = { '<码>': <HTTP 状态> }`。
 * 本 Worker 返回的错误码都在这里；lib/http.js fail() 按它查状态码，调用方不传状态码。
 * common.* 与其他模块的登记表逐条一致（space/scripts/check/check-error-codes.mjs 核对），这一组不许单独改。
 * 业务码挂在 account.* 下；代理订阅管理（http/proxy.js 转 ProxyAdmin）的业务失败挂在 proxy.* 下。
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

  /* 凭据与 challenge */
  'account.bad_credentials': 401, /* 密码 / 通行密钥不对（防枚举：用户不存在也是它） */
  'account.challenge_expired': 403, /* challenge 不存在、过期或用过了 */
  'account.passkey_unverified': 403, /* 通行密钥签名没过（passkey add） */
  /* 身份命令（/api/identity） */
  'account.permission_denied': 403, /* 档不够（detail.need：要哪一档） */
  'account.exit_first': 409, /* 普通用户态不能 su 到另一个普通用户，先 exit */
  'account.already_root': 409,
  'account.identity_mismatch': 409, /* 凭据命令带的身份（as）和服务端认定的对不上（root 层失效），不执行；detail.user、detail.lapsed */
  'account.must_change_password': 403, /* 一次性密码首登：带 new_password 再来一次 */
  'account.weak_password': 400, /* 新密码不合格（≥ 8 位、不等于用户名 / 旧密码） */
  'account.root_credentials': 403, /* sudo / passwd <名> 不能动 root 的凭据，只能在 su root 或救援会话里 passwd */
  'account.bad_target': 400, /* passwd 的目标不是自己 */
  /* 用户管理（useradd / userdel / usermod / passwd <名>） */
  'account.bad_name': 400,
  'account.bad_expiry': 400,
  'account.temporary_user': 400, /* 临时用户不能进 wheel / sudoers / 写组 */
  'account.bad_group': 400, /* detail.group */
  'account.user_exists': 409,
  'account.protected_user': 403, /* 不能动 root、styrigx（detail.target） */
  'account.last_member': 409, /* 减掉最后一个 wheel / sudoers 成员：带 force 再来一次（detail.group） */
  /* 设备会话 */
  'account.current_device': 400, /* 不能踢出本会话所在的设备 */
  'account.sudo_unsupported': 400, /* sudo-grant 的目标接口没标 sudoTicket */
  /* 代理订阅管理（ProxyAdmin 的业务失败） */
  'proxy.conflict': 409, /* 改名的新名已存在；映射词已是丢弃词或映射词（detail.as、detail.flag） */
  'proxy.rejected': 400, /* ProxyAdmin 的其余业务拒绝（拉取失败、格式不对、超上限、公钥不收…）：detail.reason = ProxyAdmin 的原因词，A5 再逐条登记 */
});
