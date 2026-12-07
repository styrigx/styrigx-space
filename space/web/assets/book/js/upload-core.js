/**
 * @fileoverview 分片上传（接口 POST /book/api/uploads → PUT uploads/<id>/parts/<n> → POST uploads/<id>/complete，取消 POST uploads/<id>/abort；
 * book-manage + 同源；API 契约 A4 book：信封 + 错误码）。
 * 只有流程，没有 DOM：上传页 upload-queue.js 调它；单测（tests/book/upload-core.test.mjs）拿真的接口代码（atlas 书库 + 内存 D1 / R2）
 * 当 fetch 跑全流程，断网、续传、会话失效都在那里测。
 *
 * 一本书一次上传（item 上记着续传要的状态：uploadId（= 接口回的 id）、key、已传完的 parts）：
 * 1. 没有可续传的状态就开上传（带 SHA-256；409 book.exists = 书库里已有，结果 exists）。
 * 2. 按 chunk 切片，从 parts.length 那片接着传。每片单独重试：
 *    - 网络错误最多 5 次、能重试的服务端错误（book.empty_part、未知 5xx）最多 3 次，退避 retryBase × 2^(第几次 − 1)；
 *    - 不能重试的（文件头不对、存储出错、4xx）直接失败；会话没了（404 book.upload_not_found、410 book.upload_expired）→ 清掉状态、从头自动重来一次。
 * 3. 有封面先传封面（POST covers，键由服务端生成），再 complete（书名等元数据 + 分片清单 + cover_key）。
 * 失败时：只要那一片的每次失败都是网络错误（networkOnly），就保留 uploadId / key / parts，用户点「续传」从断开的那片接着传
 * （上传会话 2 小时内有效，过期了接口回 book.upload_expired，走上面的自动重来）；别的失败清掉状态，下次从头开始。
 */

/** 每片 10 MB（R2 分片除最后一片外至少 5 MB） */
export const CHUNK = 10 * 1024 * 1024;
/** 第 1 次重试前等多久（毫秒），之后翻倍 */
export const RETRY_BASE = 800;
export const MAX_NET_TRIES = 5;
export const MAX_SERVER_TRIES = 3;

/** 失败：key 是 js.bookUpload 里的文案键（没有对应文案时 key = ''，显示 raw）；raw 是接口错误码或 HTTP 状态 */
export class UploadError extends Error {
  /** @param {string} key @param {string} raw @param {{retries?: number, networkOnly?: boolean, sessionGone?: boolean}} [o] */
  constructor(key, raw, o = {}) {
    super(raw || key);
    this.key = key;
    this.raw = raw;
    this.retries = o.retries || 0;
    this.networkOnly = !!o.networkOnly;
    this.sessionGone = !!o.sessionGone;
  }
}

/** 会话没了（从头重来）的码 */
const SESSION_GONE = ['book.upload_not_found', 'book.upload_expired'];
/** 接口已经中止了这次上传的分片错误：重试只会再错一次 */
const PART_FINAL = ['book.storage_error', 'book.storage_unavailable', 'common.internal'];

/** 接口回的错误 → 文案键 @param {number} status @param {string} code */
function keyOf(status, code) {
  if (status === 401 || code === 'common.forbidden' || code === 'common.unauthorized' || code === 'common.origin_denied') return 'errNoManage';
  if (SESSION_GONE.includes(code) || status === 404 || status === 410) return 'errSession';
  if (code === 'book.bad_file_magic') return 'errBadMagic';
  if (code === 'book.empty_part') return 'errEmptyPart';
  if (code === 'book.storage_unavailable' || code === 'book.storage_error') return 'errStorage';
  return '';
}

/**
 * 读一个失败响应的错误码（信封 error.code）。
 * @param {Response} res @returns {Promise<string>}
 */
async function codeOf(res) {
  try {
    const j = await res.clone().json();
    if (j && j.error && typeof j.error.code === 'string') return j.error.code;
  } catch (e) { /* 不是 JSON */ }
  return '';
}

