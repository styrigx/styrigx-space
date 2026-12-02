/**
 * 邮件提醒（设计稿 space-tasks「2026-11-30 邮件提醒设计稿-v1.0」）：给站长本人发安全 / 运行提醒。
 *
 * - 发信走绑定 EMAIL（wrangler.toml [[send_email]]，收发地址在绑定上锁死）；没有绑定（preview、本地、单测不给）→ 什么都不做。
 * - 事件种类只认 ALERT_KINDS；字段只认 ALERT_FIELDS，每项截 64 字符。主题、正文由 render() 按种类拼，调用方传不进自由文本。
 * - 去重 / 聚合 / 单日上限的状态在 account_alert_state（migrations/0010_alert_state.sql）：读一行、UPSERT 一行。
 * - 失败隔离：notify() 永不抛错；状态读写失败 → 不发；send() 5 秒超时、不重试，失败只打错误码。调用方一律放 waitUntil。
 * - 正文只有事件名、时间（CST）、用户名、IP 前缀、次数；密码、钥匙、凭据、令牌、完整 IP 一律不进。
 *
 * 只 import lib/db.js 和 audit/audit.js（ipPrefix）。
 */
import { onDb, sweepExpired } from '../lib/db.js';
import { ipPrefix } from '../audit/audit.js';

/** 收件（已验证地址；绑定的 destination_address 同值） */
export const ALERT_TO = 'styrigx@gmail.com';
/** 发件（绑定的 allowed_sender_addresses 同值） */
export const ALERT_FROM = Object.freeze({ email: 'alerts@styrigx.com', name: 'Styrigx 提醒' });
/** 每个 CST 日最多发几封（第 ALERT_DAILY_CAP 封换成「已到上限」） */
export const ALERT_DAILY_CAP = 40;
/** send() 超时 */
export const ALERT_SEND_TIMEOUT_MS = 5000;

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const CST_OFFSET_MS = 8 * HOUR;

/**
 * 事件种类。windowMs：同种类同键在窗口内只发一封；threshold：窗口内到这个次数才发（默认 1）。
 * @type {Readonly<Record<string, Readonly<{level:string, windowMs:number, threshold?:number, keyField?:string}>>>}
 */
export const ALERT_KINDS = Object.freeze({
  'rescue': Object.freeze({ level: '安全', windowMs: 10 * MIN }),
  'passwd': Object.freeze({ level: '安全', windowMs: 10 * MIN, keyField: 'target' }),
  'passkey': Object.freeze({ level: '安全', windowMs: 10 * MIN, keyField: 'user' }),
  'user-change': Object.freeze({ level: '安全', windowMs: 10 * MIN, keyField: 'user' }),
  'login-fail': Object.freeze({ level: '安全', windowMs: 15 * MIN, threshold: 10 }),
  'site-down': Object.freeze({ level: '运行', windowMs: 10 * MIN, keyField: 'site' }),
  'site-up': Object.freeze({ level: '运行', windowMs: 10 * MIN, keyField: 'site' }),
  'job-failed': Object.freeze({ level: '运行', windowMs: 6 * HOUR, keyField: 'job' }),
});

/** 调用方能传的字段 */
export const ALERT_FIELDS = Object.freeze(['user', 'target', 'group', 'count', 'ipPrefix', 'site', 'job', 'cause']);
const FIELD_MAX = 64;

/** @param {number} t */
export function cstTime(t) {
  return new Date(t + CST_OFFSET_MS).toISOString().slice(0, 16).replace('T', ' ') + ' CST';
}
/** @param {number} t */
export function cstDay(t) {
  return new Date(t + CST_OFFSET_MS).toISOString().slice(0, 10);
}

/** 字段清洗：白名单、去控制字符、截长 @param {any} f */
export function cleanFields(f) {
  /** @type {Record<string,string>} */
  const out = {};
  if (!f || typeof f !== 'object') return out;
  for (const k of ALERT_FIELDS) {
    if (f[k] === undefined || f[k] === null) continue;
    const v = String(f[k]).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, FIELD_MAX);
    if (v) out[k] = v;
  }
  return out;
}

/**
 * 拼主题和正文。
 * @param {string} kind @param {Record<string,string>} f @param {number} at
 * @param {{ extra?: number, detail?: any, yesterday?: Record<string,number>|null }} [more]
 */
