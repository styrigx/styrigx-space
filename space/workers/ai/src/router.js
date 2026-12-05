/**
 * @fileoverview styrigx-ai 的路由表（方案 5.2；P4-2 加 /models；v5 S4 加 /find）。没有 /search（P4-2 退役的旧名不复用）。
 *   POST /ask      → http/ask.js
 *   GET  /find     → http/find.js（关键词搜索，不调模型、只回公开条目；网关 GET /api/find 转进来）
 *   GET  /models   → http/models.js（可选模型列表，账号页用）
 *   GET  /healthz  → http/healthz.js
 * 别的路径 404 common.not_found；方法不对 405 common.method_not_allowed（信封，lib/http.js fail）。
 */
import * as ask from './http/ask.js';
import * as find from './http/find.js';
import * as healthz from './http/healthz.js';
import * as models from './http/models.js';
import { fail } from './lib/http.js';

/** @type {ReadonlyMap<string, Record<string, Function>>} */
export const ROUTES = new Map([
  ['/ask', { POST: ask.onRequestPost }],
  ['/find', { GET: find.onRequestGet }],
  ['/models', { GET: models.onRequestGet }],
  ['/healthz', { GET: healthz.onRequestGet }],
]);

/** @param {Request} request @param {any} env */
export function route(request, env) {
  const path = new URL(request.url).pathname;
  const r = ROUTES.get(path);
  if (!r) return fail('common.not_found');
  const h = r[request.method];
  if (!h) return fail('common.method_not_allowed');
  return h(request, env);
}
