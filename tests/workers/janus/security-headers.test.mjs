/**
 * 安全响应头（PR D，workers #3 / #4 / web-templates P2 CSP）：
 * - security-headers.js：强制 CSP 里没有任何 script / style / default 指令；Report-Only 带上所有内联脚本哈希；HSTS 不带 includeSubDomains / preload
 * - 网关：锁屏首页、内页 302、/admin 未登录 302 到登录页、www / 别的域名 301、pages.dev 301、门内页、?return= 302、/api/* 401 / 403、500 都带全套头
 *   子站经网关的响应只有 HSTS（不套主站 CSP）；原样回源的静态资源不改
 * - 书库阅读器 /book/read/、/book/zh/read/（设计稿 space-tasks「2026-12-01 书库阅读器 CSP 设计稿」）：强制 CSP 含 script-src（self + 全部哈希，
 *   不含 blob: / unsafe-*）、自己的 Report-Only；网关和 _headers 两处给出的值逐字相同
 * - Pages：_worker.js 的 301 带和 security-headers.js 一致的头；_headers 解析后每个路径最多一条 Cache-Control、安全头恰好一份且和模块一致
 * - 模板：会执行的内联脚本只剩 baseof 的 5 段 + alias，且 alias 正文是常量（每页一个哈希）；没有 on*="…" 属性（P4-2b 删了 search-redirect）
 *
 * 运行：node --test tests/workers/janus/security-headers.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { v6Space } from '../_v6admit.mjs';
import { genKeyPair, authD1For } from '../_harness.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '../../..');
const SH = await import(REPO + '/space/workers/janus/src/lib/security-headers.js');
const { INLINE_SCRIPT_HASHES } = await import(REPO + '/space/workers/janus/src/lib/csp-hashes.js');
const worker = (await import(REPO + '/space/workers/janus/src/handler.js')).default;
const { parseHeaders, headersFor, matchPattern } = await import(REPO + '/space/scripts/lib/pages-headers.mjs');
const gen = await import(REPO + '/space/scripts/gen/gen-csp.mjs');


function makeKv() {
  const m = new Map();
  return {
    m,
    async get(k) { const v = m.get(k); return v === undefined ? null : v; }, /* 纪元在 D1（authD1For），KV 里没有 lock-epoch → 0 */
    async getWithMetadata(k) { const v = m.get(k); return { value: v ?? null, metadata: null }; },
    async put(k, v) { m.set(k, v); },
    async delete(k) { m.delete(k); },
    async list() { return { keys: [], list_complete: true }; },
  };
}
function baseEnv(over = {}) {
  const kv = makeKv();
  return { SGX_ENV: 'production', SGX_SITE: 'space', KV_LOCK_DOOR: kv, D1_JANUS: authD1For(kv), KV_ACCOUNT_LOGIN: kv, ACCOUNT_VERIFIER: v6Space({}), ...over };
}
const CTX = { waitUntil() {} };
const PAGE = '<!DOCTYPE html><html lang="zh"><head></head><body><!-- SGX-DESKTOP-START -->desk<!-- SGX-DESKTOP-END -->x</body></html>';

/** 生产路径：网关发子请求回源（fetch），这里替换掉 */
async function withOrigin(body, fn, init = { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }) {
  const orig = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (req) => { calls.push(req); return new Response(body, init); };
  try { return await fn(calls); } finally { globalThis.fetch = orig; }
}

const MAIN = SH.mainSiteHeaderList();
function assertMainHeaders(res, label) {
  for (const [k, v] of MAIN) assert.equal(res.headers.get(k), v, label + ' ' + k);
}
function assertNoMainOnlyHeaders(res, label) {
  for (const k of ['Content-Security-Policy', 'Content-Security-Policy-Report-Only', 'X-Frame-Options', 'Permissions-Policy']) {
    assert.equal(res.headers.get(k), null, label + ' 不该有 ' + k);
  }
}
const SUB = SH.subsiteHeaderList();
/** 子站：低风险的一组都在，主站独有的 Permissions-Policy / Report-Only 不在，强制 CSP 不含 form-action */
function assertSubsiteHeaders(res, label) {
  for (const [k, v] of SUB) assert.equal(res.headers.get(k), v, label + ' ' + k);
  for (const k of ['Content-Security-Policy-Report-Only', 'Permissions-Policy']) {
    assert.equal(res.headers.get(k), null, label + ' 不该有 ' + k);
  }
  assert.doesNotMatch(res.headers.get('Content-Security-Policy'), /form-action|script-src|style-src|default-src/, label);
}

/** 解析 CSP：指令名 → 值列表 */
function cspDirectives(csp) {
  const out = new Map();
  for (const part of csp.split(';')) {
    const t = part.trim();
    if (!t) continue;
    const [name, ...vals] = t.split(/\s+/);
    assert.equal(out.has(name.toLowerCase()), false, '重复指令 ' + name);
    out.set(name.toLowerCase(), vals);
  }
  return out;
}

