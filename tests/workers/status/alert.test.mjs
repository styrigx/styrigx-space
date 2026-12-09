/**
 * 邮件提醒接入（space/workers/status/src/alert.js；设计稿 space-tasks「2026-11-30 邮件提醒设计稿-v1.0」）：
 * - 故障开 → site-down（带原因），关 → site-up（站名从上一轮状态找）
 * - 每小时 / 每日任务 failed 的那一步 → job-failed；每日一轮调 ALERT.notifySummary()
 * - 没有 ALERT 绑定 → 什么都不做；notify 抛错 → 吞掉，不影响返回
 * - wrangler.toml：ALERT → styrigx-account / AccountAlert
 *
 * 运行：node --test tests/workers/status/alert.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const REPO = new URL('../../../', import.meta.url).pathname;
const SRC = REPO + 'space/workers/status/src/';
const A = await import(SRC + 'alert.js');
const { runHourlyJobs } = await import(SRC + 'hourly.js');
const { runDailyJobs, DAILY_UTC_HOUR } = await import(SRC + 'daily.js');

function alertSvc(o = {}) {
  const calls = [];
  return { calls, notify: async (x) => { calls.push(x); if (o.throws) throw new Error('down'); return { ok: true, sent: true }; }, notifySummary: async () => { calls.push('summary'); return { ok: true }; } };
}

test('故障开 / 关 → site-down / site-up', () => {
  const prev = new Map([['blog', { open: null }], ['curio', { open: { id: 7 } }]]);
  const list = A.incidentAlerts({ open: [{ site: 'blog', started_at: 1, cause: 'HTTP 502' }], close: [{ id: 7, ended_at: 2 }] }, prev);
  assert.deepEqual(list, [{ kind: 'site-down', fields: { site: 'blog', cause: 'HTTP 502' } }, { kind: 'site-up', fields: { site: 'curio' } }]);
  assert.deepEqual(A.incidentAlerts({ open: [], close: [] }, prev), []);
});

test('sendAlerts：没绑定不做事；notify 抛错吞掉', async () => {
  await A.sendAlerts({}, [{ kind: 'site-down', fields: {} }]);
  const svc = alertSvc({ throws: true });
  const err = console.error; const logs = []; console.error = (...a) => logs.push(a.join(' '));
  try { await A.sendAlerts({ ALERT: svc }, [{ kind: 'site-down', fields: { site: 'x' } }]); } finally { console.error = err; }
  assert.equal(svc.calls.length, 1);
  assert.ok(logs.some((l) => l.includes('[status] alert failed site-down')));
});

test('每小时任务：失败的那一步发 job-failed，成功的不发', async () => {
  const svc = alertSvc();
  const err = console.error; console.error = () => {};
  try {
    const out = await runHourlyJobs({ ALERT: svc, JOB_ATLAS: { run: async () => ({ ok: false }) }, JOB_AI: { run: async () => ({ ok: true }) } }, 0);
    assert.equal(out.JOB_ATLAS, 'failed');
  } finally { console.error = err; }
  assert.deepEqual(svc.calls, [{ kind: 'job-failed', fields: { job: 'hourly JOB_ATLAS' } }]);
});

test('每日任务：失败发 job-failed，并调 notifySummary；不是那一小时什么都不做', async () => {
  const at = Date.UTC(2026, 10, 30, DAILY_UTC_HOUR, 41);
  const svc = alertSvc();
  const err = console.error; console.error = () => {};
  try { await runDailyJobs({ ALERT: svc, JOB_ACCOUNT: { deleteExpiredUsers: async () => { throw new Error('x'); } } }, at); } finally { console.error = err; }
  assert.deepEqual(svc.calls, [{ kind: 'job-failed', fields: { job: 'daily JOB_ACCOUNT' } }, 'summary']);
  const quiet = alertSvc();
  await runDailyJobs({ ALERT: quiet, JOB_ACCOUNT: { deleteExpiredUsers: async () => ({ ok: true }) } }, at - 3600 * 1000);
  assert.deepEqual(quiet.calls, []);
});

test('wrangler.toml：ALERT → styrigx-account / AccountAlert', () => {
  const toml = readFileSync(REPO + 'space/workers/status/wrangler.toml', 'utf8');
  assert.match(toml, /\[\[services\]\]\nbinding = "ALERT"\nservice = "styrigx-account"\nentrypoint = "AccountAlert"/);
});
