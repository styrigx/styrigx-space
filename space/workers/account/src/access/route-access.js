/**
 * v6 身份统一（P1）：全站路由访问表——每条路由要哪一档（access/groups.js ACCESS_LEVELS：public / 组名 / root；v6.5.4 第 28 条删 webmaster 档，v6.5.5 第 38 条删 user 档）。
 *
 * 规则：
 * 1. 只认表里逐条写出的「主机 + 方法 + 路径」；不在表里的接口一律拒绝（fail closed）。页面和静态文件（不在 /api/、/<子站>/api/ 下）
 *    一律 public，不进表（同 v5 S3：整站放开）。
 * 2. 路径参数写 `:名`，每个参数精确一段（不含 /、不为空）：proxy.styrigx.com 的 /s/:token/:source 与 /:rules 按主机单独认；
 *    主站上带参数的行（/avatar/:file、API 契约 A2 起的 /api/devices/:id/revoke、/proxy/api/sources/:name…，A4 book 起的 /book/api/books/:id…）逐段比对，
 *    字面段优先（/api/devices/revoke 不会被当成 :id）。（/s/:code 分享短链一段的那条 v6 P4 删除。）
 * 3. 一条路由下有多个 action / op 的（POST { action }），level 是进这个接口的最低一档；某个 action 要更高的档写在 actions 里，
 *    由接口在读完 body 后按同一张表判断（levelOf(method, path, { action })）。网关 admit 只看路由这一档。
 * 4. 删除两级（定稿 §十一、Muse 复盘 4）：单条内容删除（del: 'item'）归 manage 组；批量 / 结构删除（del: 'bulk'）只属 root。
 * 5. 原来要再验证（reauth / sudo -v / sudo root reauth，即 STEPUP 的继任者）的操作，v6 一律改成 sudo 每次重验 = root 档。
 * 6. retire：v6 割接后要删的旧入口（P3 / P4）；它们在 P1–P3 照旧按老规则跑（旧会话判定不变），这里写的是新会话的档。
 * 7. decided：盘点时拿不准、由 Gray 定稿的条目（2026-11-11；docs/architecture/v6-route-inventory.md「已定」汇总）。
 * 8. rescue：救援会话能走的路由（白名单）。一条路由有多个 action 时，rescueActions 列出救援能用的那几个（没列 = 整条都能用）；
 *    判断用 rescueOf(method, path, { action })，结果交给 permits 的 opts.rescue（P2，定稿 v4 §三 / §九）。
 * 9. webmaster 档已删（v6.5.4 第 28 条）：原来挂它的路由迁到组——站点设置（头像、资料、设置读写、设备列表）→ site-manage，
 *    AI 私密召回与切模型 → ai-manage，自己的通行密钥 → 本人（第 13 条）。root 仍由 permits 第 2 步放行。
 * 13. self / selfActions（v6.5.4 第 26 条「本人」；写法 Gray 2026-12-12 22:32 定，原 10.3 B2 / B5）：对自己会话、凭据的操作不是档。
 *    整条路由标 self: true，或多 action 的行列 selfActions；这些 action 的档写 public（不新增访问档），判断交给 permits 的 opts.self
 *    （救援 / root 两步之后：有已登录身份就放，访客拒）。用 selfOf(method, path, { action }) 查。表自检：self 的档必须是 public。
 * 14. console（v6.5.4 第 5b 条）：GET /api/console 是唯一一条 console 档的路由（ADMIN_PROBE 只问它）；表自检：console 档有且只有这一条。
 * 10. private / manage（组权限 v1.1 §七、§八；v6.5.5 第 30 条）：公开读接口里的私密行与 canManage 提示——GET 路由档是 public（谁都能读公开部分），
 *    actions.private 是能看私密行的那一档，actions.manage 是能管内容的那一档；v6.5.5 第 30 条起两者都 = `<产品>-manage`（私密行只认 manage 成员，
 *    原 `<产品>-use` 删除）。atlas 的公用 visibility() 读完路由后分别按 action 'private'、'manage' 问 admit（同一张表、同一个 permits），不自己比组。
 *    2c：POST /api/answers（A3 起；原 POST /api/ai）也挂 private——AI 回答召回私密条目、能切模型（GET /api/models 的 can_choose 问同一条）= ai-manage。
 * 15. switch（v6.5.5 第 32–36 条，权限变量）：行上写 switch: '<产品>.<变量>'（定义在 access/switch-defs.js：组、默认值、路由、父），档写 public；
 *    access/admit.js 读出变量的实际值（子 && 父，读不到 = 关）交给 permits 的 opts.switch：开 = 按档（谁都能用，私密行照样过滤），
 *    关 = 只有该变量所在 manage 组的成员（访客 404、从不出锁卡，第 31 条）。只管路由这一档，action（private / manage）不受变量影响。
 *    表自检：switch 行档是 public、不标救援 / 本人、变量的组就是本行产品的 manage 组，且这张表的 switch 行与 switch-defs.js 的 routes 一一对应。
 *
 * 12. product / kind（组权限 v1.1 §八「路由表写 product，组名由它推出」）：产品组的组名不再手写——行上写 product（access/groups.js PRODUCTS）
 *    和 kind，R() 推出组名（v6.5.5 第 29 条：kind 'use' 删除，ROUTE_KINDS 只剩 read、manage）：
 *    - kind 'read'（公开读、带私密行）：level = public，actions.private = actions.manage = `<产品>-manage`
 *    - kind 'manage'：level = `<产品>-manage`
 *    手写的 level / actions 仍可覆盖推导，覆盖处必须写 overrideWhy（表自检兜住）；只写 product 不写 kind 的行（public / root 档）不推导，
 *    只标明归哪个产品。推出来的仍是组名，permits() 看到的东西不变。
 *
 * 11. sudoTicket（D-3 a′，偏离稿 v3.12 第 9 节）：别的 Worker（atlas）上 root 档的接口，sudoers 经 POST /api/identity sudo-grant
 *    先在账号 Worker 验自己的凭据、领一次性票，再带 X-Sgx-Sudo 头发真请求（identity/sudo-ticket.js）。只有标了的行能发票，
 *    且这一档（带 action 的按 action）必须是 root；表自检兜住。
 *
 * 判断不在这里：这张表只回答「要哪一档」，够不够由 access/groups.js permits() 判断（全站唯一一处）。
 * 没有公开地址、只经服务绑定 / RPC 进来的入口不进表，列在 SERVICE_ONLY（盘点用）。
 *
 * 只 import access/groups.js 与 access/switch-defs.js（纯数据）。
 */
