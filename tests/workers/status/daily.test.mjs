/**
 * status 的每日任务（v5 S2 起）：不另加 Cron，挂在 "41 * * * *" 上，只在 03:00 CST（UTC 19 点）那一轮跑。
 * v6 P4（定稿 v5.2 §十三）：分享短链整套删除，原 JOB_SPACE（janus ShareJanitor）随之删除。
 * v6.5.5 第 38 条：临时用户删除，原 JOB_ACCOUNT 的 AccountJanitor.deleteExpiredUsers(at) 随之删除——DAILY_JOBS 是空表，
 * 那一轮只剩提醒汇总补发（ALERT.notifySummary）；JOB_ACCOUNT 绑定留给巡检 ping（src/targets.js）。
 * 运行：node --test tests/workers/status/daily.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { runDailyJobs, isDailyHour, DAILY_UTC_HOUR, DAILY_JOBS } from '../../../space/workers/status/src/daily.js';
import worker from '../../../space/workers/status/src/index.js';
import { USAGE_CRON } from '../../../space/workers/status/src/usage.js';

const R = (p) => readFileSync(new URL('../../../' + p, import.meta.url), 'utf8');
/** Asia/Shanghai 墙上时间（UTC+8，无夏令时）→ 毫秒 */
const cst = (y, mo, d, h, mi = 41) => Date.UTC(y, mo - 1, d, h - 8, mi);
const quiet = async (fn) => { const e = console.error; console.error = () => {}; try { return await fn(); } finally { console.error = e; } };

/** 账号 Worker 的 AccountJanitor 替身 @param {string[]} log @param {{throws?:boolean, fail?:boolean}} [o] */
function accountJanitor(log, o = {}) {
  return {
    async deleteExpiredUsers(at) {
      log.push('expire:' + at);
      if (o.throws) throw new Error('boom');
      return o.fail ? { ok: false, deleted: 0 } : { ok: true, deleted: 1 };
    },
  };
}

test('时段：只有 03:xx CST（= UTC 19 点）那一轮算每日；跨月、跨年、闰日都一样', () => {
  assert.equal(DAILY_UTC_HOUR, 19);
  assert.equal(isDailyHour(cst(2026, 11, 11, 3)), true);
  assert.equal(isDailyHour(cst(2026, 11, 11, 3, 0)), true);
  assert.equal(isDailyHour(cst(2026, 11, 11, 3, 59)), true);
  assert.equal(isDailyHour(cst(2027, 1, 1, 3)), true, '元旦 03:41 CST = 12-31 19:41 UTC');
  assert.equal(isDailyHour(cst(2028, 2, 29, 3)), true);
  for (const h of [0, 1, 2, 4, 5, 11, 12, 19, 23]) assert.equal(isDailyHour(cst(2026, 11, 11, h)), false, 'CST ' + h + ' 点不跑');
});

test('v6.5.5 第 38 条：DAILY_JOBS 是空表（JOB_ACCOUNT / deleteExpiredUsers 随临时用户删除；JOB_SPACE 早已删）', () => {
  assert.deepEqual(DAILY_JOBS, {});
  assert.equal(Object.isFrozen(DAILY_JOBS), true);
});

test('runDailyJobs：空表 → 任何小时都回 {}；绑定上就算还有 deleteExpiredUsers 也一次都不调', async () => {
  const log = [];
  const env = { JOB_ACCOUNT: accountJanitor(log) };
  for (let h = 0; h < 24; h++) assert.deepEqual(await runDailyJobs(env, cst(2026, 11, 11, h)), {}, 'CST ' + h);
  assert.deepEqual(log, [], '不再清理到期用户');
  assert.deepEqual(await runDailyJobs({}, cst(2026, 11, 11, 3)), {});
  assert.deepEqual(await runDailyJobs(undefined, cst(2026, 11, 11, 3)), {});
});

