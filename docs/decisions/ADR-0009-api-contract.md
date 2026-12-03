# ADR-0009：API 契约——一张词表、统一信封、带命名空间的错误码，三种调用形态定名 GUI / CLI / API

| 项 | 值 |
|---|---|
| 状态 | 已采纳（分批实施，进度见 SGX-API-001 第 11 节） |
| 日期 | 2026-12-03 |
| 决策者 | Sloan Gray |
| 关联 | space-tasks「2026-12-03 API 契约设计稿」（定稿，2026-12-03 20:47）；「2026-12-02 Space 交互双轨与主页构思草稿」v0.30 §5.2、§5.3、§5.4；ADR-0006（身份命令语义）、ADR-0008（分层与术语）；SGX-API-001、SGX-API-002、SGX-SPEC-004 |

## 1. 背景

1.1 各模块的接口各写各的：成功外形有平铺字段、有直接回对象、proxy 出错回纯文本；`json()` 的参数顺序 account、janus、ai 是 `(status, body)`，atlas 是 `(body, status)`。

1.2 错误码没有命名空间，大小写与连字符混用；同一个 `not-found` 散在 atlas 五个产品和 account 里，`server` 同时对应 500 和 503；网关的登记表 `ERROR_CODES` 只管 janus 和 account，atlas 的码都没登记；有拼接出来的码。

1.3 路径写法不统一：资源名、单数、产品名当前缀（`music-cover`）、按权限分子路径（`admin/`、`private/`）并存；RPC 方法名有动词、有 CLI 命令原样（`mapLs`）、有名词。没有统一的分页、排序、时间和 ID 约定。

1.4 两种入口（经网关的 `/api/*`、直达 atlas 的 `/<产品>/api/*`）的 401、403 码值碰巧对得上，但两边各自写死，没有检查保证。

## 2. 决定

2.1 一份规范 SGX-API-001（`docs/architecture/api-contract.md`）加一张词表 SGX-API-002（`docs/architecture/api-vocabulary.md`）。统一契约，不统一代码：各模块各留一份 `lib/http.js` 与 `errors.js`，靠检查脚本与契约测试保证一致。

2.2 信封：成功 `{ ok: true, data, page? }`，失败 `{ ok: false, error: { code, detail? } }`；文件、流、SSE、订阅文件不套信封，但出错一律回信封。

2.3 错误码 `<ns>.<snake_case>`，ns 是词表的域或 `common`；一码一状态；不拼接码。

2.4 分页用游标（`limit` 默认 50、上限 200，`cursor`），不提供 `total`；时间存 UTC 毫秒、输出 ISO 8601，日期字段以 `_on` 结尾；对外 ID 一律字符串，新表用 UUID；JSON 字段 snake_case。

2.5 路径 `/<站>/api/<资源>[/<id>][/<动作>]`，路径里不带版本、不做兼容层。权限不进路径：`admin/`、`private/` 子路径取消，档位只由访问表与组权限裁决（Gray 2026-12-03 20:40）。

2.6 **三种调用形态定名 GUI / CLI / API**（Gray 2026-12-03 20:43）：在终端里敲命令的那一形态叫 **CLI**，「终端」留作那个窗口（UI 组件）的名字，界面文案照旧叫终端；机器直接调接口的形态叫 **API**，token 是它的凭证。

2.7 Linux 式身份命令（`su`、`sudo`、`passwd`、`useradd`、`usermod`、`userdel`、`who`、`whoami`、`groups`、`exit`、`idle`、`lock`、`passkey`、`rescue`）保留，登记为 `account` 域的保留命令族，语义以 ADR-0006 为准；只是名字不照「资源 + 动作」文法，信封与错误码照新契约（Gray 2026-12-03 20:40）。

2.8 现有错误码全部按批次收拢登记（Gray 2026-12-03）。

2.9 API 形态的 token 只定规范（SGX-API-001 第 9 节），实现另起一稿。

## 3. 后果

3.1 实施分 A0–A7：A0 只加文档、两个只报告的检查脚本（`check-error-codes.mjs`、`check-api-vocab.mjs`）和 GUI 文案表骨架，不改接口；A1–A6 每个模块一个 PR（atlas 按产品五个），服务端、GUI、CLI、测试同 PR 改、同一次部署上线；A7 把检查改为拦截，删掉 `tests/workers/janus/error-codes.test.mjs`。

3.2 每个批次上线时 Workers 与 Pages 在同一条流水线里先后部署，中间有几十秒新旧不一致；单人站接受，不做灰度。

3.3 SGX-SPEC-004 路由盘点随 A1–A6 的新路径重排。

## 4. 不做的事

- 不把三处「公开还是要登录」（网关 `ROUTE_ACCESS`、atlas 各产品访问表、proxy 令牌）收拢到 account，只要求它们回同样的码。
- 不抽共享的 `lib/http.js`。
- 不在路径里加版本号，不做兼容层与灰度。
- 不改 proxy 订阅文件的格式（给第三方客户端读的文件，不是本站契约）。