/* ---------------- 模块本身 ---------------- */

test('强制 CSP 只含不会拦脚本的指令：没有 script-src / style-src / default-src 等，也没有 unsafe-*', () => {
  const d = cspDirectives(SH.CSP_ENFORCED);
  assert.deepEqual([...d.keys()].sort(), ['base-uri', 'form-action', 'frame-ancestors', 'object-src']);
  assert.deepEqual(d.get('frame-ancestors'), ["'none'"]);
  assert.deepEqual(d.get('object-src'), ["'none'"]);
  assert.deepEqual(d.get('base-uri'), ["'self'"]);
  assert.deepEqual(d.get('form-action'), ["'self'"]);
  for (const bad of ['script-src', 'script-src-elem', 'script-src-attr', 'style-src', 'default-src', 'connect-src', 'img-src', 'require-trusted-types-for', 'trusted-types', 'sandbox']) {
    assert.equal(d.has(bad), false, bad);
  }
  assert.doesNotMatch(SH.CSP_ENFORCED, /script|unsafe|nonce|sha256/i);
  /* 强制的那一份所有出口都一样：_worker.js 的常量也要过同一条 */
  const pw = readFileSync(REPO + '/space/web/static/_worker.js', 'utf8');
  const m = pw.match(/'Content-Security-Policy': "([^"]+)"/);
  assert.ok(m, '_worker.js 里有强制 CSP');
  assert.equal(m[1], SH.CSP_ENFORCED);
});

test('Report-Only CSP：script-src 是 self + 每个内联脚本哈希，没有 unsafe-inline / unsafe-eval；外连只有天气（日刻合并 PR3 起同源）；报告送 /api/csp-report', () => {
  assert.ok(INLINE_SCRIPT_HASHES.length >= 5, '至少有 baseof 的首屏脚本');
  for (const h of INLINE_SCRIPT_HASHES) assert.match(h, /^sha256-[A-Za-z0-9+/]{43}=$/);
  const d = cspDirectives(SH.CSP_REPORT_ONLY);
  const script = d.get('script-src');
  assert.equal(script[0], "'self'");
  assert.deepEqual(script.slice(1).sort(), INLINE_SCRIPT_HASHES.map((h) => "'" + h + "'").sort());
  assert.doesNotMatch(script.join(' '), /unsafe|\*|https?:/);
  assert.deepEqual(d.get('default-src'), ["'self'"]);
  assert.deepEqual(d.get('connect-src'), ["'self'", 'https://api.open-meteo.com', 'https://geocoding-api.open-meteo.com']);
  assert.deepEqual(d.get('frame-ancestors'), ["'none'"]);
  assert.deepEqual(d.get('object-src'), ["'none'"]);
  /* 报到同源 /api/csp-report（2026-11-09）：网关只记日志、回 204，不写 KV / D1（匿名流量不能触发存储写入，见 csp-report.test.mjs） */
  assert.deepEqual(d.get('report-uri'), ['/api/csp-report']);
  assert.deepEqual(d.get('report-to'), ['csp-endpoint']);
  assert.equal(SH.REPORTING_ENDPOINTS, 'csp-endpoint="/api/csp-report"');
  assert.deepEqual(MAIN.find(([k]) => k === 'Reporting-Endpoints'), ['Reporting-Endpoints', 'csp-endpoint="/api/csp-report"']);
  /* 强制的那一份不报也不变 */
  assert.doesNotMatch(SH.CSP_ENFORCED, /report/);
});

