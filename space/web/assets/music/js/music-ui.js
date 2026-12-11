/* assets/music/js/music-ui.js —— 音乐页的几样小部件（浏览器 IIFE，挂 window.SgxMusicUI；node 测试时导出纯函数）。
 * 打磨 6.2（搬家设计稿 v1.1 §六，第 3 步留下的技术债 3.1 第 3 条）：音乐页原先整份借奇趣的 curio/js/curio.js（window.SgxCurioUI），
 * 真正用到的只有确认框和提示条，拆到这里，音乐页不再加载 curio.js（奇趣各页照旧用 curio.js，那边一行不动）：
 *   - ask(msg, okLabel, fn)：确认框（#confirm-wrap，标记在 partials/music/common.html，外观同奇趣那个：bk-overlay / bk-panel，样式仍在奇趣 main.css）；
 *     取消 / 点遮罩（data-close="confirm"）/ Esc 关，确定先关再调 fn。
 *   - toast(msg)：提示条（#bk-toast），2.4 秒后藏起。
 * 行为和 curio.js 里的同名几段逐行一致（只是不再顺带启动奇趣「发现」页的部件、页头 tab 的「›」等音乐页用不上的东西）。
 */
(function(){
"use strict";
var G = typeof globalThis !== 'undefined' ? globalThis : this;

/** 提示条停留多久（毫秒，同 curio.js） */
var TOAST_MS = 2400;
var pure = { TOAST_MS: TOAST_MS };
if (typeof module !== 'undefined' && module.exports) { module.exports = pure; return; }

var doc = G.document;
var $ = function(s){ return doc.querySelector(s); };

var toastTimer = null;
function toast(msg){
  var el = $('#bk-toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function(){ el.classList.add('hidden'); }, TOAST_MS);
}

/* ---------- 确认框（同 curio.js 的 openOverlay / closeOverlay / ask） ---------- */
function openOverlay(id){ var el = doc.getElementById(id); if (!el) return; el.classList.add('open'); doc.body.style.overflow = 'hidden'; }
function closeOverlay(id){
  var el = doc.getElementById(id); if (!el) return;
  el.classList.remove('open');
  if (!doc.querySelector('.bk-overlay.open')) doc.body.style.overflow = '';
}
doc.querySelectorAll('[data-close]').forEach(function(b){ b.addEventListener('click', function(){ closeOverlay(b.dataset.close + '-wrap'); }); });
doc.addEventListener('keydown', function(e){
  if (e.key !== 'Escape') return;
  var open = doc.querySelectorAll('.bk-overlay.open');
  if (open.length) closeOverlay(open[open.length - 1].id);
});
var confirmFn = null;
function ask(msg, okLabel, fn){
  $('#confirm-msg').textContent = msg;
  $('#confirm-ok').textContent = okLabel;
  confirmFn = fn;
  openOverlay('confirm-wrap');
}
var cancelBtn = $('#confirm-cancel'), okBtn = $('#confirm-ok');
if (cancelBtn) cancelBtn.addEventListener('click', function(){ confirmFn = null; closeOverlay('confirm-wrap'); });
if (okBtn) okBtn.addEventListener('click', function(){ var f = confirmFn; confirmFn = null; closeOverlay('confirm-wrap'); if (f) f(); });

G.SgxMusicUI = {
  ask: function(m, l, f){ ask(m, l, f); },
  toast: function(m){ toast(m); },
};
})();