import { ACCESS_LEVELS, PRODUCTS, manageGroupOf } from './groups.js';
import { SWITCHES, SWITCH_BY_NAME } from './switch-defs.js';

/** 主站主机（网关、账号转发、子站接口 Worker 都在这里） */
export const MAIN_HOST = 'styrigx.com';
/** 代理订阅 / 规则集的主机（styrigx-proxy 的自定义域名，不经网关） */
export const PROXY_HOST = 'proxy.styrigx.com';

/**
 * @typedef {{ host?: string, method: string, path: string, level: string, worker: string, why: string,
 *   actions?: Readonly<Record<string, string>>, rescue?: boolean, rescueActions?: ReadonlyArray<string>, del?: 'item'|'bulk', retire?: string, decided?: string,
 *   sudoTicket?: boolean, product?: string, kind?: 'read'|'manage', overrideWhy?: string, self?: boolean, selfActions?: ReadonlyArray<string>, switch?: string }} RouteRule
 */

/** 路由行的 kind（第 12 条） */
export const ROUTE_KINDS = Object.freeze(['read', 'manage']);

/**
 * 按 product / kind 推出来的档（第 12 条）：{ level?, actions? }；没有 kind → {}。不认识的产品 / kind → 抛错（表写错 Worker 起不来）。
 * @param {{product?: string, kind?: string, method?: string, path?: string}} r
 * @returns {{level?: string, actions?: Record<string, string>}}
 */
export function derivedOf(r) {
  if (r.product === undefined && r.kind === undefined) return {};
  const where = (r.method || '') + ' ' + (r.path || '');
  if (typeof r.product !== 'string' || PRODUCTS.indexOf(r.product) === -1) throw new Error('route-access: bad product ' + r.product + ' for ' + where);
  if (r.kind === undefined) return {};
  if (ROUTE_KINDS.indexOf(r.kind) === -1) throw new Error('route-access: bad kind ' + r.kind + ' for ' + where);
  const manage = /** @type {string} */ (manageGroupOf(r.product));
  if (r.kind === 'manage') return { level: manage };
  /* v6.5.5 第 30 条：私密行只认 manage 成员（原 `<产品>-use`） */
  return { level: 'public', actions: { private: manage, manage } };
}

/**
 * 表行：补默认主机，按 product / kind 推组名（手写的 level / actions 覆盖推导），冻结。
 * 手写的值和推出来的不一样 → 必须有 overrideWhy（第 12 条）。
 * @param {Partial<RouteRule> & {method: string, path: string, worker: string, why: string}} r
 */
const R = (r) => {
  const d = derivedOf(r);
  const level = r.level !== undefined ? r.level : d.level;
  const actions = d.actions || r.actions ? Object.assign({}, d.actions || {}, r.actions || {}) : undefined;
  const overridden = (r.level !== undefined && d.level !== undefined && r.level !== d.level)
    || (!!d.actions && !!r.actions && Object.keys(r.actions).some((k) => Object.prototype.hasOwnProperty.call(d.actions || {}, k) && (d.actions || {})[k] !== (r.actions || {})[k]));
  if (overridden && !(typeof r.overrideWhy === 'string' && r.overrideWhy)) throw new Error('route-access: override without overrideWhy for ' + r.method + ' ' + r.path);
  if (typeof level !== 'string') throw new Error('route-access: no level for ' + r.method + ' ' + r.path);
  return Object.freeze(Object.assign({ host: MAIN_HOST }, r, { level }, actions ? { actions: Object.freeze(actions) } : {},
    r.rescueActions ? { rescueActions: Object.freeze(r.rescueActions.slice()) } : {},
    r.selfActions ? { selfActions: Object.freeze(r.selfActions.slice()) } : {}));
};

