import { fill } from '../../core/out.js';

/** 22 套调色板 id（= 共享读端 SgxUI.PRESETS 的顺序；四站 <head> 都有读端） @returns {string[]} */
function ids() {
  const u = /** @type {any} */ (typeof window !== 'undefined' ? window : globalThis).SgxUI;
  return u && u.PRESETS ? Object.keys(u.PRESETS) : [];
}

/** theme [调色板 id]：带 id 切到那套调色板；不带参数列出用法与全部调色板 id（终端只在管理页，管理页没有外观面板）。深浅只由调色板决定 */
export default {
  name: 'theme',
  /* Tab 补全 = 22 个调色板 id（取值时现读，读端在命令表之后加载也不怕） */
  get args() {
    return ids();
  },
  /** @param {any} p @param {any} x */
  run: function (p, x) {
    const a0 = (p.args[0] || '').toLowerCase();
    if (!a0) return { out: [x.k.plain(x.S.usageTheme), x.k.plain(ids().join('  '))] };
    if (ids().indexOf(a0) < 0) return { out: [x.k.plain(x.S.usageTheme)] };
    x.act.theme(a0);
    return { out: [x.k.arrow(fill(x.S.themeSet, { x: ['k', a0] }))] };
  },
};
