/**
 * space/scripts/check/check-error-codes.mjs（SGX-API-001 §4）：收码、状态归属、动态码、登记表与文案表对账。
 * 运行：node --test tests/space/ui/build/check-error-codes.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { extractCodes, report, collect, readCopy, flattenCopy, CODE_RE } from '../../../../space/scripts/check/check-error-codes.mjs';

const VOCAB = { domains: ['account', 'book'] };

test('收码：error 字面量、三元、apiError、atlas err()、json 两种参数顺序都认；注释和日志字段不算', () => {
  const src = [
    "return json(404, { ok: false, error: 'not-found' });",
    "return json({ ok: false, error: 'bad-id' }, 400);",
    "return apiError(503, 'server');",
    "return err('too-large', 413);",
    "return err('bad-title');",
    "return { status: 401, body: { ok: false, error: 'session' } };",
    "return { ok: false, error: x ? 'a-one' : 'b-two' };",
    "/* error: 'in-comment' */",
    "console.error('x', { error: String(e.message || 'error') });",
  ].join('\n');
  const got = extractCodes(src).map((u) => u.code + ':' + u.status).sort();
  assert.deepEqual(got, ['a-one:null', 'b-two:null', 'bad-id:400', 'bad-title:400', 'not-found:404', 'server:503', 'session:401', 'too-large:413']);
});

test('收码（A3）：SSE 的 sendError(…) 与结局对象的 code: …，只收带命名空间的字面量', () => {
  const src = [
    "sendError(timedOut ? 'ai.timeout' : 'common.upstream');",
    "return { ok: false, d: { code: perMinute ? 'ai.rate_limited' : 'ai.daily_limit', reason: 'quota' } };",
    "log({ code: 'plain', reason: 'server' });",
  ].join('\n');
  assert.deepEqual(extractCodes(src).map((u) => u.code).sort(), ['ai.daily_limit', 'ai.rate_limited', 'ai.timeout', 'common.upstream']);
});

test('拼接出来的码记为动态码', () => {
  const r = extractCodes("return { error: 'bad-' + col };");
  assert.equal(r.length, 0);
  assert.deepEqual(r.dynamic, ["'bad-' + col"]);
});

test('码的写法：<ns>.<snake_case>', () => {
  assert.ok(CODE_RE.test('account.permission_denied'));
  assert.ok(CODE_RE.test('common.not_found'));
  assert.ok(!CODE_RE.test('not-found'));
  assert.ok(!CODE_RE.test('book.not-found'));
});

test('报告：未登记、一码多状态、无命名空间、common 不一致、文案缺码', () => {
  const data = { modules: {
    account: { uses: [{ code: 'account.exit_first', status: 409 }, { code: 'server', status: 500 }, { code: 'server', status: 503 }], dynamic: [], registry: { 'account.exit_first': 409, 'common.internal': 500 } },
    book: { uses: [{ code: 'book.upload_expired', status: 410 }], dynamic: [], registry: { 'book.upload_expired': 410, 'common.internal': 500, 'common.unavailable': 503 } },
  } };
  const copy = { zh: flattenCopy({ common: { internal: '出错了' } }), en: flattenCopy({ common: { internal: 'Error' } }) };
  const { findings } = report(data, VOCAB, copy);
  assert.ok(findings.unregistered.includes('account：server'));
  assert.ok(findings.unnamespaced.includes('account：server'));
  assert.ok(findings.multiStatus.some((x) => x.startsWith('server')));
  assert.equal(findings.commonMismatch.length, 1);
  assert.ok(findings.copyMissing.includes('zh：account.exit_first'));
  assert.deepEqual(findings.copyLangMismatch, []);
});

test('转发的码（A5）：登记在转发方、由命名空间同名的模块产生，不算用不到；同名模块也没产生就算', () => {
  const data = { modules: {
    account: { uses: [], dynamic: [], registry: { 'book.upload_expired': 410, 'book.exists': 409 } },
    book: { uses: [{ code: 'book.upload_expired', status: 410 }], dynamic: [], registry: { 'book.upload_expired': 410 } },
  } };
  const t = flattenCopy({ book: { upload_expired: 'x', exists: 'y' } });
  const { findings } = report(data, VOCAB, { zh: t, en: t });
  assert.deepEqual(findings.unused, ['account：book.exists']);
});

test('全部对齐时报告为空', () => {
  const data = { modules: { book: { uses: [{ code: 'book.upload_expired', status: 410 }], dynamic: [], registry: { 'book.upload_expired': 410 } } } };
  const t = flattenCopy({ book: { upload_expired: 'x' } });
  const { findings } = report(data, VOCAB, { zh: t, en: t });
  assert.ok(Object.values(findings).every((l) => l.length === 0), JSON.stringify(findings));
});

test('collect / readCopy：读模块目录、errors.js 登记表、文案表 errors 节', async () => {
  const root = mkdtempSync(join(tmpdir(), 'errcodes-'));
  try {
    mkdirSync(join(root, 'space/workers/book/src'), { recursive: true });
    writeFileSync(join(root, 'space/workers/book/src/a.js'), "export const f = () => json({ ok: false, error: 'book.upload_expired' }, 410);\n");
    writeFileSync(join(root, 'space/workers/book/src/errors.js'), "export const ERRORS = { 'book.upload_expired': 410 };\n");
    mkdirSync(join(root, 'space/web/data/common/frame/i18n'), { recursive: true });
    writeFileSync(join(root, 'space/web/data/common/frame/i18n/zh.yaml'), 'errors:\n  book:\n    upload_expired: 上传已过期\n');
    const d = await collect(root);
    assert.deepEqual(d.modules.book.registry, { 'book.upload_expired': 410 });
    assert.deepEqual(d.modules.book.uses.map((u) => u.code), ['book.upload_expired']);
    const c = readCopy(root);
    assert.deepEqual(c.zh, { 'book.upload_expired': '上传已过期' });
    assert.equal(c.en, null);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
