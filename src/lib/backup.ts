import { db } from './db';
import type { HealthDay, HealthRecord, PhotoRow } from './types';
import { APP_VERSION } from './types';
import { validateRecord } from './records';
import { mergeHealthDayData, validateHealthDay, type HealthDayData } from './health';
import { canonicalize, sha256Hex } from './canonical';
import { base64ToBlob, blobToBase64 } from './blob';
import { checkPhotoBase64 } from './photo';
import { deviceTz, nowUtc } from './time';

export const BACKUP_FORMAT = 'shengxi-backup';
/** 旧版（食刻）备份标识：双认，永远可读、只读不写 */
export const LEGACY_BACKUP_FORMAT = 'shike-backup';
export const BACKUP_FORMATS: readonly string[] = [BACKUP_FORMAT, LEGACY_BACKUP_FORMAT];
export const BACKUP_APP = 'shengxi';
export const LEGACY_BACKUP_APP = 'shike';
export const BACKUP_APPS: readonly string[] = [BACKUP_APP, LEGACY_BACKUP_APP];
/** 与 LIFEOS 约定一致：formatVersion 为字符串大版本，schemaVersion 为具体版本 */
export const BACKUP_FORMAT_VERSION = '1';
export const BACKUP_SCHEMA_VERSION = '1.0';

export interface BackupPhoto {
  id: string;
  mime: string;
  width?: number;
  height?: number;
  createdAt: string;
  /** 照片原始字节的 base64 */
  dataBase64: string;
}

export interface ShengxiBackup {
  format: typeof BACKUP_FORMAT;
  formatVersion: string;
  schemaVersion: string;
  app: typeof BACKUP_APP;
  appVersion: string;
  exportedAt: string;
  timezone: string;
  counts: { records: number; photos: number; healthDays?: number };
  /** sha256(canonicalize({records, photos}))；healthDays 非空时扩展为 {records, photos, healthDays} */
  checksum: string;
  records: HealthRecord[];
  photos: BackupPhoto[];
  /** v0.4.0 新增可选段：按天聚合的健康数据。旧备份没有此段，恢复时按空处理。 */
  healthDays?: HealthDay[];
}

export async function payloadChecksum(records: unknown[], photos: unknown[], healthDays?: unknown[]): Promise<string> {
  // healthDays 为空 / 缺省时保持旧口径 {records, photos}，保证 v0.2.0 / v0.3.0 备份的校验和不变
  const payload = healthDays && healthDays.length ? { records, photos, healthDays } : { records, photos };
  return sha256Hex(canonicalize(payload));
}

export async function exportBackup(): Promise<ShengxiBackup> {
  const records = (await db.records.toArray()).sort((a, b) => (a.id < b.id ? -1 : 1));
  const rows = (await db.photos.toArray()).sort((a, b) => (a.id < b.id ? -1 : 1));
  const photos: BackupPhoto[] = [];
  for (const p of rows) {
    const bp: BackupPhoto = { id: p.id, mime: p.mime, createdAt: p.createdAt, dataBase64: await blobToBase64(p.blob) };
    if (p.width) bp.width = p.width;
    if (p.height) bp.height = p.height;
    photos.push(bp);
  }
  const healthDays = (await db.healthDays.toArray()).sort((a, b) => (a.date < b.date ? -1 : 1));
  const counts: ShengxiBackup['counts'] = { records: records.length, photos: photos.length };
  // 只有真有健康数据时才在 counts 里声明，避免空库备份的形状与旧版不同
  if (healthDays.length) counts.healthDays = healthDays.length;
  return {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    app: BACKUP_APP,
    appVersion: APP_VERSION,
    exportedAt: nowUtc(),
    timezone: deviceTz(),
    counts,
    checksum: await payloadChecksum(records, photos, healthDays),
    records,
    photos,
    healthDays,
  };
}

export function backupFileName(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `shengxi-backup-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.json`;
}

export interface ValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
  backup?: ShengxiBackup;
}

const B64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

