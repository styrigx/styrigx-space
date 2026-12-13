// space/workers/atlas/src/music/api/me.js
// GET /api/me   public：这位访客在音乐能做什么 → data {manage, music.playlist, music.artists, music.listen}（布尔；v6.5.5 第 37 条、D3，Gray 2026-12-13；旧形状 {use, manage} 不留）。
//   manage = 能管内容、看私密行（action manage = music-manage，公用 canManage）；
//   每个变量 = 「当前调用者能不能用」（成员恒为 true，访客 = 变量的实际值，子 && 父），经网关 JanusVerifier.switches 问账号 Worker（common/switch.js switchesOf），
//   只报本产品的变量。前端据此不去调已关的路由（第 34 条 (c)）。没有身份不回 401；问不到 → 全 false（fail closed）。
import { ok, methodNotAllowed } from '../../common/http.js';
import { canManage } from '../../common/visibility.js';
import { switchesOf, PRODUCT_SWITCHES } from '../../common/switch.js';

export async function onRequestGet(context) {
  const [manage, sw] = await Promise.all([canManage(context), switchesOf(context, PRODUCT_SWITCHES.music)]);
  return ok(Object.assign({ manage }, sw));
}

export function onRequest() {
  return methodNotAllowed('GET');
}
