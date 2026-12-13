/**
 * @fileoverview 状态页的 status 窗（/status/，systemctl status space.target；2026-11-12 从旷野 /wild/#status 搬出单独成页）：取 GET /api/status、渲染 space.target 两行 / 六个 unit / 可用率行 / 额度 / 用量 / 近期故障，
 * 页面可见时每 60 秒刷新。2026-11 对齐 PR-B：原 /status/ 页（卡片形式）并进旷野页，改成设计稿的终端窗；数据和行为不变（2026-11-12 起 /wild/ 301 到 /status/）。
 * 2026-10-24 PR4 前是顶栏三栏的「状态」页，之后挪进账号页、再搬到设置。
 *
 * - v5 S3：状态页（原旷野页）对所有人公开，这张卡是三处上锁之一。/api/status 要进站会话（网关访问表 entry）；进站凭证使用记录（/api/audits）另要账号会话。
 * - 同源 cookie（credentials: 'same-origin'），no-store；401（会话已没）→ 锁卡（data-state=locked，#st-locked：Permission denied「登录后可用」+ 一行说明），
 *   并把轻量身份当场降回访客（页面标记 valid → locked，发 window 'sgx:session' { ok: false, live: true }，顶栏盾牌等跟着换）；
 *   403（已登录但身份不够）→ 同一张锁卡换「当前身份无权限」，不降身份。锁卡不给按钮、不指向入口。锁了就不再自动重试。
 * - 首帧（2026-10-24 PR3）：本机存着上次成功拿到的数据（localStorage sgx-status-cache，24 小时内）就先直接画出来，
 *   页脚是那份数据的「更新于 hh:mm」，同时照常请求，回来再换成新数据；没有缓存才出骨架。401 时清掉缓存。
 * - 第一次就失败（非 401）→ 错误卡，按钮重试；
 *   已经有数据后刷新失败 → 保留旧数据，页脚说「刷新失败，显示的是 hh:mm 的数据」。
 * - 接口通了但所有站都还没检查过 → 空状态卡。
 * - 点可用率条上的某一天 → 卡片底部显示那天的可用率 / 检查次数 / 平均延迟。
 * - 站点卡下面是「免费额度」（2026-10-27）：data.quota 有 → 今天的操作次数 / 上限 / 进度条（≥ 80% 琥珀、≥ 95% 红）；
 *   null → 「额度未配置 / 暂时拿不到」一行提示；没有 quota 字段（旧版监测 Worker）→ 整块不显示。额度卡有 Workers 请求时，用量卡不再重复那一行。
 * - 再下面是「用量」（PR3）：data.usage 有 → 每项值 / 上限 / 进度条 + 「更新于 N 分钟前」；null → 「用量未配置」等一行提示。
 * - 页底「进站凭证使用记录」折叠区（<details id="st-audit">）：默认收起，第一次展开才请求 GET /api/audits（KV list + 最多 50 次 get，
 *   所以不随页面加载、也不随 60 秒刷新）；成功后本页不再重复取，失败可点「重试」，401「登录后可用」（并降回访客），403（身份不是 root）「只有 root 能看这份记录」。
 *   页面不做角色判断（进门二值，没有角色）；接口照样由服务端判断。
 * - v6.5.5（权限设计稿 第 31、32、34 条 (c)、35 条）：/api/status 挂权限变量 status.summary。先读账号身份端点（account/identity/whoami.js switches）：
 *   当前调用者不能用（变量关且不是 status-manage 成员）→ 不请求、状态 off：数据区整块不显示，没有锁卡、没有登录提示（变量关 = 不存在）；
 *   接口回 404（拨关以后）同样切 off、清缓存、不再自动重试。问不到变量（网络错 / 页面没经过网关）照旧请求。
 * 渲染全在 status/view.js（纯函数，单测覆盖）；这里只管 DOM 和请求。
 */