/** 校验备份文件：格式、版本、计数、校验和、每条记录结构、照片引用与照片内容安全。 */
export async function validateBackup(input: unknown): Promise<ValidationResult> {
  const errors: string[] = [];
  const warnings: string[] = [];
  let obj = input;
  if (typeof input === 'string') {
    try {
      obj = JSON.parse(input);
    } catch {
      return { ok: false, errors: ['文件不是有效的 JSON'], warnings };
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false, errors: ['文件内容不是备份对象'], warnings };
  const b = obj as Partial<ShengxiBackup> & { format?: string; app?: string };
  // 标识双认：新版（生息）与旧版（食刻）备份都接受
  if (typeof b.format !== 'string' || !BACKUP_FORMATS.includes(b.format)) errors.push('不是生息备份文件（format 不符）');
  if (b.app !== undefined && (typeof b.app !== 'string' || !BACKUP_APPS.includes(b.app))) errors.push('不是生息备份文件（app 不符）');
  if (b.formatVersion !== BACKUP_FORMAT_VERSION) {
    const n = Number(b.formatVersion);
    errors.push(Number.isFinite(n) && n > Number(BACKUP_FORMAT_VERSION)
      ? `备份来自更新版本（formatVersion ${b.formatVersion}），请先更新生息`
      : '备份格式版本不受支持');
  }
  if (typeof b.schemaVersion !== 'string' || !/^1\.\d+$/.test(b.schemaVersion)) errors.push('schemaVersion 不受支持');
  else if (b.schemaVersion !== BACKUP_SCHEMA_VERSION && !errors.length) {
    errors.push(`备份来自更新的 schemaVersion ${b.schemaVersion}，请先更新生息（不会降级写入）`);
  }
  if (!Array.isArray(b.records)) errors.push('缺少 records');
  if (!Array.isArray(b.photos)) errors.push('缺少 photos');
  if (errors.length) return { ok: false, errors, warnings };

  const records = b.records as unknown[];
  const photos = b.photos as unknown[];
  const ids = new Set<string>();
  records.forEach((r, i) => {
    const e = validateRecord(r);
    if (e.length) errors.push(`第 ${i + 1} 条记录：${e.join('，')}`);
    const id = (r as HealthRecord)?.id;
    if (typeof id === 'string') {
      if (ids.has(id)) errors.push(`记录 ID 重复：${id}`);
      ids.add(id);
    }
  });
  const photoIds = new Set<string>();
  photos.forEach((p, i) => {
    const o = p as Partial<BackupPhoto>;
    if (!o || typeof o.id !== 'string' || !o.id) errors.push(`第 ${i + 1} 张照片缺少 id`);
    else photoIds.add(o.id);
    if (typeof o?.dataBase64 !== 'string' || !B64_RE.test(o.dataBase64)) {
      errors.push(`第 ${i + 1} 张照片数据无效`);
    } else {
      // 照片安全校验（高危修复）：mime 白名单 + 文件头魔数一致，伪装脚本文件在此被拒
      const chk = checkPhotoBase64(o?.mime, o.dataBase64);
      if (!chk.ok) errors.push(`第 ${i + 1} 张照片：${chk.error}`);
    }
  });
  for (const r of records as HealthRecord[]) {
    if (r && r.kind === 'meal' && r.photoId && !photoIds.has(r.photoId)) errors.push(`记录 ${r.id} 引用的照片不存在`);
  }
  // healthDays 是 v0.4.0 的可选段：旧备份没有 = 空，不报错；有则逐行严格校验
  let healthDays: HealthDay[] = [];
  if (b.healthDays !== undefined) {
    if (!Array.isArray(b.healthDays)) errors.push('healthDays 不是数组');
    else {
      healthDays = b.healthDays as HealthDay[];
      const seenDates = new Set<string>();
      healthDays.forEach((d, i) => {
        const e = validateHealthDay(d, true);
        if (e.length) errors.push(`健康数据第 ${i + 1} 天：${e.join('，')}`);
        if (d && typeof d.date === 'string') {
          if (seenDates.has(d.date)) errors.push(`健康数据日期重复：${d.date}`);
          seenDates.add(d.date);
        }
      });
    }
  }
  if (b.counts && (b.counts.records !== records.length || b.counts.photos !== photos.length)) {
    errors.push('记录数与文件声明不一致，文件可能不完整');
  }
  if (b.counts && typeof b.counts.healthDays === 'number' && b.healthDays !== undefined && b.counts.healthDays !== healthDays.length) {
    errors.push('健康数据天数与文件声明不一致，文件可能不完整');
  }
  if (typeof b.checksum !== 'string') errors.push('缺少校验和');
  else if (!errors.length) {
    const sortedDays = [...healthDays].sort((a, c) => (a.date < c.date ? -1 : 1));
    const sum = await payloadChecksum(records, photos, sortedDays);
    if (sum !== b.checksum) errors.push('校验和不匹配，文件可能被修改或损坏');
  }
  if (typeof b.exportedAt !== 'string' || Number.isNaN(Date.parse(b.exportedAt))) warnings.push('导出时间缺失或格式异常');
  return { ok: errors.length === 0, errors, warnings, backup: errors.length ? undefined : (b as ShengxiBackup) };
}

export interface RestoreReport {
  mode: 'merge' | 'replace';
  added: number;
  updated: number;
  skipped: number;
  photos: number;
  /** 本次写入的 healthDays 天数（merge = 新增 + 合并更新；replace = 文件中的天数） */
  healthDays: number;
}

/**
 * 恢复备份。
 * - merge：记录按 id 合并（updatedAt 较新者胜）；healthDays 按 date 逐字段合并（与健康导入同一规则）。
 * - replace：清空本机记录、照片与 healthDays 后，完整写入文件内容（旧备份没有 healthDays 段 = 清空为空）。
 * 整个过程在一个事务中完成，失败则不改动任何数据。
 */
export async function restoreBackup(input: unknown, mode: 'merge' | 'replace' = 'merge'): Promise<RestoreReport> {
  const v = await validateBackup(input);
  if (!v.ok || !v.backup) throw new Error(v.errors.join('\n'));
  const { records, photos } = v.backup;
  const healthRows: HealthDay[] = (v.backup.healthDays ?? []).map((d) => ({
    ...d,
    source: d.source ?? 'apple-health',
    updatedAt: d.updatedAt ?? nowUtc(),
  }));
  const photoRows: PhotoRow[] = photos.map((p) => {
    const row: PhotoRow = { id: p.id, mime: p.mime, createdAt: p.createdAt, blob: base64ToBlob(p.dataBase64, p.mime) };
    if (p.width) row.width = p.width;
    if (p.height) row.height = p.height;
    return row;
  });
  const report: RestoreReport = { mode, added: 0, updated: 0, skipped: 0, photos: 0, healthDays: 0 };
  await db.transaction('rw', db.records, db.photos, db.healthDays, async () => {
    if (mode === 'replace') {
      await db.records.clear();
      await db.photos.clear();
      await db.healthDays.clear();
      await db.records.bulkPut(records);
      await db.photos.bulkPut(photoRows);
      await db.healthDays.bulkPut(healthRows);
      report.added = records.length;
      report.photos = photoRows.length;
      report.healthDays = healthRows.length;
      return;
    }
    const neededPhotos = new Set<string>();
    for (const r of records) {
      const cur = await db.records.get(r.id);
      if (!cur) {
        await db.records.put(r);
        report.added++;
      } else if (r.updatedAt > cur.updatedAt) {
        if (cur.kind === 'meal' && cur.photoId && (r.kind !== 'meal' || r.photoId !== cur.photoId)) await db.photos.delete(cur.photoId);
        await db.records.put(r);
        report.updated++;
      } else {
        report.skipped++;
        continue;
      }
      if (r.kind === 'meal' && r.photoId) neededPhotos.add(r.photoId);
    }
    for (const p of photoRows) {
      if (neededPhotos.has(p.id)) {
        await db.photos.put(p);
        report.photos++;
      }
    }
    // healthDays 合并：按 date 逐字段合并（文件值非空才覆盖），与健康导入同一规则
    for (const d of healthRows) {
      const cur = await db.healthDays.get(d.date);
      const data: HealthDayData = { date: d.date };
      if (d.steps !== undefined) data.steps = d.steps;
      if (d.sleepMinutes !== undefined) data.sleepMinutes = d.sleepMinutes;
      if (d.sleepStart !== undefined) data.sleepStart = d.sleepStart;
      if (d.sleepEnd !== undefined) data.sleepEnd = d.sleepEnd;
      if (d.workouts !== undefined) data.workouts = d.workouts;
      if (d.weightKg !== undefined) data.weightKg = d.weightKg;
      if (d.restingHeartRate !== undefined) data.restingHeartRate = d.restingHeartRate;
      const merged = mergeHealthDayData(cur, data);
      await db.healthDays.put({
        ...merged,
        source: cur?.source ?? d.source,
        updatedAt: d.updatedAt > (cur?.updatedAt ?? '') ? d.updatedAt : (cur?.updatedAt ?? d.updatedAt),
      });
      report.healthDays++;
    }
  });
  return report;
}

export async function clearAll(): Promise<void> {
  await db.transaction('rw', db.records, db.photos, db.syncLog, db.healthDays, async () => {
    await db.records.clear();
    await db.photos.clear();
    await db.syncLog.clear();
    await db.healthDays.clear();
  });
}