/** 成功响应的 data（信封） @param {Response} res */
async function dataOf(res) {
  const j = await res.json();
  return j && j.ok === true ? j.data : null;
}

/**
 * 分片失败怎么办：retryable（同一片再试）、sessionGone（会话没了，从头重来）。
 * @param {Response} res
 */
export async function describePartError(res) {
  const code = await codeOf(res);
  const sessionGone = SESSION_GONE.includes(code) || res.status === 404 || res.status === 410;
  /* book.empty_part：会话还在，可以重传这一片；别的 4xx、接口已经中止了上传的（文件头、存储、意外）重试只会再错一次 */
  const retryable = !sessionGone && (code === 'book.empty_part' || (res.status >= 500 && !PART_FINAL.includes(code)));
  const key = keyOf(res.status, code) || (code === 'common.internal' ? 'errPart' : '');
  return { code: code || 'HTTP ' + res.status, key, retryable, sessionGone };
}

/** 失败响应 → UploadError（开上传 / 封面 / complete 用） @param {Response} res */
async function fail(res) {
  const code = await codeOf(res);
  return new UploadError(keyOf(res.status, code), code || 'HTTP ' + res.status);
}

/** 409 book.exists 的 detail（{id[, title]}） @param {Response} res */
async function existing(res) {
  try {
    const j = await res.json();
    return (j && j.error && j.error.detail) || null;
  } catch (e) {
    return null;
  }
}

/** 标签输入（逗号 / 中文逗号分隔）→ 数组 @param {string} s */
export function splitTags(s) {
  return String(s || '').split(/[,，]/).map((x) => x.trim()).filter(Boolean);
}

/**
 * @typedef {Object} UploadDeps
 * @property {(path: string, opts?: RequestInit) => Promise<Response>} api  同 book-core.js api（相对 /book/api）
 * @property {number} [chunk] 每片字节数（默认 CHUNK）
 * @property {number} [retryBase] 退避基数（默认 RETRY_BASE）
 * @property {(ms: number) => Promise<void>} [sleep]
 * @property {AbortSignal} [signal]
 * @property {(item: any) => void} [onProgress] 每传完一片、封面、complete 时调
 */

/**
 * 传一本书（可续传）。item 要有 file、format（epub / pdf）、sha256、title、author、lang、tags（字符串）、visibility、inShelf、coverBlob、pages。
 * 成功 → { status: 'done', id }；书库里已有 → { status: 'exists', book }（book = 409 的 detail：{id[, title]}）。失败抛 UploadError（被 signal 中止时抛的是 AbortError）。
 * @param {any} item @param {UploadDeps} deps
 */
export async function uploadBook(item, deps) {
  let restarted = false;
  for (;;) {
    try {
      return await attempt(item, deps);
    } catch (e) {
      const aborted = deps.signal && deps.signal.aborted;
      if (e instanceof UploadError && e.sessionGone && !restarted && !aborted) {
        reset(item);
        restarted = true;
        item.progress = 0;
        if (deps.onProgress) deps.onProgress(item);
        continue;
      }
      /* 只有纯网络错误保留续传状态；其他失败（接口已中止 / 4xx / 会话问题）下次从 init 开始 */
      if (!(e instanceof UploadError && e.networkOnly)) reset(item);
      throw e;
    }
  }
}

/** 清掉续传状态 @param {any} item */
export function reset(item) {
  item.uploadId = null;
  item.key = null;
  item.parts = null;
}

/** 有没有可续传的状态 @param {any} item */
export function canResume(item) {
  return !!(item.uploadId && item.key && Array.isArray(item.parts) && item.parts.length > 0);
}

/** 一共几片 @param {any} item @param {number} chunk */
export function partCount(item, chunk) {
  return Math.max(1, Math.ceil(item.file.size / chunk));
}

