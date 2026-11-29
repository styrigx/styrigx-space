/**
 * @fileoverview baseof 内联执行（IIFE），渲染前应用继承自主站的外观（sgx-ui cookie），不闪屏。
 * 紧跟在共享外壳读端 ui-cookie-read.js（baseof.html 原样内联，挂 window.SgxUI）之后执行。
 * - 语言：不在这里——首帧语言跳转是四站同一份共享外壳 lang-boot.js（baseof.html 在本脚本之前内联）
 * - 书库没有自己的外观开关：深浅、调色板、字号、减弱动效全跟主站
 * - 外观：SgxUI.apply(<html>) 落成和主站一样（class dark = 当前是深套、data-dark、字号、data-palette（默认 terra 不写）、
 *   color-scheme / theme-color 按本套、reduced-motion / data-reduced-motion）；深浅只由调色板决定，不读 prefers-color-scheme。
 */
(() => {
  const U = /** @type {any} */ (window).SgxUI;
  /* lang-boot 已经决定要跳就不再落外观（页面马上换掉） */
  if ((/** @type {any} */ (window)).__sgxLangGo) return;
  if (U) U.apply(document.documentElement);
})();