import { on } from '../../core/events.js';
import { loadI18n, pageLang } from '../../i18n/i18n.js';
import { visibleInterval } from '../../ui/scheduler.js';
import { bannerInfo, bjDay, buildSlots, esc, fmtBjTime, isEmptySummary, renderAudit, renderIncidents, renderQuota, renderSite, renderUnits, renderUsage, slotText, unitList } from '../status/view.js';
import { uptimeDays, uptimeText } from '../status/uptime.js';
import { switches } from '../account/identity/whoami.js';

export const STATUS_API = '/api/status';
export const AUDIT_API = '/api/audits';
export const REFRESH_MS = 60 * 1000;
export const CACHE_KEY = 'sgx-status-cache';
export const CACHE_MAX_MS = 24 * 3600 * 1000;

/**
 * 读本机缓存的上次数据；没有 / 坏了 / 太旧 / 是空汇总 → null。
 * @param {number} now
 * @returns {{at:number, data:any}|null}
 */
export function readCache(now) {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
    if (!c || typeof c.at !== 'number' || !c.data || !Array.isArray(c.data.sites)) return null;
    if (c.at > now + 60 * 1000 || now - c.at > CACHE_MAX_MS || isEmptySummary(c.data)) return null;
    return c;
  } catch (e) {
    return null;
  }
}

/** @param {any} data @param {number} at */
function writeCache(data, at) {
  try {
    if (isEmptySummary(data)) localStorage.removeItem(CACHE_KEY);
    else localStorage.setItem(CACHE_KEY, JSON.stringify({ at, data }));
  } catch (e) {}
}

function dropCache() {
  try { localStorage.removeItem(CACHE_KEY); } catch (e) {}
}