/** @param {any} item @param {UploadDeps} deps */
async function attempt(item, deps) {
  const api = deps.api;
  const chunk = deps.chunk || CHUNK;
  const base = deps.retryBase == null ? RETRY_BASE : deps.retryBase;
  const sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const signal = deps.signal;
  const tick = () => { if (deps.onProgress) deps.onProgress(item); };
  const json = (body) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });

  if (!canResume(item)) {
    const r = await api('uploads', json({ filename: item.file.name, size: item.file.size, sha256: item.sha256, format: item.format }));
    if (r.status === 409) return { status: 'exists', book: await existing(r) };
    if (!r.ok) throw await fail(r);
    const init = await dataOf(r);
    item.uploadId = init.id;
    item.key = init.key;
    item.parts = [];
  }
  const at = 'uploads/' + encodeURIComponent(item.uploadId);

  const total = item.file.size;
  const n = partCount(item, chunk);
  const parts = item.parts;
  let lastT = Date.now(), lastB = 0, sent = 0;
  for (let i = parts.length; i < n; i++) {
    const blob = item.file.slice(i * chunk, Math.min(total, (i + 1) * chunk));
    const q = at + '/parts/' + (i + 1);
    let tries = 0, first = null, allNet = true, etag = null, ok = false;
    while (!ok) {
      tries++;
      let res = null, net = false, why = null;
      try {
        res = await api(q, { method: 'PUT', body: blob, signal });
      } catch (e) {
        if (signal && signal.aborted) throw e;
        net = true;
        why = { key: 'errNetwork', code: (e && e.message) || 'network', retryable: true, sessionGone: false };
      }
      if (res) {
        if (res.ok) { etag = (await dataOf(res)).etag; ok = true; break; }
        allNet = false;
        why = await describePartError(res);
        if (why.sessionGone) throw new UploadError('errSession', why.code, { sessionGone: true });
      }
      if (!first) first = why;
      if (!why.retryable || tries >= (net ? MAX_NET_TRIES : MAX_SERVER_TRIES)) {
        throw new UploadError(first.key, first.code, { retries: tries - 1, networkOnly: allNet });
      }
      await sleep(base * Math.pow(2, tries - 1));
    }
    parts.push({ part_number: i + 1, etag });
    sent += blob.size;
    const now = Date.now(), dt = (now - lastT) / 1000;
    if (dt >= 1) { item.speed = (sent - lastB) / dt; lastT = now; lastB = sent; }
    item.progress = ((i + 1) / n) * 0.9;
    tick();
  }

  let coverKey = null;
  if (item.coverBlob) {
    const r = await api('covers', { method: 'POST', headers: { 'Content-Type': 'image/webp' }, body: item.coverBlob, signal });
    if (!r.ok) throw await fail(r);
    coverKey = ((await dataOf(r)) || {}).key || null;
  }
  item.progress = 0.95;
  tick();

  const meta = {
    title: item.title, author: item.author, lang: item.lang, pages: item.pages || 0,
    tags: splitTags(item.tags), visibility: item.visibility === 'public' ? 'public' : 'private', in_shelf: item.inShelf ? 1 : 0,
  };
  const r = await api(at + '/complete', json({ parts, sha256: item.sha256, meta, cover_key: coverKey }));
  if (r.status === 409) {
    /* 并发里别人先传了同一本：接口已中止这次上传 */
    reset(item);
    return { status: 'exists', book: await existing(r) };
  }
  if (!r.ok) throw await fail(r);
  const done = await dataOf(r);
  item.coverKey = coverKey;
  item.progress = 1;
  reset(item);
  tick();
  return { status: 'done', id: done.id };
}

/**
 * 取消：中止请求，再请接口 abort（删 R2 分片和会话；失败不管，会话 2 小时后自己作废）。
 * @param {any} item @param {(path: string, opts?: RequestInit) => Promise<Response>} api @param {AbortController} [ctl]
 */
export async function cancelUpload(item, api, ctl) {
  if (ctl) { try { ctl.abort(); } catch (e) { /* 已经停了 */ } }
  if (item.uploadId) {
    try {
      await api('uploads/' + encodeURIComponent(item.uploadId) + '/abort', { method: 'POST' });
    } catch (e) { /* 忽略 */ }
  }
  reset(item);
}
