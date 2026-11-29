/**
 * @fileoverview 上传队列（上传页 /book/admin/）：选文件 / 拖放 → 本地校验和解析（book-meta.js）→ 每本一张卡填信息 → 分片上传（upload-core.js）。
 * 一张卡的状态：parsing → ready → uploading → done / exists / cancelled / error；
 * error 里只要还留着续传状态（断网把重试用完），按钮是「续传」，从断开的那片接着传；否则是「重试」，从 init 重新开始。
 * 上传完的卡可以改书名、换封面（PUT /book/api/admin/book、POST admin/cover），2.5 秒后从队列里收起。
 *
 * e2e 用的调节口：页面脚本运行前设 window.__sgxBookUpload = { chunk, retryBase }（小分片、不等退避），生产不设。
 */
import { esc, api, fmtSize, genCoverHTML, coverImgHTML } from './book-core.js';
import { MAX_BYTES, checkMagic, sha256hex, parseEpub, parsePdf, toWebp600 } from './book-meta.js';
import { uploadBook, cancelUpload, canResume, partCount, CHUNK, RETRY_BASE, UploadError } from './upload-core.js';

/**
 * @param {HTMLElement} root 含 [data-bo-drop]、[data-bo-file]、[data-bo-queue] 的容器
 * @param {(key: string, vars?: Record<string, string|number>) => string} tx js.bookUpload 的取文案函数
 */
