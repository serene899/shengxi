import Dexie from 'dexie';
import { db, ShengxiDB, LEGACY_DB_NAME } from './db';
import type { HealthRecord, PhotoRow, SyncLogRow } from './types';
import type { BackupPhoto } from './backup';
import { payloadChecksum } from './backup';
import { blobToBase64 } from './blob';
import { canonicalize } from './canonical';
import { checkPhotoBlob } from './photo';
import { nowUtc } from './time';

/**
 * 数据库改名迁移（v0.2.0）：旧库 `shike`（食刻）→ 新库 `shengxi`（生息）。
 *
 * 纪律（迁移方案第三节）：
 * - 首次启动执行一次；新库 meta 有迁移标记就不再重复搬（幂等）。
 * - 四张表整表搬运，记录 / 照片 ID、时间戳、meta 中的 deviceId 原样保留。
 * - 双库都有数据时按备份合并规则：同 ID 以 updatedAt 较新为准（syncLog / meta 按 id / key 补缺）。
 * - 搬运时做照片消毒：类型或文件头不合格的照片不搬，计数写入迁移标记，不静默丢。
 * - 写完后按「期望终态」逐表对数 + 校验和（records+photos，与备份同口径）核对；
 *   核对通过才写迁移标记。任何一步失败 → 不写标记、返回 failed，由界面层提示并回退旧库。
 * - 旧库永不自动删除。
 */

export const MIGRATION_META_KEY = 'migration';

export interface MigrationMarker {
  from: string;
  at: string;
  counts: { records: number; photos: number; syncLog: number; meta: number };
  droppedPhotos: number;
  merged: boolean;
}

export type MigrationStatus = 'done' | 'already' | 'no-legacy' | 'failed';

export interface MigrationResult {
  status: MigrationStatus;
  marker?: MigrationMarker;
  error?: string;
}

type MetaRow = { key: string; value: unknown };

async function photoToBackupShape(p: PhotoRow): Promise<BackupPhoto> {
  const bp: BackupPhoto = { id: p.id, mime: p.mime, createdAt: p.createdAt, dataBase64: await blobToBase64(p.blob) };
  if (p.width) bp.width = p.width;
  if (p.height) bp.height = p.height;
  return bp;
}

const byId = <T extends { id: string }>(rows: T[]): Map<string, T> => new Map(rows.map((r) => [r.id, r]));