/** @type {ReadonlyArray<Readonly<RouteRule>>} */
export const ROUTE_ACCESS = Object.freeze([
  /* ---------- 站点核心 styrigx-janus 自己的接口（space/workers/janus/src/router.js API_ROUTES） ---------- */
  R({ method: 'POST', path: '/api/answers', product: 'ai', kind: 'read', switch: 'ai.ask', worker: 'janus',
    why: 'AI 问答（answers create，A3 起；转 styrigx-ai /ask）；访客能不能用看变量 ai.ask；私密召回与切模型只给 ai-manage（actions.private，v6.5.5 第 30 条）' }),
  R({ method: 'GET', path: '/api/models', product: 'ai', level: 'public', switch: 'ai.models', worker: 'janus', why: 'AI 可选模型列表（A3 起；转 styrigx-ai /models；变量 ai.models，父 ai.ask）' }),
  R({ method: 'GET', path: '/api/find', level: 'public', worker: 'janus', why: '关键词搜索，只回公开页面元数据（IP 限流）' }),
  R({ method: 'GET', path: '/api/geo', level: 'public', worker: 'janus', why: '只回调用者自己的城市 / 时区' }),
  R({ method: 'GET', path: '/api/status', product: 'status', level: 'public', switch: 'status.summary', worker: 'janus', why: '旷野状态卡 / 监测页（转 styrigx-status /summary；变量 status.summary）' }),
  R({ method: 'GET', path: '/api/audits', level: 'root', worker: 'janus', why: '状态页审计卡：v6 su / sudo 身份审计（含 IP 前缀；网关经 AccountVerifier.listAudits 读，users/audit.js）' }),

  /* ---------- 账号 styrigx-account（网关 FORWARDING 转来；space/workers/account/src/router.js API_ROUTES） ---------- */
  R({ method: 'GET', path: '/api/console', level: 'console', worker: 'account', why: '控制台入口资格（只回 204、不带数据、不改任何东西）：网关 /admin 守卫的 ADMIN_PROBE 只问这一条',
    decided: 'v6.5.4 第 5b 条（Gray 2026-12-12 21:56）：console 档、不标救援；console 档的路由有且只有这一条' }),
  R({ method: 'POST', path: '/api/identity', level: 'public', worker: 'account', why: 'v6 身份命令（P2）：whoami / su / sudo / exit / lock / passwd / passkey（R-34 起先验证，self-challenge） / groups / who / usermod / passwd <名> / switch；P3 救援入口 rescue；每个 action 一档',
    actions: {
      whoami: 'public', 'su-challenge': 'public', su: 'public', exit: 'public', idle: 'public', lock: 'public', rescue: 'public',
      /* v6.5.4 第 26 条「本人」：self-challenge、passwd、passkey-*、groups、who 不是档——写 public，由 selfActions 交给 permits 的 opts.self
         （有已登录身份就放）；原 user 档 / webmaster 档（定稿 v5.5 §五「通行密钥 webmaster」）作废。passkey-list、passkey-add-challenge 归本人
         （原 10.3 B5，Gray 22:32 定）。whoami 仍 public、不进 selfActions：访客要拿到 user:null、失效 Cookie 靠它清掉（v6.5.4 第 26 条，Gray 22:32 定）。
         R-34（稿 v3.11 第 8 节）：自己改凭据（passwd、passkey add、passkey rm）先验证，通行密钥那条用 self-challenge（用途 v6-self，与 su / sudo 分开） */
      'self-challenge': 'public',
      passwd: 'public', 'passkey-list': 'public', 'passkey-add-challenge': 'public', 'passkey-add': 'public', 'passkey-delete': 'public', groups: 'public', who: 'public',
      'sudo-challenge': 'sudoers', sudo: 'sudoers', 'sudo-grant': 'sudoers',
      usermod: 'root', 'passwd-user': 'root',
      /* v6.5.5 第 36 条、D6：权限变量的终端命令 switch（不带参数列出能拨的；switch <组>.<变量> on|off）。档 public、不进救援白名单（救援会话拨不了），
         处理器只认已登录身份，每个变量按 permits(身份, 变量的组) 判（manage 成员拨自己组的，root 拨全部）。useradd / userdel 随普通用户删除（第 38 条） */
      switch: 'public',
    },
    /* R-34：救援白名单加 passwd-user（passwd styrigx），服务端只收站长 styrigx（users/admin.js passwdReset rescue，按 uid 判） */
    rescue: true, rescueActions: ['whoami', 'exit', 'lock', 'passwd', 'passwd-user', 'passkey-list', 'passkey-add-challenge', 'passkey-add', 'passkey-delete', 'groups'],
    selfActions: ['self-challenge', 'passwd', 'passkey-list', 'passkey-add-challenge', 'passkey-add', 'passkey-delete', 'groups', 'who'] }),
  /* v6 P4：旧账号会话（GET /api/account、/session、/reauth、/reset、/keys）删除 */
  /* 设备会话（API 契约 A2：原 POST /api/account/devices { action } 按 SGX-API-001 §3 拆成资源路径；:id = 列表里的编号 n） */
  R({ method: 'GET', path: '/api/devices', level: 'site-manage', worker: 'account', why: '设备会话列表（全站视图：列出全站会话，2g 按 sgx-device 合并同一台设备）',
    decided: '定稿 v5.5 §五：设备会话的列表与踢出属后台控制，踢出 root；v6.5.4 第 27 条：列表由 webmaster 档改挂 site-manage' }),
  R({ method: 'POST', path: '/api/devices/:id/revoke', level: 'root', worker: 'account', why: '踢出第 n 台设备（它的全部会话）', decided: '定稿 v5.5 §五：同上' }),
  R({ method: 'POST', path: '/api/devices/revoke', level: 'root', worker: 'account', why: '踢出自己（本会话栈底用户）的其他全部会话', decided: '定稿 v5.5 §五：同上；范围同 main（Gray 2026-11-11 22:35）' }),
  /* 代理订阅管理（终端 sub；本 Worker 做门卫，转 styrigx-proxy ProxyAdmin）。API 契约 A2：原 POST /api/account/proxy { action } 拆成
     /proxy/api/<资源>（Gray 2026-12-04 定：proxy 是一个站，同 atlas 产品 /<产品>/api/ 的写法）；全部 root（Gray 2026-11-11 定 root，不加新组） */
  ...[
    ['GET', '/proxy/api/sources', '状态：公钥头尾、令牌状态、各源（sub）'],
    ['POST', '/proxy/api/sources', '加机场 / 同名改链接（sub add）'],
    ['PATCH', '/proxy/api/sources/:name', '改名 / 开关（sub mv、sub on、sub off）'],
    ['DELETE', '/proxy/api/sources/:name', '删源（sub rm）'],
    ['POST', '/proxy/api/sources/:name/upload', '上传文件 / 同名覆盖（sub upload）'],
    ['POST', '/proxy/api/sources/:name/refresh', '立即拉这一个机场源（sub update）'],
    ['GET', '/proxy/api/sources/:name/nodes', '该源没加上国旗的节点原名（sub map ls）'],
    ['GET', '/proxy/api/maps', '映射词与丢弃词（sub map）'],
    ['POST', '/proxy/api/maps', '加丢弃词 / 加改映射（sub map <源词> [目标词]）'],
    ['DELETE', '/proxy/api/maps/:word', '删映射词 / 丢弃词（sub map rm）'],
    ['GET', '/proxy/api/token', '令牌原文 + base（sub show）'],
    ['POST', '/proxy/api/token/rotate', '换新令牌，旧链接全部失效（sub token reset）'],
    ['PUT', '/proxy/api/key', '换 age 公钥并重加密（sub key）'],
    ['GET', '/proxy/api/fp', '看指纹（sub fp）'],
    ['PUT', '/proxy/api/fp', '改指纹（sub fp <值>）'],
  ].map(([method, path, why]) => R({ method, path, level: 'root', worker: 'account', why: '代理订阅管理：' + why, decided: 'Gray 2026-11-11 定 root，不加新组' })),
  R({ method: 'PUT', path: '/api/avatar', level: 'site-manage', worker: 'account', why: '换站点头像（全站一份配置）', decided: '定稿 v5.5 §七：全站只有一份配置；v6.5.4 第 27 条：由 webmaster 档改挂 site-manage' }),
  R({ method: 'DELETE', path: '/api/avatar', level: 'site-manage', worker: 'account', why: '删站点头像（回默认）', del: 'item', decided: 'v6.5.4 第 27 条：同上' }),
  R({ method: 'GET', path: '/avatar/:file', level: 'public', worker: 'account', why: '头像图片（页面路径）' }),
  R({ method: 'GET', path: '/api/profile', level: 'public', worker: 'account', why: '站点个人资料（公开数据）', decided: 'Gray 2026-11-11 定 public：资料是公开数据（KV_PROFILE 只放公开数据）' }),
  R({ method: 'PUT', path: '/api/profile', level: 'site-manage', worker: 'account', why: '改站点个人资料（名片只有一份，不是每个用户一份）',
    decided: 'v6.5.4 第 27 条：由 webmaster 档改挂 site-manage（root 仍由 permits 放行）；取代 Gray 2026-11-11「站长 + root」' }),
  R({ method: 'GET', path: '/api/prefs', level: 'site-manage', worker: 'account', why: '读设置云同步（全站一份配置）', decided: 'v6.5.4 第 27 条：由 user 档改挂 site-manage（原冲突 C6）；页面状态不再拿它当探针（第 5c 条）' }),
  R({ method: 'PUT', path: '/api/prefs', level: 'site-manage', worker: 'account', why: '写设置云同步（全站一份配置）', decided: 'v6.5.4 第 27 条：由 webmaster 档改挂 site-manage' }),
  /* v6 P4：数字健康 POST / GET /api/wellbeing 随数字健康整套删除（定稿 v5.5 §四、§五） */

  /* ---------- 奇趣接口 styrigx-atlas（styrigx.com/curio/api/*，不经网关；space/workers/atlas/src/curio/routes.js；路径按 API 契约 A4 curio，Gray 2026-12-08 定） ---------- */
  R({ method: 'GET', path: '/curio/api/me', product: 'curio', kind: 'read', worker: 'atlas', why: '这位访客在奇趣能做什么：{manage, curio.links, curio.icon}（v6.5.5 第 37 条）' }),
  R({ method: 'GET', path: '/curio/api/categories', product: 'curio', kind: 'read', switch: 'curio.links', worker: 'atlas', why: '分类列表（分页；私密分类给 curio-manage；变量 curio.links）' }),
  R({ method: 'POST', path: '/curio/api/categories', product: 'curio', kind: 'manage', worker: 'atlas', why: '建分类' }),
  R({ method: 'PATCH', path: '/curio/api/categories/:id', product: 'curio', kind: 'manage', worker: 'atlas', why: '改分类名 / 可见性' }),
  R({ method: 'DELETE', path: '/curio/api/categories/:id', product: 'curio', kind: 'manage', worker: 'atlas', why: '删分类：只删空分类（非空 409），按单条算', del: 'item' }),
  R({ method: 'POST', path: '/curio/api/categories/reorder', product: 'curio', kind: 'manage', worker: 'atlas', why: '分类排序' }),
  R({ method: 'GET', path: '/curio/api/links', product: 'curio', kind: 'read', switch: 'curio.links', worker: 'atlas', why: '收藏列表（分页；私密行给 curio-manage；变量 curio.links）', decided: 'Gray 2026-11-11 定 public；v6.5.5 第 30 条：私密行给 curio-manage' }),
  R({ method: 'POST', path: '/curio/api/links', product: 'curio', kind: 'manage', worker: 'atlas', why: '加一条收藏' }),
  R({ method: 'PATCH', path: '/curio/api/links/:id', product: 'curio', kind: 'manage', worker: 'atlas', why: '改一条收藏（含换分类）' }),
  R({ method: 'DELETE', path: '/curio/api/links/:id', product: 'curio', kind: 'manage', worker: 'atlas', why: '删一条收藏', del: 'item' }),
  R({ method: 'GET', path: '/curio/api/links/:id/icon', product: 'curio', kind: 'read', switch: 'curio.icon', worker: 'atlas', why: '网站图标缓存（私密收藏的图标只给 curio-manage，看不到 = 404；变量 curio.icon，父 curio.links）' }),
  R({ method: 'POST', path: '/curio/api/links/reorder', product: 'curio', kind: 'manage', worker: 'atlas', why: '一个分类里的收藏排序' }),
  R({ method: 'GET', path: '/curio/api/links/export', product: 'curio', level: 'root', worker: 'atlas', sudoTicket: true, why: '导出全部收藏（含私密）', decided: 'Gray 2026-11-11 定 root：导出全部收藏含私密' }),
  R({ method: 'POST', path: '/curio/api/links/import', product: 'curio', level: 'root', worker: 'atlas', sudoTicket: true, why: '批量导入书签（sudo 每次重验 = root）' }),
  R({ method: 'POST', path: '/curio/api/previews', product: 'curio', kind: 'manage', worker: 'atlas', why: '添加收藏时抓标题 / 图标（算在管理里）' }),
  /* 音乐（组权限 v1.1 §六；music 搬家设计稿 v1.1；路径按 API 契约 A4 music，Gray 2026-12-08 定）：styrigx.com/music/api/*，同一个 Worker（atlas；
     space/workers/atlas/src/music/routes.js）；product 'music'（组 music-manage 由 product 推出；v6.5.5 第 29 条起没有 music-use）。
     权限不进路径（SGX-API-001 §3.3）：歌单、歌手表、封面、头像公开（不含音频地址；size / type / has_lyrics 给 music-manage）；me 公开，按 private / manage 两档回能力；
     听（签播放令牌、取音频）= 变量 music.listen（关 = 只有 music-manage，v6.5.5 第 32 条）；歌单 / 封面 = music.playlist，歌手 / 头像 = music.artists；增改、上传、删一首 = music-manage；删专辑连曲目、合并 / 删歌手 = 结构删除 = root（音乐 v1.19 十二 M4 第 1 条） */
  R({ method: 'GET', path: '/music/api/me', product: 'music', kind: 'read', worker: 'atlas', why: '这位访客在音乐能做什么：{manage, music.playlist, music.artists, music.listen}（v6.5.5 第 37 条）' }),
  R({ method: 'GET', path: '/music/api/albums', product: 'music', kind: 'read', switch: 'music.playlist', worker: 'atlas', why: '歌单（分页；不含音频地址；size / type / has_lyrics 给 music-manage；变量 music.playlist）' }),
  R({ method: 'POST', path: '/music/api/albums', product: 'music', kind: 'manage', worker: 'atlas', why: '新建专辑 / 单曲记录' }),
  R({ method: 'PATCH', path: '/music/api/albums/:id', product: 'music', kind: 'manage', worker: 'atlas', why: '改专辑 / 单曲记录' }),
  R({ method: 'DELETE', path: '/music/api/albums/:id', product: 'music', level: 'root', worker: 'atlas', sudoTicket: true, why: '删专辑连曲目一起删 = 结构删除', del: 'bulk' }),
  R({ method: 'GET', path: '/music/api/albums/:id/cover', product: 'music', level: 'public', switch: 'music.playlist', worker: 'atlas', why: '专辑 / 单曲封面（变量 music.playlist）' }),
  R({ method: 'PUT', path: '/music/api/albums/:id/cover', product: 'music', kind: 'manage', worker: 'atlas', why: '上传 / 换封面' }),
  R({ method: 'POST', path: '/music/api/albums/:id/tracks', product: 'music', kind: 'manage', worker: 'atlas', why: '上传一首音轨' }),
  R({ method: 'POST', path: '/music/api/albums/:id/play', product: 'music', level: 'public', switch: 'music.listen', worker: 'atlas', why: '签播放令牌（听歌；变量 music.listen，父 music.playlist）' }),
  R({ method: 'PATCH', path: '/music/api/tracks/:id', product: 'music', kind: 'manage', worker: 'atlas', why: '改曲目（名、曲序、歌词、歌手、移专辑、单曲年份）' }),
  R({ method: 'DELETE', path: '/music/api/tracks/:id', product: 'music', kind: 'manage', worker: 'atlas', why: '删一首（单曲唯一一首连空记录）', del: 'item' }),
  R({ method: 'GET', path: '/music/api/tracks/:id/audio', product: 'music', level: 'public', switch: 'music.listen', worker: 'atlas', why: '取音频（令牌 + Range；变量 music.listen）' }),
  R({ method: 'HEAD', path: '/music/api/tracks/:id/audio', product: 'music', level: 'public', switch: 'music.listen', worker: 'atlas', why: '同上' }),
  R({ method: 'GET', path: '/music/api/artists', product: 'music', level: 'public', switch: 'music.artists', worker: 'atlas', why: '歌手表（分页；变量 music.artists）' }),
  R({ method: 'PATCH', path: '/music/api/artists/:id', product: 'music', kind: 'manage', worker: 'atlas', why: '改歌手信息（名字、简介、风格）' }),
  R({ method: 'DELETE', path: '/music/api/artists/:id', product: 'music', level: 'root', worker: 'atlas', sudoTicket: true, why: '删歌手（名下没有作品才能删）= 结构删除', del: 'bulk' }),
  R({ method: 'GET', path: '/music/api/artists/:id/avatar', product: 'music', level: 'public', switch: 'music.artists', worker: 'atlas', why: '歌手头像（变量 music.artists）' }),
  R({ method: 'PUT', path: '/music/api/artists/:id/avatar', product: 'music', kind: 'manage', worker: 'atlas', why: '上传 / 换歌手头像' }),
  R({ method: 'POST', path: '/music/api/artists/:id/merge', product: 'music', level: 'root', worker: 'atlas', sudoTicket: true, why: '把歌手并进另一位（原歌手删掉）= 结构删除', del: 'bulk' }),

  /* 书库（设计稿 space-tasks「2026-11-28 书库并入 space 设计稿-v1.0」；路径按 API 契约 A4 book，Gray 2026-12-08 定）：styrigx.com/book/api/*，
     同一个 Worker（atlas；space/workers/atlas/src/book/routes.js）；product 'book'（组 book-manage 由 product 推出；v6.5.5 第 29 条起没有 book-use）。
     权限不进路径（SGX-API-001 §3.3）：书目 / 文件 / 封面公开读（变量 book.catalog / book.read / book.cover），私密书给 book-manage（看不到 = 404）；me 公开；
     阅读进度 = book-manage（D4，处理器只读写自己的 uid）；计数、改 / 删一本、封面上传与补封面、分片上传 = book-manage */
  R({ method: 'GET', path: '/book/api/status', product: 'book', level: 'public', worker: 'atlas', why: '存储是否可用（前端据此显示上传入口）' }),
  R({ method: 'GET', path: '/book/api/me', product: 'book', kind: 'read', worker: 'atlas', why: '这位访客在书库能做什么：{manage, book.catalog, book.cover, book.read}（v6.5.5 第 37 条）' }),
  R({ method: 'GET', path: '/book/api/books', product: 'book', kind: 'read', switch: 'book.catalog', worker: 'atlas', why: '书目列表（分页；私密书与阅读进度给 book-manage；变量 book.catalog）' }),
  R({ method: 'GET', path: '/book/api/books/count', product: 'book', kind: 'manage', worker: 'atlas', why: '全部书的本数与总字节（上传页统计）' }),
  R({ method: 'PATCH', path: '/book/api/books/:id', product: 'book', kind: 'manage', worker: 'atlas', why: '改书目信息 / 可见性 / 书单 / 封面' }),
  R({ method: 'DELETE', path: '/book/api/books/:id', product: 'book', kind: 'manage', worker: 'atlas', why: '删一本书（文件、封面、进度一起）', del: 'item' }),
  R({ method: 'GET', path: '/book/api/books/:id/file', product: 'book', kind: 'read', switch: 'book.read', worker: 'atlas', why: '书文件（Range；私密书只给 book-manage，看不到 = 404；变量 book.read，父 book.catalog）' }),
  R({ method: 'GET', path: '/book/api/books/:id/cover', product: 'book', kind: 'read', switch: 'book.cover', worker: 'atlas', why: '封面（私密书的封面只给 book-manage，看不到 = 404；变量 book.cover，父 book.catalog）' }),
  /* v6.5.5 第 33 条、D4（Gray 2026-12-13 00:59）：阅读进度档 = book-manage，不标 self；处理器只读写调用者自己的 uid（路由表管组，处理器管数据归属） */
  R({ method: 'GET', path: '/book/api/books/:id/progress', product: 'book', kind: 'manage', worker: 'atlas', why: '读阅读进度（处理器只读调用者自己的 uid）', decided: 'v6.5.5 D4' }),
  R({ method: 'PUT', path: '/book/api/books/:id/progress', product: 'book', kind: 'manage', worker: 'atlas', why: '记阅读进度（处理器只写调用者自己的 uid）', decided: 'v6.5.5 D4' }),
  R({ method: 'POST', path: '/book/api/covers', product: 'book', kind: 'manage', worker: 'atlas', why: '上传封面（键由服务端生成）' }),
  R({ method: 'POST', path: '/book/api/covers/backfill', product: 'book', kind: 'manage', worker: 'atlas', why: '补封面（只写回 cover_key）' }),
  R({ method: 'POST', path: '/book/api/uploads', product: 'book', kind: 'manage', worker: 'atlas', why: '开分片上传（≤ 500 MB）' }),
  R({ method: 'PUT', path: '/book/api/uploads/:id/parts/:n', product: 'book', kind: 'manage', worker: 'atlas', why: '传一个分片（可续传）' }),
  R({ method: 'POST', path: '/book/api/uploads/:id/complete', product: 'book', kind: 'manage', worker: 'atlas', why: '合并分片、写书目' }),
  R({ method: 'POST', path: '/book/api/uploads/:id/abort', product: 'book', kind: 'manage', worker: 'atlas', why: '取消分片上传' }),

  /* ---------- 日刻接口 styrigx-atlas（styrigx.com/daymark/api/*，不经网关；space/workers/atlas/src/daymark/routes.js；2026-11-14 由 daymark-core 合并进 atlas） ---------- */
  R({ method: 'GET', path: '/daymark/api/me', product: 'daymark', kind: 'read', worker: 'atlas', why: '这位访客在日刻能做什么：{manage, daymark.list, daymark.collections, daymark.days, daymark.today}（v6.5.5 第 37 条）' }),
  R({ method: 'GET', path: '/daymark/api/quotes', product: 'daymark', kind: 'read', switch: 'daymark.list', worker: 'atlas', why: '句子列表（分页；私密句子与随手一笔给 daymark-manage；变量 daymark.list）', decided: 'Gray 2026-11-11 定 public；v6.5.5 第 30 条：私密句子给 daymark-manage' }),
  R({ method: 'POST', path: '/daymark/api/quotes', product: 'daymark', kind: 'manage', worker: 'atlas', why: '新增句子' }),
  R({ method: 'PATCH', path: '/daymark/api/quotes/:id', product: 'daymark', kind: 'manage', worker: 'atlas', why: '改句子' }),
  R({ method: 'DELETE', path: '/daymark/api/quotes/:id', product: 'daymark', kind: 'manage', worker: 'atlas', why: '删一句（日记条目）', del: 'item' }),
  R({ method: 'GET', path: '/daymark/api/collections', product: 'daymark', kind: 'read', switch: 'daymark.collections', worker: 'atlas', why: '百味专题列表（分页；含私密句子的部分只给 daymark-manage；变量 daymark.collections）' }),
  R({ method: 'POST', path: '/daymark/api/collections', product: 'daymark', kind: 'manage', worker: 'atlas', why: '新建专题' }),
  R({ method: 'PATCH', path: '/daymark/api/collections/:id', product: 'daymark', kind: 'manage', worker: 'atlas', why: '改专题 / 重设专题里的句子和顺序' }),
  R({ method: 'DELETE', path: '/daymark/api/collections/:id', product: 'daymark', level: 'root', worker: 'atlas', sudoTicket: true, why: '删整个专题（句子本身不删）= 结构删除', del: 'bulk',
    decided: 'Gray 2026-11-11 定 root：删整个专题 = 结构删除' }),
  R({ method: 'POST', path: '/daymark/api/collections/reorder', product: 'daymark', kind: 'manage', worker: 'atlas', why: '专题排序' }),
  R({ method: 'GET', path: '/daymark/api/today', product: 'daymark', level: 'public', switch: 'daymark.today', worker: 'atlas', why: '今日一句（顶栏、余响；变量 daymark.today：判在 Worker 内部缓存之前，第 34 条 (d)）' }),
  R({ method: 'PUT', path: '/daymark/api/today', product: 'daymark', kind: 'manage', worker: 'atlas', why: '设为今日' }),
  R({ method: 'GET', path: '/daymark/api/days', product: 'daymark', level: 'public', switch: 'daymark.days', worker: 'atlas', why: '按日浏览（变量 daymark.days）' }),

  /* ---------- 代理订阅 / 规则集 styrigx-proxy（proxy.styrigx.com，不经网关；space/workers/proxy/src/router.js） ---------- */
  R({ host: PROXY_HOST, method: 'GET', path: '/s/:token/:source', level: 'public', worker: 'proxy', why: '代理订阅下载：令牌 + age 密文就是凭证（两段，保留）' }),
  R({ host: PROXY_HOST, method: 'HEAD', path: '/s/:token/:source', level: 'public', worker: 'proxy', why: '同上' }),
  R({ host: PROXY_HOST, method: 'GET', path: '/:rules', level: 'public', worker: 'proxy', why: '规则集反代（sources/index.js 白名单里的来源路径）' }),
  R({ host: PROXY_HOST, method: 'HEAD', path: '/:rules', level: 'public', worker: 'proxy', why: '同上' }),
  R({ host: PROXY_HOST, method: 'GET', path: '/healthz', level: 'public', worker: 'proxy', why: '健康检查（任意方法 200；styrigx-status 每分钟测）' }),
  R({ host: PROXY_HOST, method: 'GET', path: '/', level: 'public', worker: 'proxy', why: '同上' }),
]);

