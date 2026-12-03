/**
 * GET /api/space-audit：状态页审计卡的数据。
 *
 * - 路由档 root（账号 Worker 判，admit/identity-admit.js newSessionConclusion）：没身份 → 401 common.unauthorized；有身份不是 root → 403 common.forbidden。
 * - 数据只来自账号 Worker 的身份审计（account_user_audit 里的 su / sudo，不含登录失败），经 ACCOUNT_VERIFIER.auditList 读，
 *   会话 cookie 原样交过去由账号 Worker 重新判。本 Worker 不读写自己 D1 的任何审计行。
 * - 新的在前，最多 AUDIT_SHOW 条；成功信封 { ok: true, data: [条目…] }，条目字段 ts、ipPrefix、ok、uid、command（账号 Worker 给的形状，A2 照 SGX-API-001 §6 改）。
 * - auditList 读失败 → 503 common.unavailable；没绑 ACCOUNT_VERIFIER 或它没有 auditList → 500 common.internal；意外抛错 → 500 common.internal。响应不缓存（lib/http.js）。
 */
import { ok, fail } from '../lib/http.js';
import { newSessionConclusion } from '../admit/identity-admit.js';

/** 显示条数 */
export const AUDIT_SHOW = 50;

/** @param {any} context */
export async function onRequestGet(context) {
  try {
    return await handleGet(context);
  } catch (e) {
    return fail('common.internal');
  }
}

/** @param {any} context */
async function handleGet(context) {
  const { request, env } = context;
  const v = env && env.ACCOUNT_VERIFIER;
  if (!v || typeof v.auditList !== 'function') return fail('common.internal');
  const v6 = await newSessionConclusion(env, request);
  if (!v6.allowed) return v6.signedIn ? fail('common.forbidden') : fail('common.unauthorized');
  let r;
  try {
    r = await v.auditList(request.headers.get('Cookie') || '');
  } catch (e) {
    return fail('common.unavailable');
  }
  if (!r || r.ok !== true || !Array.isArray(r.items)) return fail('common.unavailable');
  const items = r.items.filter((x) => x && Number.isFinite(Number(x.ts))).sort((x, y) => Number(y.ts) - Number(x.ts)).slice(0, AUDIT_SHOW);
  return ok(items);
}