export function render(kind, f, at, more = {}) {
  const ip = f.ipPrefix ? '，IP 前缀 ' + f.ipPrefix : '';
  /** @type {[string, string, string]} 事件名、详情、处理 */
  let parts;
  switch (kind) {
    case 'rescue': parts = ['救援钥匙已使用', '签出 15 分钟 root 救援会话' + ip, '用完请在 Cloudflare 换救援钥匙。']; break;
    case 'passwd': parts = ['密码已修改', '用户 ' + (f.target || f.user || '?') + (f.user && f.target && f.user !== f.target ? '（操作者 ' + f.user + '）' : '') + ip, '不是本人操作的话，请尽快在终端输 rescue 用救援钥匙登录 root 处理。']; break;
    case 'passkey': parts = ['通行密钥变更', (f.user || '?') + ' ' + (f.target || '') + ip, '不是本人操作的话，请尽快检查该用户的通行密钥。']; break;
    case 'user-change': parts = ['用户与组变更', (f.user || '?') + ' 执行 ' + (f.target || '?') + ip, '不是本人操作的话，请检查用户与组。']; break;
    case 'login-fail': parts = ['登录失败聚集', loginFailLine(more.detail), '偶发可忽略；持续出现请看审计记录。']; break;
    case 'site-down': parts = ['站点故障：' + (f.site || '?'), '原因 ' + (f.cause || '未知'), '状态页有故障记录。']; break;
    case 'site-up': parts = ['站点恢复：' + (f.site || '?'), f.cause ? '故障时长 ' + f.cause : '故障已关闭', '无需处理。']; break;
    case 'job-failed': parts = ['定时任务失败：' + (f.job || '?'), '同一任务 6 小时内只提醒一次', '请看该 Worker 的日志。']; break;
    case 'cap-reached': parts = ['今日提醒已到上限', '今天已发 ' + ALERT_DAILY_CAP + ' 封，之后只记数', '明天第一封会带今天被压掉的计数。']; break;
    case 'summary': parts = ['昨日被压掉的提醒', '见下方计数', '无需处理。']; break;
    default: parts = [kind, '', ''];
  }
  const level = kind === 'cap-reached' || kind === 'summary' ? '提醒' : (ALERT_KINDS[kind] ? ALERT_KINDS[kind].level : '提醒');
  const lines = ['事件：' + parts[0], '时间：' + cstTime(at), '详情：' + parts[1]];
  if (more.extra && more.extra > 0) lines.push('另有：上一个窗口内同类事件另有 ' + more.extra + ' 次未单独提醒');
  if (more.yesterday && Object.keys(more.yesterday).length) lines.push('昨日被压掉：' + countLine(more.yesterday));
  lines.push('处理：' + parts[2], '', '—— styrigx.com 自动提醒，无需回复');
  return { subject: ('[styrigx] ' + level + ' · ' + parts[0]).slice(0, 80), text: lines.join('\n') };
}

/** @param {Record<string,number>} m */
function countLine(m) {
  return Object.keys(m).sort().map((k) => k + ' ' + m[k]).join('，');
}

/** @param {any} d */
function loginFailLine(d) {
  const by = d && d.by && typeof d.by === 'object' ? d.by : {};
  const n = d && Array.isArray(d.ips) ? d.ips.length : 0;
  const total = Object.keys(by).reduce((s, k) => s + Number(by[k] || 0), 0);
  return '15 分钟内 ' + total + ' 次（' + (countLine(by) || '—') + '），不同 IP 前缀 ' + n + ' 个';
}

/** @param {any} v */
function parse(v) {
  try { const o = JSON.parse(String(v || '{}')); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; }
}

/** @param {any} d @param {string} key */
async function readState(d, key) {
  return d.prepare('SELECT kind_key, window_start, count, sent, detail FROM account_alert_state WHERE kind_key = ?').bind(key).first();
}

/** @param {any} d @param {string} key @param {{window_start:number, count:number, sent:number, detail:any}} s @param {number} expiresAt */
async function writeState(d, key, s, expiresAt) {
  await d.prepare('INSERT INTO account_alert_state (kind_key, window_start, count, sent, detail, expires_at) VALUES (?, ?, ?, ?, ?, ?) '
    + 'ON CONFLICT(kind_key) DO UPDATE SET window_start = excluded.window_start, count = excluded.count, sent = excluded.sent, detail = excluded.detail, expires_at = excluded.expires_at')
    .bind(key, s.window_start, s.count, s.sent, JSON.stringify(s.detail || {}), expiresAt).run();
}

/**
 * 发一封（5 秒超时）。回是否发出；当天额度用尽类错误回 'limit'。
 * @param {any} env @param {{subject:string, text:string}} m
 * @returns {Promise<true|false|'limit'>}
 */