function init() {
  const root = document.getElementById('st-root');
  if (!root) return;
  const lang = pageLang();
  const { t, fmt } = loadI18n('sgx-i18n-status');
  const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
  const banner = $('st-banner');
  const sitesEl = $('st-sites');
  const unitsEl = $('st-units');
  const uptimeEl = $('st-uptime');
  const checkedEl = $('st-checked');
  const incWrap = $('st-inc-wrap');
  const usageWrap = $('st-usage-wrap');
  const usageEl = $('st-usage');
  const quotaWrap = $('st-quota-wrap');
  const quotaEl = $('st-quota');
  const incEl = $('st-inc');
  const errEl = $('st-error');
  const lockedEl = $('st-locked');
  const emptyEl = $('st-empty');
  const foot = $('st-foot');
  /** @type {any} */
  let data = null;
  /** 上次成功拿到数据的时间（客户端时钟，页脚「更新于」用） */
  let gotAt = 0;
  /** 上次成功那一问的往返毫秒（auth unit 的延迟）；从缓存画首帧时没有 */
  /** @type {number|null} */
  let rtt = null;
  let busy = false;
  /** @type {'loading'|'ready'|'empty'|'error'|'locked'|'off'} */
  let state = 'loading';

  /** @param {'loading'|'ready'|'empty'|'error'|'locked'|'off'} s off = status.summary 关（v6.5.5）：什么都不显示，没有锁卡 */
  function setState(s) {
    state = s;
    const none = s === 'error' || s === 'empty' || s === 'locked' || s === 'off';
    root.setAttribute('data-state', s);
    root.setAttribute('aria-busy', s === 'loading' ? 'true' : 'false');
    errEl.hidden = s !== 'error';
    emptyEl.hidden = s !== 'empty';
    if (lockedEl) lockedEl.hidden = s !== 'locked';
    banner.hidden = none;
    sitesEl.hidden = none;
    if (uptimeEl) uptimeEl.hidden = none;
    if (unitsEl) unitsEl.hidden = none || s === 'loading';
    incWrap.hidden = s !== 'ready';
    usageWrap.hidden = s !== 'ready';
    quotaWrap.hidden = s !== 'ready' || !data || data.quota === undefined;
    if (none) {
      foot.textContent = '';
      if (checkedEl) checkedEl.textContent = '';
    }
  }

  function render() {
    const now = Date.now();
    const ctx = { t, fmt, lang, now, today: (data && data.today) || bjDay(now) };
    const b = bannerInfo(data, ctx);
    banner.setAttribute('data-state', b.state);
    /** @type {HTMLElement} */ (banner.querySelector('[data-st="active"]')).textContent = t(b.state === 'up' ? 'activeUp' : 'activeDown');
    /* R-06：since 行按今天重算（页面可能是几天前构建的） */
    const since = /** @type {HTMLElement|null} */ (banner.querySelector('[data-st="since"][data-since]'));
    if (since) { const d = since.getAttribute('data-since') || ''; since.textContent = 'since ' + d + ' · ' + uptimeText(uptimeDays(d, Date.now())); }
    /** @type {HTMLElement} */ (banner.querySelector('[data-st="title"]')).textContent = b.title;
    /** @type {HTMLElement} */ (banner.querySelector('[data-st="sub"]')).textContent = b.sub;
    if (unitsEl) unitsEl.innerHTML = renderUnits(unitList(data, rtt), ctx);
    if (checkedEl) checkedEl.textContent = fmt('checkedAt', { time: fmtBjTime(gotAt, lang, bjDay(now)) });
    sitesEl.innerHTML = (data.sites || []).map((s) => renderSite(s, ctx)).join('');
    incEl.innerHTML = renderIncidents(data.incidents || [], ctx);
    /* 旧版监测 Worker 没有 usage 字段 → 按没配处理 */
    /* 旧版监测 Worker 没有 quota 字段 → 额度块不显示 */
    const hasQuota = data.quota !== undefined;
    quotaWrap.hidden = state !== 'ready' || !hasQuota;
    if (hasQuota) quotaEl.innerHTML = renderQuota(data.quota || null, data.quota_reason || null, ctx);
    /* 旧版监测 Worker 没有 usage 字段 → 按没配处理 */
    usageEl.innerHTML = renderUsage(data.usage || null, data.usage_reason || (data.usage === undefined ? 'not-configured' : null), ctx,
      { skipWorkers: !!(data.quota && data.quota.workers) });
    foot.textContent = fmt('updated', { time: fmtBjTime(gotAt, lang, bjDay(now)) });
  }

  function showError() {
    /** @type {HTMLElement} */ (errEl.querySelector('[data-st="err-title"]')).textContent = t('errTitle');
    /** @type {HTMLElement} */ (errEl.querySelector('[data-st="err-sub"]')).textContent = t('errSub');
    const btn = /** @type {HTMLElement} */ (errEl.querySelector('[data-st="err-btn"]'));
    btn.textContent = t('retry');
    btn.setAttribute('data-action', 'retry');
    setState('error');
  }

  async function load() {
    if (busy) return;
    busy = true;
    let status = 0;
    const t0 = Date.now();
    try {
      const r = await fetch(STATUS_API, { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } });
      status = r.status;
      const j = r.ok ? await r.json() : null;
      /* A6 起是信封 { ok: true, data: { now, today, all_up, sites, … } }（SGX-API-001 §4.1） */
      if (!j || j.ok !== true || !j.data || !Array.isArray(j.data.sites)) throw new Error('bad');
      data = j.data;
      gotAt = Date.now();
      rtt = gotAt - t0;
      writeCache(data, gotAt);
      /* 外壳（NAVIGATE STATUS 六格 / tmux 页脚）在本页不另取，用这一份（信封里的 data） */
      try { document.dispatchEvent(new CustomEvent('sgx:status', { detail: data })); } catch (e) { /* 老浏览器没有 CustomEvent 构造：外壳维持缓存 / 灰 */ }
      if (isEmptySummary(data)) setState('empty');
      else {
        setState('ready');
        render();
      }
    } catch (e) {
      if (status === 404) {
        /* v6.5.5 第 31 条：变量 status.summary 关、调用者不是 status-manage 成员 → 404（同不存在）：清缓存、整块不显示，不出锁卡 */
        dropCache();
        data = null;
        setState('off');
      } else if (status === 401 || status === 403) {
        /* 没进站（401），或 v6 身份不在 status 组（2b：网关 403 forbidden）：清缓存、只剩锁卡（服务端说了算；缓存里的旧数据也不再显示） */
        dropCache();
        data = null;
        setState('locked');
        /* 403 = 已登录（只是不在 status 组）：不降身份；凭据记录折叠区照常留着（它另归 root，展开后按服务端回答显示
           auditErrPerm「只有 root 能看这份记录」）；401 = 会话已没：降回访客，凭据记录整块藏起来 */
        root.toggleAttribute('data-lock-perm', status === 403);
        lockCopy(status === 403);
        if (status === 401) dropGuest();
      } else if (data && !isEmptySummary(data)) {
        /* 已经有数据：保留，页脚提示 */
        foot.textContent = fmt('stale', { time: fmtBjTime(gotAt, lang, bjDay(Date.now())) });
      } else {
        showError();
      }
    } finally {
      busy = false;
    }
  }

  on(errEl, 'click', (e) => {
    const btn = /** @type {HTMLElement} */ (e.target).closest('[data-action]');
    if (!btn) return;
    setState('loading');
    load();
  });

  /* 点色块：卡片底部显示那一天的说明；再点同一格收起 */
  on(sitesEl, 'click', (e) => {
    const cell = /** @type {HTMLElement} */ (e.target).closest('.st-cell');
    if (!cell || !data) return;
    const card = /** @type {HTMLElement} */ (cell.closest('.st-card'));
    const site = (data.sites || []).find((/** @type {any} */ s) => s.site === card.getAttribute('data-site'));
    const detail = /** @type {HTMLElement} */ (card.querySelector('.st-detail'));
    if (!site || !detail) return;
    const i = Number(cell.getAttribute('data-i'));
    const prev = card.querySelector('.st-cell[data-picked]');
    if (prev) prev.removeAttribute('data-picked');
    if (prev === cell) {
      detail.hidden = true;
      return;
    }
    const now = Date.now();
    const slot = buildSlots(site.days, data.today || bjDay(now))[i];
    if (!slot) return;
    cell.setAttribute('data-picked', '1');
    detail.textContent = slotText(slot, { t, fmt, lang });
    detail.hidden = false;
  });

  /* 进站凭证使用记录：展开才取（见文件头） */
  const auditEl = /** @type {HTMLDetailsElement|null} */ (document.getElementById('st-audit'));
  const auditBody = document.getElementById('st-audit-body');
  /** @type {'idle'|'loading'|'done'|'error'} */
  let auditState = 'idle';

  async function loadAudit() {
    if (!auditBody || auditState === 'loading' || auditState === 'done') return;
    auditState = 'loading';
    auditBody.setAttribute('aria-busy', 'true');
    auditBody.innerHTML = '<p class="st-audit-msg">' + esc(t('auditLoading')) + '</p>';
    let status = 0;
    try {
      const r = await fetch(AUDIT_API, { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } });
      status = r.status;
      const j = r.ok ? await r.json() : null;
      /* A1 起是信封 { ok: true, data: [条目…] }（SGX-API-001 §4.1） */
      if (!j || j.ok !== true || !Array.isArray(j.data)) throw new Error('bad');
      auditBody.innerHTML = renderAudit(j.data, { t, fmt, lang, now: Date.now() });
      auditState = 'done';
    } catch (e) {
      auditState = 'error';
      const auth = status === 401;
      /* 403 = 已登录但不是 root：「只有 root 能看这份记录」，不降身份；401 = 会话已没：「登录后可用」，降回访客 */
      const perm = status === 403;
      if (auth) dropGuest();
      auditBody.innerHTML = '<p class="st-audit-msg">' + esc(t(perm ? 'auditErrPerm' : auth ? 'auditErrAuth' : 'auditErr')) + '</p>' +
        (auth || perm ? '' : '<button type="button" class="st-btn st-audit-retry" data-audit-retry>' + esc(t('retry')) + '</button>');
    } finally {
      auditBody.setAttribute('aria-busy', 'false');
    }
  }

  if (auditEl && auditBody) {
    on(auditEl, 'toggle', () => {
      if (auditEl.open) loadAudit();
    });
    on(auditBody, 'click', (e) => {
      if (!(/** @type {HTMLElement} */ (e.target).closest('[data-audit-retry]'))) return;
      auditState = 'idle';
      loadAudit();
    });
  }

  /* 首帧：有上次的数据就先画（不等网络），下面的第一次请求回来再换新 */
  const cached = readCache(Date.now());
  /* 页面经过网关（有登录标记）才问变量；没标记（本地 / 测试构建）照旧 */
  const gated = /^(valid|locked)$/.test(document.documentElement.getAttribute('data-sgx-lock-session') || '');
  if (cached) {
    data = cached.data;
    gotAt = cached.at;
    setState('ready');
    render();
  }

  /* 403 = 已登录但不在 status 组，锁卡换「当前身份无权限 / 需要 status-use 组」；401「登录后可用」
     （文案在 status.html 的 data-auth / data-perm 里，页面语言由 Hugo 定） */
  /** @param {boolean} perm */
  function lockCopy(perm) {
    if (!lockedEl) return;
    lockedEl.querySelectorAll('[data-st="lock-hint"], [data-st="lock-sub"]').forEach((el) => {
      const v = el.getAttribute(perm ? 'data-perm' : 'data-auth');
      if (v) el.textContent = v;
    });
  }

  /** 会话已没（401）：页面标记 valid → locked，发 window 'sgx:session' { ok: false, live: true }（顶栏 topbar/panel.js mountIdent 接）；
   *  只在标记是 valid 时发：访客本来就是访客，不重复发（本页自己的 sgx:session 监听也不会因此再进一次） */
  function dropGuest() {
    const de = document.documentElement;
    if (de.getAttribute('data-sgx-lock-session') !== 'valid') return;
    de.setAttribute('data-sgx-lock-session', 'locked');
    try { window.dispatchEvent(new CustomEvent('sgx:session', { detail: { ok: false, live: true } })); } catch (e) { /* 老浏览器没有 CustomEvent 构造 */ }
  }

  /* 2c：身份就地切（AI / 其它写请求 401 降访客，或管理页登录后同页）时页面标记就地切（window 'sgx:session'，detail.live）：登录了当场重取（锁卡换成数据），
     回访客当场换锁卡、清缓存；凭据记录作废上次的结论（展开着就重取）。守卫首帧那次没有 live，不管 */
  window.addEventListener('sgx:session', (/** @type {any} */ e) => {
    const d = e && e.detail;
    if (!d || !d.live) return;
    auditState = 'idle';
    if (auditEl && auditEl.open) loadAudit();
    /* v6.5.5：身份变了，能不能看 status.summary 也跟着变：重问变量再定 */
    switches(true).then((sw) => {
      if (sw && sw['status.summary'] !== true) { dropCache(); data = null; setState('off'); return; }
      if (d.ok || sw) { load(); return; }
      dropCache();
      data = null;
      setState('locked');
      root.removeAttribute('data-lock-perm');
    });
  });

  /* 可见时每 60 秒刷新（切到后台停，回到前台立即刷一次）；第一次失败后的错误卡也照样每分钟自动再试，锁了不试 */
  const run = () => visibleInterval(() => {
    if (state !== 'locked' && state !== 'off') load();
  }, REFRESH_MS);
  /* v6.5.5：先问变量（status.summary 关 = 不请求，第 34 条 (c)），再开始每分钟刷新 */
  if (gated) {
    switches().then((sw) => {
      if (sw && sw['status.summary'] !== true) { dropCache(); data = null; setState('off'); }
      run();
    });
  } else run();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
else init();
