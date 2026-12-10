/**
 * @fileoverview 生成文件，别手改：node space/scripts/gen/gen-csp.mjs（先 hugo --minify -s space/web）。CI 用 --check 核对。
 * 生产构建里所有页面（主站 + 各子站）每段会执行的内联 <script> 的 sha256 并集；注释是首见页面、出现页数、所在站。
 * 给 security-headers.js 用：主站 Content-Security-Policy-Report-Only，书库阅读器 /book/read/ 强制的 script-src。
 */
export const INLINE_SCRIPT_HASHES = Object.freeze([
  'sha256-3cnYCRXIA6PvNuskoomZSRzThARfCNNwL5rAwESJLec=', // 404.html 等 10 页（主站、music）: addEventListener('error',function(e){var t=e.target;if(!t||t
  'sha256-7qYDdWePABK+keOWp0u5j/vFecqFMaHFwsubsxkMpXA=', // book/admin/index.html 等 6 页（book）: (()=>{(()=>{let n=window.SgxUI;window.__sgxLangGo||n&&n.appl
  'sha256-BOcRDIJMD/HxGN7joO+iSrbjurJ10i76zHAbUkuT8O0=', // admin/daymark/collections/new/index.html 等 98 页（主站、blog、curio、daymark、music、games、book）: (function(e){"use strict";var n={cherry:"#86ad3f",tangerine:
  'sha256-EXXy0XPvXTtUhwj3HaX4YeIspqPULX4vksSB4X+ltm4=', // 404.html 等 10 页（主站、music）: document.documentElement.classList.add('no-module');
  'sha256-KmNx+Y36SpG6Xvu/TGRiXR8B3mcY2HJsoLLrROmHA4o=', // admin/daymark/collections/new/index.html 等 18 页（主站、curio、daymark、music、games）: (()=>{(()=>{let e=window.SgxUI;try{["sgx-theme-at","sgx-them
  'sha256-b6KDfW1XCx7DIusHB8cjNd3/+OuHPuHmWRZkCDhlSFU=', // admin/daymark/collections/new/index.html 等 10 页（主站、daymark）: function __layoutMode(){ return __sgxLayout()==='desktop'?
  'sha256-ca/QDnaxlXKUqkEM0aAV7Do3oHSGxM+UxhTBj0Lpi/8=', // book/admin/index.html 等 6 页（book）: function __applyLayout(){ var d=document.documentElement,m
  'sha256-eNJ3SUziqRB4v98mBuSZ/vtgZpi9wkTFGIWaRrTR6uU=', // blog/404.html 等 74 页（blog）: (function () { const UI = window.SgxUI; const root = doc
  'sha256-i1XMiEvbVUtdwdw3UvJJ8q9wEIV5cxYfeWksDFT51NY=', // 404.html 等 10 页（主站、music）: function __layoutMode(){ try{ if(new URLSearchParams(l
  'sha256-iLwZMNHtmBoct1iYiTATwGMHWLb+PjJrDxJ27hEKraM=', // 404.html 等 108 页（主站、blog、curio、daymark、music、games、book）: (()=>{var S=Object.freeze(["en","zh"]),_=["blog","curio","da
  'sha256-oStaI+SCpztrTvpu76JwoFJ7DEY6oy8vfft6K4XH8DA=', // 404.html 等 10 页（主站、music）: addEventListener('pagereveal',function(e){window.__sgxReveal
  'sha256-u0UQ8eqzOSQxaZ3lGg4qm0PxSps4NSK+5FHpIfTsONI=', // 404.html 等 108 页（主站、blog、curio、daymark、music、games、book）: function __sgxUaMobile(){try{var t=navigator,e=t.userAgentDa
  'sha256-ySkem9GCKJIrqYppbc1bst1RgkY4bkD2FGYySlOxkK8=', // curio/404.html 等 8 页（curio、music、games）: function __layoutMode(){ return __sgxLayout()==='desktop'?
  'sha256-zDygFscK48Gmaq6FpQXHEgJyN/FuhPh4rA6GtWSO5/k=', // blog/404.html 等 74 页（blog）: function __layoutMode(){ return __sgxLayout()==='desktop'?
]);
