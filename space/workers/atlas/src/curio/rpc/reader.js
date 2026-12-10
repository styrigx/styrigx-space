/**
 * @fileoverview 服务绑定 RPC 入口 CurioReader（AI 语义召回）：只读固定查询，逻辑在 ../reader.js（node 单测直接测它）。
 * 只能通过服务绑定调用（styrigx-ai 的 wrangler.toml：service = "styrigx-atlas"、entrypoint = "CurioReader"），公网路由进不来。
 * 调用方：styrigx-ai（space/workers/ai/src/recall/fixed.js）。不验会话：styrigx-ai 只经网关进来，进门已由网关验过。
 */
import { WorkerEntrypoint } from 'cloudflare:workers';
import { listAlbums } from '../reader.js';

export class CurioReader extends WorkerEntrypoint {
  /** 问句里提到的专辑和曲目 @param {{q?: string}} params */
  async listAlbums(params) {
    return listAlbums(this.env, params || {});
  }
}