/**
 * 没有公开地址、只经服务绑定 / RPC 进来的入口（盘点用，不进访问表；它们的门在调用方）。
 * @type {ReadonlyArray<Readonly<{worker:string, entry:string, caller:string, why:string}>>}
 */
export const SERVICE_ONLY = Object.freeze([
  { worker: 'ai', entry: 'POST /ask', caller: 'janus POST /api/answers（AI_SERVICE）', why: '回答本身；门在网关（变量 ai.ask）' },
  { worker: 'ai', entry: 'GET /find', caller: 'janus GET /api/find', why: '关键词搜索（公开）' },
  { worker: 'ai', entry: 'GET /models', caller: 'janus GET /api/models', why: '模型列表（变量 ai.models）' },
  { worker: 'ai', entry: 'GET /healthz', caller: 'styrigx-status 监测', why: '健康检查' },
  { worker: 'status', entry: 'GET /summary', caller: 'janus GET /api/status（STATUS）', why: '监测数据（变量 status.summary）' },
  { worker: 'account', entry: 'AccountService.fetch', caller: 'janus FORWARDING（ACCOUNT）', why: '上表 /api/devices*、/proxy/api/*、/api/avatar*、/api/profile、/api/prefs、/api/identity、/avatar/*' },
  { worker: 'account', entry: 'AccountVerifier.admit / switches / createAudits / admitSudoTickets', caller: 'janus（ACCOUNT_VERIFIER）', why: 'v6 会话判定（只读；switch 路由访客也问）/ 当前调用者能用的权限变量（v6.5.5 第 37 条）/ root 特权操作留痕 / D-3 a′ 一次性 sudo 票核销' },
  { worker: 'janus', entry: 'JanusVerifier.admit / switches / createAudits / admitSudoTickets', caller: 'atlas（JANUS）', why: '原样转给账号 Worker（v6 P4 起 session、ShareJanitor、conclusion 删除）' },
  { worker: 'account', entry: 'AccountJanitor.ping', caller: 'styrigx-status 连通性（JOB_ACCOUNT）', why: '账号 Worker 与账号库连通性（v6.5.5 第 38 条起到期用户删除 deleteExpiredUsers 随临时用户删除）' },
  { worker: 'account', entry: 'AccountAlert.notify / summary', caller: 'styrigx-status 巡检与定时任务（ALERT）', why: '邮件提醒：种类、字段白名单，模板在账号 Worker 内拼' },
  { worker: 'proxy', entry: 'ProxyAdmin.*', caller: 'account /proxy/api/*（PROXY）', why: '代理订阅管理（root 档在调用方）' },
  { worker: 'atlas / ai', entry: 'HourlyJob.run', caller: 'styrigx-status 每小时一轮', why: '搜索索引 / 照片清理等定时任务' },
]);

