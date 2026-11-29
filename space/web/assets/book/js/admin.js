/**
 * @fileoverview 上传页 /book/admin/（layouts/book/admin.html）：先看存储开没开（GET /book/api/status）、有没有 book-manage（GET admin/books 200），
 * 都行才露出上传区（upload-queue.js），并在说明下面写「共 N 本 · 已用 X」。没有 book-manage 只显示提示，页面上没有任何上传入口。
 */
import { i18nTable } from '../../common/js/i18n/i18n.js';
import { api, fmtSize, storageEnabled, installCoverFallback } from './book-core.js';
import { setVendorBase } from './book-meta.js';
import { mountUploadQueue } from './upload-queue.js';

const tx = i18nTable('bookUpload');

async function boot() {
  const main = /** @type {HTMLElement|null} */ (document.getElementById('bo-main'));
  if (!main) return;
  setVendorBase(main.getAttribute('data-bo-vendor') || '');
  installCoverFallback(document);
  const show = (id) => { const el = document.getElementById(id); if (el) el.hidden = false; };
  const loading = document.getElementById('bo-loading');
  const done = () => { if (loading) loading.hidden = true; };
  if (!(await storageEnabled())) { done(); show('bo-closed'); return; }
  let stats = null;
  try {
    const r = await api('admin/books');
    if (r.ok) stats = await r.json();
  } catch (e) { stats = null; }
  done();
  if (!stats) { show('bo-auth'); return; }
  show('bo-up');
  const line = document.getElementById('bo-stats');
  if (line && stats.total > 0) { line.textContent = tx('stats', { n: stats.total, size: fmtSize(stats.bytes || 0) }); line.hidden = false; }
  mountUploadQueue(/** @type {HTMLElement} */ (document.getElementById('bo-up')), tx);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
