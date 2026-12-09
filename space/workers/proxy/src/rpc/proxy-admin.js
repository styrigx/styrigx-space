/**
 * 命名入口 ProxyAdmin（WorkerEntrypoint）：代理订阅的管理 RPC，只经服务绑定调用（account Worker 的 PROXY 绑定）。
 * 公网 fetch 路由表里没有任何管理或刷新路径。鉴权（会话、reauth）在 account Worker 做完才会调到这里。
 * 改动后的自动刷新：await 完再回，调用方拿到的就是刷新后的状态（刷新整轮 ≤ 约 20 秒）。
 */
import { WorkerEntrypoint } from 'cloudflare:workers';
import * as admin from '../sub/admin.js';
import { runRefresh } from '../sub/pipeline.js';
import { dbReady } from '../sub/store.js';

const NOT_READY = Object.freeze({ ok: false, error: 'common.unavailable' });

/**
 * 方法名 = 动作 + 资源（SGX-API-001 §1.2；资源词取终端 sub 的词，代理订阅设计稿 v1.14 §7、§8），和 account 门卫的 /proxy/api/ 路径一一对应：
 * sources（sub / add / upload / mv / on / off / rm / update）、nodes（sub map ls）、maps（sub map）、token（sub show / token reset）、key（sub key）、fp（sub fp）。
 * 回答 { ok: true, … } 或 { ok: false, error: <登记码>, …补充 }（src/errors.js）。
 */
export class ProxyAdmin extends WorkerEntrypoint {
  /** sub：公钥头尾、令牌状态、各源 */
  async listSources() { return dbReady(this.env) ? admin.status(this.env) : NOT_READY; }

  /** sub add：新机场整轮刷新；同名改链接：试拉成功后只为这个源重出成品（不再拉一次） */
  async createSources(name, url) {
    if (!dbReady(this.env)) return NOT_READY;
    const r = await admin.addAirport(this.env, name, url);
    if (!r.ok) return r;
    const { id, ...out } = r;
    return { ...out, refresh: await runRefresh(this.env, id ? { ids: [id], noFetch: true } : {}) };
  }

  /**
   * sub mv / sub on / sub off：patch 只带一项，{ name } 改名（不刷新：来源名不写进成品），{ enabled } 开关（刷新一轮）
   * @param {string} name @param {{ name?: string, enabled?: boolean }} patch
   */
  async updateSources(name, patch) {
    if (!dbReady(this.env)) return NOT_READY;
    const p = patch && typeof patch === 'object' ? patch : {};
    if (p.name !== undefined) return admin.rename(this.env, name, p.name);
    if (typeof p.enabled === 'boolean') return this.#changed(() => admin.setEnabled(this.env, name, p.enabled));
    return { ok: false, error: 'common.bad_params', field: 'enabled' };
  }

  /** sub rm */
  async deleteSources(name) { return this.#changed(() => admin.remove(this.env, name)); }
  /** sub upload：上传文件 / 同名覆盖 */
  async uploadSources(name, text) { return this.#changed(() => admin.upload(this.env, name, text)); }

  /** sub update：只拉这一个机场源 */
  async refreshSources(name) {
    if (!dbReady(this.env)) return NOT_READY;
    const r = await admin.update(this.env, name);
    if (!r.ok) return r;
    return { ok: true, refresh: await runRefresh(this.env, { ids: [r.id] }) };
  }

  /** sub map ls：该机场源没加上国旗的节点原名 */
  async listNodes(name) { return dbReady(this.env) ? admin.mapLs(this.env, name) : NOT_READY; }

  /* ---- 节点处理（设计稿 v1.13）：改词 / 改指纹后开着的机场源用原始节点重新处理，不拉机场 ---- */
  /** sub map：映射词与丢弃词 */
  async listMaps() { return dbReady(this.env) ? admin.mapList(this.env) : NOT_READY; }
  /** sub map <源词> [目标词] */
  async createMaps(word, code) { return this.#reprocess(() => admin.mapSet(this.env, word, code)); }
  /** sub map rm <源词> */
  async deleteMaps(word) { return this.#reprocess(() => admin.mapRm(this.env, word)); }

  /** sub show：重印令牌 */
  async getToken() { return dbReady(this.env) ? admin.showToken(this.env) : NOT_READY; }
  /** sub token reset：换新令牌，旧链接全部失效 */
  async rotateToken() { return dbReady(this.env) ? admin.rotateToken(this.env) : NOT_READY; }

  /** sub key：换公钥，自动重加密 */
  async updateKey(pubkey) {
    if (!dbReady(this.env)) return NOT_READY;
    const r = await admin.setKey(this.env, pubkey);
    return r.ok ? { ...r, refresh: await runRefresh(this.env) } : r;
  }

  /** sub fp */
  async getFp() { return dbReady(this.env) ? admin.fp(this.env, undefined) : NOT_READY; }
  /** sub fp <值> */
  async updateFp(value) {
    if (!dbReady(this.env)) return NOT_READY;
    const r = await admin.fp(this.env, value);
    return r.ok && r.changed ? { ...r, refresh: await runRefresh(this.env, { noFetch: true, airports: true }) } : r;
  }

  /** @param {() => Promise<any>} fn */
  async #reprocess(fn) {
    if (!dbReady(this.env)) return NOT_READY;
    const r = await fn();
    return r.ok ? { ...r, refresh: await runRefresh(this.env, { noFetch: true, airports: true }) } : r;
  }

  /** @param {() => Promise<any>} fn */
  async #changed(fn) {
    if (!dbReady(this.env)) return NOT_READY;
    const r = await fn();
    return r.ok ? { ...r, refresh: await runRefresh(this.env) } : r;
  }
}
