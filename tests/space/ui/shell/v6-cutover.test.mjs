/**
 * 割接（v6 cutover）前端，按前后台分离 v1.4 §十一第 11 条改：终端只在管理页；浏览页不叫人 su。
 * 管理页 GUI 登录设计稿 v1.1 §七：上锁不再唤终端预填 GUEST_LINE「su 」（锁屏终端退役，没登录的骨架就是登录卡），sgx:sudo 只剩 sudo 票（detail.line）。
 * - su root 的提示是「Password:」；sudo 才是「[sudo] password for <自己>:」
 * - 浏览页文案：状态页锁卡、AI 窗口「登录后可用」/「当前身份无权限」
 * 运行：node --test tests/space/ui/shell/v6-cutover.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const rd = (p) => readFileSync(path.join(REPO, p), 'utf8');
const yaml = (p) => rd(p);

test('管理页（topbar/admin.js）不再有 GUEST_LINE：sgx:sudo 只接带 line 的 sudo 票，上锁 = 登录卡；浏览页没有终端、没有盾牌预填 / 头像卡（前后台分离 v1.4 §十一第 11 条；GUI 登录设计稿 v1.1 §七）', () => {
  const js = rd('space/web/assets/common/js/frame/topbar/admin.js');
  assert.doesNotMatch(js, /GUEST_LINE|'su '/, '锁屏终端退役：不预填 su ');
  assert.match(js, /if \(!want \|\| !termAllowed\(\)\) return;\s*showTerm\(function \(\) \{ if \(view\) view\.prefill\(want\); \}\);/, 'sgx:sudo 不带 line → 不理');
  assert.match(js, /login = mountLoginCard\(\{/);
  assert.equal(existsSync(path.join(REPO, 'space/web/assets/common/js/frame/apps/admin-gate.js')), false, '未登录骨架的锁（admin-gate.js）已删：没登录由网关 302 到登录页（管理页 GUI 登录设计稿 v1.2 §十二 12.11）');
  assert.doesNotMatch(rd('space/web/assets/daymark/js/dm-lib.js'), /askSudo|new CustomEvent\('sgx:sudo'\)\)/, '日刻管理页 401 不再唤终端（改发 sgx:expired）');
  assert.equal([...js.matchAll(/\bSUDO_LINE\b/g)].length, 0, 'SUDO_LINE 删了');
  const tp = rd('space/web/assets/common/js/frame/topbar/panel.js');
  assert.doesNotMatch(tp, /GUEST_LINE|shieldCmd|shieldAdmin|prefill\(|\?entry=|SUDO_EVENT/, '浏览页顶栏：盾牌是普通链接，不预填、不接 sgx:sudo');
  /* 头像只在管理页：账号卡按身份分三种；访客名片按需（开卡时才问 /api/profile） */
  const win = rd('space/web/assets/common/js/frame/account/window.js');
  assert.match(win, /setSt\(!u \? 'guest' : u\.root \|\| u\.webmaster === true \? 'in' : 'user'\);/);
  assert.match(win, /if \(st !== 'in'\) \{\s*\/\*[^*]*\*\/\s*fetchProfile\(\);/);
});

test('su 的密码提示 = 「Password:」（su root 也是，输的是 root 的凭据）；sudo = 「[sudo] password for <自己>:」', () => {
  const js = rd('space/web/assets/common/js/frame/account/identity/layer.js');
  const su = js.slice(js.indexOf('C.cmdSu = function'), js.indexOf('/* ---------- ', js.indexOf('C.cmdSu = function') + 10));
  assert.ok(su.length > 100);
  assert.doesNotMatch(su, /pwFor/, 'su 不再用 [sudo] password for');
  assert.equal([...su.matchAll(/proofOf\(t\('pwPrompt'\), 'su-challenge'/g)].length, 1, '只剩 su root（su <用户> 随终端访客登录退役，GUI 登录设计稿 v1.1 §七）');
  assert.match(js, /proofOf\(t\('pwFor', \{ u: u\.name \}\), 'sudo-challenge'/, 'sudo 输自己的凭据');
  for (const l of ['en', 'zh']) {
    const y = yaml('space/web/data/common/frame/i18n/' + l + '.yaml');
    assert.match(y, /\n {2}pwPrompt: "Password:"\n/, l);
    assert.match(y, /\n {2}pwFor: "\[sudo\] password for \{u\}:"\n/, l);
  }
});

test('浏览页文案不再叫人 su（§十一第 11 条）：状态页锁卡没有 su 按钮，401「登录后可用」/ 403「当前身份无权限」/ 凭据记录「只有 root 能看」；AI 401 / 锁着「登录后可用」', () => {
  const st = rd('space/web/layouts/_default/status.html');
  assert.doesNotMatch(st, /data-st="sudo"/);
  assert.doesNotMatch(rd('space/web/assets/common/js/frame/apps/space-status.js'), /askSudo|su root/);
  const ci = { en: rd('space/web/data/common/i18n/en.yaml'), zh: rd('space/web/data/common/i18n/zh.yaml') };
  assert.match(ci.zh, /\n {2}lockedHint: 登录后可用\n/);
  assert.match(ci.zh, /\n {2}lockedPermHint: 当前身份无权限\n/);
  assert.match(ci.zh, /\n {4}auditErrPerm: 只有 root 能看这份记录。\n/);
  assert.match(ci.en, /\n {2}lockedHint: available after sign-in\n/);
  for (const y of [ci.en, ci.zh]) {
    for (const m of y.matchAll(/\n {2,4}(locked\w*|auditErr\w*): (.*)/g)) assert.doesNotMatch(m[2], /\bsu\b/, m[1] + ' 不叫人 su');
  }
  const zh = yaml('space/web/data/common/frame/i18n/zh.yaml');
  const en = yaml('space/web/data/common/frame/i18n/en.yaml');
  assert.match(zh, /\n {2}unauthorized: 登录后可用\n/);
  assert.match(en, /\n {2}unauthorized: Available after sign-in\n/);
  const ai = rd('space/web/assets/common/js/frame/ai/panel.js');
  assert.match(ai, /unauthorized: "Available after sign-in",/);
  assert.doesNotMatch(ai, /findSu|findLogin|askSudo/);
});