test('runDailyJobs：03:xx CST 那一轮照常调一次 ALERT.notifySummary；别的小时不调；它抛错不让 runDailyJobs 抛', async () => {
  const calls = [];
  const ALERT = { async notify() { calls.push('notify'); }, async notifySummary() { calls.push('summary'); } };
  for (let h = 0; h < 24; h++) await runDailyJobs({ ALERT }, cst(2026, 11, 11, h));
  assert.deepEqual(calls, ['summary'], '一天一次，且没有 job-failed');
  await quiet(async () => {
    assert.deepEqual(await runDailyJobs({ ALERT: { async notifySummary() { throw new Error('x'); } } }, cst(2026, 11, 11, 3)), {});
  });
});

function hourlySvc(log, name) {
  return { async run(at) { log.push(name + ':' + at); return { ok: true }; } };
}

test('scheduled：41 分那轮在 03:41 CST 照常叫每小时任务，不再清理到期用户；不让 scheduled 抛错', async () => {
  for (const mode of [{}, { throws: true }, { fail: true }]) {
    const log = [];
    const at = cst(2026, 11, 11, 3);
    const env = { JOB_ATLAS: hourlySvc(log, 't'), JOB_AI: hourlySvc(log, 'a'), JOB_ACCOUNT: accountJanitor(log, mode) };
    const waits = [];
    await quiet(async () => {
      await worker.scheduled({ cron: USAGE_CRON, scheduledTime: at }, env, { waitUntil: (p) => waits.push(p) });
      await Promise.all(waits);
    });
    assert.equal(waits.length, 1);
    assert.deepEqual(log.slice().sort(), ['a:' + at, 't:' + at].sort(), JSON.stringify(mode));
  }
});

test('scheduled：别的小时的 41 分、每分钟那轮都不清理', async () => {
  const log = [];
  const env = { JOB_ATLAS: hourlySvc(log, 't'), JOB_AI: hourlySvc(log, 'a'), JOB_ACCOUNT: accountJanitor(log) };
  const waits = [];
  await worker.scheduled({ cron: USAGE_CRON, scheduledTime: cst(2026, 11, 11, 4) }, env, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  assert.equal(log.filter((x) => x.startsWith('expire')).length, 0);
  assert.equal(log.length, 2, '每小时任务照常（atlas、ai）');
  const w2 = [];
  await quiet(async () => {
    await worker.scheduled({ cron: '* * * * *', scheduledTime: cst(2026, 11, 11, 3) }, { JOB_ACCOUNT: accountJanitor(log) }, { waitUntil: (p) => w2.push(p) });
    await Promise.all(w2);
  });
  assert.equal(log.filter((x) => x.startsWith('expire')).length, 0);
});

test('wrangler：不加 Cron；status 绑 JOB_ACCOUNT → styrigx-account 的 AccountJanitor（巡检 ping）；JOB_SPACE / ShareJanitor 已删', () => {
  const st = R('space/workers/status/wrangler.toml');
  assert.match(st, /^crons = \["\* \* \* \* \*", "41 \* \* \* \*"\]$/m, '还是两条 Cron');
  assert.doesNotMatch(st, /^binding = "JOB_SPACE"$/m);
  assert.doesNotMatch(st, /^entrypoint = "ShareJanitor"$/m);
  assert.doesNotMatch(R('space/workers/janus/src/index.js'), /^export \{ ShareJanitor/m);
  assert.equal(existsSync(new URL('../../../space/workers/janus/src/rpc/share-janitor.js', import.meta.url)), false);
  assert.match(st, /\[\[services\]\]\nbinding = "JOB_ACCOUNT"\nservice = "styrigx-account"\nentrypoint = "AccountJanitor"/);
  assert.match(R('space/workers/account/src/index.js'), /^export \{ AccountJanitor \} from '\.\/rpc\/account-janitor\.js';$/m);
  assert.match(R('space/workers/account/src/rpc/account-janitor.js'), /class AccountJanitor extends WorkerEntrypoint/);
  assert.doesNotMatch(R('space/workers/account/wrangler.toml'), /^\[triggers\]/m, '账号 Worker 不自带 Cron');
});