test('书库阅读器 CSP：强制 = 主站 4 条 + script-src（self + 每个哈希，不含 blob: / unsafe-*）；Report-Only 是自己那条；其余头同主站', () => {
  const d = cspDirectives(SH.CSP_BOOK_READER_ENFORCED);
  assert.deepEqual([...d.keys()], ['frame-ancestors', 'object-src', 'base-uri', 'form-action', 'script-src']);
  assert.ok(SH.CSP_BOOK_READER_ENFORCED.startsWith(SH.CSP_ENFORCED + '; '), '主站 4 条原样保留');
  const script = d.get('script-src');
  assert.equal(script[0], "'self'");
  assert.deepEqual(script.slice(1).sort(), INLINE_SCRIPT_HASHES.map((h) => "'" + h + "'").sort());
  assert.doesNotMatch(script.join(' '), /blob:|data:|unsafe|\*|https?:|nonce/);
  assert.doesNotMatch(SH.CSP_BOOK_READER_ENFORCED, /blob:|unsafe-inline|unsafe-eval|style-src|default-src/);
  /* 阅读器页面自己的 5 段首屏脚本（主题色板、语言、布局等）都得在：缺一个，强制模式下首屏脚本就被拦 */
  for (const h of ['sha256-BOcRDIJMD/HxGN7joO+iSrbjurJ10i76zHAbUkuT8O0=', 'sha256-7qYDdWePABK+keOWp0u5j/vFecqFMaHFwsubsxkMpXA=', 'sha256-ca/QDnaxlXKUqkEM0aAV7Do3oHSGxM+UxhTBj0Lpi/8=']) {
    assert.ok(script.includes("'" + h + "'"), h);
  }
  const ro = cspDirectives(SH.CSP_BOOK_READER_REPORT_ONLY);
  assert.deepEqual(Object.fromEntries(ro), {
    'default-src': ["'self'"],
    'script-src': script,
    'style-src': ["'self'", "'unsafe-inline'", 'blob:'],
    'img-src': ["'self'", 'data:', 'blob:'],
    'font-src': ["'self'", 'data:', 'blob:'],
    'media-src': ["'self'", 'data:', 'blob:'],
    'connect-src': ["'self'"],
    'frame-src': ['blob:'],
    'worker-src': ["'self'"],
    'manifest-src': ["'self'"],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'frame-ancestors': ["'none'"],
    'report-uri': ['/api/csp-report'],
    'report-to': ['csp-endpoint'],
  });
  assert.notEqual(SH.CSP_BOOK_READER_REPORT_ONLY, SH.CSP_REPORT_ONLY);
  /* 同名同序，只换两条 CSP */
  const book = SH.bookReaderHeaderList();
  assert.deepEqual(book.map(([k]) => k), MAIN.map(([k]) => k));
  for (const [i, [k, v]] of book.entries()) {
    if (k === 'Content-Security-Policy') assert.equal(v, SH.CSP_BOOK_READER_ENFORCED);
    else if (k === 'Content-Security-Policy-Report-Only') assert.equal(v, SH.CSP_BOOK_READER_REPORT_ONLY);
    else assert.equal(v, MAIN[i][1], k);
  }
  assert.deepEqual([...SH.BOOK_READER_PATTERNS], ['/book/read/*', '/book/zh/read/*']);
  for (const p of ['/book/read/', '/book/read/index.html', '/book/zh/read/']) assert.equal(SH.isBookReaderPath(p), true, p);
  for (const p of ['/book/', '/book/zh/', '/book/read', '/book/admin/', '/book/api/x', '/read/', '/book/reader/', '/blog/read/']) assert.equal(SH.isBookReaderPath(p), false, p);
});

test('HSTS 一年、不带 includeSubDomains / preload；Permissions-Policy 不碰通行密钥和定位', () => {
  assert.equal(SH.HSTS, 'max-age=31536000');
  assert.doesNotMatch(SH.HSTS, /includeSubDomains|preload/i);
  assert.doesNotMatch(SH.PERMISSIONS_POLICY, /publickey-credentials|geolocation|clipboard|web-share/);
  for (const f of SH.PERMISSIONS_POLICY.split(',')) assert.match(f.trim(), /^[a-z-]+=\(\)$/);
});

test('applyMainSiteHeaders：只读头的响应（Response.redirect）也能加；已有的 Referrer-Policy 不覆盖，其余覆盖', () => {
  const r = SH.applyMainSiteHeaders(Response.redirect('https://styrigx.com/', 301));
  assert.equal(r.status, 301);
  assert.equal(r.headers.get('Location'), 'https://styrigx.com/');
  assertMainHeaders(r, 'redirect');
  const nr = SH.applyMainSiteHeaders(new Response(null, { status: 302, headers: { 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'SAMEORIGIN' } }));
  assert.equal(nr.headers.get('Referrer-Policy'), 'no-referrer');
  assert.equal(nr.headers.get('X-Frame-Options'), 'DENY');
  const sub = SH.applySubsiteHeaders(new Response('x'));
  assertSubsiteHeaders(sub, 'subsite');
});

