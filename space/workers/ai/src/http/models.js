/**
 * @fileoverview GET /models：可选模型列表（P4-2）。网关 GET /api/models 转进来（A3 起；原 GET /api/ai），账号页「AI 模型」一行和 AI 窗口用它画选项。
 * 200 { ok: true, data: { default, models: [{ id, label, provider }], can_choose } }（信封，SGX-API-001 §4.1；A3 起 canChoose 改 can_choose）
 *   can_choose = 这次请求带账号结论头（X-Styrigx-Account-Session: 1）：只有带它才能切，否则只用默认模型。
 * 只读 KV（model/models.js），不调模型、不读钥匙。
 */
import { loadModels, publicModels } from '../model/models.js';
import { ok } from '../lib/http.js';
import { ACCOUNT_SESSION_HEADER } from './ask.js';

/** @param {Request} request @param {any} env */
export async function onRequestGet(request, env) {
  const reg = await loadModels(env);
  return ok({ ...publicModels(reg), can_choose: request.headers.get(ACCOUNT_SESSION_HEADER) === '1' });
}
