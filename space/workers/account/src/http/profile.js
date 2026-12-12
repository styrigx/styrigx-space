/**
 * GET / PUT /api/profile —— 个人资料（2026-11-07 Gray 定）：姓名、昵称、签名、对外联系邮箱 + 头像版本号。
 *
 * GET（公开，v6 P2c，定稿 v5 §五：谁都能读，不要会话；只读）
 * - 回 { ok:true, profile:{ name, nickname, motto, email }, avatar:<版本号|''>, updatedAt }。
 *   只回字段表 PROFILE_FIELD_IDS 里的四项（名片本来就是对外展示的：姓名、昵称、签名、对外联系邮箱）+ 头像版本号 + 改动时间；
 *   KV 里别的键（头像二进制、元数据）一概不读不回。没改过的字段是 null，前端回退构建期默认值（space/web/data/common/profile.yaml）。
 *   KV 没绑 / 读不到 / 坏 JSON → 全是 null（照样 200），页面显示默认值。
 * - 网关访问表（space/workers/janus/src/gate.js ROUTE_ACCESS）与本 Worker 的 PUBLIC_API 都把 GET /api/profile 列为 public。
 *   前端（space/web/assets/common/js/prefs/profile.js）在有 v6 会话的页面（<html data-sgx-lock-session="valid">）加载时就问；
 *   访客不在加载时问，打开登录小展示卡时才问（R-33）。接口本身不挡。
 *
 * PUT（JSON，任意几个字段：{ name?, nickname?, motto?, email? }）
 * - v6 会话、路由档 site-manage（v6.5.4 第 27 条，原 webmaster；src/gate.js scopeDenial → access/route-access.js）；必须同源。没有 → 401 session。
 *   v6 P4（定稿 v5.2 §十三）起旧进站会话 + 账号会话 + 作用域 profile.write 删除。
 * - 每个字段按 lib/profile.js 的字段表校验：字符串去首尾空白；姓名 ≤40、昵称 ≤32、签名不限长度（只受请求体 4 KB 上限）、邮箱 ≤254 个字符；
 *   单行（不收控制字符 / 换行）；姓名、昵称、邮箱不能为空串，签名可以为空；邮箱要像邮箱；值为 null = 清掉回默认值。
 *   不认识的字段、空对象、不是 JSON 对象 → 400；请求体超过 4 KB → 413。任何一个字段不合法整个请求不写。
 * - 与已存的合并后写回一个键 `profile`；回 { ok:true, profile, avatar, updatedAt }（同 GET）。
 *
 * v6（P2，定稿 v4 §五）：PUT 的档原是 webmaster——站长（styrigx）+ root（root 由 permits 放行；v6.5.4 第 27 条起改挂 site-manage），其余 uid 一律拒（v6 新会话按
 * access/route-access.js 判）。root 改名片写身份审计（profile，root 的特权内容操作都留痕）。
 * GET：公开（P2c 起，见上）。
 */
import { isSameOrigin, originDenied, ok, fail, clientIp } from '../lib/http.js';
import { KEY_VER, NO_STORE } from '../lib/avatar.js';
import { PROFILE_FIELD_IDS, PROFILE_BODY_MAX, checkField, publicView, profileKv, readStored, writeStored } from '../lib/profile.js';
import { scopeDenial } from '../gate.js';
import { ROOT_UID } from '../access/groups.js';
import { writeUserAudit } from '../users/audit.js';

/** 本接口的作用域名（只作标注：scopeDenial 只看 v6 身份；作用域表 core/scopes.js 随应用授权删除，定稿 v5.3 §十二） */
const SCOPE = 'profile.write';

/** @param {any} kv */
async function avatarVer(kv) {
  if (!kv) return '';
  try {
    return (await kv.get(KEY_VER)) || '';
  } catch (e) {
    return '';
  }
}

/** @param {any} kv @param {Record<string,string>} stored @param {number} updatedAt */
async function view(kv, stored, updatedAt) {
  return { profile: publicView(stored), avatar: await avatarVer(kv), updatedAt };
}

/** @param {any} context */
export async function onRequestGet(context) {
  const { env } = context;
  const kv = profileKv(env);
  const { stored, updatedAt } = await readStored(kv);
  return ok(await view(kv, stored, updatedAt), { headers: NO_STORE });
}

/** @param {any} context */
export async function onRequestPut(context) {
  const { request, env } = context;
  if (!isSameOrigin(request)) return originDenied();
  const denied = await scopeDenial(context.auth, SCOPE, NO_STORE);
  if (denied) return denied;
  const kv = profileKv(env);
  if (!kv) return fail('common.internal', undefined, NO_STORE);
  let text = '';
  try {
    text = await request.text();
  } catch (e) {
    return fail('common.bad_json', undefined, NO_STORE);
  }
  if (new TextEncoder().encode(text).byteLength > PROFILE_BODY_MAX) return fail('common.too_large', undefined, NO_STORE);
  /** @type {any} */
  let body = null;
  try {
    body = JSON.parse(text);
  } catch (e) {
    return fail('common.bad_json', undefined, NO_STORE);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail('common.bad_json', undefined, NO_STORE);
  const keys = Object.keys(body);
  if (!keys.length) return fail('common.bad_params', { reason: 'empty' }, NO_STORE);
  /** @type {Record<string, string|null>} */
  const changes = {};
  for (const k of keys) {
    if (PROFILE_FIELD_IDS.indexOf(k) === -1) return fail('common.bad_params', { field: k, reason: 'field' }, NO_STORE);
    const c = checkField(k, body[k]);
    if (!c.ok) return fail('common.bad_params', { field: k, reason: c.reason }, NO_STORE);
    changes[k] = c.value;
  }
  try {
    const { stored } = await readStored(kv);
    for (const k of Object.keys(changes)) {
      const v = changes[k];
      if (v === null) delete stored[k];
      else stored[k] = v;
    }
    const now = Date.now();
    await writeStored(kv, stored, now);
    const v = context.auth.hasV6 ? await context.auth.v6() : null;
    if (v && v.allowed === true && v.uid === ROOT_UID) {
      /* root 改名片留痕；sudo 借来的 root 记真正执行的人（sudoBy）并标 via sudo（P2c） */
      const sudo = v.sudo === true && Number.isInteger(v.sudoBy);
      await writeUserAudit(env, { uid: sudo ? v.sudoBy : ROOT_UID, command: 'profile set ' + Object.keys(changes).join(',') + (sudo ? ' via sudo' : ''), ok: true, ip: clientIp(request) });
    }
    return ok(await view(kv, stored, Object.keys(stored).length ? now : 0), { headers: NO_STORE });
  } catch (e) {
    return fail('common.internal', undefined, NO_STORE);
  }
}
