/**
 * 网关 D1 的域描述（realm 列）。存储：D1 styrigx-janus，只经 D1_JANUS。
 * 运行时读写的只有 AI 全站总闸（attempt_limit realm='ai'，limit/ai-limit.js 自己的域描述）；REALM_LOCK 是 d1-state.js 认的默认域。
 * 叶子模块：不 import 任何东西。
 */

/** 锁屏域（行标签 'lock'，绑定 D1_JANUS） */
export const REALM_LOCK = Object.freeze({
  id: 'lock',
  d1Binding: 'D1_JANUS',
});

/** 全部域（按 id 索引，供测试与通用代码遍历） */
export const REALMS = Object.freeze({
  lock: REALM_LOCK,
});
