/**
 * 服务端 error 码静态核对（tests/kernel）：账号 Worker 旧码的登记表（space/workers/janus/src/lib/http.js ERROR_CODES）与账号 Worker 实际返回的码 / 状态一致。
 * A1 起 janus 自己的码走信封、登记在 space/workers/janus/src/errors.js，由 space/scripts/check/check-error-codes.mjs 核对（SGX-API-001 §4.8）；
 * 本文件只剩账号 Worker 的旧码，A2 改完账号后跟着收，A7 整个删掉。
 * v6 P4 起旧进站前端的 ERR_KEY 映射核对删了（定稿 v5.2 §十三 P4）。
 *
 * 运行：node --test tests/workers/janus/error-codes.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

function read(p) {
  return readFileSync(join(ROOT, p), 'utf8');
}

/* v6 P4（定稿 v5.2 §十三 P4）：旧进站前端（shell/space/api.js 的 ERR_KEY / NEED_VERIFY_CODES）随旧会话删了，「服务端码 ↔ 前端映射」三条核对一起删；下面的错误码登记表核对照旧。 */

/* ---------- 错误码登记表（space/workers/janus/src/lib/http.js ERROR_CODES） ---------- */

/** 网关 src/（A1 起已没有旧写法）、账号 Worker 里每个带 HTTP 状态的旧错误码：apiError(S,'c')、{status:S, body:{ok:false,error:'c'}}、json(S,{ok:false,error:'c'}) */
function extractCodeStatusPairs() {
  const dirs = ['space/workers/janus/src', 'space/workers/account/src'];
  const files = [];
  const walk = (d) => {
    for (const e of readdirSync(join(ROOT, d), { withFileTypes: true })) {
      const p = d + '/' + e.name;
      if (e.isDirectory()) walk(p);
      else if (p.endsWith('.js') && p !== 'space/workers/janus/src/lib/http.js') files.push(p);
    }
  };
  dirs.forEach(walk);
  const pairs = [];
  for (const f of files) {
    const src = read(f);
    const res = [
      /apiError\(\s*(\d+)\s*,\s*'([a-z][a-z0-9_-]*)'/g,
      /status:\s*(\d+),\s*body:\s*\{\s*ok:\s*false,\s*error:\s*'([a-z][a-z0-9_-]*)'/g,
      /json\(\s*(\d+)\s*,\s*\{\s*ok:\s*false,\s*error:\s*'([a-z][a-z0-9_-]*)'/g,
    ];
    for (const re of res) for (const m of src.matchAll(re)) pairs.push({ file: f, status: Number(m[1]), code: m[2] });
  }
  return pairs;
}

test('错误码登记表：每个返回的错误码都登记在 ERROR_CODES，HTTP 状态也在登记范围内', async () => {
  const { ERROR_CODES } = await import(join(ROOT, 'space/workers/janus/src/lib/http.js'));
  const pairs = extractCodeStatusPairs();
  assert.ok(pairs.length > 100, '应提取到一批错误响应，实际 ' + pairs.length); /* A1：janus 改走信封后只剩账号 Worker 的 119 条 */
  const bad = pairs.filter((p) => !Object.prototype.hasOwnProperty.call(ERROR_CODES, p.code) || !ERROR_CODES[p.code].includes(p.status));
  assert.deepEqual(bad, [], '新错误码或新状态要先登记到 space/workers/janus/src/lib/http.js ERROR_CODES');
  /* 登记表里没有用不到的码 */
  const used = new Set(pairs.map((p) => p.code));
  assert.deepEqual(Object.keys(ERROR_CODES).filter((c) => !used.has(c)), []);
});

test('json()：默认头、Set-Cookie 原样保留（ok / fail 信封见 envelope.test.mjs）', async () => {
  const { json, NO_STORE } = await import(join(ROOT, 'space/workers/janus/src/lib/http.js'));
  const r = json(200, { ok: true });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('Content-Type'), 'application/json');
  assert.equal(r.headers.get('Cache-Control'), NO_STORE);
  assert.equal(await r.text(), '{"ok":true}');
  const h = new Headers();
  h.append('Set-Cookie', 'a=1; Path=/');
  h.append('Set-Cookie', 'b=2; Path=/');
  const r2 = json(200, { ok: true }, h);
  assert.deepEqual(r2.headers.getSetCookie(), ['a=1; Path=/', 'b=2; Path=/']);
});

test('clientIp()：只认 CF-Connecting-IP，不认 X-Forwarded-For', async () => {
  const { clientIp } = await import(join(ROOT, 'space/workers/janus/src/lib/http.js'));
  assert.equal(clientIp(new Request('https://x/', { headers: { 'CF-Connecting-IP': '203.0.113.9', 'X-Forwarded-For': '1.2.3.4' } })), '203.0.113.9');
  assert.equal(clientIp(new Request('https://x/', { headers: { 'X-Forwarded-For': '1.2.3.4' } })), 'unknown');
  assert.equal(clientIp(new Request('https://x/')), 'unknown');
});