test('子站安全头：强制 CSP 只有三条非脚本指令；子站已有的头不覆盖（HSTS 除外）', () => {
  const d = cspDirectives(SH.CSP_SUBSITE_ENFORCED);
  assert.deepEqual([...d.keys()].sort(), ['base-uri', 'frame-ancestors', 'object-src']);
  const own = SH.applySubsiteHeaders(new Response('x', { headers: {
    'Strict-Transport-Security': 'max-age=60',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'",
  } }));
  assert.equal(own.headers.get('Strict-Transport-Security'), SH.HSTS);
  assert.equal(own.headers.get('X-Frame-Options'), 'SAMEORIGIN');
  assert.equal(own.headers.get('Referrer-Policy'), 'no-referrer');
  assert.equal(own.headers.get('Content-Security-Policy'), "default-src 'self'");
  const red = SH.applySubsiteHeaders(Response.redirect('https://styrigx.com/', 302));
  assert.equal(red.status, 302);
  assertSubsiteHeaders(red, 'redirect');
  const st = SH.applySubsiteStaticHeaders(new Response('x', { headers: { 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'public, max-age=60' } }));
  assert.equal(st.headers.get('Strict-Transport-Security'), SH.HSTS);
  assert.equal(st.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(st.headers.get('Cache-Control'), 'public, max-age=60');
  assertNoMainOnlyHeaders(st, 'static');
  const keep = SH.applySubsiteStaticHeaders(new Response('x', { headers: { 'Strict-Transport-Security': 'max-age=60' } }));
  assert.equal(keep.headers.get('Strict-Transport-Security'), 'max-age=60');
  assert.equal(keep.headers.get('X-Content-Type-Options'), 'nosniff');
});

/* ---------------- 网关：主站 ---------------- */

test('网关·锁屏首页（未登录 /、/zh/）：200 锁屏态 + 全套安全头 + private, no-store', async () => {
  await withOrigin(PAGE, async () => {
    for (const p of ['/', '/zh/', '/?lock=1&return=%2Fdisplay%2F']) {
      const res = await worker.fetch(new Request('https://styrigx.com' + p), baseEnv(), CTX);
      assert.equal(res.status, 200, p);
      assert.match(await res.text(), /data-sgx-lock-session="locked"/);
      assertMainHeaders(res, p);
      assert.equal(res.headers.get('Cache-Control'), 'private, no-store');
      assert.equal(res.headers.get('X-SGX-Runtime'), 'worker');
    }
  });
});

test('网关·未登录内页 → 200 页面（v5 S3 不 302），带全套安全头；要进站的接口 401 也带', async () => {
  await withOrigin(PAGE, async (calls) => {
    const res = await worker.fetch(new Request('https://styrigx.com/chat/'), baseEnv(), CTX);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Location'), null);
    assertMainHeaders(res, 'locked page');
    assert.equal(calls.length, 1);
    const api = await worker.fetch(new Request('https://styrigx.com/api/audits'), baseEnv(), CTX);
    assert.equal(api.status, 401);
    assertMainHeaders(api, 'entry 401');
  });
});

test('网关·/admin 302（管理页 GUI 登录设计稿 v1.2 §十二 12.9、12.12）：未登录 /admin/ 302 到登录页，带全套主站安全头、private, no-store', async () => {
  await withOrigin(PAGE, async (calls) => {
    for (const [p, loc] of [['/admin/', '/admin/login/?next=%2Fadmin%2F'], ['/zh/admin/daymark/', '/zh/admin/login/?next=%2Fzh%2Fadmin%2Fdaymark%2F']]) {
      const res = await worker.fetch(new Request('https://styrigx.com' + p), baseEnv(), CTX);
      assert.equal(res.status, 302, p);
      assert.equal(res.headers.get('Location'), loc, p);
      assert.equal(res.headers.get('Cache-Control'), 'private, no-store', p);
      assert.equal(res.headers.get('X-SGX-Runtime'), 'worker', p);
      assertMainHeaders(res, p);
    }
    assert.equal(calls.length, 0, '302 之前不回源');
  });
});

test('网关·域名跳转：www 301、别的域名 301 / 403、styrigx-space.pages.dev 301，都带安全头', async () => {
  const cases = [
    ['https://www.styrigx.com/display/', 301],
    ['https://evil.example/display/', 301],
    ['https://evil.example/api/lock-entry', 403],
    ['https://styrigx-space.pages.dev/display/', 301],
  ];
  for (const [u, st] of cases) {
    const res = await worker.fetch(new Request(u), baseEnv(), CTX);
    assert.equal(res.status, st, u);
    assertMainHeaders(res, u);
  }
});

test('网关·有 v6 会话的人打开页面 200，都带安全头（v6 P4 起进站后的 ?return= 302 随进站签发删除，/?return= 只是首页）', async () => {
  const pw = 'sgx-session=styrigx';
  const tk = 'sgx-session=alice';
  await withOrigin(PAGE, async () => {
    const cases = [
      ['/security/lock/', pw, 200],
      ['/chat/', pw, 200],
      ['/security/lock/', tk, 200],
      ['/account/', tk, 200],
      ['/?return=%2Fchat%2F', pw, 200],
    ];
    for (const [p, cookie, st] of cases) {
      const res = await worker.fetch(new Request('https://styrigx.com' + p, { headers: { Cookie: cookie } }), baseEnv(), CTX);
      assert.equal(res.status, st, p);
      assertMainHeaders(res, p);
    }
  });
});

test('网关·Pages 自己的跳转（补尾斜杠 308）经网关交回时也带安全头', async () => {
  const pw = 'sgx-session=styrigx';
  await withOrigin('', async () => {
    const res = await worker.fetch(new Request('https://styrigx.com/display', { headers: { Cookie: pw } }), baseEnv(), CTX);
    assert.equal(res.status, 308);
    assert.equal(res.headers.get('Location'), '/display/');
    assertMainHeaders(res, '308');
  }, { status: 308, headers: { Location: '/display/' } });
});

test('网关·/api/*：401、有身份但档不够的 403 forbidden、404 都带安全头，Cache-Control 不被安全头改掉', async () => {
  const tk = 'sgx-session=alice';
  const r1 = await worker.fetch(new Request('https://styrigx.com/api/audits'), baseEnv(), CTX);
  assert.equal(r1.status, 401);
  assertMainHeaders(r1, '401');
  const r2 = await worker.fetch(new Request('https://styrigx.com/api/audits', { headers: { Cookie: tk } }), baseEnv(), CTX);
  assert.equal(r2.status, 403);
  assert.deepEqual((await r2.clone().json()).error, { code: 'common.forbidden' });
  /* JSON 响应统一由 space/workers/janus/src/lib/http.js json() 发，默认 private, no-store（以前这一处手写 no-store） */
  assert.equal(r2.headers.get('Cache-Control'), 'private, no-store');
  assertMainHeaders(r2, '403 forbidden');
  const r3 = await worker.fetch(new Request('https://styrigx.com/api/geo/x'), baseEnv(), CTX);
  assert.equal(r3.status, 401);
  assertMainHeaders(r3, '404');
});

test('网关·SGX_SITE 配错（500）和未处理异常（500）也带安全头', async () => {
  const r1 = await worker.fetch(new Request('https://styrigx.com/'), baseEnv({ SGX_SITE: 'blog' }), CTX);
  assert.equal(r1.status, 500);
  assertMainHeaders(r1, 'misconfig');
  const orig = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('boom'); };
  try {
    const r2 = await worker.fetch(new Request('https://styrigx.com/'), baseEnv(), CTX);
    assert.equal(r2.status, 500);
    assertMainHeaders(r2, 'unhandled');
  } finally {
    globalThis.fetch = orig;
  }
});