/* ---------------- 查表 ---------------- */

/** 结尾一个 / 当同一条；不解码、不合并斜杠（对不上表 → 拒绝） @param {string} p */
function trimSlash(p) {
  return p.length > 1 && p.endsWith('/') ? p.slice(0, -1) : p;
}

/**
 * 实际路径 → 表里的规范路径（参数段每段不含 /、不为空；见第 2 条）。
 * @param {string} host @param {string} p 已 trimSlash
 */
function canonicalPath(host, p) {
  if (host === PROXY_HOST) {
    if (/^\/s\/[^/]+\/[^/]+$/.test(p)) return '/s/:token/:source';
    if (p === '/' || p === '/healthz') return p;
    return /^\/[^/]/.test(p) && !p.startsWith('/s/') ? '/:rules' : p;
  }
  if (EXACT_PATHS.has(host + ' ' + p)) return p;
  const segs = p.split('/');
  for (const pat of PARAM_PATHS) {
    if (pat.host !== host || pat.segs.length !== segs.length) continue;
    if (pat.segs.every((s, i) => (s.startsWith(':') ? segs[i] !== '' : s === segs[i]))) return pat.path;
  }
  return p;
}

const KEYS = new Map(ROUTE_ACCESS.map((r) => [r.host + ' ' + r.method + ' ' + r.path, r]));
/** 不带参数的表路径（字面路径优先，不再去套参数行） */
const EXACT_PATHS = new Set(ROUTE_ACCESS.filter((r) => r.path && r.path.indexOf('/:') === -1).map((r) => r.host + ' ' + r.path));
/** 主站带参数的表路径（逐段比对）；proxy.styrigx.com 的两条按主机单独认（上面） */
const PARAM_PATHS = [...new Set(ROUTE_ACCESS.filter((r) => r.path && r.host === MAIN_HOST && r.path.indexOf('/:') !== -1).map((r) => r.path))]
  .map((path) => ({ host: MAIN_HOST, path, segs: path.split('/') }));

