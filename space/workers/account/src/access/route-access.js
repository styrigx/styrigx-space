/**
 * v6 身份统一（P1）：全站路由访问表——每条路由要哪一档（access/groups.js ACCESS_LEVELS：public / user / 组名 / root）。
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
 * 9. webmaster：站长档（= styrigx 的 uid；名片属于站长），root 由 permits 第 2 步放行（P2）。
 * 10. private / manage（组权限 v1.1 §七、§八）：公开读接口里的私密行与 canManage 提示分两档问——GET 路由档是 public（谁都能读公开部分），
 *    actions.private 是能看私密行的那一档（= `<产品>-use`，v1.1 §七 方案 A），actions.manage 是能管内容的那一档（= `<产品>-manage`，
 *    前端据此显示管理入口）；atlas 的公用 visibility() 读完路由后分别按 action 'private'、'manage' 问 admit（同一张表、同一个 permits），
 *    不自己比组。
 *    2c：POST /api/answers（A3 起；原 POST /api/ai）也挂 private（= webmaster：站长 styrigx + root，覆盖产品推导，见 overrideWhy）——AI 回答召回私密条目、能切模型
 *    （GET /api/models 的 can_choose 问同一条）；跨奇趣 / 日刻 / 博客的私密内容，对应旧「账号会话」（= 站长本人），不按某一个产品组。
 *
 * 12. product / kind（组权限 v1.1 §八「路由表写 product，组名由它推出」）：产品组的组名不再手写——行上写 product（access/groups.js PRODUCTS）
 *    和 kind，R() 推出组名：
 *    - kind 'read'（公开读、带私密行）：level = public，actions.private = `<产品>-use`，actions.manage = `<产品>-manage`（产品有 manage 组时）
 *    - kind 'use'：level = `<产品>-use`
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
 * 只 import access/groups.js。
 */
import { ACCESS_LEVELS, PRODUCTS, useGroupOf, manageGroupOf } from './groups.js';

/** 主站主机（网关、账号转发、子站接口 Worker 都在这里） */
export const MAIN_HOST = 'styrigx.com';
/** 代理订阅 / 规则集的主机（styrigx-proxy 的自定义域名，不经网关） */
export const PROXY_HOST = 'proxy.styrigx.com';

/**
 * @typedef {{ host?: string, method: string, path: string, level: string, worker: string, why: string,
 *   actions?: Readonly<Record<string, string>>, rescue?: boolean, rescueActions?: ReadonlyArray<string>, del?: 'item'|'bulk', retire?: string, decided?: string,
 *   sudoTicket?: boolean, product?: string, kind?: 'read'|'use'|'manage', overrideWhy?: string }} RouteRule
 */

/** 路由行的 kind（第 12 条） */
export const ROUTE_KINDS = Object.freeze(['read', 'use', 'manage']);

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
  const use = useGroupOf(r.product);
  const manage = manageGroupOf(r.product);
  if (r.kind === 'use') return { level: /** @type {string} */ (use) };
  if (r.kind === 'manage') {
    if (!manage) throw new Error('route-access: product ' + r.product + ' has no manage group for ' + where);
    return { level: manage };
  }
  /** @type {Record<string, string>} */
  const actions = { private: /** @type {string} */ (use) };
  if (manage) actions.manage = manage;
  return { level: 'public', actions };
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
    || (!!d.actions && !!r.actions && Object.keys(r.actions).some((k) => Object.prototype.hasOwnProperty.call(d.actions || {}, k) && (d.actions || {})[k] !== (r.actions || {})[k]))
    || (r.kind === 'use' && !!r.actions && Object.prototype.hasOwnProperty.call(r.actions, 'private') && r.actions.private !== useGroupOf(String(r.product)));
  if (overridden && !(typeof r.overrideWhy === 'string' && r.overrideWhy)) throw new Error('route-access: override without overrideWhy for ' + r.method + ' ' + r.path);
  if (typeof level !== 'string') throw new Error('route-access: no level for ' + r.method + ' ' + r.path);
  return Object.freeze(Object.assign({ host: MAIN_HOST }, r, { level }, actions ? { actions: Object.freeze(actions) } : {},
    r.rescueActions ? { rescueActions: Object.freeze(r.rescueActions.slice()) } : {}));
};