test('网关·原样回源的静态资源（/css/、/robots.txt）不改头：由 Pages 的 _headers 负责', async () => {
  await withOrigin('body{}', async () => {
    const res = await worker.fetch(new Request('https://styrigx.com/css/main.abc.css'), baseEnv(), CTX);
    assert.equal(res.headers.get('X-SGX-Runtime'), null);
    assert.equal(res.headers.get('Content-Security-Policy'), null);
  }, { status: 200, headers: { 'Content-Type': 'text/css' } });
});

test('网关·预览（Pages 的 _worker.js，env.ASSETS）：锁屏首页同样带安全头', async () => {
  const env = baseEnv({
    SGX_ENV: 'preview',
    ASSETS: { fetch: async () => new Response(PAGE, { headers: { 'Content-Type': 'text/html' } }) },
  });
  const res = await worker.fetch(new Request('https://passkey-e2e.styrigx-space-test.pages.dev/'), env, CTX);
  assert.equal(res.status, 200);
  assertMainHeaders(res, 'preview');
});

/* ---------------- 网关：子站 ---------------- */

test('网关·子站：访客页面、401、会话有效的页面都带子站那组安全头，不套主站完整 CSP / Permissions-Policy', async () => {
  const pw = 'sgx-session=styrigx';
  await withOrigin('<html><head></head><body>blog</body></html>', async () => {
    for (const host of ['styrigx.com/blog', 'styrigx.com/daymark', 'styrigx.com/curio']) {
      const lock = await worker.fetch(new Request('https://' + host + '/posts/x/'), baseEnv(), CTX);
      assert.equal(lock.status, 200, host);
      assert.equal(lock.headers.get('Strict-Transport-Security'), SH.HSTS);
      assertSubsiteHeaders(lock, host + ' visitor page');
      const api = await worker.fetch(new Request('https://' + host + '/api/whatever'), baseEnv(), CTX); /* 漏到网关的 /<站>/api/* */
      assert.equal(api.status, 401);
      assert.equal(api.headers.get('Strict-Transport-Security'), SH.HSTS);
      assertSubsiteHeaders(api, host + ' 401');
      const page = await worker.fetch(new Request('https://' + host + '/posts/x/', { headers: { Cookie: pw } }), baseEnv(), CTX);
      assert.equal(page.status, 200);
      assert.equal(page.headers.get('Strict-Transport-Security'), SH.HSTS);
      assertSubsiteHeaders(page, host + ' page');
      assert.equal(page.headers.get('Cache-Control'), 'private, no-store');
    }
  });
  /* 子站静态资源原样回源，只补 HSTS、nosniff，不加 CSP / X-Frame-Options 等 */
  await withOrigin('x', async () => {
    for (const host of ['styrigx.com/blog', 'styrigx.com/daymark', 'styrigx.com/curio']) {
      const st = await worker.fetch(new Request('https://' + host + '/js/app.js'), baseEnv(), CTX);
      assert.equal(st.status, 200, host);
      assert.equal(st.headers.get('Strict-Transport-Security'), SH.HSTS, host);
      assert.equal(st.headers.get('X-Content-Type-Options'), 'nosniff', host);
      assert.equal(st.headers.get('Content-Type'), 'text/javascript', host);
      assertNoMainOnlyHeaders(st, host + ' static');
      assert.equal(st.headers.get('Referrer-Policy'), null, host);
    }
  }, { status: 200, headers: { 'Content-Type': 'text/javascript' } });
});