/**
 * 实际路径 → 路径参数（{ 名: 段 }）；对不上表里的规范路径 → null。段原样（不解码）。
 * @param {string} pattern 表里的规范路径 @param {string} pathname
 * @returns {Record<string,string>|null}
 */
export function paramsOf(pattern, pathname) {
  const a = pattern.split('/');
  const b = trimSlash(String(pathname || '')).split('/');
  if (a.length !== b.length) return null;
  /** @type {Record<string,string>} */
  const out = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(':')) { if (!b[i]) return null; out[a[i].slice(1)] = b[i]; }
    else if (a[i] !== b[i]) return null;
  }
  return out;
}

/**
 * 这一请求对应的表行（没有 → null = 拒绝）。
 * @param {string} method @param {string} pathname @param {{host?: string}} [opts] 主机默认 styrigx.com
 * @returns {Readonly<RouteRule>|null}
 */
export function ruleOf(method, pathname, opts) {
  const host = (opts && opts.host) || MAIN_HOST;
  const m = String(method || 'GET').toUpperCase();
  const p = canonicalPath(host, trimSlash(String(pathname || '')));
  return KEYS.get(host + ' ' + m + ' ' + p) || null;
}

/**
 * 要哪一档；不在表里 → null（调用方当拒绝）。给了 action 且表里有它 → 那个 action 的档；action 不认识 → null（拒绝）。
 * @param {string} method @param {string} pathname @param {{host?: string, action?: string}} [opts]
 * @returns {string|null}
 */
