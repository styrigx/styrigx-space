/**
 * atlas-core 测试共用：一个跑完 workers/atlas-core/migrations/ 全部账本的 node:sqlite 库（代码不建表，表只由迁移建）。
 */
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const MIG = new URL('../../../workers/atlas-core/migrations/', import.meta.url);
export const ATLAS_MIGRATIONS = Object.freeze(readdirSync(MIG).filter((n) => n.endsWith('.sql')).sort());

/** 跑完全部迁移的空库 */
export function migratedDb() {
  const db = new DatabaseSync(':memory:');
  for (const f of ATLAS_MIGRATIONS) db.exec(readFileSync(new URL(f, MIG), 'utf8'));
  return db;
}
