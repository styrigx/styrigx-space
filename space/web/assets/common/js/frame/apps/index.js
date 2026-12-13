/**
 * @fileoverview 主页（/，中文 /zh/）首屏里要运行时动的部分（首屏之下不放内容区块：Gray 2026-12-13 主页内容整块清，等重新设计）：
 * - 首屏状态胶囊：接外壳 topbar/panel.js mountStatus 发的 sgx:status-cells（同一份 /api/status，不另取）
 * - hero：$ 行标语打字轮播（apps/home-typer.js）；# 行签名 motto 空值时整行隐藏（跟 sgx-profile-changed）
 * mountHome() 由 apps/entries/entry-space.js 在加载时调一次（先于 initCore，事件监听在外壳取数之前挂好）。
 */
import { i18nTable } from '../../i18n/i18n.js';
import { PROFILE_EVENT } from '../../prefs/profile.js';
import { mountTyper } from './home-typer.js';

/** 界面文案：页面字符串表 #sgx-i18n-space */
const tx = i18nTable('space');

/**
 * 外壳的六格状态 → 摘要（纯函数；首屏胶囊用 up / n）：up / n、平均延迟（有数的格子取平均，四舍五入）、检查时间（北京时间 HH:MM）。
 * @param {{t:number, cells: Record<string, {up:boolean, ms:number|null}>}} v
 */
export function statusSummary(v) {
  const ids = Object.keys((v && v.cells) || {});
  let up = 0;
  /** @type {number[]} */
  const ms = [];
  ids.forEach(function (id) {
    const c = v.cells[id];
    if (c && c.up) up++;
    if (c && typeof c.ms === 'number') ms.push(c.ms);
  });
  const avg = ms.length ? Math.round(ms.reduce(function (a, b) { return a + b; }, 0) / ms.length) : null;
  let at = '';
  if (v && v.t) {
    const d = new Date(Number(v.t) + 8 * 3600 * 1000);
    at = ('0' + d.getUTCHours()).slice(-2) + ':' + ('0' + d.getUTCMinutes()).slice(-2);
  }
  return { up: up, n: ids.length, avg: avg, at: at };
}

/**
 * 挂主页（每块主页 DOM 只调一次）。不在主页（没有 #home-hero）返回 null。
 * @param {{direct?: boolean}} [o] direct：直接打开 / 刷新的那页（回到顶部）
 * @returns {{activate: () => void, deactivate: () => void}|null}
 */
export function mountHome(o) {
  if (!document.getElementById('home-hero')) return null;
  if (o && o.direct) {
    if ('scrollRestoration' in history) {
      history.scrollRestoration = 'manual';
    }
    window.scrollTo(0, 0);
  }

  /* hero：$ 行标语打字轮播；# 行签名（个人资料 motto，prefs/profile.js 用 textContent 覆盖）空了就藏整行，账号页改了跟着变 */
  mountTyper(document.querySelector('[data-home-typer]'));
  const motto = /** @type {HTMLElement|null} */ (document.querySelector('[data-home-motto-line]'));
  if (motto) {
    const syncMotto = function () {
      const v = motto.querySelector('[data-sgx-profile="motto"]');
      motto.hidden = !(v && (v.textContent || '').trim());
    };
    syncMotto();
    window.addEventListener(PROFILE_EVENT, syncMotto);
  }

  /* 首屏胶囊：外壳每次画 NAVIGATE STATUS 时发 sgx:status-cells */
  const pill = document.querySelector('[data-home-status]');
  const pillDot = document.querySelector('[data-home-status-dot]');
  document.addEventListener('sgx:status-cells', function (/** @type {any} */ e) {
    const s = statusSummary(e && e.detail);
    if (!s.n) return;
    const ok = s.up === s.n;
    if (pill) pill.textContent = tx(ok ? 'homeStatusUp' : 'homeStatusDown', { up: s.up, n: s.n });
    if (pillDot) pillDot.setAttribute('data-up', ok ? '1' : '0');
  });

  return {
    activate() {},
    deactivate() {},
  };
}
