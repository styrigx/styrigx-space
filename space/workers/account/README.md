# space/workers/account/：账号 Worker styrigx-account

> 范围：本 Worker 现在的职责、入口、路由、绑定、钥匙、数据与部署；v6 身份的设计见 `docs/decisions/ADR-0006-identity-v6.md`，路由档盘点见 `docs/architecture/v6-route-inventory.md`，骨架见 `../README.md`。
> 依据：`wrangler.toml`；`src/index.js`、`src/rpc/*.js`、`src/gate.js`、`src/router.js`、`src/secrets.js`、`src/access/route-access.js`、`src/access/groups.js`、`src/lib/http.js`、`src/errors.js`；deploy.yml 的 deploy-account-worker。
> 对账：2026-12-13（v6.5 权限设计稿 v6.5.4，`fix/styrigx-book-manage`：迁移 0014 补 styrigx 的 book-manage）

## 职责

全站唯一的身份签发者：v6 用户、组、密码、通行密钥、会话与身份栈（su / sudo / exit / idle / lock）、救援钥匙、身份审计；用户名下的数据（头像、个人资料、设置云同步）；代理订阅管理的转发；邮件提醒。站点核心 styrigx-janus 里没有任何身份判断代码，只问本 Worker。

- 权限判断只有一处：`src/access/groups.js` 的 `permits(identity, level, { rescue })`；每条路由要哪一档在 `src/access/route-access.js`（public / user / 组名 / root，未列入一律拒）。
- 身份命令都走 `POST /api/identity`（`src/http/identity.js`），每个 action 一档；sudo 借 root 执行账号 Worker 内的接口（`src/http/sudo-route.js`）或给 atlas 发一次性票（`src/identity/sudo-ticket.js`）。
- 身份审计 `account_user_audit`（`src/users/audit.js`，90 天，只记命令字和非秘密参数）；每条审计写完后判一次要不要发邮件提醒（`src/alert/alert.js` `alertForAudit`）。
- 不 import 站点核心或任何别的 Worker（`space/scripts/check/check-layers.mjs` 规则 14）。

## 入口

| 导出 | 文件 | 做什么 | 调用方 |
|---|---|---|---|
| `default` | `src/handler.js` | 默认 fetch 一律 404 | 无（没有公开路由） |
| `AccountService` | `src/rpc/account-service.js` | `fetch`：`gate.js`（最小门：不在 `PUBLIC_API` 又没有够档的 v6 身份 → 401）→ `router.js` | styrigx-janus（`ACCOUNT`） |
| `AccountVerifier` | `src/rpc/account-verifier.js` | `admit`（v6 会话能不能走这条路由）、`admitSudoTickets`（核销一次性 sudo 票）、`createAudits`（root 特权操作留痕）、`listAudits`（状态页审计卡） | styrigx-janus（`ACCOUNT_VERIFIER`；atlas 经站点核心的 `JanusVerifier` 转来） |
| `AccountJanitor` | `src/rpc/account-janitor.js` | `deleteExpiredUsers(at)`：到期满 30 天的用户自动删除（永不删 root / styrigx）；`ping()` 给巡检 | styrigx-status（`JOB_ACCOUNT`，03:41 CST） |
| `AccountAlert` | `src/rpc/account-alert.js` | `notify({ kind, fields })`、`notifySummary()`：邮件提醒（`src/alert/alert.js`） | styrigx-status（`ALERT`） |

## 路由

无。`wrangler.toml` 没有 `[[routes]]`（`[env.preview]` 只写 `routes = []`），`workers_dev = false`、`preview_urls = false`；`space/scripts/check/check-worker-routes.mjs` 核对 0 条。请求只经站点核心转发表（`space/workers/janus/src/router.js` `FORWARDING`）进 `AccountService`：

| 接口（`src/router.js` `API_ROUTES`；`:名` 是一段路径参数） | 处理 |
|---|---|
| `POST /api/identity` | `http/identity.js`：身份命令（whoami、su、sudo、exit、idle、lock、passwd、passkey-*、groups、who、useradd、userdel、usermod、passwd-user、rescue 等） |
| `GET /api/devices`、`POST /api/devices/:id/revoke`、`POST /api/devices/revoke` | `http/devices.js`：设备会话列表、踢出第 n 台、踢出自己的其他会话 |
| `/proxy/api/sources[/:name[/upload\|refresh\|nodes]]`、`/proxy/api/maps[/:word]`、`/proxy/api/token[/rotate]`、`/proxy/api/key`、`/proxy/api/fp` | `http/proxy.js`：代理订阅管理（终端 `sub`），本 Worker 做门卫（root），转 `PROXY` |
| `PUT`、`DELETE /api/avatar` | `http/avatar.js`：上传 / 删除头像 |
| `GET`、`PUT /api/profile` | `http/profile.js`：站点名片（GET 公开） |
| `GET`、`PUT /api/prefs` | `http/prefs.js`：设置云同步 |
| `GET /api/console` | `http/console.js`：控制台入口资格（`console` 档，回 204、不带数据；网关 /admin 守卫的 ADMIN_PROBE） |
| `/avatar/<尺寸>.webp` | `http/avatar-file.js`：头像文件（公开） |