export function mountUploadQueue(root, tx) {
  const knobs = /** @type {any} */ (window).__sgxBookUpload || {};
  const chunk = Number(knobs.chunk) > 0 ? Number(knobs.chunk) : CHUNK;
  const retryBase = knobs.retryBase != null ? Number(knobs.retryBase) : RETRY_BASE;

  const drop = /** @type {HTMLElement} */ (root.querySelector('[data-bo-drop]'));
  const input = /** @type {HTMLInputElement} */ (root.querySelector('[data-bo-file]'));
  const box = /** @type {HTMLElement} */ (root.querySelector('[data-bo-queue]'));
  /** @type {any[]} */
  let queue = [];
  let seq = 0;

  /* ---------- 选文件 / 拖放 ---------- */
  drop.addEventListener('click', (e) => { if (!(/** @type {HTMLElement} */ (e.target)).closest('input')) input.click(); });
  drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  for (const ev of ['dragenter', 'dragover']) drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('is-over'); });
  for (const ev of ['dragleave', 'drop']) drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('is-over'); });
  drop.addEventListener('drop', (e) => { const dt = /** @type {DragEvent} */ (e).dataTransfer; if (dt && dt.files) addFiles(Array.from(dt.files)); });
  input.addEventListener('change', () => {
    /* FileList 是活的：先拷成数组再清空 */
    const files = Array.from(input.files || []);
    input.value = '';
    addFiles(files);
  });

  /** @param {File[]} files */
  async function addFiles(files) {
    for (const f of files) await addFile(f);
  }

  /** @param {File} file */
  async function addFile(file) {
    const item = {
      uid: 'q' + (++seq), file, format: '', title: '', author: '', lang: '', tags: '', visibility: 'private', inShelf: false,
      sha256: '', coverBlob: null, coverURL: '', pages: 0, status: 'parsing', progress: 0, speed: 0, err: '',
      uploadId: null, key: null, parts: null, ctl: null, book: null,
    };
    queue.push(item);
    render();
    try {
      if (file.size > MAX_BYTES) { fail(item, tx('errSize')); return; }
      const chk = await checkMagic(file);
      if (!chk.ok) { fail(item, tx(chk.why === 'ext' ? 'errExt' : chk.why === 'mimetype' ? 'errMime' : 'errMagic')); return; }
      item.format = chk.format;
      const meta = chk.format === 'epub' ? await parseEpub(file) : await parsePdf(file);
      Object.assign(item, { title: meta.title, author: meta.author, lang: meta.lang, coverBlob: meta.coverBlob, pages: meta.pages });
      if (item.coverBlob) item.coverURL = URL.createObjectURL(item.coverBlob);
      item.sha256 = await sha256hex(file);
      item.status = 'ready';
    } catch (e) {
      item.status = 'error';
      item.err = (e && e.message) || String(e);
    }
    render();
  }

  /** @param {any} item @param {string} msg */
  function fail(item, msg) { item.status = 'error'; item.err = msg; render(); }

  /* ---------- 渲染 ---------- */
  /** @param {any} item */
  function statusHTML(item) {
    const pct = Math.round(item.progress * 100);
    const chip = (cls, label) => '<span class="bo-st bo-st-' + cls + '">' + esc(label) + '</span>';
    if (item.status === 'parsing') return chip('busy', tx('parsing'));
    if (item.status === 'ready') return chip('ready', tx('ready'));
    if (item.status === 'uploading') return chip('busy', tx('uploading', { n: pct }) + (item.speed > 0 ? ' · ' + fmtSize(item.speed) + '/s' : ''));
    if (item.status === 'done') return chip('done', tx('done'));
    if (item.status === 'exists') return chip('warn', tx('exists')) + (item.book && item.book.title ? ' <span class="bo-q-sub">《' + esc(item.book.title) + '》</span>' : '');
    if (item.status === 'cancelled') return chip('off', tx('cancelled'));
    if (item.status === 'error' && canResume(item)) return chip('warn', tx('paused', { done: item.parts.length, total: partCount(item, chunk) }));
    if (item.status === 'error') return chip('err', tx('failed'));
    return '';
  }

  /** @param {any} item */
  function thumb(item) {
    const t = item.title || item.file.name;
    return '<span class="bo-cover bo-q-cover">' + (item.coverURL ? coverImgHTML(item.coverURL, t, '', 'sm') : genCoverHTML(t, '', 'sm')) + '</span>';
  }

  /** @param {string} act @param {string} k @param {string} label @param {boolean} [disabled] */
  function cmd(act, k, label, disabled) {
    return '<button type="button" class="sgx-cmd" data-qact="' + act + '"' + (disabled ? ' disabled' : '') + '><span class="sgx-cmd-k" translate="no">' + esc(k) + '</span><i>' + esc(label) + '</i></button>';
  }

  /** @param {string} f @param {string} label @param {boolean} on */
  function sw(f, label, on) {
    return '<label class="bo-sw"><input type="checkbox" role="switch" data-f="' + f + '"' + (on ? ' checked' : '') + '><span class="bo-sw-t" aria-hidden="true"></span><span data-sw-l>' + esc(label) + '</span></label>';
  }

  /** @param {any} item */
  function card(item) {
    const edit = item.status === 'ready' || item.status === 'error' || item.status === 'parsing' || item.status === 'cancelled';
    const field = (f, label, val, ph) => '<label class="bo-field"><span>' + esc(label) + '</span><input class="bo-in" data-f="' + f + '" value="' + esc(val) + '" placeholder="' + esc(ph || '') + '"' + (edit ? '' : ' disabled') + '></label>';
    let acts = '';
    if (item.status === 'ready' || item.status === 'cancelled') acts = cmd('upload', 'put', tx('upload')) + cmd('remove', 'rm', tx('remove'));
    else if (item.status === 'error') acts = (item.format ? cmd('upload', canResume(item) ? 'put -c' : 'put', tx(canResume(item) ? 'resume' : 'retry')) : '') + cmd('remove', 'rm', tx('remove'));
    else if (item.status === 'uploading') acts = cmd('cancel', '^C', tx('cancel'));
    else if (item.status === 'exists') acts = cmd('remove', 'rm', tx('remove'));
    const pct = Math.round(item.progress * 100);
    const prog = item.status === 'uploading'
      ? '<div class="bo-prog" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '"><i data-prog style="width:' + pct + '%"></i></div>' : '';
    const err = item.status === 'error' && item.err ? '<p class="bo-q-err" data-err>' + esc(tx('errUpload', { msg: item.err })) + '</p>' : '';
    return '<article class="bo-q" data-q="' + item.uid + '" data-status="' + item.status + '">'
      + '<div class="bo-q-head">' + thumb(item)
      + '<div class="bo-q-info"><p class="bo-q-name">' + esc(item.file.name) + '</p>'
      + '<p class="bo-q-meta">' + esc((item.format || '…').toUpperCase()) + ' · ' + esc(fmtSize(item.file.size)) + '</p>'
      + '<p class="bo-q-st" data-st>' + statusHTML(item) + '</p>' + prog + err + '</div></div>'
      + (item.format ? '<div class="bo-q-form">' + field('title', tx('title'), item.title) + field('author', tx('author'), item.author)
        + field('lang', tx('lang'), item.lang) + field('tags', tx('tags'), item.tags, tx('tagsPh')) + '</div>'
        + '<div class="bo-q-sws">' + sw('vis', item.visibility === 'public' ? tx('pub') : tx('priv'), item.visibility === 'public') + sw('inShelf', tx('inShelf'), item.inShelf) + '</div>' : '')
      + (acts ? '<div class="sgx-cmds">' + acts + '</div>' : '')
      + '</article>';
  }

  /** @param {any} item */
  function doneCard(item) {
    const meta = [item.author, (item.format || '').toUpperCase(), fmtSize(item.file.size)].filter(Boolean).join(' · ');
    const editor = item.editing
      ? '<div class="bo-q-edit"><input class="bo-in" data-titleinput value="' + esc(item.title) + '" aria-label="' + esc(tx('title')) + '">'
        + (item.metaErr ? '<p class="bo-q-err">' + esc(tx('saveFail', { msg: item.metaErr })) + '</p>' : '')
        + '<div class="sgx-cmds">' + cmd('savemeta', ':w', tx('save')) + cmd('cancelmeta', ':q', tx('cancel')) + '</div></div>' : '';
    return '<article class="bo-q is-done" data-q="' + item.uid + '" data-status="done">'
      + '<div class="bo-q-head">' + thumb(item) + '<div class="bo-q-info"><p class="bo-q-name">' + esc(item.title || item.file.name) + '</p>'
      + (meta ? '<p class="bo-q-meta">' + esc(meta) + '</p>' : '') + '<p class="bo-q-st" data-st>' + statusHTML(item) + '</p></div></div>'
      + (item.coverErr ? '<p class="bo-q-err">' + esc(tx('saveFail', { msg: item.coverErr })) + '</p>' : '')
      + '<div class="sgx-cmds">' + cmd('editmeta', 'mv', tx('editMeta'), item.coverBusy) + cmd('cover', 'cp', tx('replaceCover'), item.coverBusy) + '</div>'
      + editor + '<input type="file" accept="image/*" data-coverfile hidden></article>';
  }

  function render() {
    box.innerHTML = queue.map((it) => (it.status === 'done' ? doneCard(it) : card(it))).join('');
  }

  /** 上传中只改进度条和状态，不重画整张卡（输入框焦点不丢） @param {any} item */
  function paintProgress(item) {
    const el = box.querySelector('[data-q="' + item.uid + '"]');
    if (!el) return;
    const pct = Math.round(item.progress * 100);
    const bar = /** @type {HTMLElement|null} */ (el.querySelector('[data-prog]'));
    if (bar) { bar.style.width = pct + '%'; if (bar.parentElement) bar.parentElement.setAttribute('aria-valuenow', String(pct)); }
    const st = el.querySelector('[data-st]');
    if (st) st.innerHTML = statusHTML(item);
  }

  /** @param {Element} t */
  const itemOf = (t) => { const c = t.closest('[data-q]'); return c ? queue.find((q) => q.uid === c.getAttribute('data-q')) : null; };

  box.addEventListener('input', (e) => {
    const t = /** @type {HTMLInputElement} */ (e.target);
    const item = itemOf(t);
    const f = t.getAttribute('data-f');
    if (item && f && ['title', 'author', 'lang', 'tags'].includes(f)) item[f] = t.value;
  });
  box.addEventListener('change', (e) => {
    const t = /** @type {HTMLInputElement} */ (e.target);
    const item = itemOf(t);
    if (!item) return;
    if (t.hasAttribute('data-coverfile')) {
      const f = t.files && t.files[0];
      t.value = '';
      if (f) replaceCover(item, f);
      return;
    }
    const f = t.getAttribute('data-f');
    if (f === 'vis') {
      item.visibility = t.checked ? 'public' : 'private';
      const l = t.parentElement && t.parentElement.querySelector('[data-sw-l]');
      if (l) l.textContent = t.checked ? tx('pub') : tx('priv');
    } else if (f === 'inShelf') item.inShelf = t.checked;
  });
  box.addEventListener('click', (e) => {
    const btn = /** @type {HTMLElement} */ (e.target).closest('[data-qact]');
    if (!btn) return;
    const item = itemOf(btn);
    if (!item) return;
    const act = btn.getAttribute('data-qact');
    if (act === 'upload') upload(item);
    else if (act === 'cancel') cancel(item);
    else if (act === 'remove') remove(item);
    else if (act === 'editmeta') {
      item.editing = true; item.metaErr = '';
      render();
      const inp = /** @type {HTMLInputElement|null} */ (box.querySelector('[data-q="' + item.uid + '"] [data-titleinput]'));
      if (inp) { inp.focus(); try { inp.select(); } catch (x) { /* 忽略 */ } }
    } else if (act === 'savemeta') saveMeta(item);
    else if (act === 'cancelmeta') { item.editing = false; item.metaErr = ''; render(); }
    else if (act === 'cover') {
      const fi = /** @type {HTMLInputElement|null} */ (box.querySelector('[data-q="' + item.uid + '"] [data-coverfile]'));
      if (fi) fi.click();
    }
  });

  /* ---------- 上传 / 取消 / 移除 ---------- */
  /** @param {any} item */
  async function upload(item) {
    if (item.status === 'uploading') return;
    if (!String(item.title || '').trim()) item.title = item.file.name.replace(/\.(epub|pdf)$/i, '');
    item.status = 'uploading';
    item.err = '';
    item.speed = 0;
    if (!canResume(item)) item.progress = 0;
    item.ctl = new AbortController();
    render();
    try {
      const r = await uploadBook(item, { api, chunk, retryBase, signal: item.ctl.signal, onProgress: paintProgress });
      if (r.status === 'exists') { item.status = 'exists'; item.book = r.book; render(); return; }
      item.status = 'done';
      item.book = { id: r.id };
      render();
      setTimeout(() => {
        if (item.editing || item.coverBusy) return;
        queue = queue.filter((q) => q !== item);
        render();
      }, 2500);
    } catch (e) {
      if (item.status === 'cancelled' || (item.ctl && item.ctl.signal.aborted)) { item.status = 'cancelled'; render(); return; }
      item.status = 'error';
      item.err = e instanceof UploadError ? (e.key ? tx(e.key) : e.raw) : ((e && e.message) || String(e));
      if (e instanceof UploadError && e.retries > 0) item.err = tx('retried', { msg: item.err, n: e.retries });
      render();
    }
  }

  /** @param {any} item */
  async function cancel(item) {
    item.status = 'cancelled';
    await cancelUpload(item, api, item.ctl);
    render();
  }

  /** 移除（上传中要先取消） @param {any} item */
  function remove(item) {
    if (item.status === 'uploading') return;
    if (item.coverURL) { try { URL.revokeObjectURL(item.coverURL); } catch (e) { /* 忽略 */ } }
    queue = queue.filter((q) => q !== item);
    render();
  }

  /* ---------- 传完以后：改书名、换封面 ---------- */
  /** @param {any} item */
  async function saveMeta(item) {
    const inp = /** @type {HTMLInputElement|null} */ (box.querySelector('[data-q="' + item.uid + '"] [data-titleinput]'));
    const title = inp ? inp.value.trim() : item.title;
    if (!title || !item.book) { item.editing = false; render(); return; }
    try {
      const r = await api('admin/book?id=' + encodeURIComponent(item.book.id), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title }) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      item.title = title;
      item.editing = false;
      item.metaErr = '';
    } catch (e) {
      item.metaErr = (e && e.message) || String(e);
    }
    render();
  }

  /** @param {any} item @param {File} file */
  async function replaceCover(item, file) {
    if (!item.book) return;
    item.coverBusy = true; item.coverErr = '';
    render();
    try {
      const webp = await toWebp600(file);
      const key = 'book/covers/' + item.book.id + '.webp';
      const r = await api('admin/cover?key=' + encodeURIComponent(key), { method: 'POST', headers: { 'Content-Type': 'image/webp' }, body: webp });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const saved = (await r.json()).key || key;
      const r2 = await api('admin/book?id=' + encodeURIComponent(item.book.id), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ coverKey: saved }) });
      if (!r2.ok) throw new Error('HTTP ' + r2.status);
      if (item.coverURL) { try { URL.revokeObjectURL(item.coverURL); } catch (e) { /* 忽略 */ } }
      item.coverBlob = webp;
      item.coverURL = URL.createObjectURL(webp);
    } catch (e) {
      item.coverErr = (e && e.message) || String(e);
    }
    item.coverBusy = false;
    render();
  }

  return { items: () => queue };
}
