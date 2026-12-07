// space/workers/atlas/src/curio/api/previews.js
// POST /api/previews   body {url}  —— 添加收藏时抓网页的标题、简介、图标。v6 路由档 curio-manage（算在收藏的管理里）；必须同源（非同源 403 common.origin_denied）。
// 抓取规则和安全限制见 _preview.js（只抓公网 http/https、6 秒、256 KB、最多 3 次跳转）。
// 返回 data {url, title, desc, icon}（url 是跳转后的最终地址）；网址不合格 400 common.bad_params（detail.field url）；
// 抓不到 502 curio.preview_failed，detail.reason：blocked、timeout、fetch、too_many_redirects、http_<状态>。
import { ok, fail, methodNotAllowed } from '../../common/http.js';
import { originDenied, readJson } from './_rest.js';
import { cleanUrl } from './_store.js';
import { fetchPreview } from './_preview.js';

export async function onRequestPost(context) {
  const denied = originDenied(context.request);
  if (denied) return denied;
  const { body, response } = await readJson(context.request);
  if (response) return response;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail('common.bad_request');
  const url = cleanUrl(body.url);
  if (!url) return fail('common.bad_params', { field: 'url' });
  const r = await fetchPreview(url, context.fetchImpl);
  if (!r.ok) return fail('curio.preview_failed', { reason: r.reason });
  return ok({ url: r.url, title: r.title, desc: r.desc, icon: r.icon });
}

export function onRequest() {
  return methodNotAllowed('POST');
}