响应外形（SGX-API-001 §4，API 契约 A2）：JSON 一律套信封——成功 `{ ok: true, data }`，失败 `{ ok: false, error: { code, detail? } }`，经 `src/lib/http.js` 的 `ok` / `fail` 写；错误码登记在 `src/errors.js`（`common.*` 与 janus 一致，业务码 `account.*`，代理订阅管理的 `proxy.*`），`fail` 按它查状态码，429 / 503 带 `Retry-After`。ProxyAdmin 回的 `error` 就是登记码（`proxy.*` / `common.*`，与 styrigx-proxy 的 `src/errors.js` 同一组），其余字段原样进 `detail`。头像文件不套信封。

## 绑定

| 类型 | 名字 | 指向 |
|---|---|---|
| D1 | `D1_ACCOUNT` | `styrigx-account` |
| KV | `KV_PROFILE` | `styrigx-account`（只放公开数据：头像 `avatar:*`、个人资料 `profile`） |
| 服务 | `PROXY` | styrigx-proxy / `ProxyAdmin` |
| 发信 | `EMAIL` | `send_email`：只能从 `alerts@styrigx.com` 发给 `styrigx@gmail.com` |
| Secrets Store | `SGX_ACCOUNT_PASSWORD_PEPPER`、`SGX_ACCOUNT_RESCUE_KEY` | 见「钥匙」 |
| 变量 | `SGX_RP_ID`、`SGX_ORIGIN` | 值见 `wrangler.toml` `[vars]`；`SGX_RP_ID`、`SGX_ORIGIN` 改了所有通行密钥失效 |

## 钥匙

Secrets Store（`src/secrets.js` 换成字符串，60 秒缓存）：

| 名字 | 用途 |
|---|---|
| `SGX_ACCOUNT_PASSWORD_PEPPER` | 用户密码哈希的 pepper，本 Worker 独占 |
| `SGX_ACCOUNT_RESCUE_KEY` | 救援钥匙：`POST /api/identity { action:'rescue', key }` 只读比对，通过签 15 分钟一次性 root 救援会话；Gray 在 dashboard 设值 / 换值，代码不写不删 |

## 数据与迁移

D1 `styrigx-account`，一个绑定 `D1_ACCOUNT`（`src/lib/db.js`）；表只由迁移建，代码不建表。迁移账本在 `migrations/`（见 `migrations/README.md`），`0001`–`0014`。预览环境的 D1 与站点核心共用同一个测试库。

### 现状表

| 表 | 用途 |
|---|---|
| `account_users` | 用户（uid、用户名、期限、epoch） |
| `account_user_groups` | 用户所在组（组只在代码里，`src/access/groups.js`） |
| `account_group_switches` | 权限变量的值（`grp, name, value`；定义在 `src/access/switch-defs.js`，读写在 `src/access/switches.js`；迁移 0015 建表并写 15 个默认值，v6.5.5 第 36 条） |
| `account_user_password` | 用户密码记录（含 `pepper_id`） |
| `account_user_passkey` | 用户通行密钥 |
| `account_sessions` | v6 会话 |
| `account_session_stack` | 身份栈（root 层） |
| `account_user_audit` | 身份审计（90 天） |
| `account_recovery_key` | 救援钥匙指纹（`src/rescue/rescue.js`，永久保留） |
| `account_sudo_tickets` | 一次性 sudo 票（`src/identity/sudo-ticket.js`，60 秒） |
| `account_challenge` | WebAuthn challenge（`src/lib/webauthn.js`） |
| `account_attempt_limit` | 输错计数与冷却（`src/lib/attempt-limit.js`） |
| `account_alert_state` | 邮件提醒去重与单日上限（`src/alert/alert.js`） |
| `settings_sync` | 设置云同步（`src/http/prefs.js`） |
| `attempt_limit` | 账号不读写；空库由 `0003` 建出，预览库里是站点核心的现行表，线上 `styrigx-account` 没有 |
| `audit` | 同上 |

## 部署

deploy.yml 的 `deploy-account-worker`（needs `deploy-ai-worker`、`deploy-status-worker`、`deploy-proxy-worker`，先于站点核心）：`wrangler d1 migrations apply styrigx-account --remote`，记录线上版本，部署，部署后核对线上版本，冒烟（伪造的身份头碰不到账号接口）；失败自动回滚到记录的版本。回滚下限见 `space/scripts/deploy/deploy-rollback-floor.json`。预览不部署单独的 Worker：`[env.preview]` 只登记测试资源，预览里的账号代码由 `tests/space/e2e/helpers/preview-worker.js` 在进程内跑。
