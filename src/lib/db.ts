import Dexie, { type Table } from 'dexie';
import type { HealthDay, HealthRecord, PhotoRow, SyncLogRow } from './types';

/** 当前数据库名（v0.2.0 起改名） */
export const DB_NAME = 'shengxi';
/** 旧版（食刻）数据库名，迁移来源。旧库永不自动删除。 */
export const LEGACY_DB_NAME = 'shike';

export class ShengxiDB extends Dexie {
  records!: Table<HealthRecord, string>;
  photos!: Table<PhotoRow, string>;
  syncLog!: Table<SyncLogRow, string>;
  meta!: Table<{ key: string; value: unknown }, string>;
  healthDays!: Table<HealthDay, string>;

  constructor(name = DB_NAME) {
    super(name);
    this.version(1).stores({
      records: 'id, kind, date, [kind+date], updatedAt',
      photos: 'id',
      syncLog: 'id, at',
      meta: 'key',
    });
    // v0.4.0：新增 healthDays 表（按天聚合的导入健康数据，主键 date）。
    // 既有四张表结构与数据原样保留，升版不搬移、不改写任何存量数据。
    this.version(2).stores({
      records: 'id, kind, date, [kind+date], updatedAt',
      photos: 'id',
      syncLog: 'id, at',
      meta: 'key',
      healthDays: 'date',
    }).upgrade(() => {
      // 仅建新表：healthDays 在旧库中不存在，无存量数据需要处理。
    });
  }
}

export let db = new ShengxiDB();

/** 仅供测试：换一个独立数据库 */
export function switchDatabase(name: string): ShengxiDB {
  db = new ShengxiDB(name);
  return db;
}