async function doMigrate(): Promise<MigrationResult> {
  try {
    const existing = await db.meta.get(MIGRATION_META_KEY);
    if (existing) return { status: 'already', marker: existing.value as MigrationMarker };

    if (!(await Dexie.exists(LEGACY_DB_NAME))) {
      const marker: MigrationMarker = {
        from: 'none', at: nowUtc(),
        counts: { records: 0, photos: 0, syncLog: 0, meta: 0 },
        droppedPhotos: 0, merged: false,
      };
      await db.meta.put({ key: MIGRATION_META_KEY, value: marker });
      return { status: 'no-legacy', marker };
    }

    const legacy = new ShengxiDB(LEGACY_DB_NAME);
    try {
      // 先把旧库全部读入内存（个人数据量小），再统一计算期望终态、一次性写入
      const [lRecords, lPhotos, lSyncLog, lMeta] = await Promise.all([
        legacy.records.toArray(), legacy.photos.toArray(), legacy.syncLog.toArray(), legacy.meta.toArray(),
      ]);
      const [tRecords, tPhotos, tSyncLog, tMeta] = await Promise.all([
        db.records.toArray(), db.photos.toArray(), db.syncLog.toArray(), db.meta.toArray(),
      ]);
      const merged = tRecords.length > 0 || tPhotos.length > 0 || tSyncLog.length > 0;

      // 照片消毒：不合规（svg 等伪装或文件头不符）的照片不搬，计数上报
      const cleanPhotos: PhotoRow[] = [];
      let droppedPhotos = 0;
      for (const p of lPhotos) {
        const chk = await checkPhotoBlob(p.mime, p.blob);
        if (chk.ok) cleanPhotos.push(p);
        else droppedPhotos++;
      }

      // 期望终态：新库已有数据优先同 ID 较新者（records 按 updatedAt；其余按 id/key 补缺）
      const recMap = byId(tRecords);
      for (const r of lRecords) {
        const cur = recMap.get(r.id);
        if (!cur || r.updatedAt > cur.updatedAt) recMap.set(r.id, r);
      }
      const photoMap = byId(tPhotos);
      for (const p of cleanPhotos) if (!photoMap.has(p.id)) photoMap.set(p.id, p);
      const syncMap = byId(tSyncLog);
      for (const s of lSyncLog) if (!syncMap.has(s.id)) syncMap.set(s.id, s);
      const metaMap = new Map<string, MetaRow>(tMeta.map((m) => [m.key, m]));
      for (const m of lMeta) if (!metaMap.has(m.key)) metaMap.set(m.key, m);

      const expRecords = [...recMap.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
      const expPhotos = [...photoMap.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
      const expSyncLog = [...syncMap.values()];
      const expMeta = [...metaMap.values()];

      await db.transaction('rw', db.records, db.photos, db.syncLog, db.meta, async () => {
        await db.records.bulkPut(expRecords as HealthRecord[]);
        await db.photos.bulkPut(expPhotos as PhotoRow[]);
        await db.syncLog.bulkPut(expSyncLog as SyncLogRow[]);
        await db.meta.bulkPut(expMeta);
      });

      // 校验：逐表对数 + records/photos 逐条比对 + 校验和 + deviceId
      const [vRecords, vPhotos, vSyncLog, vMeta] = await Promise.all([
        db.records.toArray(), db.photos.toArray(), db.syncLog.toArray(), db.meta.toArray(),
      ]);
      if (vRecords.length !== expRecords.length || vPhotos.length !== expPhotos.length ||
          vSyncLog.length !== expSyncLog.length) {
        throw new Error('迁移后条数对不上，已停止切换（旧数据未动）');
      }
      const sortById = <T extends { id: string }>(rows: T[]) => [...rows].sort((a, b) => (a.id < b.id ? -1 : 1));
      if (canonicalize(sortById(vRecords)) !== canonicalize(sortById(expRecords))) throw new Error('迁移后记录内容对不上，已停止切换（旧数据未动）');
      if (canonicalize(sortById(vSyncLog)) !== canonicalize(sortById(expSyncLog))) throw new Error('迁移后台账内容对不上，已停止切换（旧数据未动）');
      const [sumActual, sumExpected] = await Promise.all([
        payloadChecksum(sortById(vRecords), await Promise.all(sortById(vPhotos).map(photoToBackupShape))),
        payloadChecksum(expRecords, await Promise.all(expPhotos.map(photoToBackupShape))),
      ]);
      if (sumActual !== sumExpected) throw new Error('迁移后校验和对不上，已停止切换（旧数据未动）');
      const deviceId = (key: string, rows: MetaRow[]) => rows.find((m) => m.key === key)?.value;
      const expectedDeviceId = deviceId('deviceId', expMeta);
      if (expectedDeviceId !== undefined && deviceId('deviceId', vMeta) !== expectedDeviceId) {
        throw new Error('迁移后设备 ID 对不上，已停止切换（旧数据未动）');
      }

      const marker: MigrationMarker = {
        from: LEGACY_DB_NAME, at: nowUtc(),
        counts: { records: vRecords.length, photos: vPhotos.length, syncLog: vSyncLog.length, meta: vMeta.length },
        droppedPhotos, merged,
      };
      await db.meta.put({ key: MIGRATION_META_KEY, value: marker });
      return { status: 'done', marker };
    } finally {
      legacy.close();
    }
  } catch (e) {
    return { status: 'failed', error: (e as Error).message || '迁移失败' };
  }
}

let running: Promise<MigrationResult> | null = null;
/** App 启动时调用：进程内只跑一次，重复调用返回同一次结果。 */
export function ensureMigrated(): Promise<MigrationResult> {
  if (!running) running = doMigrate();
  return running;
}

/** 仅供测试：直接执行一次迁移（不走进程内缓存） */
export function runMigrationForTest(): Promise<MigrationResult> {
  return doMigrate();
}
