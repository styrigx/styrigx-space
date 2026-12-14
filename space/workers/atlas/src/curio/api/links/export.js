// space/workers/atlas/src/curio/api/links/export.js
// GET /api/links/export[?lang=en]  —— 导出全部收藏为浏览器书签文件（Netscape HTML，Chrome / 三星浏览器都能导入）。成功回文件、不套信封。
// v6 路由档 root（含未公开的；账号 Worker 路由表 sudoTicket，非 root 带一次性 sudo 票）；必须同站（_lib.js 的 isSameSite：fetch 时浏览器带 Sec-Fetch-Site）。
// 前端：/admin/curio/ 收藏标签的「导出」（v1.4 §十二第 10 条），非 root 先领 GUI 通行密钥单次票（v6.5.5 第 17 条），fetch 拿 blob 再触发下载（要带 X-Sgx-Sudo 头，不能用普通链接）。
// 非同站 403 common.origin_denied；没有 v6 身份 401 common.unauthorized，档不够 403 common.forbidden（app.js 守卫）；没绑 D1 503 common.unavailable。未公开的也导出；文件里不带可见性（use）。
import { fail, methodNotAllowed } from '../../../common/http.js';
import { isSameSite } from '../_lib.js';
import { createAuditsOp } from '../_auth.js';
import { renderBookmarks } from '../_netscape.js';
import { LANGS, DEFAULT_LANG } from '../../search-index.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!isSameSite(request)) return fail('common.origin_denied');
  const db = env && env.D1_FINDS;
  if (!db) return fail('common.unavailable');
  const [cats, links] = await db.batch([
    db.prepare('SELECT id, name_zh, name_en FROM cats ORDER BY pos, id'),
    db.prepare('SELECT cat_id, url, name_zh, name_en, desc_zh, desc_en, created_at FROM links ORDER BY pos, id'),
  ]);
  const byId = new Map();
  const out = [];
  for (const r of cats.results || []) {
    const c = { name: { zh: r.name_zh, en: r.name_en }, links: [] };
    byId.set(r.id, c);
    out.push(c);
  }
  for (const r of links.results || []) {
    const c = byId.get(r.cat_id);
    if (c) c.links.push({ url: r.url, name: { zh: r.name_zh, en: r.name_en }, desc: { zh: r.desc_zh, en: r.desc_en }, created_at: r.created_at });
  }
  /* 默认英文（全站默认语言）；前端导出链接总带 ?lang=<页面语言>，只认本站语言列表里的 */
  const want = new URL(request.url).searchParams.get('lang') || '';
  const lang = LANGS.includes(want) ? want : DEFAULT_LANG;
  const now = Date.now();
  const day = new Date(now + 8 * 3600e3).toISOString().slice(0, 10).replace(/-/g, '');
  /* 割接：经 v6 放进来的 root 导出全部收藏（含未公开的）留痕 */
  await createAuditsOp(context, 'export curio bookmarks');
  return new Response(renderBookmarks(out, lang, now), {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Disposition': 'attachment; filename="curio-' + day + '.html"',
      'Cache-Control': 'private, no-store',
    },
  });
}

export function onRequest() {
  return methodNotAllowed('GET');
}
