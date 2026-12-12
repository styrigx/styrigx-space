/**
 * ui/vk.js onKeyboardHeight 的单位（#585 重开，Gray 2026-12-12 20:04 三星真机录屏 4.1s 卡片消失）：
 * VirtualKeyboard 的 boundingRect 是 DIP（Chromium 只除浏览器缩放，不除页面缩放 visualViewport.scale），
 * 回调要给 CSS px（布局视口单位，同无 API 分支）：除以 scale。「桌面版网页」scale≈0.37 时以前少算成实际的 37%。
 * 运行：node --test tests/space/ui/shell/vk-units.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

function env(scale) {
  const vk = new EventTarget();
  vk.overlaysContent = false;
  vk.boundingRect = { height: 0 };
  const cls = new Set();
  Object.defineProperty(globalThis, 'navigator', { value: { virtualKeyboard: vk }, configurable: true, writable: true });
  globalThis.document = { documentElement: { classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c) } } };
  globalThis.window = { visualViewport: { scale }, innerHeight: 2125 };
  return { vk, cls, kb: (h) => { vk.boundingRect = { height: h }; vk.dispatchEvent(new Event('geometrychange')); } };
}

const { onKeyboardHeight } = await import('../../../../space/web/assets/common/js/ui/vk.js');

test('scale 1：原样（手机网页不变）', () => {
  const e = env(1);
  const got = [];
  const stop = onKeyboardHeight((h) => got.push(h));
  e.kb(320);
  stop();
  assert.deepEqual(got, [0, 320]);
  assert.equal(e.cls.has('sgx-vk'), false);
});

test('桌面版网页 scale 0.367：300 DIP → 817 CSS px（订阅时已弹出的键盘同样换算）', () => {
  const e = env(0.367);
  e.vk.boundingRect = { height: 300 };
  const got = [];
  const stop = onKeyboardHeight((h) => got.push(Math.round(h)));
  e.kb(300);
  e.kb(0);
  stop();
  assert.deepEqual(got, [817, 817, 0]);
});

test('双指放大 scale 2：150 CSS px', () => {
  const e = env(2);
  const got = [];
  const stop = onKeyboardHeight((h) => got.push(h));
  e.kb(300);
  stop();
  assert.deepEqual(got, [0, 150]);
});