test('网关·书库阅读器 /book/read/、/book/zh/read/：一律换成阅读器那套头（覆盖 Pages 回来的主站值）；书库其他页面照旧子站那组', async () => {
  const pagesMain = Object.fromEntries(MAIN); /* 模拟 Pages 按 /* 回了主站那套：网关必须覆盖 */
  await withOrigin('<html><head></head><body>reader</body></html>', async () => {
    for (const p of ['/book/read/?id=x', '/book/zh/read/?id=x', '/book/read/', '/BOOK/Read/?id=x']) {
      for (const cookie of [null, 'sgx-session=styrigx']) {
        const res = await worker.fetch(new Request('https://styrigx.com' + p, cookie ? { headers: { Cookie: cookie } } : {}), baseEnv(), CTX);
        for (const [k, v] of SH.bookReaderHeaderList()) assert.equal(res.headers.get(k), v, p + ' ' + k);
        assert.match(res.headers.get('Content-Security-Policy'), /script-src 'self' 'sha256-/, p);
      }
    }
  }, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', ...pagesMain } });
  await withOrigin('<html><head></head><body>shelf</body></html>', async () => {
    const res = await worker.fetch(new Request('https://styrigx.com/book/'), baseEnv(), CTX);
    assertSubsiteHeaders(res, '/book/');
  });
});

/* ---------------- Pages ---------------- */

test('Pages _worker.js：pages.dev 的 301 带安全头，值和 security-headers.js 一致', async () => {
  const pagesWorker = (await import(REPO + '/space/web/static/_worker.js')).default;
  const res = await pagesWorker.fetch(new Request('https://abc.styrigx-space.pages.dev/chat/'), { ASSETS: { fetch: async () => new Response('x') } });
  assert.equal(res.status, 301);
  assert.equal(res.headers.get('Location'), 'https://styrigx.com/chat/');
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
  const want = Object.fromEntries(MAIN);
  for (const k of ['Strict-Transport-Security', 'X-Content-Type-Options', 'X-Frame-Options', 'Referrer-Policy', 'Content-Security-Policy']) {
    assert.equal(res.headers.get(k), want[k], k);
  }
});

const HEADERS_TEXT = readFileSync(REPO + '/space/web/static/_headers', 'utf8');
const RULES = parseHeaders(HEADERS_TEXT);

test('_headers 匹配器：splat / 精确 / 占位符', () => {
  assert.equal(matchPattern('/*', '/'), true);
  assert.equal(matchPattern('/css/*', '/css/main.x.css'), true);
  assert.equal(matchPattern('/css/*', '/cssx'), false);
  assert.equal(matchPattern('/fav/*', '/favicon.ico'), false);
  assert.equal(matchPattern('/og.png', '/og.png'), true);
  assert.equal(matchPattern('/og.png', '/ogXpng'), false);
  assert.equal(matchPattern('/a/:x/b', '/a/1/b'), true);
  assert.equal(matchPattern('/a/:x/b', '/a/1/2/b'), false);
  /* detach 按文件顺序：排在宽规则后面的「先 ! 再写」只留自己的值；排在前面的 detach 不起作用，照样拼接（CF 文档 2026-11-30 版） */
  const after = headersFor(parseHeaders('/*\n  X-A: a\n/x/*\n  ! X-A\n  X-A: b\n'), '/x/1');
  assert.equal(after.headers.get('x-a'), 'b');
  assert.equal(after.counts.get('x-a'), 1);
  assert.equal(headersFor(parseHeaders('/*\n  X-A: a\n/x/*\n  ! X-A\n  X-A: b\n'), '/y').headers.get('x-a'), 'a');
  const before = headersFor(parseHeaders('/x/*\n  ! X-A\n  X-A: b\n/*\n  X-A: a\n'), '/x/1');
  assert.equal(before.headers.get('x-a'), 'b, a');
  /* 合并语义：同名头两条规则都命中 → 逗号拼接（这就是 workers #4 的 bug 形状） */
  const dup = headersFor(parseHeaders('/*\n  Cache-Control: a\n/x/*\n  Cache-Control: b\n'), '/x/1');
  assert.equal(dup.headers.get('cache-control'), 'a, b');
  assert.equal(dup.counts.get('cache-control'), 2);
});

test('_headers：每个路径最多一条 Cache-Control（不再逗号拼接）、安全头恰好一份且等于 security-headers.js', () => {
  const expectCC = {
    '/css/main.4699.css': 'public, max-age=31536000, immutable',
    '/js/sgx/chunk-X.js': 'public, max-age=31536000, immutable',
    '/fav/x.png': 'public, max-age=31536000, immutable',
    '/images/a.webp': 'public, max-age=86400',
    '/fonts/inter-latin.woff2': 'public, max-age=300',
    '/avatar/96.webp': 'public, max-age=300',
    '/favicon.ico': 'public, max-age=300',
    '/favicon.svg': 'public, max-age=300',
    '/og.png': 'public, max-age=300',
    '/robots.txt': 'public, max-age=300',
    '/sitemap.xml': 'public, max-age=300',
    /* 书库（第五个子站）：带指纹的 css / js 长期缓存；阅读器第三方库文件名不带哈希，每次重新验证；页面不写 */
    '/book/css/main.min.abc.css': 'public, max-age=31536000, immutable',
    '/book/js/reader.abc.js': 'public, max-age=31536000, immutable',
    '/book/vendor/pdfjs/pdf.worker.min.mjs': 'no-cache',
    '/book/vendor/foliate-js/view.js': 'no-cache',
    '/book/read/': undefined,
    '/book/read/index.html': undefined,
    '/book/zh/read/': undefined,
    '/book/': undefined,
    '/book/zh/': undefined,
    /* 页面和要先解锁的数据：不写 Cache-Control（Pages 默认 max-age=0, must-revalidate；页面网关再改成 private, no-store） */
    '/': undefined,
    '/display/': undefined,
    '/files-index.json': undefined,
    '/index.xml': undefined,
    '/zh/index.xml': undefined,
  };
  for (const [p, cc] of Object.entries(expectCC)) {
    const { headers, counts } = headersFor(RULES, p);
    assert.equal(headers.get('cache-control'), cc, p);
    assert.ok((counts.get('cache-control') || 0) <= 1, p + ' Cache-Control 只能一条');
    /* 书库阅读器是阅读器那套，其余路径主站那套 */
    for (const [k, v] of SH.isBookReaderPath(p) ? SH.bookReaderHeaderList() : MAIN) {
      assert.equal(counts.get(k.toLowerCase()), 1, p + ' ' + k + ' 恰好一份');
      assert.equal(headers.get(k.toLowerCase()), v, p + ' ' + k);
    }
  }
  /* 每一个头在所有路径上都不会被拼接 */
  for (const p of Object.keys(expectCC)) {
    for (const [k, n] of headersFor(RULES, p).counts) assert.equal(n, 1, p + ' ' + k);
  }
  /* detach 只出现在生成段的书库阅读器规则里，只去掉两条 CSP（其余不靠 detach） */
  const detached = RULES.filter((r) => r.detach.length).map((r) => [r.pattern, r.detach]);
  assert.deepEqual(detached, SH.BOOK_READER_PATTERNS.map((p) => [p, ['content-security-policy', 'content-security-policy-report-only']]));
  const gs = HEADERS_TEXT.indexOf(gen.GEN_START), ge = HEADERS_TEXT.indexOf(gen.GEN_END);
  for (const m of HEADERS_TEXT.matchAll(/^ {2}! /gm)) assert.ok(m.index > gs && m.index < ge, 'detach 只在生成段里');
  for (const l of HEADERS_TEXT.split('\n')) assert.ok(l.length <= 2000);
});

test('_headers 生成段和 gen-csp.mjs 的渲染一致（不需要构建就能核对的那一半）', () => {
  const want = gen.spliceBlock(HEADERS_TEXT, gen.renderSecurityBlock(SH));
  assert.equal(want, HEADERS_TEXT);
});

test('书库阅读器：网关和 Pages _headers 两处给出的安全头逐字相同；主站 Report-Only 不落到阅读器上', async () => {
  const pagesMain = Object.fromEntries(MAIN);
  await withOrigin('<html><head></head><body>reader</body></html>', async () => {
    for (const p of ['/book/read/', '/book/zh/read/', '/book/read/index.html']) {
      const pages = headersFor(RULES, p);
      const gw = await worker.fetch(new Request('https://styrigx.com' + p + (p.endsWith('/') ? '?id=1' : '')), baseEnv(), CTX);
      for (const [k] of SH.bookReaderHeaderList()) {
        assert.equal(pages.counts.get(k.toLowerCase()), 1, p + ' _headers ' + k + ' 恰好一份');
        assert.equal(gw.headers.get(k), pages.headers.get(k.toLowerCase()), p + ' ' + k + ' 两处相同');
      }
      assert.notEqual(pages.headers.get('content-security-policy-report-only'), SH.CSP_REPORT_ONLY, p);
      assert.match(pages.headers.get('content-security-policy'), /; script-src 'self' 'sha256-/, p);
    }
  }, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', ...pagesMain } });
});

/* ---------------- gen-csp.mjs 的解析 ---------------- */

test('gen-csp：只算会执行的内联脚本（JSON / 有 src 的不算）；哈希按原始字节', () => {
  const html = '<script>a()</script><script type="module">b()</script><script type="application/json">{"x":1}</script>' +
    '<script src="/x.js"></script><script nomodule>c()</script><script type="text/javascript">d()</script>' +
    '<script id="i" type="application/ld+json">{}</script>';
  assert.deepEqual(gen.inlineScripts(html), ['a()', 'b()', 'c()', 'd()']);
  /* 浏览器对 <script>alert(1)</script> 算的就是这个值（CSP 规范示例的同一算法） */
  assert.equal(gen.sha256('alert(1)'), 'sha256-bhHHL3z2vDgxUt0W3dWQOrprscmda2Y5pLsLg4GF+pI=');
  assert.deepEqual(gen.unhashable('<a href="javascript:void 0">x</a><button onclick="x()">y</button><script>var s="<b onclick=1>"</script>'), ['onclick=', 'href="javascript:']);
  assert.deepEqual(gen.unhashable('<div data-on="1" aria-label="turn on">x</div>'), []);
  /* 取全站并集：子站页面也扫，注释按站标出处 */
  assert.equal(gen.siteOf('404.html'), '主站');
  assert.equal(gen.siteOf('zh/chat/index.html'), '主站');
  assert.equal(gen.siteOf('book/read/index.html'), 'book');
  assert.equal(gen.siteOf('blog/post/x/index.html'), 'blog');
});

/* ---------------- 模板 ---------------- */

function walk(dir, out = []) {
  for (const e of readdirSync(dir)) {
    const p = path.join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.html')) out.push(p);
  }
  return out;
}

test('模板：会执行的内联脚本只在 baseof（6 段：P4-3 PR-4c 加了语言路径 lang-path；2026-11 顶栏 v3 删了「关于本站」页脚的年份脚本）、alias（P4-2b 删了 search-redirect）；旷野页没有内联脚本；没有 on*= 属性', () => {
  const where = {};
  for (const f of walk(REPO + '/space/web/layouts')) {
    const src = readFileSync(f, 'utf8').replace(/\{\{\/\*[\s\S]*?\*\/\}\}/g, '');
    const n = gen.inlineScripts(src).length;
    const rel = path.relative(REPO + '/space/web/layouts', f).split(path.sep).join('/');
    /* 子站模板（layouts/<站>/、layouts/partials/<站>/）也在这里；这条只数主站模板（子站页面的哈希由 gen-csp 从构建产物取并集，不按模板数） */
    if (n && !/^(partials\/)?(blog|curio|daymark|music|book)\//.test(rel)) where[rel] = n; /* 书库第 2 个 PR：book 是第五个子站 */
    assert.deepEqual(gen.unhashable(src.replace(/\{\{[\s\S]*?\}\}/g, '')), [], f);
  }
  assert.deepEqual(where, { '_default/baseof.html': 6, 'alias.html': 1 });
  /* alias：脚本正文里不插模板值（每页一字不差 → 一个哈希），目标地址在 <html data-sgx-*> */
  for (const f of ['alias.html']) {
    const [body] = gen.inlineScripts(readFileSync(REPO + '/space/web/layouts/' + f, 'utf8'));
    assert.doesNotMatch(body, /\{\{/, f);
  }
  /* PR-4b：设置首页删了，旧分类 hash 跳转（legacyHashRedirect）随之删除 */
  const spaceJs = readFileSync(REPO + '/space/web/assets/common/js/frame/apps/space.js', 'utf8');
  assert.doesNotMatch(spaceJs, /legacyHashRedirect/);
});

/* ---------------- 各 Worker 各自一份（2026-10-30 起没有共享目录）：值必须一致 ---------------- */

test('账号 Worker 自己的 security-headers.js、csp-hashes.js 与 janus 那份值相同（gen-csp 一起生成；分享链接 L2 起并进 janus，没有自己的一份）', async () => {
  const gen = await import(REPO + '/space/scripts/gen/gen-csp.mjs');
  for (const dir of ['/space/workers/account/src/lib/']) {
    const other = await import(REPO + dir + 'security-headers.js');
    assert.deepEqual(other.mainSiteHeaderList(), SH.mainSiteHeaderList(), dir);
    const h = await import(REPO + dir + 'csp-hashes.js');
    assert.deepEqual([...h.INLINE_SCRIPT_HASHES], [...INLINE_SCRIPT_HASHES], dir);
    assert.equal(readFileSync(REPO + dir + 'csp-hashes.js', 'utf8'), readFileSync(REPO + '/space/workers/janus/src/lib/csp-hashes.js', 'utf8'), dir + ' csp-hashes.js 逐字相同');
  }
  assert.deepEqual(gen.HASHES_FILES.map((f) => f.slice(REPO.length)), [
    '/space/workers/janus/src/lib/csp-hashes.js',
    '/space/workers/account/src/lib/csp-hashes.js',
  ]);
});

test('账号 Worker 的响应安全头与 janus 主站逐项相同（applyMainSiteHeaders 同输入同输出）', async () => {
  for (const dir of ['/space/workers/account/src/lib/']) {
    const other = await import(REPO + dir + 'security-headers.js');
    const a = SH.applyMainSiteHeaders(new Response('x', { headers: { 'Content-Type': 'text/html' } }));
    const b = other.applyMainSiteHeaders(new Response('x', { headers: { 'Content-Type': 'text/html' } }));
    assert.deepEqual([...b.headers].sort(), [...a.headers].sort(), dir);
  }
});