export function levelOf(method, pathname, opts) {
  const r = ruleOf(method, pathname, opts);
  if (!r) return null;
  const a = opts && typeof opts.action === 'string' ? opts.action : null;
  if (a === null || !r.actions) return r.level;
  return Object.prototype.hasOwnProperty.call(r.actions, a) ? r.actions[a] : null;
}

/**
 * 这一请求是不是「本人」操作（v6.5.4 第 26 条；交给 permits 的 opts.self）：路由标了 self: true → 整条都是；有 selfActions →
 * 只有列出的 action（没给 action → false）；都没标 → false。
 * @param {string} method @param {string} pathname @param {{host?: string, action?: string}} [opts]
 * @returns {boolean}
 */
export function selfOf(method, pathname, opts) {
  const r = ruleOf(method, pathname, opts);
  if (!r) return false;
  if (r.self === true) return true;
  if (!r.selfActions) return false;
  const a = opts && typeof opts.action === 'string' ? opts.action : null;
  return a !== null && r.selfActions.indexOf(a) !== -1;
}

/**
 * 这一请求的路由挂的权限变量（v6.5.5 第 36 条；只管路由这一档，问了 action 的 → null）：没有 → null。
 * @param {string} method @param {string} pathname @param {{host?: string, action?: string}} [opts]
 * @returns {string|null}
 */