async function deliver(env, m) {
  /** @type {any} */
  let timer;
  try {
    const sent = env.EMAIL.send({ to: ALERT_TO, from: ALERT_FROM, subject: m.subject, text: m.text });
    const timeout = new Promise((_, rej) => { timer = setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'E_TIMEOUT' })), ALERT_SEND_TIMEOUT_MS); });
    await Promise.race([sent, timeout]);
    return true;
  } catch (e) {
    const code = e && /** @type {any} */ (e).code ? String(/** @type {any} */ (e).code) : (e && /** @type {any} */ (e).name) || 'error';
    console.error('[alert] send failed', code);
    return code === 'E_DAILY_LIMIT_EXCEEDED' || code === 'E_RATE_LIMIT_EXCEEDED' ? 'limit' : false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * 占一封当天的额度。回 'send'（照发）、'cap'（这是第 CAP 封：改发「已到上限」）、'drop'（已到顶，只记数），
 * 以及昨天被压掉、还没汇报过的计数（只在今天第一封时带）。
 * @param {any} d @param {number} now @param {string} kind
 */
async function reserve(d, now, kind) {
  const today = 'daily:' + cstDay(now);
  const row = await readState(d, today);
  const s = row ? { window_start: Number(row.window_start), count: Number(row.count), sent: Number(row.sent), detail: parse(row.detail) } : { window_start: now, count: 0, sent: 0, detail: { suppressed: {} } };
  if (!s.detail.suppressed) s.detail.suppressed = {};
  /** @type {Record<string,number>|null} */
  let yesterday = null;
  if (s.count >= ALERT_DAILY_CAP) {
    s.detail.suppressed[kind] = Number(s.detail.suppressed[kind] || 0) + 1;
    await writeState(d, today, s, now + 3 * DAY);
    return { verdict: 'drop', yesterday };
  }
  if (s.count === 0) yesterday = await takeYesterday(d, now);
  s.count += 1;
  const verdict = s.count >= ALERT_DAILY_CAP ? 'cap' : 'send';
  if (verdict === 'cap') s.detail.suppressed[kind] = Number(s.detail.suppressed[kind] || 0) + 1;
  await writeState(d, today, s, now + 3 * DAY);
  return { verdict, yesterday };
}

/** 取昨天被压掉的计数并标成已汇报（没有 → null） @param {any} d @param {number} now */
async function takeYesterday(d, now) {
  const key = 'daily:' + cstDay(now - DAY);
  const row = await readState(d, key);
  if (!row) return null;
  const detail = parse(row.detail);
  const sup = detail.suppressed && typeof detail.suppressed === 'object' ? detail.suppressed : {};
  if (detail.summarized || !Object.keys(sup).length) return null;
  detail.summarized = true;
  await writeState(d, key, { window_start: Number(row.window_start), count: Number(row.count), sent: Number(row.sent), detail }, now + 2 * DAY);
  return sup;
}

/** 当天额度用尽（send 回 E_DAILY_LIMIT / E_RATE_LIMIT）：当天不再试 @param {any} d @param {number} now */
async function exhaust(d, now) {
  const key = 'daily:' + cstDay(now);
  const row = await readState(d, key);
  const detail = row ? parse(row.detail) : { suppressed: {} };
  await writeState(d, key, { window_start: row ? Number(row.window_start) : now, count: ALERT_DAILY_CAP, sent: row ? Number(row.sent) : 0, detail }, now + 3 * DAY);
}

/**
 * 发一条提醒（去重、聚合、单日上限）。永不抛错。
 * @param {any} env @param {{kind:string, key?:string, fields?:any, detail?:{cmd?:string, ip?:string}}} input @param {number} [now]
 * @returns {Promise<{ok:boolean, sent:boolean, reason?:string}>}
 */
export async function notify(env, input, now = Date.now()) {
  try {
    if (!env || !env.EMAIL || typeof env.EMAIL.send !== 'function') return { ok: true, sent: false, reason: 'no-binding' };
    const kind = input && typeof input.kind === 'string' ? input.kind : '';
    const cfg = ALERT_KINDS[kind];
    if (!cfg) return { ok: false, sent: false, reason: 'kind' };
    const fields = cleanFields(input.fields);
    const key = kind + ':' + (cfg.keyField ? (fields[cfg.keyField] || '-') : '*');
    let mail = null;
    let failed = false;
    try {
      mail = await onDb(env, async (d) => {
        const row = await readState(d, key);
        let extra = 0;
        /** @type {{window_start:number, count:number, sent:number, detail:any}} */
        let s;
        if (!row || now - Number(row.window_start) >= cfg.windowMs) {
          if (row && Number(row.sent) === 1) extra = Number(row.count) - 1;
          s = { window_start: now, count: 1, sent: 0, detail: {} };
        } else {
          s = { window_start: Number(row.window_start), count: Number(row.count) + 1, sent: Number(row.sent), detail: parse(row.detail) };
        }
        if (kind === 'login-fail') {
          const by = s.detail.by && typeof s.detail.by === 'object' ? s.detail.by : {};
          const cmd = input.detail && typeof input.detail.cmd === 'string' ? input.detail.cmd.replace(/[^a-z-]/g, '').slice(0, 24) || 'other' : 'other';
          by[cmd] = Number(by[cmd] || 0) + 1;
          const ips = Array.isArray(s.detail.ips) ? s.detail.ips : [];
          const ip = fields.ipPrefix || '';
          if (ip && ips.indexOf(ip) === -1 && ips.length < 50) ips.push(ip);
          s.detail = { by, ips };
        }
        const due = s.sent === 0 && s.count >= (cfg.threshold || 1);
        let out = null;
        if (due) {
          const r = await reserve(d, now, kind);
          if (r.verdict !== 'drop') {
            s.sent = 1;
            out = r.verdict === 'cap' ? render('cap-reached', {}, now, { yesterday: r.yesterday }) : render(kind, fields, now, { extra, detail: s.detail, yesterday: r.yesterday });
          }
        }
        await writeState(d, key, s, s.window_start + cfg.windowMs + DAY);
        await sweepExpired(d, 'account_alert_state', now);
        return out;
      });
    } catch (e) {
      failed = true;
    }
    if (failed) return { ok: false, sent: false, reason: 'state' };
    if (!mail) return { ok: true, sent: false };
    const r = await deliver(env, mail);
    if (r === 'limit') { try { await onDb(env, (d) => exhaust(d, now)); } catch (e) {} }
    return { ok: r === true, sent: r === true, reason: r === true ? undefined : 'send' };
  } catch (e) {
    return { ok: false, sent: false, reason: 'error' };
  }
}

/**
 * 昨天被压掉的计数单独发一封（还没在今天第一封里带过的话）。给每日任务调；永不抛错。
 * @param {any} env @param {number} [now]
 */
export async function sendSummary(env, now = Date.now()) {
  try {
    if (!env || !env.EMAIL || typeof env.EMAIL.send !== 'function') return { ok: true, sent: false, reason: 'no-binding' };
    const mail = await onDb(env, async (d) => {
      const today = await readState(d, 'daily:' + cstDay(now));
      if (today && Number(today.count) > 0) return null; /* 今天已发过，昨天的计数已在那一封里 */
      const yRow = await readState(d, 'daily:' + cstDay(now - DAY));
      if (!yRow) return null;
      const yd = parse(yRow.detail);
      if (yd.summarized || !yd.suppressed || !Object.keys(yd.suppressed).length) return null;
      const r = await reserve(d, now, 'summary');
      if (r.verdict === 'drop' || !r.yesterday) return null;
      return render('summary', {}, now, { yesterday: r.yesterday });
    });
    if (!mail) return { ok: true, sent: false };
    const r = await deliver(env, mail);
    return { ok: r === true, sent: r === true };
  } catch (e) {
    return { ok: false, sent: false, reason: 'state' };
  }
}

/**
 * 身份审计 → 提醒（http/identity.js 写完审计后放 waitUntil 调）。只挑设计稿第三节「做」的几类，其余不发。
 * @param {any} env
 * @param {{command:string, ok:boolean, actor:string, ip:string}} a actor：做事者用户名（访客 / 未知时为空）
 * @param {number} [now]
 */
export function alertForAudit(env, a, now = Date.now()) {
  const raw = a && typeof a.command === 'string' ? a.command.trim() : '';
  const command = raw.replace(/^sudo\s+/, '');
  const words = command.split(/\s+/);
  const ip = ipPrefix(a && a.ip ? a.ip : '');
  const user = a && a.actor ? a.actor : '';
  if (words[0] === 'login-fail') {
    return notify(env, { kind: 'login-fail', fields: { ipPrefix: ip }, detail: { cmd: words[1] || 'other' } }, now);
  }
  if (!a || a.ok !== true) return Promise.resolve({ ok: true, sent: false, reason: 'skip' });
  if (command === 'rescue') return notify(env, { kind: 'rescue', fields: { ipPrefix: ip } }, now);
  if (words[0] === 'passwd') {
    const target = words[1] && words[1] !== 'first-login' && words[1] !== 'rescue' ? words[1] : user;
    return notify(env, { kind: 'passwd', fields: { user, target, ipPrefix: ip } }, now);
  }
  if (words[0] === 'passkey' && (words[1] === 'add' || words[1] === 'rm')) {
    return notify(env, { kind: 'passkey', fields: { user, target: words[1] === 'add' ? '新增一把' : '删除一把', ipPrefix: ip } }, now);
  }
  if (words[0] === 'useradd' || words[0] === 'userdel' || words[0] === 'usermod') {
    return notify(env, { kind: 'user-change', fields: { user, target: command, ipPrefix: ip } }, now);
  }
  return Promise.resolve({ ok: true, sent: false, reason: 'skip' });
}
