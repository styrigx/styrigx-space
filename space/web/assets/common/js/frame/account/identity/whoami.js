/**
 * @fileoverview 轻量 whoami（前后台分离设计稿 v1.4 §十一第 11 条：身份读取从终端模块拆出）：POST /api/identity {action: 'whoami'}。
 * 浏览页的顶栏（盾牌、提示符、AI 窗口登入登出标签）只 import 这一个文件，不带终端与通行密钥代码；管理页的终端（topbar/admin.js）也用它。
 *
 * 只 import auth/（check-layers 规则 3）。
 */
import { postJSON } from '../../../auth/post-json.js';

/** 接口地址 */
export const IDENTITY_API = '/api/identity';

/** 当前 v6 身份：user（对象）/ null（访客）/ undefined（没问到，网络错） @returns {Promise<any>} */
export function whoami() {
  return postJSON(IDENTITY_API, { action: 'whoami' }).then(function (r) { return r && r.j && r.j.ok ? (r.j.user || null) : undefined; }, function () { return undefined; });
}
