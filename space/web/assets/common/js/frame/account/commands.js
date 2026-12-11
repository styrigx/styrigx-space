/**
 * @fileoverview 账号命令的常量（设计稿 acct-sec-redraw OPEN.md「账号命令体系 v3」）。纯函数，单测直接 import。
 * v6 P4 起旧账号会话的命令字（sudo root / sudo root reauth / sudo root reset）与它们的提示行删除（定稿 v5.2 §十三 P4）。
 */
import { normCmd } from '../term/core/parse.js';

/** profile set 的字段名 → 资料字段（用户看得见的写法短一点；S9。term/cmds/acct 的补全表 PROFILE_SET 是这里的键） */
export const PROFILE_KEYS = Object.freeze({ name: 'name', nick: 'nickname', sign: 'motto', email: 'email' });
/** 命令行解析（小写、空白归一）：终端统一 T1 起在 term/core/parse.js，这里转出 */
export { normCmd };