export function switchOf(method, pathname, opts) {
  if (opts && typeof opts.action === 'string') return null;
  const r = ruleOf(method, pathname, opts);
  return r && typeof r.switch === 'string' ? r.switch : null;
}

/**
 * 救援会话能不能走这一请求（白名单，交给 permits 的 opts.rescue）：路由没标 rescue → false；标了且有 rescueActions →
 * 只有列出的 action（没给 action → false）；标了没有 rescueActions → 整条都行。
 * @param {string} method @param {string} pathname @param {{host?: string, action?: string}} [opts]
 * @returns {boolean}
 */
export function rescueOf(method, pathname, opts) {
  const r = ruleOf(method, pathname, opts);
  if (!r || r.rescue !== true) return false;
  if (!r.rescueActions) return true;
  const a = opts && typeof opts.action === 'string' ? opts.action : null;
  return a !== null && r.rescueActions.indexOf(a) !== -1;
}

/* 表本身的自检（模块加载时）：档都合法、没有重复键、rescueActions 是 actions 的子集——表写错就让 Worker 起不来，CI 单测第一时间红 */
for (const r of ROUTE_ACCESS) {
  const lv = [r.level].concat(r.actions ? Object.values(r.actions) : []);
  for (const l of lv) if (ACCESS_LEVELS.indexOf(l) === -1) throw new Error('route-access: bad level ' + l + ' for ' + r.method + ' ' + r.path);
  for (const a of r.rescueActions || []) {
    if (r.rescue !== true || !r.actions || !Object.prototype.hasOwnProperty.call(r.actions, a)) throw new Error('route-access: bad rescue action ' + a + ' for ' + r.path);
  }
}
for (const r of ROUTE_ACCESS) {
  if (r.sudoTicket !== true) continue;
  const roots = [r.level].concat(r.actions ? Object.values(r.actions) : []).filter((l) => l === 'root');
  if (r.worker === 'account' || roots.length === 0) throw new Error('route-access: bad sudoTicket for ' + r.method + ' ' + r.path);
}
if (KEYS.size !== ROUTE_ACCESS.length) throw new Error('route-access: duplicate rule');
/* 本人（第 13 条，v6.5.4 第 26 条）：self 行 / selfActions 的档必须是 public（本人不是档，判断只在 permits 的 opts.self），selfActions ⊆ actions */
for (const r of ROUTE_ACCESS) {
  if (r.self === true && r.level !== 'public') throw new Error('route-access: self route must be public for ' + r.method + ' ' + r.path);
  for (const a of r.selfActions || []) {
    if (!r.actions || !Object.prototype.hasOwnProperty.call(r.actions, a) || r.actions[a] !== 'public') throw new Error('route-access: bad self action ' + a + ' for ' + r.path);
  }
}
/* console 档（第 14 条，v6.5.4 第 5b 条）：有且只有 GET /api/console 一条，且不标救援 */
{
  const hits = [];
  for (const r of ROUTE_ACCESS) {
    if (r.level === 'console') hits.push(r.method + ' ' + r.path);
    for (const [a, l] of Object.entries(r.actions || {})) if (l === 'console') hits.push(r.method + ' ' + r.path + ' ' + a);
  }
  if (hits.length !== 1 || hits[0] !== 'GET /api/console') throw new Error('route-access: console level must be exactly GET /api/console, got ' + hits.join(', '));
  const c = KEYS.get(MAIN_HOST + ' GET /api/console');
  if (!c || c.rescue === true) throw new Error('route-access: /api/console must not be rescue');
}
/* 产品组名档只认本行产品的组（第 12 条）：带 product 的行，组名档（不是 public / root）必须是 `<本产品>-manage`（v6.5.5 第 29 条：没有 use 组） */
for (const r of ROUTE_ACCESS) {
  if (r.product === undefined) continue;
  const own = [manageGroupOf(r.product)];
  for (const l of [r.level].concat(r.actions ? Object.values(r.actions) : [])) {
    if (['public', 'root'].indexOf(l) !== -1) continue;
    if (own.indexOf(l) === -1) throw new Error('route-access: group ' + l + ' is not ' + r.product + "'s for " + r.method + ' ' + r.path);
  }
}
/* 权限变量（第 15 条，v6.5.5 第 32、36 条）：switch 行档是 public、不标救援 / 本人、只在主站主机、变量的组 = 本行产品的 manage 组；
   这张表的 switch 行与 switch-defs.js 每个变量的 routes 一一对应（多一条、少一条都起不来） */
{
  const fromRows = new Set();
  for (const r of ROUTE_ACCESS) {
    if (r.switch === undefined) continue;
    const def = SWITCH_BY_NAME.get(r.switch);
    const where = r.method + ' ' + r.path;
    if (!def) throw new Error('route-access: unknown switch ' + r.switch + ' for ' + where);
    if (r.level !== 'public' || r.rescue === true || r.self === true || r.host !== MAIN_HOST) throw new Error('route-access: bad switch row ' + where);
    if (manageGroupOf(String(r.product)) !== def.group) throw new Error('route-access: switch ' + r.switch + ' is not ' + r.product + "'s for " + where);
    if (def.routes.indexOf(where) === -1) throw new Error('route-access: switch ' + r.switch + ' does not list ' + where);
    fromRows.add(where);
  }
  for (const s of SWITCHES) for (const where of s.routes) if (!fromRows.has(where)) throw new Error('route-access: switch ' + s.name + ' route ' + where + ' has no row');
}
