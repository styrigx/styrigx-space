/**
 * @fileoverview v6 身份命令的后端（P2b）：POST /api/identity（账号 Worker api/identity.js；网关 public 入口，每个 action 的档在服务端判）。
 * 只有这一个文件发请求；终端里的流程在 ./layer.js。
 *
 * 只 import auth/、lib/（check-layers 规则 3）。
 */
import { postJSON } from '../../../auth/post-json.js';
import { IDENTITY_API } from './whoami.js';
import { getPasskeyAssertion, assertionOptions, assertionToJSON, isPasskeyCancel } from '../../../auth/passkey-assert.js';

/**
 * @param {string} action @param {Record<string, any>} [fields]
 * @returns {Promise<{s: number, j: any}>}
 */
export function post(action, fields) {
  return postJSON(IDENTITY_API, Object.assign({ action: action }, fields || {}));
}

/**
 * 通行密钥断言（su / sudo / 自己改凭据用）：challengeAction = su-challenge | sudo-challenge | self-challenge（R-34）；回 { cid, credential } 交给下一步。
 * 取消 → reject { cancelled: true }；别的失败 → reject { message }。
 * @param {'su-challenge'|'sudo-challenge'|'self-challenge'} challengeAction
 */
export function passkeyProof(challengeAction) {
  return post(challengeAction).then(function (r) {
    if (!r.j || !r.j.ok) throw { message: '', res: r };
    return getPasskeyAssertion(assertionOptions(r.j)).then(function (cred) {
      return { cid: r.j.cid, credential: assertionToJSON(cred) };
    }, function (e) {
      throw isPasskeyCancel(e) ? { cancelled: true } : { message: '' };
    });
  });
}