/** @type {ReadonlyArray<Readonly<RouteRule>>} */
export const ROUTE_ACCESS = Object.freeze([
  /* ---------- 站点核心 styrigx-janus 自己的接口（space/workers/janus/src/router.js API_ROUTES） ---------- */
  R({ method: 'POST', path: '/api/answers', product: 'ai', kind: 'use', worker: 'janus', why: 'AI 问答（answers create，A3 起；转 styrigx-ai /ask；私密召回与切模型只给 webmaster，见 actions.private）', actions: { private: 'webmaster' },
    overrideWhy: '组权限 v1.1 §六：AI 的私密召回跨奇趣 / 日刻 / 博客，仍只给站长与 root（webmaster），不按 ai-use' }),
  R({ method: 'GET', path: '/api/models', product: 'ai', kind: 'use', worker: 'janus', why: 'AI 可选模型列表（A3 起；转 styrigx-ai /models）' }),
  R({ method: 'GET', path: '/api/find', level: 'public', worker: 'janus', why: '关键词搜索，只回公开页面元数据（IP 限流）' }),
  R({ method: 'GET', path: '/api/geo', level: 'public', worker: 'janus', why: '只回调用者自己的城市 / 时区' }),
  R({ method: 'GET', path: '/api/status', product: 'status', kind: 'use', worker: 'janus', why: '旷野状态卡 / 监测页（转 styrigx-status /summary）' }),
  R({ method: 'GET', path: '/api/audits', level: 'root', worker: 'janus', why: '状态页审计卡：v6 su / sudo 身份审计（含 IP 前缀；网关经 AccountVerifier.listAudits 读，users/audit.js）' }),

  /* ---------- 账号 styrigx-account（网关 FORWARDING 转来；space/workers/account/src/router.js API_ROUTES） ---------- */
  R({ method: 'POST', path: '/api/identity', level: 'public', worker: 'account', why: 'v6 身份命令（P2）：whoami / su / sudo / exit / lock / passwd / passkey（R-34 起先验证，self-challenge） / groups / who / useradd / userdel / usermod / passwd <名>；P3 救援入口 rescue；每个 action 一档',
    actions: {
      whoami: 'public', 'su-challenge': 'public', su: 'public', exit: 'public', idle: 'public', lock: 'public', rescue: 'public',
      /* 定稿 v5.5 §五：通行密钥增删与列表 webmaster（站长 + root）；普通用户只能 passwd 改自己的密码（§八） */
      /* R-34（稿 v3.11 第 8 节）：自己改凭据（passwd、passkey add、passkey rm）先验证，通行密钥那条用 self-challenge（用途 v6-self，与 su / sudo 分开） */
      'self-challenge': 'user',
      passwd: 'user', 'passkey-list': 'webmaster', 'passkey-add-challenge': 'webmaster', 'passkey-add': 'webmaster', 'passkey-delete': 'webmaster', groups: 'user', who: 'user',
      'sudo-challenge': 'sudoers', sudo: 'sudoers', 'sudo-grant': 'sudoers',
      useradd: 'root', userdel: 'root', usermod: 'root', 'passwd-user': 'root',
    },
    /* R-34：救援白名单加 passwd-user（passwd styrigx），服务端只收站长 styrigx（users/admin.js passwdReset rescue，按 uid 判） */
    rescue: true, rescueActions: ['whoami', 'exit', 'lock', 'passwd', 'passwd-user', 'passkey-list', 'passkey-add-challenge', 'passkey-add', 'passkey-delete', 'groups'] }),
  /* v6 P4：旧账号会话（GET /api/account、/session、/reauth、/reset、/keys）删除 */
  /* 设备会话（API 契约 A2：原 POST /api/account/devices { action } 按 SGX-API-001 §3 拆成资源路径；:id = 列表里的编号 n） */
  R({ method: 'GET', path: '/api/devices', level: 'webmaster', worker: 'account', why: '设备会话列表（全站视图：列出全站会话，2g 按 sgx-device 合并同一台设备）',
    decided: '定稿 v5.5 §五：设备会话的列表与踢出属后台控制，root 档（站长 sudo），列表为全站视图；§七：站长打开账号页时设备卡列表直接可读，只有改动才预填 sudo（Gray 2026-11-11 19:59）→ 列表 webmaster、踢出 root' }),
  R({ method: 'POST', path: '/api/devices/:id/revoke', level: 'root', worker: 'account', why: '踢出第 n 台设备（它的全部会话）', decided: '定稿 v5.5 §五：同上' }),
  R({ method: 'POST', path: '/api/devices/revoke', level: 'root', worker: 'account', why: '踢出自己（本会话栈底用户）的其他全部会话', decided: '定稿 v5.5 §五：同上；范围同 main（Gray 2026-11-11 22:35）' }),
  /* 代理订阅管理（终端 sub；本 Worker 做门卫，转 styrigx-proxy ProxyAdmin）。API 契约 A2：原 POST /api/account/proxy { action } 拆成
     /proxy/api/<资源>（Gray 2026-12-04 定：proxy 是一个站，同 atlas 产品 /<产品>/api/ 的写法）；全部 root（Gray 2026-11-11 定 root，不加新组） */
  ...[
    ['GET', '/proxy/api/sources', '状态：公钥头尾、令牌状态、各源（sub status）'],
    ['POST', '/proxy/api/sources', '加机场 / 同名改链接（sub add）'],
    ['PATCH', '/proxy/api/sources/:name', '改名 / 开关（sub mv、sub on、sub off）'],
    ['DELETE', '/proxy/api/sources/:name', '删源（sub rm）'],
    ['POST', '/proxy/api/sources/:name/upload', '上传文件 / 同名覆盖（sub upload）'],
    ['POST', '/proxy/api/sources/:name/refresh', '立即拉这一个机场源（sub update）'],
    ['GET', '/proxy/api/sources/:name/nodes', '该源没加上国旗的节点原名（sub map ls）'],
    ['GET', '/proxy/api/mappings', '映射词与丢弃词（sub map）'],
    ['POST', '/proxy/api/mappings', '加丢弃词 / 加改映射（sub map set）'],
    ['DELETE', '/proxy/api/mappings/:word', '删映射词 / 丢弃词（sub map rm）'],
    ['GET', '/proxy/api/subscriptions', '令牌原文 + base（sub show）'],
    ['POST', '/proxy/api/subscriptions/rotate', '换新令牌，旧链接全部失效（sub token）'],
    ['POST', '/proxy/api/keys', '换 age 公钥并重加密（sub key）'],
    ['GET', '/proxy/api/fingerprints', '看指纹（sub fp）'],
    ['POST', '/proxy/api/fingerprints', '改指纹（sub fp <值>）'],
  ].map(([method, path, why]) => R({ method, path, level: 'root', worker: 'account', why: '代理订阅管理：' + why, decided: 'Gray 2026-11-11 定 root，不加新组' })),
  R({ method: 'PUT', path: '/api/avatar', level: 'webmaster', worker: 'account', why: '换站点头像（全站一份配置，归站长 styrigx）', decided: '定稿 v5.5 §五：avatar、prefs 写入 webmaster（站长 + root）；§七：全站只有一份配置（Gray 2026-11-11 18:10–18:39）' }),
  R({ method: 'DELETE', path: '/api/avatar', level: 'webmaster', worker: 'account', why: '删站点头像（回默认）', del: 'item', decided: '定稿 v5.5 §五：同上' }),
  R({ method: 'GET', path: '/avatar/:file', level: 'public', worker: 'account', why: '头像图片（页面路径）' }),
  R({ method: 'GET', path: '/api/profile', level: 'public', worker: 'account', why: '站点个人资料（公开数据）', decided: 'Gray 2026-11-11 定 public：资料是公开数据（KV_PROFILE 只放公开数据）' }),
  R({ method: 'PUT', path: '/api/profile', level: 'webmaster', worker: 'account', why: '改站点个人资料（站长资料，不是每个用户一份）',
    decided: 'Gray 2026-11-11 定稿 v4：站长（styrigx）+ root（root 由 permits 放行），其余一律拒；名片只有一份，属于站长' }),
  R({ method: 'GET', path: '/api/prefs', level: 'user', worker: 'account', why: '读设置云同步（全站一份配置，归站长 styrigx；普通用户只能看）', decided: '定稿 v5.5 §七：全站只有一份配置，普通用户只能看' }),
  R({ method: 'PUT', path: '/api/prefs', level: 'webmaster', worker: 'account', why: '写设置云同步（全站一份配置）', decided: '定稿 v5.5 §五：avatar、prefs 写入 webmaster（站长 + root）' }),
  /* v6 P4：数字健康 POST / GET /api/wellbeing 随数字健康整套删除（定稿 v5.5 §四、§五） */

  /* ---------- 奇趣接口 styrigx-atlas（styrigx.com/curio/api/*，不经网关；space/workers/atlas/src/curio/routes.js；路径按 API 契约 A4 curio，Gray 2026-12-08 定） ---------- */
  R({ method: 'GET', path: '/curio/api/me', product: 'curio', kind: 'read', worker: 'atlas', why: '这位访客在奇趣能做什么：{use, manage}（按 action private / manage 问）' }),
  R({ method: 'GET', path: '/curio/api/categories', product: 'curio', kind: 'read', worker: 'atlas', why: '分类列表（分页；私密分类给 curio-use）' }),
  R({ method: 'POST', path: '/curio/api/categories', product: 'curio', kind: 'manage', worker: 'atlas', why: '建分类' }),
  R({ method: 'PATCH', path: '/curio/api/categories/:id', product: 'curio', kind: 'manage', worker: 'atlas', why: '改分类名 / 可见性' }),
  R({ method: 'DELETE', path: '/curio/api/categories/:id', product: 'curio', kind: 'manage', worker: 'atlas', why: '删分类：只删空分类（非空 409），按单条算', del: 'item' }),
  R({ method: 'POST', path: '/curio/api/categories/reorder', product: 'curio', kind: 'manage', worker: 'atlas', why: '分类排序' }),
  R({ method: 'GET', path: '/curio/api/links', product: 'curio', kind: 'read', worker: 'atlas', why: '收藏列表（分页；私密行给 curio-use）', decided: 'Gray 2026-11-11 定 public；组权限 v1.1 §七：私密行给 curio-use' }),
  R({ method: 'POST', path: '/curio/api/links', product: 'curio', kind: 'manage', worker: 'atlas', why: '加一条收藏' }),
  R({ method: 'PATCH', path: '/curio/api/links/:id', product: 'curio', kind: 'manage', worker: 'atlas', why: '改一条收藏（含换分类）' }),
  R({ method: 'DELETE', path: '/curio/api/links/:id', product: 'curio', kind: 'manage', worker: 'atlas', why: '删一条收藏', del: 'item' }),
  R({ method: 'GET', path: '/curio/api/links/:id/icon', product: 'curio', kind: 'read', worker: 'atlas', why: '网站图标缓存（私密收藏的图标只给 curio-use，看不到 = 404）' }),
  R({ method: 'POST', path: '/curio/api/links/reorder', product: 'curio', kind: 'manage', worker: 'atlas', why: '一个分类里的收藏排序' }),
  R({ method: 'GET', path: '/curio/api/links/export', product: 'curio', level: 'root', worker: 'atlas', sudoTicket: true, why: '导出全部收藏（含私密）', decided: 'Gray 2026-11-11 定 root：导出全部收藏含私密' }),
  R({ method: 'POST', path: '/curio/api/links/import', product: 'curio', level: 'root', worker: 'atlas', sudoTicket: true, why: '批量导入书签（sudo 每次重验 = root）' }),
  R({ method: 'POST', path: '/curio/api/previews', product: 'curio', kind: 'manage', worker: 'atlas', why: '添加收藏时抓标题 / 图标（算在管理里）' }),
  /* 音乐（组权限 v1.1 §六；music 搬家设计稿 v1.1；路径按 API 契约 A4 music，Gray 2026-12-08 定）：styrigx.com/music/api/*，同一个 Worker（atlas；
     space/workers/atlas/src/music/routes.js）；product 'music'（组 music-use / music-manage 由 product 推出）。
     权限不进路径（SGX-API-001 §3.3）：歌单、歌手表、封面、头像公开（不含音频地址；size / type / has_lyrics 给 music-manage）；me 公开，按 private / manage 两档回能力；
     听（签播放令牌、取音频）= music-use；增改、上传、删一首 = music-manage；删专辑连曲目、合并 / 删歌手 = 结构删除 = root（音乐 v1.19 十二 M4 第 1 条） */
  R({ method: 'GET', path: '/music/api/me', product: 'music', kind: 'read', worker: 'atlas', why: '这位访客在音乐能做什么：{use, manage}（按 action private / manage 问）' }),
  R({ method: 'GET', path: '/music/api/albums', product: 'music', kind: 'read', worker: 'atlas', why: '歌单（分页；不含音频地址；size / type / has_lyrics 给 music-manage）' }),
  R({ method: 'POST', path: '/music/api/albums', product: 'music', kind: 'manage', worker: 'atlas', why: '新建专辑 / 单曲记录' }),
  R({ method: 'PATCH', path: '/music/api/albums/:id', product: 'music', kind: 'manage', worker: 'atlas', why: '改专辑 / 单曲记录' }),
  R({ method: 'DELETE', path: '/music/api/albums/:id', product: 'music', level: 'root', worker: 'atlas', sudoTicket: true, why: '删专辑连曲目一起删 = 结构删除', del: 'bulk' }),
  R({ method: 'GET', path: '/music/api/albums/:id/cover', product: 'music', level: 'public', worker: 'atlas', why: '专辑 / 单曲封面' }),
  R({ method: 'PUT', path: '/music/api/albums/:id/cover', product: 'music', kind: 'manage', worker: 'atlas', why: '上传 / 换封面' }),
  R({ method: 'POST', path: '/music/api/albums/:id/tracks', product: 'music', kind: 'manage', worker: 'atlas', why: '上传一首音轨' }),
  R({ method: 'POST', path: '/music/api/albums/:id/play', product: 'music', kind: 'use', worker: 'atlas', why: '签播放令牌（听歌）' }),
  R({ method: 'PATCH', path: '/music/api/tracks/:id', product: 'music', kind: 'manage', worker: 'atlas', why: '改曲目（名、曲序、歌词、歌手、移专辑、单曲年份）' }),
  R({ method: 'DELETE', path: '/music/api/tracks/:id', product: 'music', kind: 'manage', worker: 'atlas', why: '删一首（单曲唯一一首连空记录）', del: 'item' }),
  R({ method: 'GET', path: '/music/api/tracks/:id/audio', product: 'music', kind: 'use', worker: 'atlas', why: '取音频（令牌 + Range）' }),
  R({ method: 'HEAD', path: '/music/api/tracks/:id/audio', product: 'music', kind: 'use', worker: 'atlas', why: '同上' }),
  R({ method: 'GET', path: '/music/api/artists', product: 'music', level: 'public', worker: 'atlas', why: '歌手表（分页）' }),
  R({ method: 'PATCH', path: '/music/api/artists/:id', product: 'music', kind: 'manage', worker: 'atlas', why: '改歌手信息（名字、简介、风格）' }),
  R({ method: 'DELETE', path: '/music/api/artists/:id', product: 'music', level: 'root', worker: 'atlas', sudoTicket: true, why: '删歌手（名下没有作品才能删）= 结构删除', del: 'bulk' }),
  R({ method: 'GET', path: '/music/api/artists/:id/avatar', product: 'music', level: 'public', worker: 'atlas', why: '歌手头像' }),
  R({ method: 'PUT', path: '/music/api/artists/:id/avatar', product: 'music', kind: 'manage', worker: 'atlas', why: '上传 / 换歌手头像' }),
  R({ method: 'POST', path: '/music/api/artists/:id/merge', product: 'music', level: 'root', worker: 'atlas', sudoTicket: true, why: '把歌手并进另一位（原歌手删掉）= 结构删除', del: 'bulk' }),

  /* 游戏（路径按 API 契约 A4 games，Gray 2026-12-09 定）：styrigx.com/games/api/*，同一个 Worker（atlas；space/workers/atlas/src/games/routes.js）；
     product 'games'（组 games-use / games-manage 由 product 推出）。
     权限不进路径（SGX-API-001 §3.3）：列表、封面公开读，私密游戏与私密封面给 games-use（看不到 = 404）；me 公开，按 private / manage 两档回能力；
     增改、删一款、重排、换 / 删封面 = games-manage（删一款按单条算，不走 sudo 票） */
  R({ method: 'GET', path: '/games/api/me', product: 'games', kind: 'read', worker: 'atlas', why: '这位访客在游戏能做什么：{use, manage}（按 action private / manage 问）' }),
  R({ method: 'GET', path: '/games/api/games', product: 'games', kind: 'read', worker: 'atlas', why: '游戏列表（分页；私密游戏给 games-use）' }),
  R({ method: 'POST', path: '/games/api/games', product: 'games', kind: 'manage', worker: 'atlas', why: '新建一款游戏' }),
  R({ method: 'POST', path: '/games/api/games/reorder', product: 'games', kind: 'manage', worker: 'atlas', why: '全部游戏的新顺序' }),
  R({ method: 'PATCH', path: '/games/api/games/:id', product: 'games', kind: 'manage', worker: 'atlas', why: '改一款游戏' }),
  R({ method: 'DELETE', path: '/games/api/games/:id', product: 'games', kind: 'manage', worker: 'atlas', why: '删一款游戏（连封面）', del: 'item' }),
  R({ method: 'GET', path: '/games/api/games/:id/cover', product: 'games', kind: 'read', worker: 'atlas', why: '游戏封面（私密游戏的封面只给 games-use，看不到 = 404）' }),
  R({ method: 'PUT', path: '/games/api/games/:id/cover', product: 'games', kind: 'manage', worker: 'atlas', why: '上传 / 换游戏封面' }),
  R({ method: 'DELETE', path: '/games/api/games/:id/cover', product: 'games', kind: 'manage', worker: 'atlas', why: '删一张游戏封面', del: 'item' }),

  /* 书库（设计稿 space-tasks「2026-11-28 书库并入 space 设计稿-v1.0」；路径按 API 契约 A4 book，Gray 2026-12-08 定）：styrigx.com/book/api/*，
     同一个 Worker（atlas；space/workers/atlas/src/book/routes.js）；product 'book'（组 book-use / book-manage 由 product 推出）。
     权限不进路径（SGX-API-001 §3.3）：书目 / 文件 / 封面公开读，私密书给 book-use（看不到 = 404）；me 公开，按 private / manage 两档回能力；
     阅读进度 = book-use；计数、改 / 删一本、封面上传与补封面、分片上传 = book-manage */
  R({ method: 'GET', path: '/book/api/status', product: 'book', level: 'public', worker: 'atlas', why: '存储是否可用（前端据此显示上传入口）' }),
  R({ method: 'GET', path: '/book/api/me', product: 'book', kind: 'read', worker: 'atlas', why: '这位访客在书库能做什么：{use, manage}（按 action private / manage 问）' }),
  R({ method: 'GET', path: '/book/api/books', product: 'book', kind: 'read', worker: 'atlas', why: '书目列表（分页；私密书与阅读进度给 book-use）' }),
  R({ method: 'GET', path: '/book/api/books/count', product: 'book', kind: 'manage', worker: 'atlas', why: '全部书的本数与总字节（上传页统计）' }),
  R({ method: 'PATCH', path: '/book/api/books/:id', product: 'book', kind: 'manage', worker: 'atlas', why: '改书目信息 / 可见性 / 书单 / 封面' }),
  R({ method: 'DELETE', path: '/book/api/books/:id', product: 'book', kind: 'manage', worker: 'atlas', why: '删一本书（文件、封面、进度一起）', del: 'item' }),
  R({ method: 'GET', path: '/book/api/books/:id/file', product: 'book', kind: 'read', worker: 'atlas', why: '书文件（Range；私密书只给 book-use，看不到 = 404）' }),
  R({ method: 'GET', path: '/book/api/books/:id/cover', product: 'book', kind: 'read', worker: 'atlas', why: '封面（私密书的封面只给 book-use，看不到 = 404）' }),
  R({ method: 'GET', path: '/book/api/books/:id/progress', product: 'book', kind: 'use', worker: 'atlas', why: '读阅读进度' }),
  R({ method: 'PUT', path: '/book/api/books/:id/progress', product: 'book', kind: 'use', worker: 'atlas', why: '记阅读进度（读书本身的一部分，归 use）' }),
  R({ method: 'POST', path: '/book/api/covers', product: 'book', kind: 'manage', worker: 'atlas', why: '上传封面（键由服务端生成）' }),
  R({ method: 'POST', path: '/book/api/covers/backfill', product: 'book', kind: 'manage', worker: 'atlas', why: '补封面（只写回 cover_key）' }),
  R({ method: 'POST', path: '/book/api/uploads', product: 'book', kind: 'manage', worker: 'atlas', why: '开分片上传（≤ 500 MB）' }),
  R({ method: 'PUT', path: '/book/api/uploads/:id/parts/:n', product: 'book', kind: 'manage', worker: 'atlas', why: '传一个分片（可续传）' }),
  R({ method: 'POST', path: '/book/api/uploads/:id/complete', product: 'book', kind: 'manage', worker: 'atlas', why: '合并分片、写书目' }),
  R({ method: 'POST', path: '/book/api/uploads/:id/abort', product: 'book', kind: 'manage', worker: 'atlas', why: '取消分片上传' }),

  /* ---------- 日刻接口 styrigx-atlas（styrigx.com/daymark/api/*，不经网关；space/workers/atlas/src/daymark/routes.js；2026-11-14 由 daymark-core 合并进 atlas） ---------- */
  R({ method: 'GET', path: '/daymark/api/me', product: 'daymark', kind: 'read', worker: 'atlas', why: '这位访客在日刻能做什么：{use, manage}（按 action private / manage 问）' }),
  R({ method: 'GET', path: '/daymark/api/quotes', product: 'daymark', kind: 'read', worker: 'atlas', why: '句子列表（分页；私密句子与随手一笔给 daymark-use）', decided: 'Gray 2026-11-11 定 public；组权限 v1.1 §七：私密句子给 daymark-use' }),
  R({ method: 'POST', path: '/daymark/api/quotes', product: 'daymark', kind: 'manage', worker: 'atlas', why: '新增句子' }),
  R({ method: 'PATCH', path: '/daymark/api/quotes/:id', product: 'daymark', kind: 'manage', worker: 'atlas', why: '改句子' }),
  R({ method: 'DELETE', path: '/daymark/api/quotes/:id', product: 'daymark', kind: 'manage', worker: 'atlas', why: '删一句（日记条目）', del: 'item' }),
  R({ method: 'GET', path: '/daymark/api/collections', product: 'daymark', kind: 'read', worker: 'atlas', why: '百味专题列表（分页；含私密句子的部分只给 daymark-use）' }),
  R({ method: 'POST', path: '/daymark/api/collections', product: 'daymark', kind: 'manage', worker: 'atlas', why: '新建专题' }),
  R({ method: 'PATCH', path: '/daymark/api/collections/:id', product: 'daymark', kind: 'manage', worker: 'atlas', why: '改专题 / 重设专题里的句子和顺序' }),
  R({ method: 'DELETE', path: '/daymark/api/collections/:id', product: 'daymark', level: 'root', worker: 'atlas', sudoTicket: true, why: '删整个专题（句子本身不删）= 结构删除', del: 'bulk',
    decided: 'Gray 2026-11-11 定 root：删整个专题 = 结构删除' }),
  R({ method: 'POST', path: '/daymark/api/collections/reorder', product: 'daymark', kind: 'manage', worker: 'atlas', why: '专题排序' }),
  R({ method: 'GET', path: '/daymark/api/today', product: 'daymark', level: 'public', worker: 'atlas', why: '今日一句（主站首页、顶栏、余响）' }),
  R({ method: 'PUT', path: '/daymark/api/today', product: 'daymark', kind: 'manage', worker: 'atlas', why: '设为今日' }),
  R({ method: 'GET', path: '/daymark/api/days', product: 'daymark', level: 'public', worker: 'atlas', why: '按日浏览' }),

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
  { worker: 'ai', entry: 'POST /ask', caller: 'janus POST /api/answers（AI_SERVICE）', why: '回答本身；门在网关（ai-use 组）' },
  { worker: 'ai', entry: 'GET /find', caller: 'janus GET /api/find', why: '关键词搜索（公开）' },
  { worker: 'ai', entry: 'GET /models', caller: 'janus GET /api/models', why: '模型列表（ai-use 组）' },
  { worker: 'ai', entry: 'GET /healthz', caller: 'styrigx-status 监测', why: '健康检查' },
  { worker: 'status', entry: 'GET /summary', caller: 'janus GET /api/status（STATUS）', why: '监测数据（status-use 组）' },
  { worker: 'account', entry: 'AccountService.fetch', caller: 'janus FORWARDING（ACCOUNT）', why: '上表 /api/devices*、/proxy/api/*、/api/avatar*、/api/profile、/api/prefs、/api/identity、/avatar/*' },
  { worker: 'account', entry: 'AccountVerifier.admit / createAudits / admitSudoTickets', caller: 'janus（ACCOUNT_VERIFIER）', why: 'v6 会话判定（只读）/ root 特权操作留痕（v6 P4 起 authorize 删除）/ D-3 a′ 一次性 sudo 票核销' },
  { worker: 'janus', entry: 'JanusVerifier.admit / createAudits / admitSudoTickets', caller: 'atlas（JANUS）', why: 'admit / createAudits / admitSudoTickets 原样转给账号 Worker（v6 P4 起 session、ShareJanitor、conclusion 删除）' },
  { worker: 'account', entry: 'AccountJanitor.purgeExpiredUsers', caller: 'styrigx-status 每日一轮（JOB_ACCOUNT）', why: '到期满 30 天的用户自动删除（v6 P2c）' },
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
/* 产品组名档只认本行产品的组（第 12 条）：带 product 的行，组名档（不是 public / user / webmaster / root）必须是 `<本产品>-use|manage` */
for (const r of ROUTE_ACCESS) {
  if (r.product === undefined) continue;
  const own = [useGroupOf(r.product), manageGroupOf(r.product)];
  for (const l of [r.level].concat(r.actions ? Object.values(r.actions) : [])) {
    if (['public', 'user', 'webmaster', 'root'].indexOf(l) !== -1) continue;
    if (own.indexOf(l) === -1) throw new Error('route-access: group ' + l + ' is not ' + r.product + "'s for " + r.method + ' ' + r.path);
  }
}
